// ============================================================
// CURRENCY HUD (Wave 24-B, 2026-12-17)
// ============================================================
//
// Miniclip's top bar, on every screen that is not the table:
// avatar + level (tap = profile), USDT and Coins chips (tap =
// wallet / shop), mail with its unread badge (notifications
// are a badge now, not a nav page), and the gear (settings).
// The lobby carries the same furniture in its own header, so
// main3d hides this bar there and on LOGIN/MATCH; every other
// screen gets it.
//
// Display only. Figures are whatever the server last reported
// (fed by main3d); unknown renders as "—", never a guessed 0.
// Taps only ask to navigate, by id.

import { formatUsdt } from "../../shared/money.js";
import { ensureProtoTheme, watchProtoFit } from "./protoTheme.js";
import {
    ensureProtoExtraCss, protoEl, protoIcon, protoGlyph
} from "./HomeView.js";
import { glossyIconEl, settingsGearEl }
    from "./glossyIcons.js";

const STYLE_ID = "pool3d-currency-hud-style"; // MUST differ from GameplayHUD: same id meant whichever mounted first suppressed the other stylesheet (live B4 blank HUD, 18 Dec)

const CSS = `
/* Step 317 (2026-12-22): dead gap/padding/background/
   border-bottom pruned from this rule and dead right/top
   from .p3d-chud__badge below - the Step 214 restyle rules
   later in this sheet redeclare each for the identical
   selector unconditionally. */
.p3d-chud { position: fixed; top: 0; left: 0; right: 0; z-index: 45;
    display: none; align-items: center; }
.p3d-chud--show { display: flex; }
.p3d-chud__spacer { flex: 1 1 auto; }
.p3d-chud__badge { position: absolute; }
.p3d-chud__badge--hidden { display: none; }
.p3d-chud .ib { position: relative; }
@media (max-width: 520px) { .p3d-chud__level { display: none; } }
/* Step 214 Final header geometry (spec step214-home-spec):
   gold wallet pill radius 22 border #5A4C16 bg #1A1608,
   circled plus, 44px icon buttons radius 12 border
   #283528, gold unread dot. Coins pill stays hidden. */
.p3d-chud { gap: 1em; padding: calc(1.4em + env(safe-area-inset-top))
    max(1.6em, env(safe-area-inset-right)) 1em
    max(1.6em, env(safe-area-inset-left));
    background: linear-gradient(180deg, rgba(7,10,7,.97),
        rgba(7,10,7,.88));
    border-bottom: 0; }
.p3d-chud .pill { --k: #5A4C16; --f: #1A1608;
    clip-path: none; border: 1px solid #5A4C16;
    background: #1A1608; border-radius: 2.2em;
    min-height: 4.4em; height: auto; padding: 0 .4em 0 1.4em; }
.p3d-chud .pill::before { display: none; }
.p3d-chud .pill .pls { width: 3em; height: 3em;
    border-radius: 50%; border: 1.5px solid #8A7428;
    background: none; color: #F7D250; clip-path: none; }
.p3d-chud .pill .pls:hover { background: none; color: #F7D250; }
.p3d-chud .ib { --k: #283528; --f: transparent;
    clip-path: none; border: 1px solid #283528;
    background: transparent; border-radius: 1.2em;
    width: 4.4em; height: 4.4em; }
.p3d-chud .ib::before { display: none; }
.p3d-chud__badge { right: .9em; top: .8em; min-width: .9em;
/* Step355A round2b: portrait HUD = design top bar
   (brand + gold balance pill + bell, 390x71). Identity/
   settings overflowed the 390 frame (avatar off-screen);
   Profile is in the tab bar, settings stays in landscape. */
.p3d-chud__brand{display:none}
@media (max-width:620px){
 .p3d-chud{padding:14px 16px 11px;gap:10px;min-height:71px;
  box-sizing:border-box}
 .p3d-chud__brand{display:flex;font:italic 800 24px/1.2 var(--fc);
  color:var(--tx)}
 .p3d-chud__brand-x{color:#c6ff5a}
 .p3d-chud__identity{display:none}
 .p3d-chud .pill{min-height:46px;height:46px;padding:0 8px 0 15px;
  border-radius:22px}
 .p3d-chud .pill .lb,.p3d-chud .pill .i{display:none}
 .p3d-chud__amount{font-size:15px!important}
 .p3d-chud .ib{width:46px;height:46px;border-radius:12px}
}
@media (orientation:landscape) and (max-height:560px){
 .p3d-chud{padding:4px 14px;min-height:54px;box-sizing:border-box}
 .p3d-chud__brand{display:flex;font:italic 800 23px/1.2 var(--fc);
  color:var(--tx)}
 .p3d-chud__brand-x{color:#c6ff5a}
 .p3d-chud__identity{display:none}
 .p3d-chud .pill{min-height:44px;height:44px;padding:0 8px 0 15px}
 .p3d-chud .pill .lb,.p3d-chud .pill .i{display:none}
 .p3d-chud__amount{font-size:15px!important}
 .p3d-chud .ib{width:44px;height:44px}
}

    width: .9em; height: .9em; padding: 0; border-radius: 50%;
    background: #F7D250; color: transparent; overflow: hidden;
    box-shadow: none; font-size: 1em; line-height: .9em; }
/* Step355A round2c: HUD compact top bar wins cascade. */
@media (max-width:620px),(orientation:landscape) and (max-height:560px),(min-width:1000px){
 .p3d-chud{padding:14px 16px 11px;gap:10px;min-height:71px;box-sizing:border-box}
 .p3d-chud__brand{display:flex;font:italic 800 24px/1.2 var(--fc);color:var(--tx)}
 .p3d-chud__brand-x{color:#c6ff5a}
 .p3d-chud__identity{display:none}
 .p3d-chud .pill{min-height:46px;height:46px;padding:0 8px 0 15px;border-radius:22px}
 .p3d-chud .pill .lb,.p3d-chud .pill .i{display:none}
 .p3d-chud__amount{font-size:15px!important;white-space:nowrap}
 .p3d-chud .ib{width:46px;height:46px;border-radius:12px}
}
/* Step427B I1: gear stays visible in portrait (Sir
   issue 12) - the :last-child hide rules are gone. */
/* Step397: glossy icons must not be hidden/shrunk by the
   compact rules above (.pill .px-ic display:none, .ib svg
   22px) - wallet was invisible portrait, bell/gear tiny. */
.px.p3d-chud .pill .px-ic.p3d-glossy-icon{display:inline-flex!important;
 width:30px!important;height:30px!important;flex:none}
.px.p3d-chud .ib .p3d-glossy-icon{width:34px!important;height:34px!important;
 flex:none}
.px.p3d-chud .ib .p3d-glossy-icon svg{width:100%;height:100%}
@media (min-width:1000px){
 .px.p3d-chud .pill .px-ic.p3d-glossy-icon{width:34px!important;height:34px!important}
 .px.p3d-chud .ib .p3d-glossy-icon{width:36px!important;height:36px!important}
}
@media (orientation:landscape) and (max-height:560px){
 .p3d-chud{padding:4px 14px;min-height:54px}
 .p3d-chud .pill{min-height:44px;height:44px}
 .p3d-chud .ib{width:44px;height:44px}
}

/* Step357 pixel round3: identity/settings really hidden in
   portrait (proto .px .prof out-specified the old rule, so
   avatar+empty square overflowed 390 and pushed bell off);
   pill/bell at design slots, balance two decimals. */
@media (max-width:620px){
 .px.p3d-chud .p3d-chud__identity{display:none!important}
 .px.p3d-chud .pill{margin-left:auto}
 .px.p3d-chud .ib{flex:none;color:#eef1e8}
 .px.p3d-chud .pill>svg,.px.p3d-chud .pill .i,.px.p3d-chud .pill .px-ic{display:none!important}
 .px.p3d-chud .ib{color:#eef1e8!important}
 .px.p3d-chud .ib svg{width:22px;height:22px}
}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-chud .p3d-chud__identity{display:none!important}
 .px.p3d-chud .pill{margin-left:auto}
}
/* Step427B I1/I3: portrait subpages keep the gear
   (brand + pill + bell + gear fit 390px by shrinking
   brand/pill/gaps, never by hiding the gear); gear is
   the shared white outline gear, not the glossy tile. */
.px.p3d-chud .p3d-chud__settings{color:#eef1e8}
.px.p3d-chud .p3d-settings-gear>svg{width:100%;
 height:100%;display:block}
@media (max-width:620px){
 .px.p3d-chud{gap:7px;padding:12px 12px 10px}
 .px.p3d-chud .p3d-chud__brand{font-size:20px;flex:none}
 .px.p3d-chud .pill{min-height:44px;height:44px;
  padding:0 6px 0 11px;min-width:0}
 .px.p3d-chud .p3d-chud__amount{font-size:13.5px!important}
 .px.p3d-chud .ib{width:44px;height:44px;flex:none}
}
/* Step446A (Sir 21:21 items 2-4): deposit + is a real
   button with a centred SVG. Before, the plus was a
   span.px-ic inside the wallet button - portrait rules
   (.pill .px-ic{display:none}) hid the glyph entirely
   (empty circle, 0x0) and tapping it only opened wallet. */
.px.p3d-chud .p3d-chud__wallet-wrap{display:flex;align-items:center;
 gap:.6em}
.px.p3d-chud .p3d-chud__bal-main{display:flex;align-items:center;
 gap:.6em;padding:0;background:none;color:inherit;cursor:pointer;
 min-height:44px}
.px.p3d-chud .p3d-chud__deposit{display:grid;place-items:center;
 flex:none;padding:0;cursor:pointer;color:#F7D250;
 transition:transform .15s ease,background .15s ease}
.px.p3d-chud .p3d-chud__deposit svg{display:block}
.px.p3d-chud .p3d-chud__deposit:active,
.px.p3d-chud .ib:active{transform:scale(.93)}
.px.p3d-chud .ib{transition:transform .15s ease}
.px.p3d-chud .p3d-chud__badge{pointer-events:none}
@media (prefers-reduced-motion:reduce){
 .px.p3d-chud .p3d-chud__deposit,.px.p3d-chud .ib{
  transition:none!important}}
/* Step457F cycle25 batch F (Sir wide screenshots 28 Dec
   19:56): the unread badge rendered as a giant green
   circle over the wallet pill and its + button. Root
   cause: the old badge rule had media queries nested
   inside its declaration block, so its size/colour
   declarations after them were dropped and the proto
   .bdg em sizing (scaled by the wide proto fit) won,
   positioned .9em/.8em in from the bell corner. The
   badge is now fixed px, pinned to the bell's own
   top-right corner, inside the 10px gap to the gear -
   it cannot reach the wallet or the +. The deposit +
   circle likewise gets a fixed px size (em scaling
   blew it past the 46px pill on wide), and the wide
   identity chip the compact rule meant to hide really
   hides (proto .prof out-specified the old rule). */
.px.p3d-chud .ib{position:relative;overflow:visible}
.px.p3d-chud .p3d-chud__badge{position:absolute;z-index:3;
 top:-7px;right:-7px;min-width:20px;height:20px;
 padding:0 5px;border-radius:999px;background:#C6FF5A;
 color:#0B0F05;font:800 11.5px/20px "Barlow",sans-serif;
 text-align:center;box-shadow:0 0 0 2px #070A07;
 pointer-events:none}
.px.p3d-chud .p3d-chud__deposit{width:34px;height:34px;
 min-width:34px;min-height:34px;border-radius:50%}
@media (min-width:1000px){
 .px.p3d-chud .p3d-chud__identity{display:none!important}
}
`;

function ensureStyle(doc) {
    if (!doc.head || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

/** Badge text for a count; "" hides. Pure. */
export function hudBadgeText(count) {
    const n = Number.isInteger(count) && count > 0 ? count : 0;
    return n === 0 ? "" : (n > 99 ? "99+" : String(n));
}

export default class CurrencyHud {

    /**
     * @param {object} options
     * @param {(id: string) => void} options.onNavigate
     * @param {Record<string,string>} [options.icons] - mail/settings svgs
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            onNavigate = null,
            onDeposit = null,
            icons = {},
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        this.onNavigate = onNavigate;
        this.onDeposit = onDeposit;
        this.moneyRails = null;
        this.doc = doc;
        this.visible = false;
        this.element = null;
        if (!doc) return;
        ensureProtoTheme();
        ensureProtoExtraCss(doc);
        ensureStyle(doc);
        const el = (t, c, kids, opts) =>
            protoEl(doc, t, c, kids, opts);
        const go = (id) => () => {
            if (typeof this.onNavigate === "function") {
                this.onNavigate(id);
            }
        };
        // Wave 26: prototype top-bar pills on sub-pages.
        this.element = el("div", "px hud p3d-chud");
        this.element.setAttribute?.(
            "aria-label", "Balance and mail");

        this.avatarEl = el("span", "px-av", "8");
        this.levelEl = el("span", "h lm p3d-chud__level", "",
            { style: { "--z": "1.25em" } });
        this.identityButton = el("button", "prof p3d-chud__identity", [
            el("span", "avx", [
                el("span", "cut avw", [this.avatarEl],
                    { style: { "--s": "4.4em" } })
            ]),
            this.levelEl
        ], {
            type: "button", ariaLabel: "Your profile",
            on: { click: go("profile") }
        });

        const pill = (icon, label, amountClass, goId,
            aria, glossy = null) => {
            const amount = el("span",
                `h ${amountClass} p3d-chud__amount`,
                label === "USDT" ? "— USDT" : "— Coins",
                { style: { "--z": "1.9em" } });
            const button = el("button",
                "pill cut p3d-chud__chip", [
                    glossy
                        ? glossyIconEl(doc, glossy, 2.8)
                        : protoIcon(doc, icons, icon, 2.8),
                    el("span", "c f1", [
                        el("span", "lb", label), amount
                    ], { style: { "--g": ".3em" } }),
                    el("span", "pls p3d-chud__plus",
                        [protoGlyph(doc, "plus", 16, 2.6)])
                ], {
                    type: "button", ariaLabel: aria,
                    on: { click: go(goId) }
                });
            return { button, amount };
        };
        const usdt = pill("coin", "USDT", "go", "wallet",
            "USDT balance, open wallet", "wallet");
        // Step446A: split the USDT pill into balance button
        // + deposit (+) button inside the same pill shell.
        // Balance keeps the wallet route; + opens deposit
        // (onDeposit sheet when wired, else the wallet page
        // with its honest Deposit SOON surface, money OFF).
        const wrap = el("div",
            "pill cut p3d-chud__chip p3d-chud__wallet-wrap " +
            "p3d-chud__chip--usdt");
        const balMain = el("button", "p3d-chud__bal-main", [
            glossyIconEl(doc, "wallet", 2.8),
            el("span", "c f1", [
                el("span", "lb", "USDT"), usdt.amount
            ], { style: { "--g": ".3em" } })
        ], {
            type: "button",
            ariaLabel: "USDT balance, open wallet",
            on: { click: go("wallet") }
        });
        const deposit = el("button",
            "pls p3d-chud__plus p3d-chud__deposit", [], {
                type: "button",
                ariaLabel: "Deposit, coming soon",
                on: { click: () => {
                    if (typeof this.onDeposit ===
                            "function") {
                        this.onDeposit();
                    } else if (typeof this.onNavigate ===
                            "function") {
                        this.onNavigate("wallet");
                    }
                } }
            });
        try {
            deposit.innerHTML =
                '<svg width="16" height="16" ' +
                'viewBox="0 0 24 24" fill="none" ' +
                'stroke="currentColor" stroke-width="2.6" ' +
                'stroke-linecap="round" aria-hidden="true">' +
                '<path d="M12 5v14M5 12h14"/></svg>';
        } catch { /* fake DOMs */ }
        if (deposit.dataset) deposit.dataset.soon = "true";
        wrap.append(balMain, deposit);
        this.usdtWrap = wrap;
        this.depositButton = deposit;
        this.usdtButton = balMain;
        this.usdtEl = usdt.amount;
        const coins = pill("chip", "Coins", "", "shop",
            "Coins balance, open shop");
        this.coinsButton = coins.button;
        this.coinsButton.className += " p3d-chud__chip--coins";
        this.coinsEl = coins.amount;
        // Step 213: coins hidden everywhere (ledger dormant).
        this.coinsButton.style.display = "none";
        this.coinsButton.setAttribute?.("aria-hidden", "true");
        this.coinsButton.tabIndex = -1;

        this.badgeEl = el("span",
            "bdg p3d-chud__badge p3d-chud__badge--hidden", "");
        this.mailButton = el("button",
            "ib cut p3d-chud__icon-btn", [
                glossyIconEl(doc, "bell", 3.2),
                this.badgeEl
            ], {
                type: "button",
                ariaLabel: "Mail and notifications",
                on: { click: go("notifications") }
            });
        this.settingsButton = el("button",
            "ib cut p3d-chud__icon-btn p3d-chud__settings",
            [settingsGearEl(doc, 22)], {
                type: "button", ariaLabel: "Settings",
                on: { click: go("settings") }
            });

        const brand = el("button", "p3d-chud__brand", [
            el("span", null, "8BALL"),
            el("span", "p3d-chud__brand-x", "X")]);
        brand.type = "button";
        brand.setAttribute?.("aria-label", "Open menu");
        brand.addEventListener?.("click", go("menu"));
        this.element.append(brand, this.identityButton,
            el("span", "f1 sp p3d-chud__spacer"),
            this.usdtWrap, this.coinsButton,
            this.mailButton, this.settingsButton);
        if (typeof window !== "undefined") {
            watchProtoFit(this.element);
        }
    }

    show(visible) {
        this.visible = visible === true;
        if (this.element) {
            this.element.className = "px hud p3d-chud" +
                (this.visible ? " p3d-chud--show" : "");
        }
    }

    /** Money rails feed: deposit wording fail-closed SOON
     *  until depositsEnabled is proven true. Never enables. */
    setMoneyRails(rails) {
        this.moneyRails = rails && typeof rails === "object"
            ? { depositsEnabled:
                    rails.depositsEnabled === true,
                payoutsEnabled:
                    rails.payoutsEnabled === true }
            : null;
        const open = Boolean(this.moneyRails) &&
            this.moneyRails.depositsEnabled === true;
        this.depositButton?.setAttribute?.("aria-label",
            open ? "Deposit" : "Deposit, coming soon");
        if (this.depositButton?.dataset) {
            this.depositButton.dataset.soon =
                open ? "false" : "true";
        }
    }

    /** Server-reported USDT balance in smallest units, or null. */
    setUsdtUnits(units) {
        if (!this.usdtEl) return;
        this.usdtEl.textContent = Number.isSafeInteger(units)
            ? formatUsdt(units, { group: true, fixed2: true })
            : "— USDT";
    }

    setCoins(coins) {
        if (!this.coinsEl) return;
        this.coinsEl.textContent =
            Number.isSafeInteger(coins) && coins >= 0
                ? `${coins.toLocaleString("en-US")} Coins`
                : "— Coins";
    }

    setIdentity({ username = null, level = null } = {}) {
        if (this.avatarEl && typeof username === "string" &&
            username.trim()) {
            this.avatarEl.textContent =
                username.trim().slice(0, 1).toUpperCase();
        }
        if (this.levelEl) {
            this.levelEl.textContent =
                Number.isInteger(level) && level > 0
                    ? `Lv.${level}` : "";
        }
    }

    setNotificationUnread(count) {
        if (!this.badgeEl) return;
        const text = hudBadgeText(count);
        this.badgeEl.textContent = text;
        this.badgeEl.className = "bdg p3d-chud__badge" +
            (text ? "" : " p3d-chud__badge--hidden");
        this.mailButton?.setAttribute?.("aria-label", text
            ? `Mail and notifications, ${count} unread`
            : "Mail and notifications");
    }
}
