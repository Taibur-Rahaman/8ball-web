// ============================================================
// MISSING PAGES 223 LAZY PAGES (Step 263, A11 phase 6)
// ============================================================
//
// DailySpinView (5/6) and PracticeView (7/8), moved
// verbatim out of MissingPages223.js with their pure
// models. Both are door pages (Home collect / practice
// doors via openStep213Page) that refresh/re-render on
// entry, so main3d loads them through ui/lazyView.js on
// first open instead of riding in the entry chunk. Not
// idle-prefetched, like the Trust pages (Step 261).
// FirstGameView, IncomingChallengeView and SplashOverlay
// stay eager in MissingPages223.js (teach page / instant
// incoming challenge / boot splash); the shared mp-*
// sheet and BasePage live in missingPages223Shared.js.
// Standing kept: deposits/payouts OFF (nothing here
// sells), MODEL labelled, coins hidden, no fake counters
// or prices, images via slotUrl().

import { formatUsdt } from "../../shared/money.js";
import { PRACTICE_LEVELS }
    from "../practice/practiceLevels.js";
import { BasePage } from "./missingPages223Shared.js";

/* ------------------------------------------------------------
   Pure logic (tested without a DOM)
   ------------------------------------------------------------ */

/**
 * Daily-spin model. The spin is NOT live by construction:
 * there is no server spin/hourly/win-box and Sir has not set
 * an odds/reward table, so every action is SOON/disabled and
 * no prize or odds figure exists to print yet.
 */
export function spinModel() {
    return {
        live: false,
        spinLabel: "SPIN · SOON",
        hourlyLabel: "CLAIM · SOON",
        winBoxLabel: "SOON",
        oddsPrinted: false
    };
}

/**
 * Practice-page model (Step 247). Levels and wording are
 * the popup's own (ProtoPopups A15): MODEL tiers labelled,
 * PRO kept, default is the popup's default (second level,
 * MODEL MEDIUM). An unknown level id falls back to that
 * default - never to a level the table does not know.
 */
const PRACTICE_SUBS = Object.freeze({
    MODEL_EASY: "Misses often, leaves you easy shots",
    MODEL_MEDIUM: "Plays the obvious ball well",
    MODEL_HARD: "Plans two shots ahead, rarely misses"
});

export function practiceModel(levelId = null) {
    const fallback = PRACTICE_LEVELS[1]?.id ||
        PRACTICE_LEVELS[0]?.id || null;
    const selected = PRACTICE_LEVELS.some(
        (level) => level.id === levelId) ? levelId : fallback;
    return {
        levels: PRACTICE_LEVELS.map((level) => ({
            id: level.id,
            label: level.label,
            sub: PRACTICE_SUBS[level.id] ||
                level.description || "",
            selected: level.id === selected
        })),
        selected,
        defaultLevelId: fallback
    };
}


/* ------------------------------------------------------------
   5/6 Daily spin (full page; Hourly Bonus + Win Box inside)
   ------------------------------------------------------------ */

export class DailySpinView extends BasePage {

    /**
     * Options: onBack, onFairPlay, walletClient (real balance
     * read; absent/failed = dash, never invented),
     * onWallet/onNotifications (Step391 topbar pill/bell
     * destinations; absent = plain spans, never dead).
     */
    constructor(options = {}) {
        super(options);
        this.balanceUnits = null;
        this.balanceText = null;
        if (this.doc) this._render();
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
        const client = this.options.walletClient;
        if (client && typeof client.getMyWallet === "function") {
            try {
                const r = await client.getMyWallet();
                this.balanceUnits = r && r.ok &&
                    Number.isSafeInteger(r.availableBalance)
                    ? r.availableBalance : null;
            } catch {
                this.balanceUnits = null;
            }
        }
        this._render();
    }

    _render() {
        if (!this.doc) return;
        this._clear();
        const model = spinModel();

        this._topbar(
            Number.isSafeInteger(this.balanceUnits)
                ? formatUsdt(this.balanceUnits,
                    { fixed2: true })
                : this.balanceText,
            { onWallet: this.options.onWallet,
                onNotifications:
                    this.options.onNotifications });
        this._head(null, "Daily spin",
            "Season XP and cosmetics. Never USDT, " +
            "never a purchase.");
        // Step421A1: design (i) info button on the title
        // row, wired to the real Fair-play page (odds are
        // printed there when they exist - none invented).
        if (typeof this.options.onFairPlay === "function" &&
                this.backButton && this.backButton.parentNode) {
            const info = this._el("button", "mp-info-btn", "i");
            info.type = "button";
            info.setAttribute?.("aria-label",
                "Spin info and fair play");
            info.setAttribute?.("data-focus-key",
                "Spin info");
            info.addEventListener("click",
                () => this.options.onFairPlay());
            this.backButton.parentNode.appendChild(info);
        }

        const grid = this._el("div", "mp-grid mp-grid--spin");

        const wheelCard = this._card("mp-spin-hero");
        const wheel = this._el("div", "mp-wheel");
        wheel.setAttribute?.("aria-hidden", "true");
        const face = this._img("spin-wheel-face", "mp-wheel-face");
        const frame = this._img("spin-wheel-frame", "mp-wheel-frame");
        if (face) wheel.appendChild(face);
        if (frame) wheel.appendChild(frame);
        wheelCard.append(
            wheel,
            this._el("span", "mp-spin-headline",
                "Spin coming soon"),
            this._el("span", "mp-tag mp-tag--gold", "NOT LIVE YET"),
            this._el("p", "mp-sub mp-spin-sub",
                "The daily spin is not live yet and nothing " +
                "is paid out here. It will open when its " +
                "prizes are set."));
        const spinBtn = this._button(model.spinLabel,
            "mp-btn--lime", null,
            "Prizes and odds will be printed before it opens");
        spinBtn.disabled = true;
        wheelCard.appendChild(spinBtn);
        grid.appendChild(wheelCard);

        const side = this._el("div", "mp-actions");
        const hourly = this._card();
        const hourlyRow = this._el("div", "mp-bonus");
        const hourlyImg = this._img(
            "icon-hourly-bonus-lightning");
        if (hourlyImg) hourlyRow.appendChild(hourlyImg);
        const hourlyWords = this._el("div", "mp-bonus-words");
        hourlyWords.append(
            this._el("span", "mp-bonus-title", "Hourly bonus"),
            this._el("span", "mp-note",
                "Not live yet — nothing to claim"));
        const hourlyBtn = this._button(model.hourlyLabel, "", null);
        hourlyBtn.disabled = true;
        hourlyRow.append(hourlyWords, hourlyBtn);
        hourly.appendChild(hourlyRow);
        side.appendChild(hourly);

        const winBox = this._card();
        const winRow = this._el("div", "mp-bonus");
        const winImg = this._img("icon-win-box-chest");
        if (winImg) winRow.appendChild(winImg);
        const winWords = this._el("div", "mp-bonus-words");
        winWords.append(
            this._el("span", "mp-bonus-title", "Win box"),
            this._el("span", "mp-note", "Not live yet"));
        const winBtn = this._button(model.winBoxLabel, "", null);
        winBtn.disabled = true;
        winRow.append(winWords, winBtn);
        winBox.appendChild(winRow);
        side.appendChild(winBox);

        const slices = this._card();
        const oddsHead = this._el("div", "mp-odds-head");
        oddsHead.appendChild(
            this._el("span", "mp-kicker",
                "What each slice gives"));
        if (typeof this.options.onFairPlay === "function") {
            // Step370: FinalSpin labels this "Odds on Fair
            // play", but no spin odds exist anywhere yet
            // (FairPlayView deliberately copies none) - the
            // label promised odds at the destination. It
            // reads plain "Fair play" until real odds are
            // printed here and there.
            const oddsLink = this._el("button",
                "mp-odds-link", "Fair play");
            oddsLink.type = "button";
            oddsLink.setAttribute?.("data-focus-key",
                "Fair play");
            oddsLink.addEventListener("click",
                () => this.options.onFairPlay());
            oddsHead.appendChild(oddsLink);
        }
        slices.append(
            oddsHead,
            this._el("p", "mp-note",
                "Prizes and odds will be printed here before " +
                "the spin opens — the printed odds will be " +
                "the real odds."),
            this._row(this._moneyLive()
                ? "Your balance" : "Your demo balance",
                Number.isSafeInteger(this.balanceUnits)
                    ? formatUsdt(this.balanceUnits,
                        { fixed2: true }) : "—"));
        side.appendChild(slices);

        grid.appendChild(side);
        this.wrap.appendChild(grid);
        this._restoreFocus();
    }

}


/* ------------------------------------------------------------
   7/8 Practice (full page, Step 247 - was a Home popup)
   ------------------------------------------------------------ */

export class PracticeView extends BasePage {

    /**
     * Options: onBack, onStart(levelId) (the lobby's own
     * practice start), onPracticeQueue (free online queue),
     * onCoach. show() resets the level to the popup's
     * default, exactly as re-opening the popup did.
     */
    constructor(options = {}) {
        super(options);
        this.levelId = practiceModel().selected;
        this.balanceText = null;
        if (this.element) {
            this.element.className += " mp-screen-practice";
        }
        if (this.doc) this._render();
    }

    /** Step421A1: shell balance feed (refreshHud), like
        Spin/Goals; server figure text only. */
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

    show() {
        this._pendingFocusKey = null;
        this.levelId = practiceModel().selected;
        this._render();
    }

    select(levelId) {
        const model = practiceModel(levelId);
        // Unknown ids keep the current choice rather than
        // silently jumping to the default mid-page.
        if (!model.levels.some((level) =>
                level.id === levelId)) {
            return false;
        }
        this.levelId = model.selected;
        this._render();
        return true;
    }

    _switchRow(label, sub) {
        const row = this._el("div", "mp-row");
        const words = this._el("div", "mp-level-words");
        words.append(
            this._el("span", "mp-level-name", label),
            this._el("span", "mp-note", sub));
        // Fixed settings, as in the popup: shown on and
        // disabled - there is no toggle behind them.
        const toggle = this._el("button", "mp-switch");
        toggle.type = "button";
        toggle.disabled = true;
        toggle.setAttribute?.("role", "switch");
        toggle.setAttribute?.("aria-checked", "true");
        toggle.setAttribute?.("aria-label", label);
        row.append(words, toggle);
        return row;
    }

    _render() {
        if (!this.doc) return;
        this._clear();
        const model = practiceModel(this.levelId);
        this.levelId = model.selected;

        // Step421A1: design top chrome (logo + balance
        // pill + bell) - shown in landscape, where the
        // board carries it; portrait keeps back+title.
        this._topbar(this.balanceText,
            { onWallet: this.options.onWallet,
                onNotifications:
                    this.options.onNotifications });
        this._head(null, "PRACTICE", null);

        const grid = this._el("div",
            "mp-grid mp-grid--practice");

        const main = this._el("div", "mp-actions");
        const hero = this._card(
            "mp-card--lime mp-practice-hero");
        const words = this._el("div", "mp-practice-words");
        words.append(
            this._el("span", "mp-kicker", "Practice"),
            this._el("span", "mp-practice-vs",
                "VS THE MODEL"),
            this._el("span", "mp-tag mp-tag--lime",
                "Free · Unranked"),
            this._el("span", "mp-note", "30 s per shot"),
            this._el("p", "mp-note",
                "No USDT in, none out, no rating change. " +
                "The model never plays in money matches."));
        hero.appendChild(words);
        const robot = this._img(
            "robot-practice-cpu", "mp-robot");
        if (robot) hero.appendChild(robot);
        main.appendChild(hero);

        const levelsCard = this._card("mp-practice-levels");
        levelsCard.appendChild(
            this._el("span", "mp-kicker", "Choose a level"));
        const group = this._el("div", "mp-actions");
        group.setAttribute?.("role", "radiogroup");
        group.setAttribute?.("aria-label", "Choose a level");
        for (const level of model.levels) {
            const row = this._el("button",
                `mp-level${level.selected
                    ? " mp-level--on" : ""}`);
            row.type = "button";
            row.setAttribute?.("role", "radio");
            row.setAttribute?.("aria-checked",
                String(level.selected));
            row.setAttribute?.("aria-label",
                `Practice level ${level.label}`);
            row.setAttribute?.("data-focus-key",
                `practice-level-${level.id}`);
            const words = this._el("span", "mp-level-words");
            words.append(
                this._el("span", "mp-level-name", level.label),
                this._el("span", "mp-note", level.sub));
            const bars = this._el("span", "mp-level-bars");
            bars.setAttribute?.("aria-hidden", "true");
            const lit = level.id.includes("PRO") ? 3
                : level.id.includes("HARD") ? 3
                : level.id.includes("MEDIUM") ? 2 : 1;
            for (let i = 0; i < 3; i++) {
                bars.appendChild(this._el("i",
                    i < lit ? "on" : ""));
            }
            const dot = this._el("span", "mp-level-dot",
                level.selected ? "●" : "");
            dot.setAttribute?.("aria-hidden", "true");
            row.append(bars, words, dot);
            row.addEventListener("click", () =>
                this.select(level.id));
            group.appendChild(row);
        }
        levelsCard.append(
            group,
            this._el("p", "mp-note mp-practice-note",
                "Same table, same rules and the same " +
                "30-second clock as a paid match. Call " +
                "your pocket once the groups are set."));
        main.appendChild(levelsCard);
        grid.appendChild(main);

        const side = this._el("div", "mp-actions");
        const fixed = this._card("mp-practice-fixed");
        fixed.append(
            this._switchRow("Shot clock",
                "30 seconds, same as real matches"),
            this._switchRow("Long aim guide",
                "Practice only"));
        side.appendChild(fixed);
        const onlineBtn = this._button(
            "Play practice online", "mp-practice-online",
            () => this.options.onPracticeQueue?.(),
            "Free tables against real players · Free");
        const startBtn = this._button(
            "Start practice ›",
            "mp-btn--lime mp-practice-start",
            () => this.options.onStart?.(this.levelId));
        const coachBtn = this._button(
            "Coach and drills", "mp-practice-coach",
            () => this.options.onCoach?.());
        // Step421A1: START is the primary action (design
        // order); online/coach follow, none sticky-overlap.
        side.append(startBtn, onlineBtn, coachBtn);
        grid.appendChild(side);

        this.wrap.appendChild(grid);
        this._restoreFocus();
    }

}

