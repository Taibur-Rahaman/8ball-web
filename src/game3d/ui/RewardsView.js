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
     * @param {object} options.rewardsClient - me / claimDaily / purchaseBoard
     * @param {Document} [options.document]
     * @param {Function} [options.setInterval] - wrapped, like CueShop's timers
     * @param {Function} [options.clearInterval]
     * @param {Function} [options.setTimeout]
     * @param {Function} [options.clearTimeout]
     */
    constructor(options = {}) {

        const {
            rewardsClient = null,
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
            this.state = "error";
            this._render();
            return null;
        }

        this.me = result;
        this.state = "ready";
        this._render();

        return result;

    }

    _render() {

        if (!this.element) {
            return;
        }

        this._stopTicking();
        this._countdowns = [];
        this.element.replaceChildren();

        this.element.appendChild(
            this._el("h3", "p3d-section__title", "REWARDS"));

        if (this.state === "loading") {
            this.element.appendChild(this._el("p", "p3d-rewards__empty", "Loading rewards…"));
            return;
        }

        if (this.state === "error" || !this.me) {
            this.element.appendChild(this._el(
                "p", "p3d-rewards__empty",
                "Rewards could not be loaded. Try again from your profile."));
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
            "button", "p3d-btn p3d-rewards__action",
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

        this.element.appendChild(daily);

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
                "button", "p3d-btn p3d-rewards__action", "SOON");
            btn.disabled = true;
            soon.appendChild(btn);
            this.element.appendChild(soon);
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
            this.element.appendChild(prize);
        }

        // ---- temporary skin inventory ----
        this.element.appendChild(this._el(
            "div", "p3d-rewards__subhead", "MY SKINS — TEMPORARY"));
        const skins = Array.isArray(me.temporarySkins) ? me.temporarySkins : [];
        if (skins.length === 0) {
            this.element.appendChild(this._el(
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
            this.element.appendChild(grid);
            this._startTicking();
        }

        // ---- board designs ----
        this.element.appendChild(this._el(
            "div", "p3d-rewards__subhead", "BOARD DESIGNS — PERMANENT"));
        const boards = Array.isArray(me.boards) ? me.boards : [];
        if (boards.length === 0) {
            this.element.appendChild(this._el(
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
                            : design.owned ? "Owned — permanent" : formatUsdt(design.priceUnits)));
                const action = this._el(
                    "button", "p3d-btn p3d-rewards__action",
                    design.owned ? "OWNED"
                        : !this.purchasesEnabled
                            ? "BUY \u00b7 SOON"
                            : this.confirming === design.id
                                ? "CONFIRM" : "BUY");
                action.disabled = Boolean(design.owned ||
                    this.busy || !this.purchasesEnabled);
                if (!this.purchasesEnabled && !design.owned) {
                    action.setAttribute("aria-disabled", "true");
                }
                action.addEventListener("click", () =>
                    this._buyBoard(design, action));
                card.appendChild(action);
                grid.appendChild(card);
            }
            this.element.appendChild(grid);
        }

        const message = this._el(
            "div", "p3d-rewards__message" +
                (this.messageKind ? ` p3d-rewards__message--${this.messageKind}` : ""),
            this.message);
        this.element.appendChild(message);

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
