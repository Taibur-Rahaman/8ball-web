// ============================================================
// THE BOTTOM MENU, ON EVERY PAGE (2026-12-08)
// ============================================================
//
// The lobby has always had the menu: PLAY, LEADERBOARD, PROFILE,
// WALLET, TOURNAMENT, FRIENDS. Every other page dropped it and
// offered a single BACK TO LOBBY button, so getting from the wallet
// to the profile took two steps through the lobby and each page
// felt like a dead end.
//
// This is the same menu, shown on those pages. It only asks to go
// somewhere: the id goes to the same handler the lobby's menu
// uses, and nothing about a stake or a match can pass through it.
//
// The lobby keeps its own copy (it is part of that screen's layout
// on a wide display); this one is hidden there, and on the sign-in,
// searching, table and result screens.

const STYLE_ID = "pool3d-pagenav-style";

import { slotUrl, guardBrandImage } from "./branding.js";
import { MOTION, canAnimate, slideIndicator,
    watchIndicator } from "./motion.js";
import { DOCK_STYLE_CSS, dockFace } from "./dock.js";

/**
 * Sir 20 Dec: tab icons must be beautiful like the ChatGPT
 * mockups — rich gold/lime design art, not plain line SVG.
 * Each tab reuses an existing branding slot, so an admin
 * upload for that slot also re-skins the tab bar.
 */
export const PAGE_NAV_ICON_SLOTS = Object.freeze({
    leaderboard: "icon-knockouts-trophy",
    shop: "icon-win-box-chest",
    // Step421A1: PLAY carries no art slot - the design
    // dock icon is the play-triangle SVG (NAV_ICONS.play).
    clubs: "icon-world-chat",
    profile: "avatar-player-you"
});

/** The space a page keeps free at its bottom for the menu. */
export const PAGE_NAV_HEIGHT = 70;

/**
 * Step458C (Sir: footer icon+text size changed page to
 * page, Ranks smaller): ONE fixed dock metric set for
 * every dock copy (this bar, Home .fh-tabs, Practice
 * navbar) at every page/orientation/size. Before: Home
 * scaled with --u (W icon 50.7px/label 19px), this bar
 * shrank in landscape/wide (icon 26 vs portrait 32,
 * PLAY 30/22 vs 38/20), Practice had no icons at all.
 * Container shape may adapt (full-width portrait bar,
 * floating landscape dock); icon/text never do.
 */
export const DOCK_METRICS = Object.freeze({
    iconPx: 30, labelPx: 12,
    playIconPx: 25, playFontPx: 20
});
export const DOCK_CSS_VARS =
    ":root{--dock-icon:30px;--dock-label:12px;" +
    "--dock-play-icon:25px;--dock-play-font:20px;" +
    // 2 Jan 2027: the names under the icons are set like text
    // ("Ranks", not "RANKS"); only PLAY keeps the heading type.
    "--dock-label-font:\"Barlow\",system-ui,sans-serif;" +
    // Step460I: ONE token set for every dock copy. Font
    // stack + tracking were per-copy literals (Home had
    // no Barlow fallback, Practice label span was hit by
    // arenaTypography #app [class*="__label"] and rendered
    // straight Barlow .16em - PLAY text 60.5px vs 37.5px).
    "--dock-font:\"Barlow Condensed\",\"Barlow\",system-ui,sans-serif;" +
    "--dock-label-spacing:.72px;--dock-play-spacing:.4px}";

const CSS = `
${DOCK_CSS_VARS}
.p3d-pagenav {
    position: fixed;
    left: 0; right: 0; bottom: 0;
    z-index: 40;
    display: none;
    grid-template-columns: repeat(2, minmax(0, 1fr)) minmax(0, 1.2fr) repeat(2, minmax(0, 1fr));
    align-items: end;
    gap: 2px;
    height: calc(70px + env(safe-area-inset-bottom, 0px));
    box-sizing: border-box;
    padding: 0 6px calc(8px + env(safe-area-inset-bottom, 0px));
    border-top: 1px solid rgba(198,255,90,0.28);
    background: linear-gradient(180deg, #10180C 0%, #070906 100%);
    box-shadow: 0 -10px 26px rgba(0,0,0,0.5);
    font-family: var(--dock-font);
    -webkit-text-size-adjust: 100%; text-size-adjust: 100%;
}
.p3d-pagenav--show { display: grid; }
.p3d-pagenav__item {
    position: relative;
    min-height: 56px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
    color: #A9B2A2;
    font: 700 var(--dock-label)/1 var(--dock-font);
    letter-spacing: var(--dock-label-spacing);
    text-transform: uppercase;
    -webkit-tap-highlight-color: transparent;
    transition: transform .16s cubic-bezier(.3,1.6,.5,1);
}
.p3d-pagenav__item:active { transform: scale(.96); transition-duration: .06s; }
.p3d-pagenav__icon { width: var(--dock-icon); height: var(--dock-icon); display: block; flex: none;
    transition: transform .16s cubic-bezier(.3,1.6,.5,1); }
.p3d-pagenav__item:active .p3d-pagenav__icon { transform: scale(.88); }
/* Step460I: current = colour + pill only. A weight bump
   made that page's label read bigger than every other. */
.p3d-pagenav__icon svg { width: 100%; height: 100%; display: block; }
.p3d-pagenav__icon img { width: 100%; height: 100%; display: block; object-fit: contain; filter: drop-shadow(0 3px 6px rgba(0,0,0,0.65)); }
.p3d-pagenav__item--current .p3d-pagenav__icon img { filter: drop-shadow(0 0 9px rgba(198,255,90,0.75)); }
.p3d-pagenav__label { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    font: 700 var(--dock-label)/1 var(--dock-font);
    letter-spacing: var(--dock-label-spacing); }
.p3d-pagenav__item--play .p3d-pagenav__label {
    font: italic 800 var(--dock-play-font)/1 var(--dock-font);
    letter-spacing: var(--dock-play-spacing); }
/* Step460I: arenaTypography #app [class*="__label"]
   (!important straight Barlow .16em) must never restyle
   dock text if this bar is ever mounted inside #app. */
#app .p3d-pagenav .p3d-pagenav__label {
    font-family: var(--dock-font) !important;
    font-style: normal !important; font-weight: 700 !important;
    letter-spacing: var(--dock-label-spacing); }
#app .p3d-pagenav .p3d-pagenav__item--play .p3d-pagenav__label {
    font-style: italic !important; font-weight: 800 !important;
    font-size: var(--dock-play-font) !important;
    letter-spacing: var(--dock-play-spacing); }
.p3d-pagenav__item--current { color: #C6FF5A; cursor: default; }
.p3d-pagenav__item--play {
    z-index: 2;
    align-self: end;
    margin-top: -20px;
    height: 70px;
    min-height: 70px;
    border-radius: 16px 16px 12px 12px;
    background: linear-gradient(180deg, #E6FFA0 0%, #C6FF5A 40%, #9BE22D 100%);
    color: #070a07;
    box-shadow: 0 0 22px rgba(198,255,90,0.5), inset 0 1px 0 rgba(255,255,255,0.6), 0 4px 0 #5E8A1C;
    gap: 1px;
    font-style: italic;
    font-weight: 800;
    font-family: var(--dock-font);
    font-size: var(--dock-play-font);
    letter-spacing: var(--dock-play-spacing);
}
.p3d-pagenav__item--play .p3d-pagenav__icon {
    width: var(--dock-play-icon); height: var(--dock-play-icon);
    margin-top: -10px; }
.p3d-pagenav__item--play.p3d-pagenav__item--current { color: #070a07; }
.p3d-pagenav__item:focus-visible { outline: 2px solid #C6FF5A; outline-offset: -2px; border-radius: 8px; }
/* Step 328 Batch B: landscape/wide the bar becomes a
   centred floating dock (design sub-pages carry no
   full-width tab bar; desktop stretched it edge to
   edge and it ate ~64px of a 390px-tall landscape).
   Portrait phone keeps the full-width bar untouched.
   --p3d-pagenav-clear is the room applyPageNavInset
   reserves: portrait 90 (70 bar + raised PLAY),
   dock 80 (56 dock + 8 float + 16 gap). */
:root { --p3d-pagenav-clear: 90px; }
@media (orientation: landscape), (min-width: 1000px) {
    :root { --p3d-pagenav-clear: 80px; }
    .p3d-pagenav {
        left: 50%; right: auto;
        transform: translateX(-50%);
        width: min(860px, calc(100% - 24px));/* Step421A1 design-wide L dock */
        height: 56px;
        padding: 0 10px 4px;
        bottom: calc(8px + env(safe-area-inset-bottom, 0px));
        border: 1px solid rgba(198,255,90,0.32);
        border-radius: 18px;
        background: linear-gradient(180deg, #161F16 0%, #0D120D 100%);
        box-shadow: 0 14px 34px rgba(0,0,0,0.55);
    }
    /* Step458C: row layout only - icon/label/PLAY sizes
       stay the fixed dock tokens (no landscape shrink). */
    .p3d-pagenav__item { min-height: 48px; flex-direction: row; gap: 7px;
        border-radius: 12px; }
    /* Step460B (Sir 29 Dec): PLAY stays the raised centre
       button in the floating dock too - 64px tall, lifted
       16px so its top stands above the 56px dock bar,
       bottom aligned with the other tabs. */
    .p3d-pagenav__item--play {
        margin-top: -16px;
        height: 64px;
        min-height: 64px;
        flex-direction: row;
        gap: 8px;
        border-radius: 16px 16px 14px 14px;
    }
    .p3d-pagenav__item--play .p3d-pagenav__icon {
        margin-top: 0; }
}
/* CTA clearance inside an inset page: the page box
   already ends above the bar/dock, so the ms/mp wraps'
   own 96px bottom padding double-counted it and pushed
   CTAs (AvatarBuy BUY-SOON) below the fold. Inside an
   inset page the wrap keeps a normal 20px foot. */
.p3d-pagenav-inset .ms-wrap,
.p3d-pagenav-inset .mp-wrap {
    padding-bottom: calc(20px + env(safe-area-inset-bottom, 0px));
}
.p3d-pagenav-inset { scroll-padding-bottom: 16px; }
/* Step455F native dock: sliding current-tab pill (transform
   only, 1px wide scaled on X - no layout), dock rises in /
   sinks out instead of popping. Items sit above the pill. */
.p3d-pagenav__indicator {
    position: absolute; left: 0; bottom: calc(8px + env(safe-area-inset-bottom, 0px));
    width: 1px; height: 56px; border-radius: 14px;
    background: rgba(198,255,90,0.16);
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.45);
    transform-origin: left center; opacity: 0;
    pointer-events: none; z-index: 0;
}
.p3d-pagenav__item { z-index: 1; }
@media (orientation: landscape), (min-width: 1000px) {
    .p3d-pagenav__indicator { bottom: 4px; height: 48px; }
}
@keyframes p3d-pagenav-in {
    from { opacity: 0; transform: translateY(18px); }
    to { opacity: 1; transform: translateY(0); }
}
@keyframes p3d-pagenav-out {
    from { opacity: 1; transform: translateY(0); }
    to { opacity: 0; transform: translateY(18px); }
}
.p3d-pagenav--enter { animation: p3d-pagenav-in 280ms cubic-bezier(0.32,0.72,0,1); }
.p3d-pagenav--exit { animation: p3d-pagenav-out 190ms cubic-bezier(0.32,0.72,0,1) forwards; pointer-events: none; }
@media (orientation: landscape), (min-width: 1000px) {
    @keyframes p3d-pagenav-in {
        from { opacity: 0; transform: translateX(-50%) translateY(18px); }
        to { opacity: 1; transform: translateX(-50%) translateY(0); }
    }
    @keyframes p3d-pagenav-out {
        from { opacity: 1; transform: translateX(-50%) translateY(0); }
        to { opacity: 0; transform: translateX(-50%) translateY(18px); }
    }
}
@media (prefers-reduced-motion: reduce) {
    .p3d-pagenav, .p3d-pagenav * { transition: none !important;
        animation: none !important; } }
/* Step446E (Sir 21:22): every logo/brand instance is a Home
   door; the central chip is the explicit exit on the one
   page with no back/logo of its own (Affiliate). Chip sits
   above the dock, thumb side, never over the top HUD. */
.p3d-logo-home { cursor: pointer; display: inline-flex;
    align-items: center; min-height: 36px; }
.p3d-logo-home:focus-visible { outline: 2px solid #C6FF5A;
    outline-offset: 2px; border-radius: 8px; }
.p3d-homechip {
    position: fixed; left: 12px; z-index: 45;
    bottom: calc(96px + env(safe-area-inset-bottom, 0px));
    display: inline-flex; align-items: center; gap: 6px;
    min-height: 44px; padding: 0 16px 0 10px;
    border-radius: 999px; cursor: pointer;
    border: 1px solid rgba(198,255,90,0.55);
    background: linear-gradient(180deg, #161F16 0%, #0D120D 100%);
    color: #EEF1E8;
    box-shadow: 0 10px 26px rgba(0,0,0,0.55);
    font: 700 14px/1 "Barlow Condensed", "Barlow", system-ui, sans-serif;
    letter-spacing: 0.08em; text-transform: uppercase;
    -webkit-tap-highlight-color: transparent;
}
.p3d-homechip svg { width: 18px; height: 18px; color: #C6FF5A; }
.p3d-homechip:active { transform: scale(.96); }
.p3d-homechip:focus-visible { outline: 2px solid #C6FF5A;
    outline-offset: 2px; }
@media (orientation: landscape), (min-width: 1000px) {
    .p3d-homechip {
        bottom: calc(76px + env(safe-area-inset-bottom, 0px)); }
}
`;


/**
 * Step 214 live-fail: cut a page short by the tab bar so
 * the bar never covers its last row. Proto pages
 * (.ly.pg: Trust/Profile/Shop/...) are flex columns whose
 * FIRST child is the header (.pt), not a card - the old
 * inline main3d code set that header's min-height to
 * 100%, squeezing the scrolling body to a sliver (blank
 * Trust screens wide PC, Report send unreachable).
 * Only a real card child gets the min/max-height tweak;
 * a proto header gets any stale inline tweak cleared.
 */
export function applyPageNavInset(element) {
    if (!element || !element.style) return false;
    // Room the bar/dock needs, per orientation (CSS var
    // in the sheet above; 90px fallback = portrait bar
    // 70 + raised PLAY 20, the pre-328 value).
    const room =
        `calc(var(--p3d-pagenav-clear, ${PAGE_NAV_HEIGHT + 20}px) + env(safe-area-inset-bottom, 0px))`;
    element.style.bottom = room;
    if (element.classList &&
        typeof element.classList.add === "function") {
        element.classList.add("p3d-pagenav-inset");
    }
    element.style.height = "auto";
    const first = element.firstElementChild || null;
    if (!first || !first.style) return true;
    const cls = String(first.className || "");
    const isCard = /(^|\s)(p3d-over__card|p3d-panel)(\s|$)/.test(cls);
    if (!isCard) {
        // Header (or any non-card): undo the old squeeze.
        if (first.style.minHeight === "100%") {
            first.style.minHeight = "";
        }
        if (first.style.maxHeight === "100%") {
            first.style.maxHeight = "";
        }
        return true;
    }
    first.style.maxHeight = "100%";
    if (typeof getComputedStyle === "function") {
        const min = getComputedStyle(first).minHeight;
        if (min !== "0px" && min !== "auto") {
            first.style.minHeight = "100%";
        }
    }
    return true;
}

/**
 * Step 213 (Final design tab bar): Leaderboard / Shop /
 * raised PLAY / Clubs / Profile. PLAY is one tap from
 * every tab and from every sub-page (show("none") marks
 * no tab current but keeps the bar). The drawer (NavDrawer)
 * still carries the long tail via the home menu button.
 */
export const PAGE_NAV_ITEMS = Object.freeze([
    Object.freeze({ id: "leaderboard", label: "Ranks" }),
    Object.freeze({ id: "shop", label: "Shop" }),
    Object.freeze({ id: "play", label: "PLAY" }),
    Object.freeze({ id: "clubs", label: "Clubs" }),
    Object.freeze({ id: "profile", label: "Profile" })
]);

function ensureStyle(doc) {

    if (!doc.head || doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    // The look itself comes from dock.js, the same for all three
    // copies of this bar. The rules above it set up the grid, the
    // focus ring and the way the bar comes and goes.
    style.textContent = CSS + DOCK_STYLE_CSS;

    doc.head.appendChild(style);

}

export default class PageNav {

    /**
     * @param {object} options
     * @param {(id: string) => void} options.onNavigate
     * @param {Record<string, string>} [options.icons] - id -> the lobby's own SVG string
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            onNavigate = null,
            onMore = null,
            icons = {},
            document: doc = (typeof document !== "undefined" ? document : null)
        } = options;

        this.onNavigate = onNavigate;
        this.onMore = onMore;
        this.doc = doc;
        this.current = null;
        this.visible = false;
        this.items = {};
        this.element = null;

        if (!doc) {
            return;
        }

        ensureStyle(doc);

        this.element = doc.createElement("nav");
        this.element.className = "p3d-pagenav";
        this.element.setAttribute?.("aria-label", "Main menu");

        // Step455F: the sliding current-tab pill. Decorative;
        // aria-current on the item remains the truth.
        this.indicator = doc.createElement("span");
        this.indicator.className = "p3d-pagenav__indicator";
        this.indicator.setAttribute?.("aria-hidden", "true");
        this.element.appendChild(this.indicator);
        this._exitTimer = null;
        // Step456C: re-glue the pill after rotate/resize/
        // font-fit; selection-time measurement went stale
        // (portrait-width pill on the landscape dock).
        this._stopIndicatorWatch = watchIndicator(
            this.indicator, () => {
                const button = this.current &&
                    this.current !== "play"
                    ? this.items[this.current] : null;
                if (!button || !this.visible ||
                        typeof button.offsetLeft !==
                            "number" ||
                        !button.offsetWidth) {
                    return null;
                }
                return { x: button.offsetLeft,
                    width: button.offsetWidth };
            });

        for (const item of PAGE_NAV_ITEMS) {

            const button = doc.createElement("button");

            button.type = "button";
            button.className = "p3d-pagenav__item" +
                (item.id === "play"
                    ? " p3d-pagenav__item--play" : "");

            const slot = PAGE_NAV_ICON_SLOTS[item.id];
            const slotSrc = slot ? slotUrl(slot) : null;
            if (item.id === "profile") {
                // the player's own picture (see dock.js)
                button.appendChild(dockFace(doc, "p3d-pagenav__icon"));
            } else if (slotSrc) {
                const icon = doc.createElement("span");
                icon.className = "p3d-pagenav__icon";
                icon.setAttribute?.("aria-hidden", "true");
                const img = doc.createElement("img");
                img.src = slotSrc;
                img.alt = "";
                img.setAttribute?.("loading", "lazy");
                img.setAttribute?.("decoding", "async");
                img.setAttribute?.("data-brand-slot", slot);
                guardBrandImage(img, slot, doc);
                icon.appendChild(img);
                button.appendChild(icon);
            } else if (icons[item.id]) {
                const icon = doc.createElement("span");
                icon.className = "p3d-pagenav__icon";
                icon.setAttribute?.("aria-hidden", "true");
                // the lobby's own constant drawing, never anything typed
                icon.innerHTML = icons[item.id];
                button.appendChild(icon);
            }

            const label = doc.createElement("span");

            label.className = "p3d-pagenav__label";
            label.textContent = item.label;

            button.appendChild(label);

            button.addEventListener("click", () => {
                if (item.id === "more") {
                    if (typeof this.onMore === "function") {
                        this.onMore();
                    }
                    return;
                }
                if ((item.id === "play" ||
                        item.id !== this.current) &&
                    typeof this.onNavigate === "function") {
                    this.onNavigate(item.id);
                }
            });

            this.items[item.id] = button;
            this.element.appendChild(button);

        }

    }

    /**
     * Shows the menu with one entry marked as the page being viewed,
     * or hides it (null).
     *
     * @param {string|null} currentId
     */
    show(currentId) {

        const wasVisible = this.visible;
        this.current = typeof currentId === "string" ? currentId : null;
        this.visible = this.current !== null;

        if (!this.element) {
            return;
        }

        if (this._exitTimer) {
            clearTimeout(this._exitTimer);
            this._exitTimer = null;
        }

        if (!this.visible && wasVisible &&
                canAnimate(this.element)) {
            // Sink out, then hide: the dock leaves the way
            // it arrived instead of vanishing mid-page-move.
            this.element.className =
                "p3d-pagenav p3d-pagenav--show p3d-pagenav--exit";
            this._exitTimer = setTimeout(() => {
                this._exitTimer = null;
                if (!this.visible) {
                    this.element.className = "p3d-pagenav";
                }
            }, MOTION.sheetOutMs + 30);
            if (this._exitTimer &&
                    typeof this._exitTimer.unref ===
                        "function") {
                this._exitTimer.unref();
            }
        } else {
            this.element.className = "p3d-pagenav" +
                (this.visible ? " p3d-pagenav--show" : "") +
                (this.visible && !wasVisible &&
                    canAnimate(this.element)
                    ? " p3d-pagenav--enter" : "");
        }

        for (const [id, button] of Object.entries(this.items)) {

            const on = id === this.current;

            button.className = "p3d-pagenav__item" +
                (id === "play"
                    ? " p3d-pagenav__item--play" : "") +
                (on ? " p3d-pagenav__item--current" : "");

            if (on) {
                button.setAttribute?.("aria-current", "page");
            } else {
                button.removeAttribute?.("aria-current");
            }

        }

        this._slideIndicator(wasVisible);

    }

    /**
     * Move the pill under the current tab (Step455F).
     * Measured after the class flip; first appearance is
     * instant (no slide in from the corner), tab-to-tab
     * slides. PLAY and "none" hide it: PLAY is its own
     * lime block, a sub-page has no current tab.
     */
    _slideIndicator(animate) {
        const indicator = this.indicator;
        if (!indicator || !indicator.style) return;
        const button = this.current && this.current !== "play"
            ? this.items[this.current] : null;
        if (!button || !this.visible ||
                typeof button.offsetLeft !== "number" ||
                !button.offsetWidth) {
            slideIndicator(indicator, null, false);
            return;
        }
        const place = () => slideIndicator(indicator, {
            x: button.offsetLeft, width: button.offsetWidth
        }, animate);
        // offsetLeft is only true once the bar is laid out
        // (it was display:none a frame ago on first show).
        if (typeof requestAnimationFrame === "function" &&
                canAnimate(indicator)) {
            requestAnimationFrame(place);
        } else {
            place();
        }
    }

}

// ============================================================
// CENTRAL NAVIGATION (Step446E, Sir 27 Dec 21:22)
// ============================================================
//
// 18. Logo click anywhere -> Home. Every page paints its own
//     brand (plain spans in protoPage/ms/mp topbars, buttons
//     on Home and the CurrencyHud that used to open the menu,
//     hand-built headers on Challenges/Bracket/Settings/
//     FairPlay/NewChallenge). One delegated handler in the
//     shell covers every instance, present and future, so no
//     page file needs its own logo wiring.
// 19. Generic PLAY from inside any page/option -> Home only;
//     PLAY again while on clean Home -> play options open.
//     playNavDecision() is the single rule; main3d, the dock,
//     the drawer and the harness all ask it.
// 20. Every view's exit inventory below. The one page with
//     no back and no logo of its own (Affiliate: dock + HUD
//     only) gets the explicit central Home chip.
//
// Preserved semantics: LOGIN logo stays (no Home before
// sign-in, persistent login untouched), MATCH/SEARCHING
// logos are inert (board EXIT / search Cancel own leaving,
// a locked stake is never abandoned by a logo tap), modal
// close/back buttons are untouched (only logo targets are
// intercepted). The handler is click-only and never touches
// touchstart/touchend, so the first-tap fullscreen gesture
// (window capture, fullscreenApp.js) still fires first.

/** Every logo/brand instance a player can see and tap. */
export const LOGO_SELECTORS = Object.freeze([
    ".fh-brand",              // Home header (was: menu)
    ".p3d-home-brand",        // legacy lobby header
    ".pbrand",                // protoPage topbar + chat full
    ".ms-brand", ".mp-brand", // missing-screens topbars
    ".p3d-chal__brand",       // Challenges header
    ".p3d-tdet__brand",       // bracket header
    ".p3d-chud__brand",       // CurrencyHud (was: menu)
    ".p3d-fair__brand",       // FairPlay header
    ".p3d-settings__brand",   // Settings header
    ".p3d-nc-brand",          // NewChallenge popup topbar
    ".p3d-login__wordmark",   // sign-in (inert, see below)
    "[data-brand-logo]"       // admin-uploaded logo image
]);
export const LOGO_SELECTOR = LOGO_SELECTORS.join(",");

/** Views where a logo tap must NOT navigate Home. */
export const LOGO_INERT_VIEWS = Object.freeze([
    "LOGIN",     // no Home before sign-in
    "MATCH",     // board EXIT owns leaving a live match
    "SEARCHING"  // Cancel owns leaving a locked stake
]);

/** "home" | "inert" for a logo tap on the given view. */
export function logoNavDecision(view) {
    return LOGO_INERT_VIEWS.includes(view) ? "inert" : "home";
}

/**
 * Generic PLAY rule (Sir 21:22): inside any page, or with a
 * popup/option open over Home, the first PLAY lands on clean
 * Home only; PLAY on clean Home opens the play options.
 * Returns "home" | "options".
 */
export function playNavDecision(view, popupOpen = false) {
    if (view !== "LOBBY" || popupOpen) return "home";
    return "options";
}

/**
 * Per-view exit inventory (item 20 audit, Step446E).
 * back: own visible back/exit control (hidden = in the page
 * but display:none live because the dock replaces it).
 * dock: PageNav tab bar shown (PLAY = Home-first exit).
 * logo: brand instance present (central handler -> Home).
 * chip: central Home chip shown (no back/logo of its own).
 */
export const PAGE_EXIT_INVENTORY = Object.freeze({
    LOGIN:           { back: "register/forgot only", dock: false, logo: "wordmark (inert)", chip: false },
    LOBBY:           { back: "is Home", dock: "home dock", logo: true, chip: false },
    SEARCHING:       { back: "Cancel", dock: false, logo: "inert", chip: false },
    MATCH:           { back: "EXIT", dock: false, logo: "inert", chip: false },
    RESULT:          { back: "HOME button", dock: false, logo: false, chip: false },
    PROFILE:         { back: "hidden (dock)", dock: true, logo: true, chip: false },
    LEADERBOARD:     { back: "hidden (dock)", dock: true, logo: true, chip: false },
    WALLET:          { back: true, dock: false, logo: true, chip: false },
    TOURNAMENT:      { back: true, dock: false, logo: true, chip: false },
    TOURNAMENT_DETAIL:{ back: true, dock: false, logo: true, chip: false },
    FRIENDS:         { back: "hidden (dock)", dock: true, logo: true, chip: false },
    CHALLENGES:      { back: "hidden (dock)", dock: true, logo: true, chip: false },
    SEASONS:         { back: "hidden (dock)", dock: true, logo: true, chip: false },
    CLUBS:           { back: "hidden (dock)", dock: true, logo: true, chip: false },
    REPLAYS:         { back: true, dock: false, logo: true, chip: false },
    COACH:           { back: "hidden (dock)", dock: true, logo: true, chip: false },
    NOTIFICATIONS:   { back: true, dock: false, logo: true, chip: false },
    AFFILIATE:       { back: false, dock: true, logo: "HUD only", chip: true },
    SETTINGS:        { back: true, dock: true, logo: true, chip: false },
    SHOP:            { back: true, dock: true, logo: true, chip: false }, // Step459B dock stays on Shop
    VENUES:          { back: true, dock: false, logo: true, chip: false },
    ADMIN_REPORTS:   { back: true, dock: true, logo: true, chip: false },
    YOUR_GAME:       { back: true, dock: false, logo: true, chip: false },
    MATCH_HISTORY:   { back: true, dock: false, logo: true, chip: false },
    REPORT_PROBLEM:  { back: true, dock: false, logo: true, chip: false },
    HELP:            { back: true, dock: false, logo: true, chip: false },
    ADD_TO_HOME:     { back: true, dock: false, logo: true, chip: false },
    LOSS_CARE:       { back: true, dock: false, logo: true, chip: false },
    STREAK_GOALS:    { back: true, dock: true, logo: true, chip: false },
    PRIVATE_LOUNGE:  { back: true, dock: false, logo: true, chip: false },
    BUY_AVATAR:      { back: true, dock: false, logo: true, chip: false },
    DAILY_SPIN:      { back: true, dock: true, logo: true, chip: false },
    FIRST_GAME:      { back: "back/skip", dock: false, logo: true, chip: false },
    INCOMING_CHALLENGE:{ back: "back/decline", dock: false, logo: true, chip: false },
    CHALLENGE_SENT:  { back: "back/cancel", dock: false, logo: true, chip: false },
    PRACTICE:        { back: true, dock: true, logo: true, chip: false },
    ACCOUNT:         { back: true, dock: false, logo: true, chip: false },
    SUPPORT:         { back: true, dock: false, logo: true, chip: false },
    BLOCKED:         { back: true, dock: false, logo: true, chip: false },
    TERMS_PRIVACY:   { back: true, dock: false, logo: true, chip: false },
    FOUNDING_TABLE:  { back: true, dock: true, logo: "HUD only", chip: false },
    PLAYER_PASSPORT: { back: true, dock: true, logo: "HUD only", chip: false }
});

/** True when the central Home chip should show on a view. */
export function needsHomeChip(view) {
    const row = PAGE_EXIT_INVENTORY[view];
    return Boolean(row && row.chip);
}

/**
 * The explicit Home chip for pages with no back/logo of
 * their own. show(view) toggles it per the inventory.
 */
export function createHomeChip(doc, onHome) {
    ensureStyle(doc);
    const element = doc.createElement("button");
    element.type = "button";
    element.className = "p3d-homechip";
    element.setAttribute?.("aria-label", "Back to Home");
    element.setAttribute?.("data-action", "home-chip");
    element.innerHTML =
        '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" ' +
        'stroke="currentColor" stroke-width="2.6" ' +
        'stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M14.5 5.5 8 12l6.5 6.5"/></svg><span>Home</span>';
    element.style.display = "none";
    element.addEventListener("click", () => {
        if (typeof onHome === "function") onHome();
    });
    return {
        element,
        show(view) {
            element.style.display =
                needsHomeChip(view) ? "" : "none";
            return element.style.display !== "none";
        }
    };
}

/**
 * Make plain-span logos real, labelled Home doors (role,
 * tabindex, aria) without touching page files. Native
 * buttons keep button semantics; only their label is
 * corrected from "menu" to "home". Idempotent; safe to call
 * on every view change and after lazy pages render.
 * Returns how many logo targets were enhanced.
 */
export function enhanceLogoTargets(doc, view) {
    if (!doc || typeof doc.querySelectorAll !== "function") {
        return 0;
    }
    if (logoNavDecision(view) === "inert") return 0;
    let count = 0;
    for (const el of doc.querySelectorAll(LOGO_SELECTOR)) {
        if (!el || el.dataset?.logoHome === "1") {
            if (el) count += 1;
            continue;
        }
        // Decorative backdrops/share cards are not doors.
        const cls = String(el.className || "");
        if (cls.includes("behind") ||
                cls.includes("sharecard")) continue;
        if (el.dataset) el.dataset.logoHome = "1";
        el.classList?.add?.("p3d-logo-home");
        el.removeAttribute?.("aria-hidden");
        const tag = String(el.tagName || "").toUpperCase();
        if (tag !== "BUTTON" && tag !== "A") {
            el.setAttribute?.("role", "button");
            el.setAttribute?.("tabindex", "0");
        }
        el.setAttribute?.("aria-label", "8BallX home");
        count += 1;
    }
    return count;
}

/**
 * Install the one delegated logo handler. Capture phase so
 * a brand button's own menu handler never also fires;
 * window-level first-tap fullscreen capture still runs
 * before this (window before document), so logo/Play taps
 * remain the fullscreen gesture. Keyboard: Enter/Space on
 * an enhanced span logo. Returns a dispose function.
 */
export function installCentralNavigation(doc, hooks = {}) {
    if (!doc || typeof doc.addEventListener !== "function") {
        return () => {};
    }
    const { getView, goHome } = hooks;
    const onClick = (event) => {
        const target = event && event.target;
        if (!target || typeof target.closest !== "function") {
            return;
        }
        let logo = null;
        try { logo = target.closest(LOGO_SELECTOR); }
        catch { return; }
        if (!logo) return;
        const cls = String(logo.className || "");
        if (cls.includes("behind") ||
                cls.includes("sharecard")) return;
        const view = typeof getView === "function"
            ? getView() : null;
        if (logoNavDecision(view) !== "home") return;
        event.preventDefault?.();
        event.stopPropagation?.();
        if (typeof goHome === "function") goHome();
    };
    const onKey = (event) => {
        if (!event || (event.key !== "Enter" &&
                event.key !== " ")) return;
        const target = event.target;
        if (!target || target.dataset?.logoHome !== "1") return;
        const tag = String(target.tagName || "").toUpperCase();
        if (tag === "BUTTON" || tag === "A") return;
        const view = typeof getView === "function"
            ? getView() : null;
        if (logoNavDecision(view) !== "home") return;
        event.preventDefault?.();
        if (typeof goHome === "function") goHome();
    };
    doc.addEventListener("click", onClick, true);
    doc.addEventListener("keydown", onKey, true);
    return () => {
        doc.removeEventListener?.("click", onClick, true);
        doc.removeEventListener?.("keydown", onKey, true);
    };
}
