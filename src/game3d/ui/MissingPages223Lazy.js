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
// sells), computer opponent disclosed, coins hidden, no
// fake counters or prices, images via slotUrl().
// Step446C/456A (Sir): exact practice caption, levels
// Easy/Medium/Hard/Human Model,
// and the practice page carries the app navbar itself.

import { formatUsdt } from "../../shared/money.js";
import { PRACTICE_CAPTION, PRACTICE_LEVELS }
    from "../practice/practiceLevels.js";
import { PAGE_NAV_ITEMS, PAGE_NAV_ICON_SLOTS,
    DOCK_CSS_VARS } from "./PageNav.js";
import { dockFace } from "./dock.js";
import { slotUrl, guardBrandImage } from "./branding.js";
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
 * Practice-page model (Step 247; Step446C/456A). Visible
 * levels are Easy / Medium / Hard / Human Model (the
 * strongest computer, disclosed by the caption); an
 * unknown id falls back to the default (Medium), never
 * to a level the picker does not show.
 */
const PRACTICE_SUBS = Object.freeze({
    MODEL_EASY: "Misses often, leaves you easy shots",
    MODEL_MEDIUM: "Plays the obvious ball well",
    MODEL_HARD: "Plans two shots ahead, rarely misses",
    PRO: "Practice vs the computer, strongest run-out play"
});

export function practiceModel(levelId = null) {
    const fallback = PRACTICE_LEVELS[1]?.id ||
        PRACTICE_LEVELS[0]?.id || null;
    const selected = PRACTICE_LEVELS.some(
        (level) => level.id === levelId) ? levelId : fallback;
    return {
        caption: PRACTICE_CAPTION,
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
                // Step454D cycle22: real WalletClient shape
                // is { ok, wallet: { availableBalance } };
                // the flat read always nulled the spin pill
                // live (tests fed flat). Cash only - bonus
                // is playing-only, labelled in Wallet.
                const cash = r && r.ok && r.wallet
                    ? r.wallet.availableBalance : null;
                this.balanceUnits =
                    Number.isSafeInteger(cash) ? cash : null;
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

/* ------------------------------------------------------------
   Practice navbar (Step446C, Sir: "Practice page navbar
   needed"). The page carries the app navbar itself - same
   five entries as PageNav (PAGE_NAV_ITEMS, single source),
   portrait full-width bar, landscape floating dock - so it
   is present however the page was opened. main3d wiring:
   pass onNavigate (play -> lobby, else lobbyView.onNavigate)
   and set PAGE_OF_VIEW[VIEW.PRACTICE] = null so the global
   bar does not double this one. Without onNavigate the bar
   falls back to this page's existing callbacks only
   (Home/Coach/Wallet/Mail) - every link still works.
   ------------------------------------------------------------ */

const PRACTICE_NAV_STYLE_ID = "pool3d-practice-nav-style";
const PRACTICE_NAV_CSS = `
${DOCK_CSS_VARS}
.mp-page.mp-screen-practice .mp-wrap{
 padding-bottom:calc(104px + env(safe-area-inset-bottom,0px))}
.mp-screen-practice .mp-practice-vs{text-transform:none}
.mp-screen-practice .mp-level-name{text-transform:none}
/* Step458C: sticky START clears the raised PLAY
   (70 bar + 20 raise + gap); shared sheet sticky
   bottom:14px slid it under the dock. */
.mp-page.mp-screen-practice .mp-practice-start{
 bottom:calc(98px + env(safe-area-inset-bottom,0px))}
.mp-practice-nav{position:fixed;left:0;right:0;bottom:0;z-index:45;
 display:grid;grid-template-columns:repeat(2,minmax(0,1fr)) minmax(0,1.2fr) repeat(2,minmax(0,1fr));/* Step460B same columns as PageNav/Home */
 align-items:end;gap:2px;box-sizing:border-box;
 height:calc(70px + env(safe-area-inset-bottom,0px));
 padding:0 6px calc(8px + env(safe-area-inset-bottom,0px));
 border-top:1px solid rgba(198,255,90,.28);
 background:linear-gradient(180deg,#10180C 0%,#070906 100%);
 box-shadow:0 -10px 26px rgba(0,0,0,.5);
 font-family:var(--dock-font);
 -webkit-text-size-adjust:100%;text-size-adjust:100%}
.mp-practice-nav__item{min-height:56px;min-width:0;display:flex;
 flex-direction:column;align-items:center;justify-content:center;
 gap:4px;padding:0;border:0;background:none;cursor:pointer;
 color:#A9B2A2;font:700 var(--dock-label)/1 var(--dock-font);
 letter-spacing:var(--dock-label-spacing);text-transform:uppercase;
 -webkit-tap-highlight-color:transparent;
 transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
/* Step458C: same fixed dock icons as every page
   (was text-only, so Practice read smaller). */
.mp-practice-nav__icon{width:var(--dock-icon);
 height:var(--dock-icon);display:block;flex:none;
 transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.mp-practice-nav__icon img,.mp-practice-nav__icon svg{
 width:100%;height:100%;display:block;object-fit:contain;
 filter:drop-shadow(0 3px 6px rgba(0,0,0,.65))}
.mp-practice-nav__item--play .mp-practice-nav__icon{
 width:var(--dock-play-icon);height:var(--dock-play-icon);
 margin-top:-10px}
.mp-practice-nav__item:active{transform:scale(.96);
 transition-duration:.06s}
.mp-practice-nav__item:active .mp-practice-nav__icon{
 transform:scale(.88)}
.mp-practice-nav__item:focus-visible{outline:2px solid #C6FF5A;
 outline-offset:-2px;border-radius:8px}
.mp-practice-nav__item--play{align-self:end;margin-top:-20px;
 height:70px;min-height:70px;border-radius:16px 16px 12px 12px;gap:1px;
 background:linear-gradient(180deg,#E6FFA0 0%,#C6FF5A 40%,#9BE22D 100%);
 color:#070a07;box-shadow:0 0 22px rgba(198,255,90,.5),
 inset 0 1px 0 rgba(255,255,255,.6),0 4px 0 #5E8A1C;
 font:italic 800 var(--dock-play-font)/1 var(--dock-font);
 letter-spacing:var(--dock-play-spacing)}
/* Step460I ROOT CAUSE (Sir: text size differs page to
   page): the label span was classed __label inside #app,
   so arenaTypography #app [class*="__label"] (!important
   straight Barlow 700, .16em tracking) restyled it -
   RANKS text 47.6px vs 33px, PLAY 60.5px vs 37.5px on
   every other page, while the button font-size still
   read 12/20. Renamed __txt + explicit dock tokens. */
.mp-practice-nav__txt{font:700 var(--dock-label)/1 var(--dock-font);
 letter-spacing:var(--dock-label-spacing);text-transform:uppercase;
 max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mp-practice-nav__item--play .mp-practice-nav__txt{
 font:italic 800 var(--dock-play-font)/1 var(--dock-font);
 letter-spacing:var(--dock-play-spacing)}
@media (orientation:landscape),(min-width:1000px){
 .mp-page.mp-screen-practice .mp-wrap{
  padding-bottom:calc(84px + env(safe-area-inset-bottom,0px))}
 .mp-practice-nav{left:50%;right:auto;transform:translateX(-50%);
  width:min(860px,calc(100% - 24px));height:56px;
  padding:0 10px 4px;
  bottom:calc(8px + env(safe-area-inset-bottom,0px));
  border:1px solid rgba(198,255,90,.32);border-radius:18px;
  background:linear-gradient(180deg,#161F16 0%,#0D120D 100%);
  box-shadow:0 14px 34px rgba(0,0,0,.55)}
 .mp-practice-nav__item{min-height:48px;flex-direction:row;
  gap:7px;border-radius:12px}
 .mp-page.mp-screen-practice .mp-practice-start{
  bottom:calc(72px + env(safe-area-inset-bottom,0px))}
 .mp-practice-nav__item--play{margin-top:-16px;height:64px;
  min-height:64px;flex-direction:row;gap:8px;
  border-radius:16px 16px 14px 14px}/* Step460B raised centre PLAY */
 .mp-practice-nav__item--play .mp-practice-nav__icon{
  margin-top:0}}
@media (orientation:portrait) and (max-height:800px){
 /* Small portrait (360x740): compact so Start clears the
    navbar at first paint, not only after scrolling. */
 .mp-page.mp-screen-practice .mp-wrap{gap:8px;padding-top:10px}
 .mp-screen-practice .mp-title{font-size:24px}
 .mp-screen-practice .mp-practice-hero{padding:10px 12px}
 .mp-screen-practice .mp-practice-vs{font-size:29px}
 .mp-screen-practice .mp-practice-hero .mp-note{display:none}
 .mp-screen-practice .mp-robot{width:min(96px,26vw)}
 .mp-screen-practice .mp-practice-levels{padding:10px 12px;gap:6px}
 .mp-screen-practice .mp-level{min-height:42px;padding:6px 10px}
 .mp-screen-practice .mp-practice-note{display:none}
 .mp-screen-practice .mp-practice-fixed{padding:8px 12px;gap:6px}
 .mp-screen-practice .mp-practice-start{min-height:48px}}
@media (prefers-reduced-motion:reduce){
 .mp-practice-nav *{transition:none!important;animation:none!important}}
/* Step458C portrait first paint: START whole above the
   dock (was clipped behind raised PLAY; sticky cannot
   lift it, its parent column runs past the fold).
   Compact hero/levels/fixed pitch, disclosure kept. */
@media (orientation:portrait){
 .mp-page.mp-screen-practice .mp-wrap{gap:8px;padding-top:8px}
 .mp-page.mp-screen-practice .mp-practice-hero{
  padding:10px 12px}
 .mp-page.mp-screen-practice .mp-practice-vs{font-size:29px}
 .mp-page.mp-screen-practice .mp-robot{
  width:min(96px,26vw)}
 .mp-page.mp-screen-practice .mp-practice-levels{
  padding:10px 12px;gap:6px}
 .mp-page.mp-screen-practice .mp-level{
  min-height:44px;padding:5px 10px}
 .mp-page.mp-screen-practice .mp-practice-note{display:none}
 .mp-page.mp-screen-practice .mp-practice-fixed{
  padding:8px 12px;gap:6px}
 .mp-page.mp-screen-practice .mp-practice-start{
  min-height:52px}}
`;

function ensurePracticeNavStyle(doc) {
    if (!doc || !doc.head ||
            doc.getElementById(PRACTICE_NAV_STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = PRACTICE_NAV_STYLE_ID;
    style.textContent = PRACTICE_NAV_CSS;
    doc.head.appendChild(style);
}

/**
 * Navbar entries for the practice page. With onNavigate:
 * the app navbar verbatim (PAGE_NAV_ITEMS). Without it:
 * only destinations this page already has callbacks for.
 */
export function practiceNavItems(options = {}) {
    if (typeof options.onNavigate === "function") {
        return PAGE_NAV_ITEMS.map((item) => ({
            id: item.id, label: item.label,
            play: item.id === "play",
            go: () => options.onNavigate(item.id)
        }));
    }
    const fallback = [
        ["home", "Home", options.onBack],
        ["coach", "Coach", options.onCoach],
        ["wallet", "Wallet", options.onWallet],
        ["notifications", "Mail", options.onNotifications]
    ].filter(([, , go]) => typeof go === "function");
    return fallback.map(([id, label, go]) => ({
        id, label, play: id === "home", go: () => go()
    }));
}

export class PracticeView extends BasePage {

    /**
     * Options: onBack, onStart(levelId) (the lobby's own
     * practice start), onPracticeQueue (free online queue),
     * onCoach, onNavigate(id) (app navbar; see
     * practiceNavItems). show() resets the level to the
     * default (Medium), exactly as re-opening did.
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
            this._el("span", "mp-kicker", "Free practice"),
            this._el("span", "mp-practice-vs",
                model.caption),
            this._el("span", "mp-tag mp-tag--lime",
                "Free · Unranked"),
            this._el("span", "mp-note", "30 s per shot"),
            // The server seats a house computer in a paid match
            // after this wait (server/bots/houseBots.js).
            this._el("p", "mp-note",
                "No USDT in, none out, no rating change. " +
                "In money matches, a house computer can play " +
                "if nobody joins within 10 seconds."));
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
        this._renderNav();
        this._restoreFocus();
    }

    /** App navbar, fixed to the foot; the wrap keeps room
     *  above it (PRACTICE_NAV_CSS) so nothing is covered. */
    _renderNav() {
        ensurePracticeNavStyle(this.doc);
        const items = practiceNavItems(this.options);
        if (!items.length || !this.element) return;
        const nav = this._el("nav", "mp-practice-nav");
        if (nav.style) {
            // Step460B: same column weights as PageNav/Home
            // so centre PLAY is the same width every page.
            nav.style.gridTemplateColumns = items.length === 5
                ? "repeat(2,minmax(0,1fr)) minmax(0,1.2fr) " +
                  "repeat(2,minmax(0,1fr))"
                : `repeat(${items.length},minmax(0,1fr))`;
        }
        nav.setAttribute?.("aria-label", "Main menu");
        for (const item of items) {
            const button = this._el("button",
                "mp-practice-nav__item" +
                (item.play ? " mp-practice-nav__item--play" : ""));
            button.type = "button";
            // Step458C: same design-art dock icons +
            // fixed tokens as PageNav/Home.
            const icon = this._el("span",
                "mp-practice-nav__icon");
            icon.setAttribute?.("aria-hidden", "true");
            const slot = PAGE_NAV_ICON_SLOTS[item.id];
            const src = slot ? slotUrl(slot) : null;
            if (item.id === "profile" && this.doc) {
                button.appendChild(
                    dockFace(this.doc, "mp-practice-nav__icon"));
            } else if (src && this.doc) {
                const img = this.doc.createElement("img");
                img.src = src;
                img.alt = "";
                img.setAttribute?.("loading", "lazy");
                img.setAttribute?.("decoding", "async");
                img.setAttribute?.("data-brand-slot", slot);
                guardBrandImage(img, slot, this.doc);
                icon.appendChild(img);
                button.appendChild(icon);
            } else if (item.play) {
                icon.innerHTML =
                    '<svg viewBox="0 0 24 24" fill="none" ' +
                    'stroke="currentColor" stroke-width="1.8" ' +
                    'stroke-linejoin="round"><circle cx="12" ' +
                    'cy="12" r="9"/><path d="M10 8.6v6.8l5.4-3.4z" ' +
                    'fill="currentColor"/></svg>';
                button.appendChild(icon);
            }
            button.appendChild(this._el("span",
                "mp-practice-nav__txt", item.label));
            button.setAttribute?.("data-nav", item.id);
            button.setAttribute?.("data-focus-key",
                `practice-nav-${item.id}`);
            button.addEventListener("click", item.go);
            nav.appendChild(button);
        }
        // Outside the scrolling wrap: fixed to the viewport
        // foot like PageNav, never scrolled away or covered
        // by page content. _clear() only empties the wrap,
        // so drop the previous bar first.
        if (this._navEl && this._navEl.parentNode) {
            this._navEl.parentNode.removeChild(this._navEl);
        }
        this._navEl = nav;
        this.element.appendChild(nav);
    }

}

