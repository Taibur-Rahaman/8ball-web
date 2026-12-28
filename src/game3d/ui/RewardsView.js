// ============================================================
// REWARDS VIEW — Coins, daily rewards, inventory, boards
// (2026-12-12, plan §12/§13)
// ============================================================
//
// The profile's REWARDS section: the Coins balance, today's
// daily reward with its CLAIM button, the temporary-skin
// inventory with expiry countdowns, the best-shot prize banner,
// and the permanent board designs.
//
// ---- DISPLAY AND INPUT ONLY ----
// Everything shown comes from GET /api/rewards/me and is drawn
// as sent. A tap sends an id or nothing at all: claim sends no
// body, a board purchase sends only the design id. Nothing here
// knows a price, takes Coins off anything, or marks a reward as
// claimed on its own: after a claim or a purchase the section is
// fetched again and drawn from the server's answer.
//
// ---- COINS ARE NOT MONEY, AND THE VIEW SAYS SO ----
// The section labels Coins as a free currency that can never be
// withdrawn or converted to USDT, so a player never mistakes a
// Coins balance for a wallet balance.
//
// ---- BUYING A BOARD TAKES TWO TAPS ----
// It spends real USDT, so the first tap turns BUY into CONFIRM
// and the second one buys — the same rule as the cue shop.
// The confirm lapses after a few seconds or when another card
// is tapped.

import { formatUsdt } from "../../shared/money.js";

const STYLE_ID = "pool3d-rewards-style";

/** How long a CONFIRM waits for its second tap. */
export const CONFIRM_MS = 5000;

const CSS = `
/* Step 293 (2026-12-22): dead rewards note/row removed (message kinds kept: dynamic); provably selector-only in production, no dynamic construction. */
.p3d-rewards__balance {
    display: flex;
    gap: 16px;
    flex-wrap: wrap;
    align-items: baseline;
    margin-bottom: 10px;
    font-size: clamp(13px, 1.2vw, 16px);
}
.p3d-rewards__balance strong { font-size: 1.25em; }
.p3d-rewards__daily {
    padding: 12px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.045);
    border: 1px solid rgba(255, 255, 255, 0.09);
    margin-bottom: 12px;
}
.p3d-rewards__prize {
    padding: 12px;
    border-radius: 12px;
    background: rgba(198, 255, 90, 0.06);
    border: 1px solid rgba(198, 255, 90, 0.4);
    margin-bottom: 12px;
}
.p3d-rewards__grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: clamp(8px, 1vw, 12px);
}
.p3d-rewards__card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: clamp(10px, 1vw, 14px);
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.045);
    border: 1px solid rgba(255, 255, 255, 0.09);
    min-width: 0;
}
.p3d-rewards__name {
    font: 800 clamp(13px, 1.2vw, 16px)/1.15 system-ui, sans-serif;
    overflow-wrap: anywhere;
}
.p3d-rewards__sub {
    font-size: clamp(11px, 0.95vw, 13px);
    opacity: 0.72;
}
.p3d-rewards__countdown {
    font: 700 clamp(12px, 1.1vw, 14px)/1.2 system-ui, sans-serif;
    color: #c6ff5a;
}
.p3d-rewards__action.p3d-btn { min-height: 44px; min-width: 96px; padding: 10px 14px; flex: 0 0 auto; }
.p3d-rewards__message { min-height: 18px; font-size: 13px; opacity: 0.85; }
.p3d-rewards__message--bad { color: #ff9a9a; }
.p3d-rewards__message--good { color: #c6ff5a; }
.p3d-rewards__empty { opacity: 0.7; font-size: 13px; padding: 4px 0 10px; }
.p3d-rewards__subhead {
    font: 800 clamp(12px, 1.1vw, 14px)/1.2 system-ui, sans-serif;
    letter-spacing: 0.08em;
    margin: 14px 0 8px;
    opacity: 0.9;
}

/* Step328 BatchE: capped width, denser grids at
   landscape/wide, rounded green cards. Coins stay
   hidden (deliberate). */
.p3d-rewards { width:100%; max-width:1060px; margin:0 auto; }
.p3d-rewards__daily, .p3d-rewards__prize,
.p3d-rewards__card { border-radius:16px;
  background:linear-gradient(180deg,#161f16,#0d120d);
  border:1px solid #283528; }
.p3d-rewards__daily { display:flex; flex-wrap:wrap;
  align-items:center; gap:10px 16px; }
@media (min-width:700px) {
  .p3d-rewards__grid {
    grid-template-columns:repeat(3,minmax(0,1fr)); }
}
@media (min-width:1000px) {
  .p3d-rewards__grid {
    grid-template-columns:repeat(4,minmax(0,1fr)); }
}


/* Step 340 Rewards: NO Final artboard in claude-139 (checked
   ZIP+geometry; nearest FinalSpin/FinalGoals) - matched to
   their tokens/chrome: r16 green-black cards, lime CTA 50px,
   segmented-quiet labels, capped 1060 W, 2-col L grid.
   Spin/hourly honest SOON cards, no amounts. */
.p3d-rewards__daily,.p3d-rewards__prize,.p3d-rewards__card,
.p3d-rewards__soon{border-radius:16px}
.p3d-rewards__soon{display:flex;flex-wrap:wrap;gap:8px 14px;
  align-items:center;padding:14px 16px;margin-bottom:12px;
  background:linear-gradient(180deg,#161f16,#0d120d);
  border:1px dashed rgba(198,255,90,.35)}
.p3d-rewards__soon .p3d-btn{min-height:44px;border-radius:12px;
  margin-left:auto}
.p3d-rewards__action.p3d-btn{min-height:50px;border-radius:14px}
.p3d-rewards__grid{grid-template-columns:minmax(0,1fr)}
.p3d-rewards__daily,.p3d-rewards__card,.p3d-rewards__soon{
  animation:s340rise .35s ease both}
.p3d-rewards button:active{transform:scale(.97)}
@keyframes s340rise{from{opacity:0;transform:translateY(6px)}
  to{opacity:1;transform:none}}
@media (min-width:560px){
  .p3d-rewards__grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (min-width:1000px){
  .p3d-rewards__grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (prefers-reduced-motion:reduce){
  .p3d-rewards *{animation:none!important;
    transition:none!important}}

/* Step353 batch5: NO Final artboard for Rewards
   (escalated) - neighbour tokens/chrome only: 16px
   inset, r16 cards, 11px tracked labels, full shell
   width, tab-bar clearance. It is a profile section,
   so no duplicate page top-bar is invented here. */
.p3d-rewards{max-width:none;padding:14px 16px
 calc(96px + env(safe-area-inset-bottom,0px));
 box-sizing:border-box}
.p3d-rewards .p3d-section__title{font-size:11px;
 letter-spacing:.12em;margin:0 0 10px}
.p3d-rewards__subhead{font-size:11px;
 letter-spacing:.12em}
.p3d-rewards__daily,.p3d-rewards__soon,
.p3d-rewards__card{border-radius:16px}
@media (min-width:700px){
 .p3d-rewards{padding-left:18px;padding-right:18px}
}

/* Step421D1 (Batch D Rewards P1, no design artboard -
   token match): header chrome (back + REWARDS title +
   balance pill), big lime CLAIM, gold BUY\u00b7SOON,
   two-column landscape cards (was full-width stretched),
   bottom clears the profile dock. */
.p3d-rewards{padding-bottom:calc(var(--p3d-pagenav-clear,90px) + 18px + env(safe-area-inset-bottom,0px));color:#EEF1E8;font-family:"Barlow",system-ui,sans-serif}
.p3d-rewards__head{display:flex;align-items:center;gap:12px;margin-bottom:12px}
.px .p3d-rewards .p3d-rewards__back,.p3d-rewards .p3d-rewards__back{width:46px;height:46px;min-height:46px;flex:none;display:grid;place-items:center;padding:0;text-align:center;box-sizing:border-box;border:1px solid #283528;border-radius:14px;background:#141b11;color:#EEF1E8;font:800 24px/1 "Barlow Condensed",sans-serif;cursor:pointer}
.p3d-rewards__title{font:italic 800 28px/1 "Barlow Condensed",sans-serif;letter-spacing:.02em;text-transform:uppercase;flex:1;min-width:0;margin:0}
.p3d-rewards__bal{flex:none;display:flex;align-items:center;min-height:44px;padding:0 15px;border:1px solid #5A4C16;border-radius:22px;background:#1A1608;color:#F7D250;font:700 15px/1 "Barlow",sans-serif}
.p3d-rewards__balance{gap:8px;margin-bottom:12px}
.p3d-rewards__balance span{border:1px solid #283528;border-radius:999px;padding:7px 12px;background:#0d120d;font-size:13px;font-weight:700}
.p3d-rewards__daily{padding:16px}
.px .p3d-rewards .p3d-rewards__claim,.p3d-rewards .p3d-rewards__claim{min-height:54px;min-width:150px;border:0;border-radius:14px;background:linear-gradient(180deg,#D8FF8A,#C6FF5A 45%,#9BE22D);color:#0B0F05;font:italic 800 19px/1 "Barlow Condensed",sans-serif;letter-spacing:.06em;cursor:pointer;box-shadow:0 4px 0 #5E8A1C;margin-left:auto}
.px .p3d-rewards .p3d-rewards__claim[disabled],.p3d-rewards .p3d-rewards__claim[disabled]{opacity:.55;filter:saturate(.4);cursor:not-allowed;box-shadow:none}
.px .p3d-rewards .p3d-rewards__soon-btn,.p3d-rewards .p3d-rewards__soon-btn{min-height:46px;min-width:110px;border:1px dashed rgba(247,210,80,.5);border-radius:12px;background:rgba(247,210,80,.07);color:#F7D250;font:800 15px/1 "Barlow Condensed",sans-serif;letter-spacing:.06em}
.px .p3d-rewards .p3d-rewards__buy-soon,.p3d-rewards .p3d-rewards__buy-soon{min-height:48px;width:100%;border:1px solid #f7d250;border-radius:12px;background:linear-gradient(180deg,#ffe27a,#f7d250);color:#141005;font:800 16px/1 "Barlow Condensed",sans-serif;letter-spacing:.05em;opacity:.62;filter:saturate(.55);cursor:not-allowed}
.px .p3d-rewards .p3d-rewards__owned,.p3d-rewards .p3d-rewards__owned{min-height:48px;width:100%;border:1px solid rgba(198,255,90,.5);border-radius:12px;background:rgba(198,255,90,.1);color:#C6FF5A;font:800 16px/1 "Barlow Condensed",sans-serif;letter-spacing:.05em}
.px .p3d-rewards button.p3d-rewards__claim,.px .p3d-rewards button.p3d-rewards__soon-btn,.px .p3d-rewards button.p3d-rewards__buy-soon,.px .p3d-rewards button.p3d-rewards__owned{display:inline-flex;align-items:center;justify-content:center;text-align:center;padding:0 18px}
.p3d-rewards__cols{display:flex;flex-direction:column}
@media (orientation:landscape) and (max-height:560px){
.p3d-rewards{padding-top:10px}
.p3d-rewards__head{margin-bottom:8px}
.p3d-rewards__title{font-size:24px}
.px .p3d-rewards .p3d-rewards__back,.p3d-rewards .p3d-rewards__back{width:40px;height:40px;min-height:40px}
.p3d-rewards__cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);column-gap:16px;align-items:start}
.p3d-rewards__daily,.p3d-rewards__soon{padding:10px 12px;margin-bottom:8px}
.px .p3d-rewards .p3d-rewards__claim{min-height:44px}
.px .p3d-rewards .p3d-rewards__soon-btn{min-height:40px}
.px .p3d-rewards .p3d-rewards__buy-soon,.px .p3d-rewards .p3d-rewards__owned{min-height:40px}
.p3d-rewards__balance{margin-bottom:8px}
}
/* Step426D cycle3 (no artboard, token geometry): SOON
   buttons right-aligned on both spin/hourly rows (hourly
   wrapped left), CLAIM beside the daily text, stat
   chips one nowrap row. */
.p3d-rewards__soon-btn{margin-left:auto}
.p3d-rewards__daily{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:14px;align-items:center}
.p3d-rewards__daily .p3d-rewards__claim{grid-row:1/span 2;grid-column:2}
.p3d-rewards__balance{display:flex;flex-wrap:wrap}
.p3d-rewards__back{font-size:0!important}
.p3d-rewards__back::after{content:"";width:10px;height:10px;border-top:2.5px solid #EEF1E8;border-left:2.5px solid #EEF1E8;transform:rotate(-45deg);margin-left:4px}
.p3d-rewards__balance span{white-space:nowrap;flex:none}
@media (max-width:480px){.p3d-rewards__daily{grid-template-columns:minmax(0,1fr)}.p3d-rewards__daily .p3d-rewards__claim{grid-row:auto;grid-column:1;width:100%}}
/* Step445B (no artboard, token polish): SOON rows use the
   daily card's grid so the button stays right on the same
   row in portrait (Hourly wrapped below its text, row
   99px vs Daily spin 76px); stat chips wrap instead of
   scrolling/clipping at narrow widths. */
.p3d-rewards__soon{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:14px;align-items:center}
.p3d-rewards__soon .p3d-rewards__name{grid-column:1;grid-row:1}
.p3d-rewards__soon .p3d-rewards__sub{grid-column:1;grid-row:2}
.p3d-rewards__soon .p3d-rewards__soon-btn{grid-column:2;grid-row:1/span 2;margin-left:0}

`;

function ensureStyle(doc) {

    if (!doc || doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    const head = doc.head || doc.documentElement;

    if (head) {
        head.appendChild(style);
    }

}

/** "6d 4h", "3h 12m", "45m 10s", "9s" — or "Expired" at/below zero. Pure. */
export function formatCountdown(secondsLeft) {

    if (!Number.isFinite(secondsLeft) || secondsLeft <= 0) {
        return "Expired";
    }

    const seconds = Math.floor(secondsLeft);
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor(seconds % 86400 / 3600);
    const minutes = Math.floor(seconds % 3600 / 60);
    const rest = seconds % 60;

    if (days > 0) {
        return `${days}d ${hours}h`;
    }

    if (hours > 0) {
        return `${hours}h ${minutes}m`;
    }

    if (minutes > 0) {
        return `${minutes}m ${rest}s`;
    }

    return `${rest}s`;

}

/** One line describing a daily reward, for the claim card. Pure. */
export function dailyRewardText(reward) {

    if (!reward) {
        return "Come back tomorrow for the next reward.";
    }

    const parts = [];

    // Step 223b: coins stay hidden in UI (ledger dormant).
    if (reward.practiceTickets > 0) {
        parts.push(`${reward.practiceTickets} practice ticket${reward.practiceTickets > 1 ? "s" : ""}`);
    }

    if (reward.freeChallengeEntries > 0) {
        parts.push(`${reward.freeChallengeEntries} free challenge entr${reward.freeChallengeEntries > 1 ? "ies" : "y"}`);
    }

    if (reward.skinDays > 0) {
        parts.push(`a ${reward.skinDays}-day cue skin`);
    }

    return parts.length > 0
        ? `Day ${reward.day}: ${parts.join(" + ")}`
        : `Day ${reward.day}: check in to keep your streak.`;

}

/**
 * The published box odds, one line (plan §3: mystery is not
 * hidden odds). Rendered from the server's table, as sent.
 * Pure.
 */
export function mysteryBoxOddsText(odds) {

    if (!Array.isArray(odds) || odds.length === 0) {
        return "";
    }

    const labels = {
        SKIN: "cue skin",
        BADGE: "badge", AVATAR: "avatar"
    };

    const parts = odds
        .filter((row) => row && labels[row.kind] &&
            Number.isFinite(row.percent))
        .map((row) => `${labels[row.kind]} ${row.percent}%`);

    return parts.length > 0
        ? `Mystery & weekly box odds: ${parts.join(" · ")}.`
        : "";

}

// Human names for cue-skin ids (mirror of SeasonsView's
// catalog labels). Step370: the inventory and best-shot
// banner printed the raw id ("royal-gold", "streak-7");
// a raw id never reaches the screen (Seasons rule).
const SKIN_LABELS = Object.freeze({
    classic: "Arena Classic",
    midnight: "Midnight",
    crimson: "Crimson",
    ocean: "Ocean",
    "royal-gold": "Royal Gold",
    neon: "Neon Pulse",
    "streak-7": "Seven Day",
    "streak-30": "Thirty Day",
    "league-medal": "League Medal"
});

/** "royal-gold" -> "Royal Gold"; unknown ids humanised. Pure. */
export function skinLabel(skinId) {
    if (typeof skinId !== "string" || skinId.length === 0) {
        return "Cue skin";
    }
    return SKIN_LABELS[skinId] || skinId
        .split(/[-_]+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ") || "Cue skin";
}

/** "MATCH_WIN" -> "Match win"; absent -> "reward". Pure. */
export function skinSourceLabel(source) {
    if (typeof source !== "string" || source.length === 0) {
        return "reward";
    }
    const words = source.split(/[-_]+/).filter(Boolean)
        .map((w) => w.toLowerCase());
    if (words.length === 0) {
        return "reward";
    }
    words[0] = words[0].charAt(0).toUpperCase() + words[0].slice(1);
    return words.join(" ");
}

/**
 * Best-shot banner line. Pure. Step370: no hardcoded day
 * count (the /me prize carries expiresAt, not skinDays -
 * the old text typed "3 days" here and showed it forever,
 * even after the skin expired) and no duplicated clip
 * reference. Expiry is read from the server's expiresAt:
 * live = time left, past = said expired, absent/invalid =
 * no expiry claim at all.
 */
export function bestShotPrizeText(prize, nowMs = Date.now()) {
    if (!prize) {
        return "";
    }
    const matchId = String(prize.matchId || "");
    const matchText = matchId
        ? matchId.slice(0, 8) + (matchId.length > 8 ? "…" : "")
        : "—";
    let expiry = "";
    const expiresMs = Date.parse(prize.expiresAt);
    if (Number.isFinite(expiresMs)) {
        expiry = expiresMs > nowMs
            ? ` ${formatCountdown(
                Math.floor((expiresMs - nowMs) / 1000))} left.`
            : " That skin has now expired.";
    }
    return `Your best shot earned the ${skinLabel(prize.skinId)} ` +
        `cue skin — even though the match was lost.${expiry} ` +
        `Shot ${prize.shotNumber ?? "—"} in match ${matchText}.`;
}

export default class RewardsView {

    /**
     * @param {object} options
     * @param {object} options.rewardsClient - me / claimDaily / purchaseBoard / equipBoard
     * @param {Function} [options.onBoardEquipped] - (designId)
     * @param {Document} [options.document]
     * @param {Function} [options.setInterval] - wrapped, like CueShop's timers
     * @param {Function} [options.clearInterval]
     * @param {Function} [options.setTimeout]
     * @param {Function} [options.clearTimeout]
     */
    constructor(options = {}) {

        const {
            rewardsClient = null,
            onBoardEquipped = null,
            onBack = null,
            balanceText = null,
            purchasesEnabled = false,
            document: doc = (typeof document !== "undefined" ? document : null),
            setInterval: setTimer = (typeof setInterval === "function"
                ? (fn, ms) => setInterval(fn, ms) : null),
            clearInterval: clearTimer = (typeof clearInterval === "function"
                ? (id) => clearInterval(id) : null),
            setTimeout: setLater = (typeof setTimeout === "function"
                ? (fn, ms) => setTimeout(fn, ms) : null),
            clearTimeout: clearLater = (typeof clearTimeout === "function"
                ? (id) => clearTimeout(id) : null)
        } = options;

        this.rewardsClient = rewardsClient;
        this.onBoardEquipped = onBoardEquipped;
        this.onBack = onBack;
        this.balanceText = typeof balanceText === "string"
            ? balanceText : null;
        this.purchasesEnabled = purchasesEnabled === true;
        this.doc = doc;
        this._setTimer = setTimer;
        this._clearTimer = clearTimer;
        this._setLater = setLater;
        this._clearLater = clearLater;

        this.me = null;
        this.state = "idle";
        this.busy = false;
        this.message = "";
        this.messageKind = "";
        this.confirming = null;
        this._confirmTimer = null;
        this._tickTimer = null;
        this._countdowns = [];

        this.element = null;

        if (this.doc) {
            ensureStyle(this.doc);
            this.element = this._el("div", "p3d-section p3d-rewards");
            this._render();
        }

    }

    /** Server balance text for the header pill. */
    setBalanceText(text) {
        const next = typeof text === "string" && text
            ? text : null;
        if (next === this.balanceText) return;
        this.balanceText = next;
        if (this.element && this.state === "ready") {
            this._render();
        }
    }

    setPurchasesEnabled(enabled) {
        const next = enabled === true;
        if (next === this.purchasesEnabled) return;
        this.purchasesEnabled = next;
        this.confirming = null;
        if (this.element) this._render();
    }

    _el(tag, className, text) {

        const node = this.doc.createElement(tag);

        if (className) {
            node.className = className;
        }

        if (text !== undefined) {
            node.textContent = text;
        }

        return node;

    }

    _say(message, kind = "") {

        this.message = message;
        this.messageKind = kind;

        const node = this._findMessage();

        if (node) {
            node.textContent = message;
            node.className = "p3d-rewards__message" +
                (kind ? ` p3d-rewards__message--${kind}` : "");
        }

    }

    _findMessage() {

        if (!this.element) {
            return null;
        }

        return this._walk(this.element, (n) =>
            (n.className || "").split(" ").includes("p3d-rewards__message"));

    }

    _walk(node, test) {

        if (test(node)) {
            return node;
        }

        for (const child of node.children || []) {
            const found = this._walk(child, test);
            if (found) {
                return found;
            }
        }

        return null;

    }

    /** Fetches the rewards state and draws it. Never throws. */
    async refresh() {

        if (!this.rewardsClient) {
            this.state = "error";
            this._render();
            return null;
        }

        if (this.state !== "ready") {
            this.state = "loading";
            this._render();
        }

        let result = null;

        try {
            result = await this.rewardsClient.me();
        } catch {
            result = null;
        }

        if (!result || result.ok === false) {
            // Step453C: failed re-read keeps rewards on
            // screen; only a first load errors.
            if (this.state !== "ready") {
                this.state = "error";
                this._render();
            }
            return null;
        }

        this.me = result;
        this.state = "ready";
        this._render();

        return result;

    }

    // Step443D: re-renders (CLAIM busy/claimed, board
    // USE/BUY) detached the focused button and dropped
    // focus to <body>. Capture its label/text inside the
    // view, rebuild, then restore the equivalent control
    // (or the status message when CLAIM becomes disabled
    // CLAIMED).
    _render() {
        const doc = this.doc;
        let focusKey = null;
        if (this.element && doc && doc.activeElement &&
                doc.activeElement !== doc.body &&
                typeof this.element.contains === "function" &&
                this.element.contains(doc.activeElement)) {
            const a = doc.activeElement;
            focusKey = (typeof a.getAttribute ===
                    "function" &&
                a.getAttribute("aria-label")) ||
                (a.textContent || "").trim() || null;
        }
        // Step451C cycle19: rebuild collapsed this section
        // and the page scroller clamped to the top on every
        // refresh/CLAIM (probe scroll 119->0). Preserve the
        // nearest scrollable ancestor across the rebuild.
        let scroller = null;
        let scrollTop = 0;
        if (this.element && doc &&
                typeof doc.defaultView?.getComputedStyle ===
                    "function") {
            let node = this.element.parentElement;
            while (node && node !== doc.body) {
                const oy = doc.defaultView
                    .getComputedStyle(node).overflowY;
                if ((oy === "auto" || oy === "scroll") &&
                        node.scrollHeight > node.clientHeight) {
                    scroller = node;
                    scrollTop = node.scrollTop;
                    break;
                }
                node = node.parentElement;
            }
        }
        this._renderInner();
        const restoreScroll = () => {
            if (scroller && scrollTop > 0 &&
                    scroller.scrollTop !== scrollTop) {
                scroller.scrollTop = scrollTop;
            }
        };
        restoreScroll();
        if (!focusKey || !doc ||
                (doc.activeElement &&
                    doc.activeElement !== doc.body) ||
                typeof this.element.querySelectorAll !==
                    "function") {
            return;
        }
        const candidates = [...this.element
            .querySelectorAll("button")].filter(
                (b) => !b.disabled);
        const keyOf = (b) => (typeof b.getAttribute ===
            "function" &&
            b.getAttribute("aria-label")) ||
            (b.textContent || "").trim();
        let target = candidates.find(
            (b) => keyOf(b) === focusKey) || null;
        if (!target) {
            const use = focusKey.match(
                /^Use (.+) board skin$/);
            if (use) {
                target = candidates.find((b) =>
                    keyOf(b) ===
                        `${use[1]} is in use`) || null;
            }
        }
        if (!target) {
            target = this._findMessage();
            if (target && typeof target.setAttribute ===
                    "function") {
                target.setAttribute("tabindex", "-1");
            }
        }
        if (target && typeof target.focus ===
                "function") {
            // preventScroll: refocusing the rebuilt control
            // must not yank the page back to it (probe:
            // back-button refocus scrolled 119->0).
            try {
                target.focus({ preventScroll: true });
            } catch {
                target.focus();
            }
            restoreScroll();
        }
    }

    _renderInner() {

        if (!this.element) {
            return;
        }

        this._stopTicking();
        this._countdowns = [];
        this.element.replaceChildren();

        const head = this._el("div", "p3d-rewards__head");
        if (typeof this.onBack === "function") {
            const back = this._el("button",
                "p3d-rewards__back", "\u2039");
            back.type = "button";
            back.setAttribute("aria-label", "Back");
            back.addEventListener("click", () =>
                this.onBack());
            this.backButton = back;
            head.appendChild(back);
        }
        head.appendChild(this._el("h3",
            "p3d-rewards__title", "Rewards"));
        if (this.balanceText) {
            head.appendChild(this._el("span",
                "p3d-rewards__bal", this.balanceText));
        }
        this.element.appendChild(head);

        if (this.state === "loading") {
            this.element.appendChild(this._el("p", "p3d-rewards__empty", "Loading rewards…"));
            return;
        }

        if (this.state === "error" || !this.me) {
            // Step449C cycle17: retry in place, like every
            // sibling scope page (Seasons Step447C) - "try
            // again from your profile" was a dead end here.
            // _retryFocus restores RETRY focus when the
            // reload fails again (loading render in between
            // drops it to BODY - probe-verified).
            this.element.appendChild(this._el(
                "p", "p3d-rewards__empty",
                "Rewards could not be loaded. " +
                "Check your connection and try again."));
            this.retryButton = this._el("button",
                "b s l p3d-btn p3d-rewards__retry", "RETRY");
            this.retryButton.type = "button";
            this.retryButton.addEventListener("click", () => {
                this._retryFocus = true;
                this.refresh();
            });
            this.element.appendChild(this.retryButton);
            if (this._retryFocus) {
                this._retryFocus = false;
                this.retryButton.focus?.();
            }
            return;
        }

        const me = this.me;

        const balance = this._el("div", "p3d-rewards__balance");
        balance.appendChild(this._el(
            "span", "", `Day streak: ${me.streak || 0}`));
        balance.appendChild(this._el(
            "span", "", `Practice tickets: ${me.practiceTickets || 0}`));
        balance.appendChild(this._el(
            "span", "", `Free challenge entries: ${me.freeChallengeEntries || 0}`));
        this.element.appendChild(balance);
        const cols = this._el("div", "p3d-rewards__cols");
        const colA = this._el("div", "p3d-rewards__col");
        const colB = this._el("div", "p3d-rewards__col");
        cols.append(colA, colB);
        this.element.appendChild(cols);

        // ---- daily reward ----
        const daily = this._el("div", "p3d-rewards__daily");
        daily.appendChild(this._el(
            "div", "p3d-rewards__name",
            me.claimedToday
                ? "Daily reward claimed — come back tomorrow"
                : "Your daily reward is ready"));
        daily.appendChild(this._el(
            "div", "p3d-rewards__sub",
            dailyRewardText(me.todayReward) +
            (me.mysteryBoxDue ? " + mystery box (7-day streak!)" : "")));
        const claim = this._el(
            "button", "p3d-rewards__action p3d-rewards__claim",
            me.claimedToday ? "CLAIMED" : "CLAIM");
        claim.disabled = Boolean(me.claimedToday || this.busy);
        claim.addEventListener("click", () => this._claim());
        daily.appendChild(claim);

        // Published box odds, before opening (plan §3).
        const oddsText = mysteryBoxOddsText(me.mysteryBoxOdds);

        if (oddsText) {
            daily.appendChild(this._el(
                "div", "p3d-rewards__sub", oddsText));
        }

        colA.appendChild(daily);

        // Step 340: spin + hourly are not live - honest SOON,
        // disabled, no invented amount or timer.
        for (const [name, sub] of [
            ["Daily spin", "The spin wheel is not open yet."],
            ["Hourly reward", "Hourly rewards are not open yet."]
        ]) {
            const soon = this._el("div", "p3d-rewards__soon");
            soon.appendChild(this._el(
                "div", "p3d-rewards__name", name));
            soon.appendChild(this._el(
                "div", "p3d-rewards__sub", sub));
            const btn = this._el(
                "button", "p3d-rewards__action p3d-rewards__soon-btn", "SOON");
            btn.disabled = true;
            soon.appendChild(btn);
            colA.appendChild(soon);
        }

        // ---- best-shot prize ----
        if (me.bestShotPrize) {
            const prize = this._el("div", "p3d-rewards__prize");
            prize.appendChild(this._el(
                "div", "p3d-rewards__name",
                me.bestShotPrize.message || "You played such a great shot"));
            prize.appendChild(this._el(
                "div", "p3d-rewards__sub",
                bestShotPrizeText(me.bestShotPrize)));
            colA.appendChild(prize);
        }

        // ---- temporary skin inventory ----
        colB.appendChild(this._el(
            "div", "p3d-rewards__subhead", "MY SKINS — TEMPORARY"));
        const skins = Array.isArray(me.temporarySkins) ? me.temporarySkins : [];
        if (skins.length === 0) {
            colB.appendChild(this._el(
                "p", "p3d-rewards__empty",
                "No temporary skins — win matches or claim daily rewards to earn one."));
        } else {
            const grid = this._el("div", "p3d-rewards__grid");
            for (const skin of skins) {
                const card = this._el("div", "p3d-rewards__card");
                card.appendChild(this._el(
                    "div", "p3d-rewards__name", skinLabel(skin.skinId)));
                card.appendChild(this._el(
                    "div", "p3d-rewards__sub",
                    `From: ${skinSourceLabel(skin.source)}`));
                const countdown = this._el(
                    "div", "p3d-rewards__countdown",
                    formatCountdown(skin.secondsLeft));
                card.appendChild(countdown);
                // Step370: a missing/invalid expiresAt must
                // not tick straight to "Expired" while the
                // server's secondsLeft is still positive -
                // anchor the countdown to secondsLeft then.
                const parsedExpiry = Date.parse(skin.expiresAt);
                this._countdowns.push({
                    node: countdown,
                    expiresAt: Number.isFinite(parsedExpiry)
                        ? parsedExpiry
                        : Date.now() +
                            Math.max(0, skin.secondsLeft || 0) * 1000
                });
                grid.appendChild(card);
            }
            colB.appendChild(grid);
            this._startTicking();
        }

        // ---- board designs ----
        colB.appendChild(this._el(
            "div", "p3d-rewards__subhead", "BOARD DESIGNS — PERMANENT"));
        const boards = Array.isArray(me.boards) ? me.boards : [];
        if (boards.length === 0) {
            colB.appendChild(this._el(
                "p", "p3d-rewards__empty", "No board designs available."));
        } else {
            const grid = this._el("div", "p3d-rewards__grid");
            for (const design of boards) {
                const card = this._el("div", "p3d-rewards__card");
                card.appendChild(this._el("div", "p3d-rewards__name", design.name));
                card.appendChild(this._el(
                    "div", "p3d-rewards__sub",
                    // Contest winner on the main board (2026-12-14):
                    // featured until the next winner is decided.
                    design.featured
                        ? "Contest winner — main board"
                        : design.source === "CONTEST"
                            ? "Contest winner — permanent"
                            // Step455E: price is preview-only while
                            // purchases are off - say SOON on it.
                            : design.owned ? "Owned — permanent"
                            : formatUsdt(design.priceUnits) +
                                (this.purchasesEnabled ? "" : " \u00b7 SOON")));
                // Step427 deep-QA: owned = USE / IN USE equip
                // tap (was a disabled OWNED button, a dead end
                // with no equip API behind it).
                const inUse = design.equipped === true ||
                    me.equippedBoard === design.id;
                const action = this._el(
                    "button", "p3d-rewards__action" +
                    (design.owned ? " p3d-rewards__owned"
                        : !this.purchasesEnabled
                            ? " p3d-rewards__buy-soon"
                            : " p3d-rewards__claim"),
                    design.owned
                        ? (inUse ? "IN USE" : "USE")
                        : !this.purchasesEnabled
                            ? "BUY \u00b7 SOON"
                            : this.confirming === design.id
                                ? "CONFIRM" : "BUY");
                action.disabled = Boolean(this.busy || inUse ||
                    (!design.owned && !this.purchasesEnabled));
                if (design.owned) {
                    action.setAttribute("aria-label", inUse
                        ? `${design.name} is in use`
                        : `Use ${design.name} board skin`);
                    action.setAttribute("aria-pressed",
                        inUse ? "true" : "false");
                }
                if (!this.purchasesEnabled && !design.owned) {
                    action.setAttribute("aria-disabled", "true");
                }
                action.addEventListener("click", () =>
                    design.owned
                        ? this._equipBoard(design)
                        : this._buyBoard(design, action));
                card.appendChild(action);
                grid.appendChild(card);
            }
            colB.appendChild(grid);
        }

        const message = this._el(
            "div", "p3d-rewards__message" +
                (this.messageKind ? ` p3d-rewards__message--${this.messageKind}` : ""),
            this.message);
        message.setAttribute?.("role", "status");
        colB.appendChild(message);

    }

    async _claim() {

        if (this.busy || !this.rewardsClient) {
            return;
        }

        this.busy = true;
        // Step370: draw the busy state - CLAIM/BUY disable
        // while the request runs, not just guard the tap.
        this._render();

        let result = null;

        try {
            result = await this.rewardsClient.claimDaily();
        } catch {
            result = null;
        }

        this.busy = false;

        if (!result || result.ok === false) {
            this._say(
                result && result.error === "ALREADY_CLAIMED"
                    ? "Already claimed today — come back tomorrow."
                    : "Claim failed. Try again.",
                "bad");
            await this.refresh();
            return;
        }

        this._say("Daily reward claimed!", "good");
        await this.refresh();

    }

    async _equipBoard(design) {

        if (this.busy || !this.rewardsClient ||
                typeof this.rewardsClient.equipBoard !== "function") {
            return;
        }

        this.busy = true;
        this._render();

        let result = null;

        try {
            result = await this.rewardsClient.equipBoard(design.id);
        } catch {
            result = null;
        }

        this.busy = false;

        if (!result || result.ok === false) {
            this._say("Could not use that board skin. " +
                "Try again.", "bad");
            await this.refresh();
            return;
        }

        this._say(`${design.name} is now your board skin.`,
            "good");
        if (typeof this.onBoardEquipped === "function") {
            this.onBoardEquipped(result.equipped || design.id);
        }
        await this.refresh();

    }

    async _buyBoard(design, button) {

        if (this.busy || design.owned ||
                !this.purchasesEnabled) {
            return;
        }

        // Buying spends real USDT: first tap arms CONFIRM.
        if (this.confirming !== design.id) {
            this.confirming = design.id;
            button.textContent = "CONFIRM";
            if (this._confirmTimer !== null && this._clearLater) {
                this._clearLater(this._confirmTimer);
            }
            if (this._setLater) {
                this._confirmTimer = this._setLater(() => {
                    this.confirming = null;
                    this._render();
                }, CONFIRM_MS);
            }
            return;
        }

        this.confirming = null;
        if (this._confirmTimer !== null && this._clearLater) {
            this._clearLater(this._confirmTimer);
        }
        this._confirmTimer = null;
        this.busy = true;
        this._render();

        let result = null;

        try {
            result = await this.rewardsClient.purchaseBoard(design.id);
        } catch {
            result = null;
        }

        this.busy = false;

        if (!result || result.ok === false) {
            this._say(
                result && result.error === "INSUFFICIENT_BALANCE"
                    ? "Not enough USDT balance for this board."
                    : "Purchase failed. Try again.",
                "bad");
            await this.refresh();
            return;
        }

        this._say(`Board design ${design.name} is yours — permanent.`, "good");
        await this.refresh();

    }

    _startTicking() {

        if (!this._setTimer || this._countdowns.length === 0) {
            return;
        }

        this._tickTimer = this._setTimer(() => {

            const now = Date.now();

            for (const item of this._countdowns) {
                item.node.textContent = formatCountdown(
                    Math.max(0, Math.floor((item.expiresAt - now) / 1000)));
            }

        }, 1000);

    }

    _stopTicking() {

        if (this._tickTimer !== null && this._clearTimer) {
            this._clearTimer(this._tickTimer);
        }

        this._tickTimer = null;

        // Step370: the CONFIRM lapse timer is NOT cleared
        // here. _render() stops ticking on every redraw, and
        // clearing the lapse timer there left an armed
        // CONFIRM armed forever after any re-render (the
        // header promise: "the confirm lapses after a few
        // seconds"). The timer survives redraws and lapses
        // on schedule; destroy() clears it.

    }

    destroy() {
        this._stopTicking();
        if (this._confirmTimer !== null && this._clearLater) {
            this._clearLater(this._confirmTimer);
        }
        this._confirmTimer = null;
    }

}
