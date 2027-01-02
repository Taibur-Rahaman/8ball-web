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
import { part, usePageKit } from "./pageKit.js";
import { pageIcon } from "./pageIcons.js";
import { venueCards } from "./venueCards.js";
import { venueWords } from "../../challenges/ChallengeVenue.js";
import { practiceVenue, pickPracticeVenue } from "./practiceVenue.js";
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
    ADAPTIVE_40: "Aims to win 6 in 10, and adjusts after every match",
    ADAPTIVE_30: "Aims to win 7 in 10, and adjusts after every match",
    ADAPTIVE_10: "Aims to win 9 in 10, and adjusts after every match",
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

const PRACTICE_STYLE_ID = "pool3d-practice-style";
const PRACTICE_NAV_CSS = `
${DOCK_CSS_VARS}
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
 .mp-practice-nav{left:50%;right:auto;transform:translateX(-50%);
  width:min(860px,calc(100% - 24px));height:56px;
  padding:0 10px 4px;
  bottom:calc(8px + env(safe-area-inset-bottom,0px));
  border:1px solid rgba(198,255,90,.32);border-radius:18px;
  background:linear-gradient(180deg,#161F16 0%,#0D120D 100%);
  box-shadow:0 14px 34px rgba(0,0,0,.55)}
 .mp-practice-nav__item{min-height:48px;flex-direction:row;
  gap:7px;border-radius:12px}
 .mp-practice-nav__item--play{margin-top:-16px;height:64px;
  min-height:64px;flex-direction:row;gap:8px;
  border-radius:16px 16px 14px 14px}/* Step460B raised centre PLAY */
 .mp-practice-nav__item--play .mp-practice-nav__icon{
  margin-top:0}}
@media (prefers-reduced-motion:reduce){
 .mp-practice-nav *{transition:none!important;animation:none!important}}
`;

/* The page: table, level and START on the first screen, whatever the
   size. The table cards give way: --tcard is what the rest leaves over.
     upright      one column, START stays above the bar while you scroll
     everything   two columns like 1v1: the table on the left, the levels
     else         and START on the right */
const PRACTICE_CSS = `
/* what scrolls ends above the bar */
#app .np-practice{--pr-wide:560px;overflow:hidden;box-sizing:border-box;padding-bottom:calc(var(--p3d-pagenav-clear,90px) + env(safe-area-inset-bottom,0px))}
#app .np-practice .mp-wrap{position:relative;display:block;max-width:none;height:100%;min-height:0;overflow:hidden auto;-webkit-overflow-scrolling:touch;
 padding:10px max(16px,calc((100% - var(--pr-wide))/2)) 14px}
#app .np-practice .mp-topbar{display:none}
#app .np-practice .mp-head{height:46px;margin:0}
#app .np-practice .mp-title{margin:0;font:italic 800 28px/1.1 var(--np-d);letter-spacing:0;text-transform:uppercase}
#app .np-practice h2.np-head{line-height:36px!important}
#app .np-practice .pr-about{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:5px 9px;margin-top:5px;padding-right:112px}
#app .np-practice .pr-vs{order:-1;flex:0 0 100%;font:italic 700 17px/1.2 var(--np-d)}
#app .np-practice .pr-tag{padding:3px 9px;border:1px solid #5E8A1C;border-radius:20px;color:var(--np-lime);font:600 12.5px/1.25 var(--np-t);white-space:nowrap}
#app .np-practice .pr-robot{position:absolute;right:2px;bottom:-4px;width:100px;height:100px;object-fit:contain;pointer-events:none}
#app .np-practice .pr{display:flex;flex-direction:column;margin-top:10px}
#app .np-practice .tcards{--tcard:clamp(132px,calc(100dvh - 548px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px)),250px);margin:2px -16px 0}
@media (min-width:601px){#app .np-practice .tcards{margin:2px 0 0;
 -webkit-mask:linear-gradient(90deg,transparent,#000 28px calc(100% - 28px),transparent);mask:linear-gradient(90deg,transparent,#000 28px calc(100% - 28px),transparent)}}
#app .np-practice .pr-levels{margin-top:8px}
#app .np-practice .pr-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
#app .np-practice .pr-level{position:relative;display:flex;align-items:center;gap:8px;min-width:0;min-height:46px;box-sizing:border-box;padding:4px 10px;
 border:1px solid var(--np-line);border-radius:12px;background:#131A13;color:var(--np-text);cursor:pointer;text-align:left}
#app .np-practice .pr-level:last-child{grid-column:1/-1}
#app .np-practice .pr-level.is-on{border-color:var(--np-lime);background:linear-gradient(180deg,#26351A,#141C10)}
#app .np-practice .pr-level.is-on::after{content:"";position:absolute;top:-5px;right:-5px;width:17px;height:17px;border-radius:50%;
 background:var(--np-lime) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%230B1405' stroke-width='4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M19 7 10 17l-4.5-4.5'/%3E%3C/svg%3E") center/13px no-repeat}
#app .np-practice .pr-level:focus-visible{outline:2px solid #FFF;outline-offset:-4px}
#app .np-practice .pr-level__words{min-width:0}
#app .np-practice .pr-name{display:block;font:700 15px/1.2 var(--np-d);letter-spacing:0;text-transform:none}
#app .np-practice .pr-small{display:block;font:500 13px/1.35 var(--np-t);color:var(--np-muted)}
#app .np-practice .pr-bars{display:flex;align-items:flex-end;gap:2px;flex:none}
#app .np-practice .pr-bars i{width:4px;height:6px;border-radius:1px;background:#3A473A}
#app .np-practice .pr-bars i:nth-child(2){height:11px}
#app .np-practice .pr-bars i:nth-child(3){height:16px}
#app .np-practice .pr-bars i.on{background:var(--np-lime)}
#app .np-practice .pr-note{margin:7px 0 0;font:500 14px/1.45 var(--np-t);color:#C9D1C1;text-wrap:pretty}
#app .np-practice .pr-go{position:sticky;z-index:2;bottom:6px;margin-top:10px}
#app .np-practice .pr-go .np-cta{min-height:52px;font-size:21px!important;box-shadow:inset 0 1px 0 rgba(255,255,255,.55),0 0 0 6px rgba(7,10,7,.88)}
#app .np-practice .pr-more{display:flex;flex-direction:column;gap:10px;margin-top:18px}
#app .np-practice .pr-fixed{display:flex;flex-direction:column;gap:12px}
#app .np-practice .pr-ways{display:grid;gap:10px}
#app .np-practice .pr-way{flex-direction:column;gap:2px;min-height:52px}
@media (orientation:portrait) and (max-height:700px){
 #app .np-practice .mp-wrap{padding-top:6px}
 #app .np-practice .pr-about{margin-top:0;padding-right:84px}
 #app .np-practice .pr-robot{width:76px;height:76px}
 #app .np-practice .pr{margin-top:4px}
 #app .np-practice .tcards{--tcard:clamp(126px,calc(100dvh - 512px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px)),250px)}
 #app .np-practice .pr-levels{margin-top:2px}
 #app .np-practice .pr-grid{gap:6px}
 #app .np-practice .pr-level{min-height:44px}
 #app .np-practice .pr-go{margin-top:8px}
}
@media (max-width:359px){#app .np-practice .pr-level{padding:4px 7px;gap:6px}#app .np-practice .pr-name{font-size:14px}}
@media (orientation:landscape),(min-width:900px){
 #app .np-practice{--pr-wide:1008px}
 #app .np-practice .mp-wrap{padding-top:0;padding-bottom:8px}
 #app .np-practice .mp-topbar{display:flex;min-height:54px;height:54px;margin:0;padding:0;border:0;background:none;box-shadow:none}
 #app .np-practice .mp-brand{display:none}
 #app .np-practice .mp-head{position:absolute;top:4px}
 #app .np-practice .pr-about{position:absolute;top:4px;margin:0 0 0 204px!important;height:46px;flex-wrap:nowrap;padding:0;white-space:nowrap}
 #app .np-practice .pr-vs{order:0;flex:none;font-size:16px}
 #app .np-practice .pr-robot{display:none}
 #app .np-practice .pr{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-rows:auto 1fr auto;column-gap:24px;margin-top:2px;
  grid-template-areas:"tables levels" "tables go" "more more"}
 #app .np-practice .pr-tables{grid-area:tables;min-width:0}
 #app .np-practice .pr-levels{grid-area:levels;margin:0}
 #app .np-practice .tcards{--tcard:clamp(120px,calc(100dvh - 178px - env(safe-area-inset-bottom,0px)),320px)}
 #app .np-practice .pr-level{min-height:44px;padding:2px 10px}
 #app .np-practice .pr-note{margin-top:5px}
 #app .np-practice .pr-go{grid-area:go;align-self:end;position:static;margin-top:6px}
 #app .np-practice .pr-go .np-cta{min-height:48px;box-shadow:inset 0 1px 0 rgba(255,255,255,.55)}
 #app .np-practice .pr-more{grid-area:more;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px 24px}
}
/* a phone on its side: what the page is, in two lines between the title and the balance */
@media (orientation:landscape) and (max-height:560px){
 #app .np-practice .pr-about{margin-left:170px!important;width:196px;flex-wrap:wrap;align-content:center;gap:0 8px}
 #app .np-practice .pr-vs{order:-1;flex:0 0 100%;font-size:15px}
 #app .np-practice .pr-tag{padding:0;border:0}
}
@media (orientation:landscape) and (max-height:380px){
 #app .np-practice .tcards{--tcard:clamp(120px,calc(100dvh - 174px - env(safe-area-inset-bottom,0px)),320px)}
 #app .np-practice h2.np-head{line-height:32px!important}
 #app .np-practice .pr-grid{gap:6px}
 #app .np-practice .pr-level{min-height:40px}
 #app .np-practice .pr-note{margin-top:3px}
 #app .np-practice .pr-go{margin-top:4px}
}
@media (min-width:900px) and (min-height:561px){
 #app .np-practice .mp-topbar{min-height:68px;height:68px}
 #app .np-practice .mp-head,#app .np-practice .pr-about{top:11px}
 #app .np-practice .pr-level{min-height:58px;padding:6px 14px}
 #app .np-practice .pr-name{font-size:17px}
}
`;

function ensurePracticeStyle(doc) {
    if (!doc || !doc.head ||
            doc.getElementById(PRACTICE_STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = PRACTICE_STYLE_ID;
    style.textContent = PRACTICE_NAV_CSS + PRACTICE_CSS;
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
     * default (Medium), exactly as re-opening did. The table
     * stays the one picked last (practiceVenue.js).
     *
     * The page is built once. A pick only repaints what it
     * changes, so the row of tables keeps its place.
     */
    constructor(options = {}) {
        super(options);
        this.levelId = practiceModel().selected;
        this.balanceText = null;
        if (this.element) {
            this.element.className += " mp-screen-practice";
            usePageKit(this.doc, this.element, "practice");
            ensurePracticeStyle(this.doc);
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
        this.levelId = practiceModel().selected;
        this._render();
        this._tables?.show(practiceVenue());
        if (this.wrap) this.wrap.scrollTop = 0;
    }

    select(levelId) {
        // Unknown ids keep the current choice rather than
        // silently jumping to the default mid-page.
        if (practiceModel(levelId).selected !== levelId) {
            return false;
        }
        this.levelId = levelId;
        this._render();
        return true;
    }

    _switchRow(label, sub) {
        const row = part(this.doc, "div", "np-row");
        const words = part(this.doc, "div", "np-fill");
        words.append(
            part(this.doc, "span", "pr-name", label),
            part(this.doc, "span", "pr-small", sub));
        // Fixed settings, as in the popup: shown on and
        // disabled - there is no toggle behind them.
        const toggle = part(this.doc, "button", "mp-switch");
        toggle.type = "button";
        toggle.disabled = true;
        toggle.setAttribute?.("role", "switch");
        toggle.setAttribute?.("aria-checked", "true");
        toggle.setAttribute?.("aria-label", label);
        row.append(words, toggle);
        return row;
    }

    /** One level: how strong it is, and its name. */
    _level(level) {
        const button = part(this.doc, "button", "pr-level");
        // "One USDT 40/60": you win 40, the computer 60.
        const [, name, you, computer] =
            /^(.*?)(?: (\d+)\/(\d+))?$/.exec(level.label);
        const words = part(this.doc, "span", "pr-level__words");
        words.appendChild(part(this.doc, "span", "pr-name", name));
        if (you) {
            words.appendChild(part(this.doc, "span",
                "pr-small", `You ${you} : ${computer}`));
        } else {
            const bars = part(this.doc, "span", "pr-bars");
            const lit = { MODEL_EASY: 1, MODEL_MEDIUM: 2 }[level.id] || 3;
            for (let i = 0; i < 3; i++) {
                bars.appendChild(part(this.doc, "i",
                    i < lit ? "on" : ""));
            }
            bars.setAttribute?.("aria-hidden", "true");
            button.appendChild(bars);
        }
        button.type = "button";
        button.setAttribute?.("role", "radio");
        button.setAttribute?.("aria-label",
            `Practice level ${level.label}`);
        button.appendChild(words);
        button.addEventListener("click", () =>
            this.select(level.id));
        return button;
    }

    _render() {
        if (!this.doc) return;
        if (!this._levels) this._build();
        const model = practiceModel(this.levelId);
        model.levels.forEach((level, i) => {
            const button = this._levels[i];
            button.className =
                `pr-level${level.selected ? " is-on" : ""}`;
            button.setAttribute?.("aria-checked",
                String(level.selected));
            if (level.selected) this._about.textContent = level.sub;
        });
        this.walletButton.textContent = this._balLabel(this.balanceText);
    }

    _build() {
        const doc = this.doc;
        const { options } = this;
        const model = practiceModel(this.levelId);

        // Step421A1: design top chrome (balance pill + bell),
        // shown everywhere but on an upright phone.
        this._topbar(this.balanceText,
            { onWallet: options.onWallet,
                onNotifications: options.onNotifications });
        this._head(null, "PRACTICE", null);

        const about = part(doc, "div", "pr-about");
        about.append(
            part(doc, "span", "pr-tag", "Free · Unranked"),
            part(doc, "span", "pr-vs", model.caption),
            part(doc, "span", "pr-small", "30 s per shot"));
        const robot = this._img("robot-practice-cpu", "pr-robot");
        if (robot) about.appendChild(robot);

        const tables = part(doc, "section", "pr-tables");
        const tablesHead = part(doc, "div", "np-row");
        this._tables = venueCards(doc, {
            chosen: practiceVenue(),
            under: (venue) => ({ text: venueWords(venue).room }),
            onPick: (venue) => pickPracticeVenue(venue.id)
        });
        tablesHead.append(
            part(doc, "h2", "np-head", "Choose a table"),
            this._tables.steps);
        tables.append(tablesHead, this._tables.element);

        const levels = part(doc, "section", "pr-levels");
        const group = part(doc, "div", "pr-grid");
        group.setAttribute?.("role", "radiogroup");
        group.setAttribute?.("aria-label", "Choose a level");
        this._levels = model.levels.map((level) => this._level(level));
        group.append(...this._levels);
        this._about = part(doc, "p", "pr-note");
        this._about.setAttribute?.("aria-live", "polite");
        levels.append(
            part(doc, "h2", "np-head", "Choose a level"),
            group, this._about);

        const go = part(doc, "div", "pr-go");
        const start = part(doc, "button",
            "np-cta mp-practice-start", "Start practice");
        start.type = "button";
        start.appendChild(pageIcon(doc, "chevron-right", 20));
        start.addEventListener("click", () =>
            options.onStart?.(this.levelId));
        go.appendChild(start);

        const more = part(doc, "section", "pr-more");
        const fixed = part(doc, "div", "np-card pr-fixed");
        fixed.append(
            this._switchRow("Shot clock",
                "30 seconds, same as real matches"),
            this._switchRow("Long aim guide",
                "Practice only"));
        const ways = part(doc, "div", "pr-ways");
        // Nobody is paired in the free queue: the server fills
        // it with a house computer (joinPracticeQueue).
        for (const [name, sub, run] of [
            ["Play practice online", "Against a house computer · Free",
                () => options.onPracticeQueue?.()],
            ["Coach and drills", "", () => options.onCoach?.()]
        ]) {
            const way = part(doc, "button", "np-quiet pr-way");
            way.type = "button";
            way.appendChild(part(doc, "span", "pr-name", name));
            if (sub) way.appendChild(part(doc, "span", "pr-small", sub));
            way.addEventListener("click", run);
            ways.appendChild(way);
        }
        more.append(fixed, ways,
            part(doc, "p", "pr-note",
                "All 16 tables play the same, with the rules and the " +
                "30-second clock of a paid match. Call your pocket " +
                "once the groups are set."),
            // The server seats a house computer in a paid match
            // after this wait (server/bots/houseBots.js).
            part(doc, "p", "pr-note",
                "No USDT in, none out, no rating change. " +
                "In money matches, a house computer can play " +
                "if nobody joins within 10 seconds."));

        const grid = part(doc, "div", "pr");
        grid.append(tables, levels, go, more);
        this.wrap.append(about, grid);
        this._renderNav();
    }

    /** App navbar, fixed to the foot; the wrap keeps room
     *  above it (PRACTICE_CSS) so nothing is covered. */
    _renderNav() {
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
        // by page content.
        this.element.appendChild(nav);
    }

}

