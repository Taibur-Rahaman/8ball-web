// ============================================================
// FAIR PLAY - how matches are judged and paid, in plain words
// ============================================================
//
// A page of statements about what the SERVER does, opened from the
// lobby's rules line (2026-12-08). Players of other pool games
// complain most about cheating, hidden fees and matchmaking they
// cannot see into; this platform already answers all three in
// code, and until now said so nowhere.
//
// ---- EVERY LINE HERE IS A CLAIM ABOUT REAL CODE ----
// Nothing on this page is a promise or a slogan. Each section
// names the file that makes it true, and FairPlayViewTest reads
// those files and fails if the fact moved:
//
//   server plays every shot      server/game/ServerPoolSimulation.js,
//                                pool:shot in server/server.js
//   entry locked, server pays    server/wallet/EscrowService.js,
//                                server/services/MatchSettlementService.js
//   the fee                      the configured fee (migration 056,
//                                fetched as display fee; default
//                                PLATFORM_FEE_BPS, StakeConfig.js)
//   who you are matched with     MatchmakingService.join1v1:
//                                ORDER BY m.created_at ASC, no rating
//   who may sit opposite         server/bots/houseBots.js: how long
//                                a match waits for a player
//   30 seconds, 3 timeouts       server/net/ShotClock.js
//   120 seconds to come back     server/net/PlayerDisconnectGrace.js
//   both leave -> refund         server/services/MatchVoidService.js
//   cues are looks               server/config/cueSkins.js
//
// A number that appears in the text is passed in by the caller
// from those constants' client mirrors, or read from StakeConfig -
// never typed here twice.
//
// Words only. Nothing on this page can queue a match, read a
// balance or reach the wallet. The two footer buttons (Wave 27
// Group C, merged prototype T1) only ask the caller to open
// Replays / Limits; they render only when wired, never dead.
// The prototype's daily-spin odds are NOT copied: no spin-odds
// table exists in the rewards config to hold them against.

import {
    PLATFORM_FEE_BPS,
    STAKE_TIERS,
    potUnits,
    platformFeeUnits,
    winnerPrizeUnits,
    platformFeePercentText,
    getDisplayFeeBps
} from "../../match/StakeConfig.js";
import { formatUsdt } from "../../shared/money.js";

export const STYLE_ID = "p3d-fair";

/** The server's numbers this page quotes. FairPlayViewTest pins each to its source. */
export const FAIR_FACTS = Object.freeze({
    shotSeconds: 30,
    timeoutsToLose: 3,
    reconnectSeconds: 120,
    houseWaitSeconds: 10
});

const CSS = `
.p3d-fair { position:fixed; inset:0; z-index:9000; display:none; place-items:center;
  padding:max(12px, env(safe-area-inset-top,0px)) 12px max(12px, env(safe-area-inset-bottom,0px));
  background:rgba(3,4,3,.82); backdrop-filter:blur(4px); }
.p3d-fair--open { display:grid; }
.p3d-fair__card { width:min(760px,100%); max-height:100%; box-sizing:border-box; display:flex; flex-direction:column;
  border:1px solid #2a3a26; color:var(--arena-text,#eef1e8);
  background:linear-gradient(180deg,#0F130E 0%,#070a07 100%); box-shadow:0 18px 40px rgba(0,0,0,.6); overflow:hidden;
  clip-path:polygon(14px 0,100% 0,100% calc(100% - 14px),calc(100% - 14px) 100%,0 100%,0 14px); }
.p3d-fair__head { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:16px 18px 12px;
  border-bottom:1px solid rgba(255,255,255,.08); }
.p3d-fair__kicker { font:700 11px/1 var(--arena-font-body,system-ui,sans-serif); letter-spacing:.2em;
  color:var(--arena-lime,#C6FF5A); }
.p3d-fair__title { margin:6px 0 0; font:800 26px/1 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.02em; }
.p3d-fair__close { flex:0 0 auto; width:44px; height:44px; border:1px solid rgba(237,239,232,.18);
  background:transparent; color:inherit; font:700 20px/1 system-ui,sans-serif; cursor:pointer;
  clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%,0 8px); }
.p3d-fair__body { overflow-y:auto; -webkit-overflow-scrolling:touch; padding:14px 18px 18px;
  display:flex; flex-direction:column; gap:14px; }
.p3d-fair__hero { display:flex; gap:16px; align-items:flex-start; padding:16px;
  border:1px solid rgba(198,255,90,.45); background:linear-gradient(180deg,#1b2812,#070a07 75%);
  clip-path:polygon(12px 0,100% 0,100% calc(100% - 12px),calc(100% - 12px) 100%,0 100%,0 12px); }
.p3d-fair__shield { flex:0 0 auto; width:52px; height:52px; display:grid; place-items:center;
  border:1px solid rgba(198,255,90,.5); color:var(--arena-lime,#C6FF5A);
  font:800 24px/1 var(--arena-font-display,system-ui,sans-serif);
  clip-path:polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px); }
.p3d-fair__hero-words { display:flex; flex-direction:column; gap:6px; min-width:0; }
.p3d-fair__hero-h { margin:0; font:800 30px/1.02 var(--arena-font-display,system-ui,sans-serif);
  letter-spacing:.01em; text-transform:uppercase; }
.p3d-fair__hero-p { margin:0; font-size:13.5px; line-height:1.5; color:rgba(237,239,232,.78); }
.p3d-fair__grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(240px,1fr)); gap:10px; }
.p3d-fair__item { padding:14px; border:1px solid rgba(255,255,255,.09);
  background:linear-gradient(180deg,#161f16,#070a07);
  clip-path:polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px); }
.p3d-fair__h { margin:0 0 6px; font:800 16px/1.2 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.03em;
  text-transform:uppercase; color:var(--arena-text,#eef1e8); }
.p3d-fair__p { margin:0; font:400 13.5px/1.5 var(--arena-font-body,system-ui,sans-serif); color:rgba(237,239,232,.74); }
.p3d-fair__sum { margin:10px 0 0; display:grid; grid-template-columns:1fr auto; gap:6px 14px; padding:10px 12px;
  background:rgba(0,0,0,.35); border:1px solid rgba(255,255,255,.08); font-size:13px; }
.p3d-fair__sum dt { color:rgba(237,239,232,.62); }
.p3d-fair__sum dd { margin:0; font-weight:700; text-align:right; }
.p3d-fair__sum .p3d-fair__win { color:var(--arena-gold,#F7D250); }
.p3d-fair__actions { display:flex; flex-wrap:wrap; gap:10px; }
.p3d-fair__action { min-height:48px; padding:0 18px; cursor:pointer;
  border:1px solid rgba(237,239,232,.22); background:transparent; color:inherit;
  font:800 14px/1 var(--arena-font-display,system-ui,sans-serif); letter-spacing:.05em; text-transform:uppercase;
  clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%,0 8px); }

/* Step328 BatchE: rounded green icon cards like
   FinalFairPlayP/L, no chamfer; 2-col landscape, 3-col
   wide; hero compact so cards start above the fold. */
.p3d-fair__card { width:min(1060px,100%); border-radius:20px;
  clip-path:none; background:linear-gradient(180deg,#161f16,#0d120d);
  border:1px solid #283528; }
.p3d-fair__close, .p3d-fair__action { clip-path:none;
  border-radius:12px; }
.p3d-fair__hero { clip-path:none; border-radius:16px;
  padding:14px 16px; }
.p3d-fair__shield { clip-path:none; border-radius:14px;
  width:44px; height:44px; }
.p3d-fair__hero-h { font-size:24px; }
.p3d-fair__grid { grid-template-columns:1fr; }
.p3d-fair__item { clip-path:none; border-radius:16px;
  background:linear-gradient(180deg,#161f16,#0d120d);
  border:1px solid #283528; }
.p3d-fair__icon { display:grid; place-items:center;
  width:38px; height:38px; border-radius:12px;
  border:1px solid rgba(198,255,90,.45); color:#c6ff5a;
  font:800 18px/1 var(--arena-font-display,system-ui,sans-serif);
  margin-bottom:10px; }
.p3d-fair__sum { border-radius:12px; background:#0d120d; }
@media (min-width:700px) {
  .p3d-fair__grid { grid-template-columns:1fr 1fr; }
}
@media (min-width:1000px) {
  .p3d-fair__grid { grid-template-columns:1fr 1fr 1fr; }
}

/* Step341 FairPlay: r16 section cards, entrance, 120s kept. */
@keyframes p3d341-fair-in { from { opacity:0; transform:translateY(8px); } }
.p3d-fair__card { border-radius:20px; animation:p3d341-fair-in .22s ease both; }
.p3d-fair__sec, .p3d-fair__section { border-radius:16px; }
@media (prefers-reduced-motion: reduce) {
  .p3d-fair__card { animation:none !important; } }

/* Step353 batch6 (FinalFairPlayP/L): task page, compact
   icon rows, design six first, fee example above fold.
   120s reconnect copy unchanged. */
.p3d-fair{padding:0;background:
 radial-gradient(90% 34% at 50% -4%,rgba(255,214,140,.08),
  rgba(255,214,140,0) 70%),#070a07;backdrop-filter:none;
 place-items:stretch}
.p3d-fair__card{width:100%;max-width:none;height:100dvh;
 max-height:100dvh;border:0;border-radius:0;background:transparent;
 box-shadow:none;animation:none}
.p3d-fair__head{border-bottom:0;padding:12px 16px 6px;align-items:stretch;
 display:flex;flex-direction:column;gap:8px;width:min(560px,100%);
 margin:0 auto;box-sizing:border-box}
.p3d-fair__top{display:flex;align-items:center;gap:10px;min-height:46px;width:100%}
.p3d-fair__brand{font:800 24px/1 "Barlow Condensed",sans-serif;
 font-style:italic;color:#eef1e8;letter-spacing:.02em}
.p3d-fair__brand-x{color:#c6ff5a}
.p3d-fair__spacer{flex:1}
.p3d-fair__wallet{min-height:44px;padding:0 14px;border-radius:999px;
 border:1px solid rgba(247,210,80,.55);background:rgba(247,210,80,.08);
 color:#f7d250;font:800 15px "Barlow Condensed",sans-serif;
 cursor:pointer}
.p3d-fair__bell{width:46px;height:46px;border-radius:14px;
 border:1px solid #283528;background:#0d120d;color:#eef1e8;
 font-size:18px;cursor:pointer}
.p3d-fair__titlerow{display:flex;align-items:center;gap:12px;width:100%}
.p3d-fair__close{width:46px;height:46px;border-radius:14px;
 border:1px solid #283528;background:#0d120d;font-size:26px;
 color:#eef1e8}
.p3d-fair__title{margin:0;font:800 28px/1.1 "Barlow Condensed",
 sans-serif;text-transform:uppercase;color:#eef1e8}
.p3d-fair__sr{position:absolute;width:1px;height:1px;overflow:hidden;
 clip:rect(0 0 0 0);white-space:nowrap}
.p3d-fair__body{padding:10px 16px 28px;gap:10px;
 width:min(560px,100%);margin:0 auto;box-sizing:border-box}
.p3d-fair__grid{display:flex;flex-direction:column;gap:10px}
.p3d-fair__item{display:flex;gap:12px;padding:14px;border-radius:16px;
 background:linear-gradient(180deg,#161f16,#0d120d);
 border:1px solid #283528}
.p3d-fair__icon{width:24px;height:24px;border:0;margin:0;flex:none;
 color:#c6ff5a;font-size:18px;background:transparent}
.p3d-fair__words{min-width:0;flex:1}
.p3d-fair__h{font:700 14.5px/1.25 "Barlow",sans-serif;font-style:normal;
 text-transform:none;letter-spacing:0;margin:0 0 3px}
.p3d-fair__p{font-size:13px;line-height:1.45;color:#a9b2a2}
.p3d-fair__sum{margin-top:10px;padding:10px 12px;border-radius:12px;
 background:#0a0e0a;font-size:14px;gap:12px 14px}
.p3d-fair__hero{padding:14px;border-radius:16px}
.p3d-fair__hero-h{font-size:20px}
.p3d-fair__shield{width:38px;height:38px;border-radius:12px}
.p3d-fair__actions{gap:10px}
.p3d-fair__action{flex:1;min-height:48px;border-radius:14px;
 background:#161f16;border:1px solid #283528}
@media (min-width:700px){
 .p3d-fair__head,.p3d-fair__body{width:min(880px,100%)}
 .p3d-fair__close{width:38px;height:38px}
 .p3d-fair__title{font-size:24px}
 .p3d-fair__top{min-height:38px}
 .p3d-fair__grid{display:grid;gap:10px 14px;align-items:start;
  grid-template-columns:436px minmax(0,1fr)}
 .p3d-fair__item[data-fair="server"]{grid-column:1;grid-row:1}
 .p3d-fair__item[data-fair="fee"]{grid-column:1;grid-row:2}
 .p3d-fair__item[data-fair="matching"]{grid-column:2;grid-row:1}
 .p3d-fair__item[data-fair="cues"]{grid-column:2;grid-row:2}
 .p3d-fair__item[data-fair="clock"]{grid-column:2;grid-row:3}
 .p3d-fair__item[data-fair="report"]{grid-column:2;grid-row:4}
 .p3d-fair__hero,.p3d-fair__item[data-fair="money"],
 .p3d-fair__item[data-fair="people"],
 .p3d-fair__item[data-fair="wallet"]{grid-column:1/-1}
}

/* Step421E1 (Batch E P1): compact cards so the last design
   card is visible portrait and the clock card landscape. */
.p3d-fair__head{padding:8px 16px 2px;gap:4px}
.p3d-fair__top{min-height:40px}
.p3d-fair__close{width:40px;height:40px}
.p3d-fair__title{font-size:26px}
.p3d-fair__body{padding:8px 16px 20px;gap:8px;overflow-y:auto}
.p3d-fair__grid{gap:8px}
.p3d-fair__item{padding:11px 13px}
.p3d-fair__p{font-size:12.5px;line-height:1.4}
.p3d-fair__sum{margin-top:8px;padding:8px 10px;gap:5px 12px;
 font-size:13px}
@media (min-width:700px){
 .p3d-fair__head{padding-top:6px}
 .p3d-fair__body{padding-top:6px}
 .p3d-fair__grid{gap:8px 12px}
 .p3d-fair__item{padding:10px 12px}
}
`;

function ensureStyle(doc) {
    if (!doc || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.documentElement).appendChild(style);
}

/**
 * The page's text, as data. Kept apart from the DOM so a test can
 * read every sentence, and so a claim is changed in one place.
 *
 * @returns {Array<{id: string, title: string, text: string,
 *   sum?: Array<{label: string, value: string, win?: boolean}>}>}
 */
export function fairPlaySections() {

    const tier = STAKE_TIERS[0];
    const fee = platformFeePercentText();
    // Step426E cycle3 (FinalFairPlayP/L): design fee
    // rows read two decimals (2.00 / 0.20 / 1.80 USDT).
    const money = (units) =>
        formatUsdt(units, { group: true, fixed2: true });

    return [
        {
            id: "server",
            title: "The server plays every shot",
            text: "Your phone sends aim, power and spin. The server " +
                "runs the shot and tells both players where the " +
                "balls stopped."
        },
        {
            id: "money",
            // Step454E: beta money is OFF - entries/prizes
            // are demo balance, never real payment.
            title: "Demo entries are locked, server settles",
            text: "When a match is made, both demo entries are held. When " +
                "it ends, the server settles the demo prize from what it " +
                "held. Nothing on your screen decides who won."
        },
        {
            id: "fee",
            title: `The fee is ${fee} of the pot`,
            text: "The only charge for a match, the same at " +
                "every venue. Demo example:",
            sum: [
                { label: "Two demo entries, Downtown London", value: money(potUnits(tier)) },
                { label: `Fee, ${fee}`, value: money(platformFeeUnits(tier)) },
                { label: "Winner gets (demo)", value: money(winnerPrizeUnits(tier)), win: true }
            ]
        },
        {
            id: "matching",
            title: "First come, first seated",
            text: "Public matches seat players in the order " +
                "they arrive. Rating plays no part."
        },
        {
            id: "people",
            // Was "Real players only. A match table never seats a
            // computer", until the house computers came (2027-01-01).
            title: "Real players first",
            text: "If nobody joins within " +
                `${FAIR_FACTS.houseWaitSeconds} seconds, a house ` +
                "computer can take the seat. In knockouts, house " +
                "computers can fill the empty seats. There are no " +
                "paid matches in this beta."
        },
        {
            id: "cues",
            title: "Cues change looks, nothing else",
            text: "Every cue hits with the same power, aim and spin. You " +
                "can't buy an advantage here."
        },
        {
            id: "clock",
            title: `${FAIR_FACTS.shotSeconds} seconds a shot, ` +
                `${FAIR_FACTS.reconnectSeconds} to come back`,
            text: `Out of time is a foul, and ` +
                `${FAIR_FACTS.timeoutsToLose} in a row lose the ` +
                "match. If your connection drops you have " +
                `${FAIR_FACTS.reconnectSeconds} seconds to return.`
        },
        {
            id: "wallet",
            title: "Demo balance in this beta",
            text: "Deposits and payouts are off. Your balance is demo " +
                "balance only - including any bonus balance - with no " +
                "cash value. It cannot be withdrawn or exchanged."
        },
        {
            id: "report",
            title: "If something looked wrong",
            text: "Open Match history, pick the match and tap " +
                "Report a problem. The server keeps its own " +
                "record of every shot."
        }
    ];

}

export default class FairPlayView {

    /**
     * @param {object} [options]
     * @param {Document} [options.doc]
     * @param {HTMLElement} [options.host] - where the sheet is added
     */
    constructor({ doc = typeof document !== "undefined" ? document : null,
        host = null, onReport = null, onLimits = null,
        onWallet = null, onNotifications = null,
        walletText = null } = {}) {
        this.doc = doc;
        this.host = host;
        // Footer doors (prototype T1). Assignable after build so
        // main3d can wire them once the lobby exists; a button
        // renders only while its callback is a function.
        this.onReport = onReport;
        this.onLimits = onLimits;
        this.onWallet = onWallet;
        this.onNotifications = onNotifications;
        this.walletText = walletText;
        this.element = null;
        this._builtFeeBps = null;
        this.isOpen = false;
        this._returnFocus = null;
        this._onKey = (event) => {
            if (event && event.key === "Escape") this.close();
        };
    }

    _build() {

        const doc = this.doc;

        ensureStyle(doc);

        const root = doc.createElement("div");
        root.className = "p3d-fair";
        root.setAttribute("role", "dialog");
        // Step435E cycle9: this is a full task page (see
        // Step353 note below), not a modal - aria-modal
        // promised a focus trap that does not exist and
        // hid the dock from assistive tech. Escape and
        // return-focus stay; the modal claim goes.
        root.setAttribute("aria-label", "Fair play");

        const card = doc.createElement("div");
        card.className = "p3d-fair__card";

        // Step353 batch6: task page chrome (FinalFairPlayP/L)
        // - brand row, icon back + title - not a modal.
        const head = doc.createElement("div");
        head.className = "p3d-fair__head";

        const top = doc.createElement("div");
        top.className = "p3d-fair__top";
        const brand = doc.createElement("span");
        brand.className = "p3d-fair__brand";
        brand.textContent = "8BALL";
        const brandX = doc.createElement("span");
        brandX.className = "p3d-fair__brand-x";
        brandX.textContent = "X";
        brand.appendChild(brandX);
        top.appendChild(brand);
        const spacer = doc.createElement("span");
        spacer.className = "p3d-fair__spacer";
        top.appendChild(spacer);
        {
            const pill = doc.createElement(
                typeof this.onWallet === "function"
                    ? "button" : "span");
            pill.className = "p3d-fair__wallet";
            pill.textContent = this.walletText ||
                "USDT \u00b7 SOON";
            this.walletPill = pill;
            if (typeof this.onWallet === "function") {
                pill.type = "button";
                pill.setAttribute("aria-label", "Wallet");
                pill.addEventListener("click", () => {
                    this.close(); this.onWallet();
                });
            }
            top.appendChild(pill);
        }
        if (typeof this.onNotifications === "function") {
            const bell = doc.createElement("button");
            bell.type = "button";
            bell.className = "p3d-fair__bell";
            bell.setAttribute("aria-label", "Notifications");
            bell.textContent = "\u{1F514}";
            bell.addEventListener("click", () => {
                this.close(); this.onNotifications();
            });
            top.appendChild(bell);
        }
        head.appendChild(top);

        const titleRow = doc.createElement("div");
        titleRow.className = "p3d-fair__titlerow";
        const close = doc.createElement("button");
        close.type = "button";
        close.className = "p3d-fair__close";
        close.setAttribute("aria-label", "Back");
        close.textContent = "\u2039";
        close.addEventListener("click", () => this.close());
        this.closeButton = close;
        const titles = doc.createElement("div");
        const kicker = doc.createElement("div");
        kicker.className = "p3d-fair__kicker p3d-fair__sr";
        kicker.textContent = "HOW MATCHES ARE JUDGED IN THIS BETA";
        const title = doc.createElement("h1");
        title.className = "p3d-fair__title";
        title.textContent = "FAIR PLAY";
        titles.append(kicker, title);
        titleRow.append(close, titles);
        head.appendChild(titleRow);

        const body = doc.createElement("div");
        body.className = "p3d-fair__body";

        // Prototype T1 hero: the claim, then the proof below it.
        const hero = doc.createElement("div");
        hero.className = "p3d-fair__hero";
        const shield = doc.createElement("span");
        shield.className = "p3d-fair__shield";
        shield.setAttribute("aria-hidden", "true");
        shield.textContent = "8";
        const heroWords = doc.createElement("div");
        heroWords.className = "p3d-fair__hero-words";
        const heroH = doc.createElement("h2");
        heroH.className = "p3d-fair__hero-h";
        heroH.textContent = "Skill decides every match";
        const heroP = doc.createElement("p");
        heroP.className = "p3d-fair__hero-p";
        heroP.textContent = "Your phone sends your aim, power and spin. " +
            "Our server runs the physics, checks the shot and settles " +
            "the result. No device can decide a winner.";
        heroWords.append(heroH, heroP);
        hero.append(shield, heroWords);

        const grid = doc.createElement("div");
        grid.className = "p3d-fair__grid";
        body.append(grid);

        const allSections = fairPlaySections();
        const designOrder = ["server", "fee", "matching",
            "cues", "clock", "report"];
        const ordered = [
            ...designOrder.map((id) =>
                allSections.find((x) => x.id === id)),
            ...allSections.filter(
                (x) => !designOrder.includes(x.id))
        ].filter(Boolean);
        for (const section of ordered) {

            const item = doc.createElement("section");
            item.className = "p3d-fair__item";
            item.setAttribute("data-fair", section.id);
            // Step328 BatchE: design icon-card glyph.
            const glyph = { server: "\u26e8", money: "\u25a3",
                fee: "\u25ad", matching: "\u21c4",
                people: "\u25cb", cues: "\u2197",
                clock: "\u25f7", wallet: "\u25a3",
                report: "\u2691" }[section.id] || "\u26e8";
            const icon = doc.createElement("span");
            icon.className = "p3d-fair__icon";
            icon.textContent = glyph;
            icon.setAttribute("aria-hidden", "true");
            item.appendChild(icon);

            const h = doc.createElement("h2");
            h.className = "p3d-fair__h";
            h.textContent = section.title;

            const p = doc.createElement("p");
            p.className = "p3d-fair__p";
            p.textContent = section.text;

            const words = doc.createElement("div");
            words.className = "p3d-fair__words";
            words.append(h, p);
            item.append(words);

            if (Array.isArray(section.sum)) {
                const dl = doc.createElement("dl");
                dl.className = "p3d-fair__sum";
                for (const row of section.sum) {
                    const dt = doc.createElement("dt");
                    dt.textContent = row.label;
                    const dd = doc.createElement("dd");
                    dd.textContent = row.value;
                    if (row.win) dd.className = "p3d-fair__win";
                    dl.append(dt, dd);
                }
                words.append(dl);
            }

            grid.append(item);
            if (section.id === "report") grid.append(hero);

        }

        const actions = doc.createElement("div");
        actions.className = "p3d-fair__actions";
        this.actionButtons = {};
        for (const [id, label, go] of [
            ["report", "Report a match", () => this.onReport],
            ["limits", "Limits and time check", () => this.onLimits]
        ]) {
            if (typeof go() !== "function") continue;
            const b = doc.createElement("button");
            b.type = "button";
            b.className = "p3d-fair__action";
            b.setAttribute("data-fair-action", id);
            b.textContent = label;
            b.addEventListener("click", () => {
                const fn = go();
                if (typeof fn === "function") { this.close(); fn(); }
            });
            this.actionButtons[id] = b;
            actions.append(b);
        }
        if (actions.children && actions.children.length) body.append(actions);

        card.append(head, body);
        root.append(card);

        // A tap on the dark surround closes; a tap on the card does not.
        root.addEventListener("click", (event) => {
            if (event && event.target === root) this.close();
        });

        this.element = root;

        const host = this.host || doc.body;
        host.appendChild(root);
        this._builtFeeBps = getDisplayFeeBps();
        this._builtActions = `${typeof this.onReport}/${typeof this.onLimits}`;

    }

    /** Wallet pill feed (shell setBalances shape). */
    setBalances(balances = {}) {
        const usdt = balances && balances.usdt;
        if (typeof usdt === "string" && usdt) {
            const clean = usdt.replace(/^\u2014\s*/, "");
            this.walletText = clean && clean !== "USDT"
                ? (/USDT\s*$/i.test(clean)
                    ? clean : `${clean} USDT`)
                : "USDT \u00b7 SOON";
        }
        // usdtUnits alone never paints an amount: money is
        // OFF and every other page reads USDT · SOON.
        if (this.walletPill && this.walletText) {
            this.walletPill.textContent = this.walletText;
        }
    }

    open() {

        if (!this.doc) return false;
        // The fee figure is the configured fee (2026-12-14):
        // if it arrived after this page was first built,
        // rebuild so the page never quotes the stale default.
        if (this.element &&
            (this._builtFeeBps !== getDisplayFeeBps() ||
             this._builtActions !==
                `${typeof this.onReport}/${typeof this.onLimits}`)) {
            if (typeof this.element.remove === "function") {
                this.element.remove();
            } else if (this.element.parentNode) {
                this.element.parentNode.removeChild(this.element);
            }
            this.element = null;
        }
        if (!this.element) this._build();

        this._returnFocus = this.doc.activeElement || null;
        this.element.className = "p3d-fair p3d-fair--open";
        this.isOpen = true;
        this.doc.addEventListener?.("keydown", this._onKey);
        this.closeButton?.focus?.();

        return true;

    }

    close() {

        if (!this.element || !this.isOpen) return false;

        this.element.className = "p3d-fair";
        this.isOpen = false;
        this.doc.removeEventListener?.("keydown", this._onKey);
        this._returnFocus?.focus?.();
        this._returnFocus = null;

        return true;

    }

}

// Re-exported so the test can hold the page's figure against the constant.
export { PLATFORM_FEE_BPS };
