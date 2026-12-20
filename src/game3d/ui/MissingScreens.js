// ============================================================
// MISSING SCREENS (Step 214, artboards 21-22, 25-26, 29-30,
// 36-37, 86-87) - the ten boards with no live equivalent.
// ============================================================
//
// One module, five surfaces, all honest-state:
//
//   BallInHandOverlay  21/22  left-handed ball-in-hand: the
//     FIRST FOUL tip sheet + a real PLACE CUE BALL button over
//     the live table. Placement itself stays GameplayScene's
//     placeCueBall() - this only asks. The left-handed flip is
//     applyHandedness(): a class on the HUD root whose CSS
//     mirrors power / spin / fine-aim / shoot to the other
//     thumb. The setting is the real `leftHanded` preference
//     (shared/preferences), toggled in Settings.
//   LossCareView       25/26  third loss in a row. Shown ONLY
//     when the server's own history says the last three
//     decided matches were losses (lossStreakForResult).
//     Every figure is the settled payload's or YourGame's
//     today line; a missing figure is a dash, never invented.
//     No best-shot card: no per-shot record reaches the
//     client, so that design card is omitted, not faked.
//   StreakGoalsView    29/30  day streak (LeagueClient, the
//     server counts), this week's played days and goals from
//     real match history, next streak cue from the server.
//     The streak shield and goal rewards have no server
//     behind them yet: shown SOON / no-reward-promised, never
//     as something already earned or buyable.
//   PrivateLoungeView  36/37  the challenge-waiting screen:
//     a real OPEN challenge the player created, its real
//     expiry countdown, cancel through ChallengeClient.
//     "Send again" has no server resend behind it, so it is
//     NOT rendered as a working button; the copy says the
//     invitee was notified (the server does notify private
//     invitees) and the invite stays open until expiry.
//     Free/unranked wording only when entry is really 0.
//   BuyAvatarView      86/87  honest SOON: avatar buying has
//     no price, currency or server purchase behind it (Sir
//     decision pending), so the BUY button is disabled and
//     labelled SOON, no price is invented, and the real
//     how-to-earn + real balance are shown instead. Owned /
//     in-use avatars say so and offer USE IT NOW for real.
//
// Standing rules kept: deposits OFF (nothing here sells),
// no coins in UI, practice labelled MODEL, reconnect copy
// untouched (120s lives elsewhere), Season Pass stays in
// Profile, no fake data anywhere.

import { formatUsdt } from "../../shared/money.js";
import { STAKE_TIERS } from "../../match/StakeConfig.js";
import { AVATARS, isAvatar } from "./avatars.js";
import { protoAvatar } from "./protoPage.js";
import { maskUsername } from
    "../../../shared/identity/maskUsername.js";

const STYLE_ID = "pool3d-missing-screens-style";

/* ------------------------------------------------------------
   Pure logic (tested without a DOM)
   ------------------------------------------------------------ */

const isVoidRow = (row) => Boolean(row) &&
    (row.void === true || row.status === "VOID" ||
        row.result === "VOID");

/**
 * Leading consecutive losses in newest-first history rows.
 * Void rows are skipped (they decided nothing); a win stops
 * the count. Rows without a boolean `won` stop it too - an
 * unreadable row must never extend a streak claim.
 */
export function consecutiveLosses(history) {

    if (!Array.isArray(history)) {
        return 0;
    }

    let count = 0;

    for (const row of history) {

        if (!row || isVoidRow(row)) {
            continue;
        }

        if (row.won === false) {
            count += 1;
            continue;
        }

        break;

    }

    return count;

}

/**
 * The loss streak INCLUDING the match that just ended.
 * History is read after settlement, so the current match is
 * usually already its first row; when it is not there yet
 * (read raced the write), the current loss counts once on
 * top of the rows before it. Never double-counts.
 */
export function lossStreakForResult({ history, matchId } = {}) {

    const rows = Array.isArray(history) ? history : [];
    const first = rows.find((row) => row && !isVoidRow(row));

    if (first && matchId && first.matchId === matchId) {
        return consecutiveLosses(rows);
    }

    return 1 + consecutiveLosses(rows);

}

/** Loss care shows on a real third (or later) loss in a row. */
export function shouldShowLossCare({ won, settled, streak } = {}) {
    return won === false && settled === true &&
        Number.isInteger(streak) && streak >= 3;
}

/** The venue one step below this entry fee, or null. Pure. */
export function lowerTier(entryFeeUnits, tiers = STAKE_TIERS) {

    if (!Number.isFinite(entryFeeUnits) || entryFeeUnits <= 0) {
        return null;
    }

    let best = null;

    for (const tier of tiers || []) {

        if (tier && Number.isFinite(tier.entryFeeUnits) &&
            tier.entryFeeUnits < entryFeeUnits &&
            (!best || tier.entryFeeUnits > best.entryFeeUnits)) {
            best = tier;
        }

    }

    return best;

}

/** The venue whose entry fee this is, or null (never guessed). */
export function tierForEntry(entryFeeUnits, tiers = STAKE_TIERS) {

    if (!Number.isFinite(entryFeeUnits)) {
        return null;
    }

    return (tiers || []).find(
        (tier) => tier && tier.entryFeeUnits === entryFeeUnits) ||
        null;

}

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

/** m:ss until an expiry, never negative; null if unknown. */
export function countdownText(expiresAt, nowMs = Date.now()) {

    const at = Date.parse(expiresAt || "");

    if (!Number.isFinite(at)) {
        return null;
    }

    const seconds = Math.max(0, Math.ceil((at - nowMs) / 1000));
    const m = Math.floor(seconds / 60);
    const s = String(seconds % 60).padStart(2, "0");
    return `${m}:${s}`;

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
    const expired = left === "0:00" &&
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
        format: [
            challenge.category || null,
            challenge.tier || null,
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
            ? formatUsdt(balanceUnits) : null
    };

}

/**
 * Flip the in-match controls for a left-handed player.
 * Pure DOM class toggle; the CSS below does the mirroring.
 * Returns the state applied.
 */
export function applyHandedness(root, leftHanded) {

    const on = leftHanded === true;

    if (root && root.classList &&
        typeof root.classList.toggle === "function") {
        root.classList.toggle("p3d-left-handed", on);
    }

    return on;

}

/** First-foul tip: shown once per device, then never again. */
export const BALL_IN_HAND_TIP_KEY = "arena.ballInHandTipSeen";

export function tipSeen(storage) {

    try {
        return Boolean(storage &&
            storage.getItem(BALL_IN_HAND_TIP_KEY));
    } catch {
        return false;
    }

}

export function markTipSeen(storage) {

    try {
        if (storage) {
            storage.setItem(BALL_IN_HAND_TIP_KEY, "1");
        }
    } catch {
        // Private mode: the tip may show again; never fatal.
    }

}

/* ------------------------------------------------------------
   Shared chrome + CSS (portrait / landscape / PC)
   ------------------------------------------------------------ */

const CSS = `
.ms-page{position:absolute;inset:0;overflow-y:auto;background:
 radial-gradient(90% 70% at 50% 0%,#101A0C 0%,#070A07 60%);
 color:#EEF1E8;font-family:"Barlow",system-ui,sans-serif;
 -webkit-overflow-scrolling:touch}
.ms-wrap{max-width:560px;margin:0 auto;padding:18px 16px 96px;
 display:flex;flex-direction:column;gap:14px;box-sizing:border-box}
.ms-head{display:flex;align-items:center;gap:12px}
.ms-back{min-height:44px;padding:0 16px;border-radius:10px;
 border:1px solid #283528;background:#0E140E;color:#EEF1E8;
 font:800 14px "Barlow Condensed",sans-serif;letter-spacing:.06em;
 cursor:pointer}
.ms-kicker{font:800 12px "Barlow Condensed",sans-serif;
 letter-spacing:.14em;color:#A6E23A;text-transform:uppercase}
.ms-title{font:900 30px/1.05 "Barlow Condensed",sans-serif;
 letter-spacing:.02em;text-transform:uppercase;margin:2px 0 0}
.ms-sub{color:#A9B2A2;font-size:15px;line-height:1.45;margin:0}
.ms-card{background:linear-gradient(180deg,#121A12,#0C110C);
 border:1px solid #283528;border-radius:16px;padding:16px;
 display:flex;flex-direction:column;gap:10px}
.ms-card--lime{border-color:#5E8A1C;
 background:linear-gradient(180deg,#16220F,#0C110C)}
.ms-row{display:flex;justify-content:space-between;gap:14px;
 align-items:baseline}
.ms-row+.ms-row{border-top:1px solid #1C261C;padding-top:10px}
.ms-label{color:#A9B2A2;font-size:14px}
.ms-value{font:800 17px "Barlow Condensed",sans-serif;
 letter-spacing:.03em;text-align:right}
.ms-value--red{color:#FF9B8C}.ms-value--lime{color:#C6FF5A}
.ms-big{font:900 54px/1 "Barlow Condensed",sans-serif;color:#C6FF5A}
.ms-btn{min-height:52px;border-radius:12px;border:1px solid #283528;
 background:#101810;color:#EEF1E8;cursor:pointer;padding:10px 16px;
 font:900 17px "Barlow Condensed",sans-serif;letter-spacing:.07em;
 text-transform:uppercase;text-align:center}
.ms-btn--lime{background:linear-gradient(180deg,#E2FFA6,#C6FF5A 45%,#9BE22D);
 color:#0B0F05;border-color:#5E8A1C}
.ms-btn--danger{color:#FF9B8C;border-color:#5A2F2A}
.ms-btn[disabled]{opacity:.45;cursor:not-allowed}
.ms-btn small{display:block;font:600 12px "Barlow",sans-serif;
 letter-spacing:0;text-transform:none;opacity:.85;margin-top:2px}
.ms-actions{display:flex;flex-direction:column;gap:10px}
.ms-tag{display:inline-block;align-self:flex-start;padding:3px 9px;border-radius:999px;
 border:1px solid #5E8A1C;color:#C6FF5A;
 font:800 11px "Barlow Condensed",sans-serif;letter-spacing:.12em}
.ms-tag--gold{border-color:#8A7428;color:#F7D250}
.ms-days{display:flex;gap:8px}
.ms-day{flex:1;aspect-ratio:1;max-height:56px;border-radius:12px;
 border:1px solid #283528;background:#0E140E;display:flex;
 flex-direction:column;align-items:center;justify-content:center;
 font:800 14px "Barlow Condensed",sans-serif;color:#A9B2A2}
.ms-day--played{background:#1E2E12;color:#C6FF5A;border-color:#5E8A1C}
.ms-day--today{outline:2px solid #C6FF5A;color:#EEF1E8}
.ms-goal{display:flex;flex-direction:column;gap:6px}
.ms-bar{height:8px;border-radius:99px;background:#1A241A;overflow:hidden}
.ms-bar i{display:block;height:100%;background:#C6FF5A;border-radius:99px}
.ms-seats{display:flex;align-items:center;justify-content:center;
 gap:18px;padding:8px 0}
.ms-seat{display:flex;flex-direction:column;align-items:center;gap:6px;
 font:800 14px "Barlow Condensed",sans-serif;letter-spacing:.05em}
.ms-seat .ms-state{font-size:11px;letter-spacing:.12em;color:#A9B2A2}
.ms-seat .ms-state--ready{color:#C6FF5A}
.ms-vs{font:900 22px "Barlow Condensed",sans-serif;color:#A9B2A2}
.ms-count{font:900 34px/1 "Barlow Condensed",sans-serif;color:#F7D250}
.ms-avatar-hero{display:flex;justify-content:center;padding:10px 0 2px;
 font-size:22px}
.ms-note{color:#A9B2A2;font-size:13px;line-height:1.5;margin:0}
.ms-status{min-height:1.2em;color:#F7D250;font-size:14px}
@media (orientation:landscape) and (max-height:560px){
 .ms-wrap{max-width:980px;padding:12px 18px 28px}
 .ms-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;
  align-items:start}
 .ms-title{font-size:26px}.ms-big{font-size:42px}
 .ms-actions{flex-direction:row;flex-wrap:wrap}
 .ms-actions .ms-btn{flex:1 1 180px}
}
@media (min-width:1000px){
 .ms-wrap{max-width:880px;padding-top:34px}
 .ms-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;
  align-items:start}
 .ms-actions{flex-direction:row;flex-wrap:wrap}
 .ms-actions .ms-btn{flex:1 1 200px}
}
/* Ball-in-hand overlay + first-foul tip (21/22) */
.ms-bih{position:absolute;inset:0;pointer-events:none;z-index:7;
 display:none}
.ms-bih--show{display:block}
.ms-bih__place{position:absolute;left:50%;bottom:calc(150px +
 env(safe-area-inset-bottom));transform:translateX(-50%);
 pointer-events:auto;min-width:210px;min-height:54px;
 border-radius:14px;border:1px solid #5E8A1C;cursor:pointer;
 background:linear-gradient(180deg,#E2FFA6,#C6FF5A 45%,#9BE22D);
 color:#0B0F05;font:900 19px "Barlow Condensed",sans-serif;
 letter-spacing:.08em;box-shadow:0 8px 24px rgba(0,0,0,.55)}
.ms-bih__tip{position:absolute;left:50%;bottom:calc(220px +
 env(safe-area-inset-bottom));transform:translateX(-50%);
 width:min(420px,calc(100vw - 32px));pointer-events:auto;
 background:linear-gradient(180deg,#121A12,#0C110C);
 border:1px solid #5E8A1C;border-radius:16px;padding:16px;
 color:#EEF1E8;font-family:"Barlow",system-ui,sans-serif;
 box-shadow:0 12px 32px rgba(0,0,0,.6);box-sizing:border-box}
.ms-bih__tip p{margin:6px 0 12px;line-height:1.45;font-size:15px}
.ms-bih__got{min-height:46px;width:100%;border-radius:11px;
 border:1px solid #5E8A1C;cursor:pointer;color:#0B0F05;
 background:linear-gradient(180deg,#E2FFA6,#C6FF5A 45%,#9BE22D);
 font:900 16px "Barlow Condensed",sans-serif;letter-spacing:.08em}
@media (orientation:landscape) and (max-height:560px){
 .ms-bih__place{bottom:calc(96px + env(safe-area-inset-bottom))}
 .ms-bih__tip{bottom:auto;top:64px;width:min(380px,60vw)}
}
/* Left-handed flip: mirror the thumb controls. Power and spin
   swap sides, fine-aim swaps, SHOOT mirrors off centre the
   other way, and the PLACE button stays centred. */
.p3d-left-handed .p3d-power{left:28px;right:auto}
.p3d-left-handed .p3d-power__label{left:auto;right:64px;
 text-align:right}
.p3d-left-handed .p3d-english{left:max(10px,env(safe-area-inset-left));
 right:auto}
.p3d-left-handed .p3d-english__presets{left:0;right:auto;
 justify-content:flex-start}
.p3d-left-handed .p3d-shoot{transform:translateX(calc(-50% - 96px))}
@media (max-width:900px){
 .p3d-left-handed .p3d-shoot{transform:translateX(calc(-50% - 58px))}
 .p3d-left-handed .p3d-english{left:max(10px,env(safe-area-inset-left));
  right:auto}
}
@media (orientation:portrait) and (max-width:700px){
 .p3d-left-handed .p3d-fineaim{left:max(4px,env(safe-area-inset-left));
  right:auto}
 .p3d-left-handed .p3d-power{left:calc(44px +
  env(safe-area-inset-left));right:auto}
 .p3d-left-handed .p3d-power__label{right:calc(78px +
  env(safe-area-inset-right));left:auto}
}
@media (orientation:landscape) and (max-height:520px){
 .p3d-left-handed .p3d-fineaim{right:calc(max(6px,
  env(safe-area-inset-right)) + 10px);left:auto}
 .p3d-left-handed .p3d-english{right:max(10px,env(safe-area-inset-right));
  left:auto}
 .p3d-left-handed .p3d-english__presets{right:0;left:auto;
  justify-content:flex-end}
}
`;

function ensureStyle(doc) {

    if (!doc || typeof doc.getElementById !== "function" ||
        doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.body).appendChild(style);

}

class BaseView {

    constructor(options = {}) {

        this.doc = options.document ||
            (typeof document !== "undefined" ? document : null);
        this.onBack = options.onBack || null;
        this.element = null;

        if (this.doc) {
            ensureStyle(this.doc);
            this.element = this._el("div", "ms-page");
            this.wrap = this._el("div", "ms-wrap");
            this.element.appendChild(this.wrap);
        }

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

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    _head(kicker, title, sub) {

        const head = this._el("div", "ms-head");
        const back = this._el("button", "ms-back", "‹ Back");
        back.type = "button";
        back.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });
        this.backButton = back;
        const words = this._el("div");
        words.append(
            this._el("div", "ms-kicker", kicker),
            this._el("h1", "ms-title", title));
        head.append(back, words);
        this.wrap.appendChild(head);

        if (sub) {
            this.wrap.appendChild(this._el("p", "ms-sub", sub));
        }

    }

    _card(cls) {

        const card = this._el("div",
            `ms-card${cls ? ` ${cls}` : ""}`);
        return card;

    }

    _row(label, value, valueCls) {

        const row = this._el("div", "ms-row");
        row.append(
            this._el("span", "ms-label", label),
            this._el("span",
                `ms-value${valueCls ? ` ${valueCls}` : ""}`,
                value));
        return row;

    }

    _button(label, cls, onClick, small) {

        const button = this._el("button",
            `ms-btn${cls ? ` ${cls}` : ""}`);
        button.type = "button";
        button.appendChild(this._el("span", null, label));

        if (small) {
            button.appendChild(this._el("small", null, small));
        }

        if (typeof onClick === "function") {
            button.addEventListener("click", onClick);
        }

        return button;

    }

    _clear() {

        if (this.wrap) {
            this.wrap.replaceChildren();
        }

    }

}

/* ------------------------------------------------------------
   21/22 Ball in hand, left-handed
   ------------------------------------------------------------ */

export class BallInHandOverlay {

    /**
     * @param {object} options
     * @param {Function} options.onPlace - asks the scene to
     *   place the cue ball (GameplayScene.placeCueBall)
     * @param {object} [options.storage] - localStorage-like
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        this.doc = options.document ||
            (typeof document !== "undefined" ? document : null);
        this.onPlace = options.onPlace || null;
        this.storage = options.storage ||
            (typeof localStorage !== "undefined"
                ? localStorage : null);
        this.element = null;
        this.visible = false;

        if (this.doc) {

            ensureStyle(this.doc);
            this.element = this.doc.createElement("div");
            this.element.className = "ms-bih";

            this.tipEl = this.doc.createElement("div");
            this.tipEl.className = "ms-bih__tip";
            const kicker = this.doc.createElement("div");
            kicker.className = "ms-kicker";
            kicker.textContent = "First foul · quick tip";
            const words = this.doc.createElement("p");
            words.textContent =
                "Your opponent fouled, so the cue ball is in " +
                "your hand. Drag it anywhere legal on the " +
                "table, then tap Place cue ball.";
            const got = this.doc.createElement("button");
            got.type = "button";
            got.className = "ms-bih__got";
            got.textContent = "GOT IT";
            got.addEventListener("click", () => {
                markTipSeen(this.storage);
                this.tipEl.style.display = "none";
            });
            this.gotButton = got;
            this.tipEl.append(kicker, words, got);

            this.placeButton = this.doc.createElement("button");
            this.placeButton.type = "button";
            this.placeButton.className = "ms-bih__place";
            this.placeButton.textContent = "PLACE CUE BALL";
            this.placeButton.addEventListener("click", () => {
                if (typeof this.onPlace === "function") {
                    this.onPlace();
                }
            });

            this.element.append(this.tipEl, this.placeButton);

        }

    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    /** Show while ball-in-hand is really active; hide after. */
    setActive(active) {

        this.visible = active === true;

        if (this.element && this.element.classList) {
            this.element.classList.toggle(
                "ms-bih--show", this.visible);
        }

        if (this.visible && this.tipEl) {
            this.tipEl.style.display =
                tipSeen(this.storage) ? "none" : "";
        }

        return this.visible;

    }

}

/* ------------------------------------------------------------
   25/26 Loss, third in a row
   ------------------------------------------------------------ */

export class LossCareView extends BaseView {

    /**
     * Callbacks: onPractice, onLowerVenue(tier), onLimits,
     * onRematch, onHome. Data arrives via show(model) where
     * model = { streak, opponentName, entryFeeUnits,
     * ratingBefore, rating, ratingDelta, balanceUnits,
     * today: {matches, minutes, netUnits} | null }
     */
    constructor(options = {}) {

        super(options);
        this.options = options;
        this.model = null;

        if (this.doc) {
            this._render();
        }

    }

    show(model) {

        this.model = model || null;
        this._render();
        return Boolean(this.model);

    }

    _render() {

        if (!this.doc) {
            return;
        }

        this._clear();
        const m = this.model || {};
        const tier = tierForEntry(m.entryFeeUnits);
        const lower = lowerTier(m.entryFeeUnits);
        const who = m.opponentName
            ? maskUsername(m.opponentName) : null;

        this._head(
            tier ? `${tier.name} · 1 on 1` : "1 on 1",
            who ? `${who} won this one` : "That one got away",
            "Good game. Here's how it went.");

        const grid = this._el("div", "ms-grid");
        const facts = this._card();
        facts.append(
            this._row("Your entry",
                Number.isFinite(m.entryFeeUnits)
                    ? `${formatUsdt(m.entryFeeUnits)}, ` +
                        "not returned"
                    : "—", "ms-value--red"),
            this._row("Rating",
                Number.isFinite(m.ratingBefore) &&
                Number.isFinite(m.rating)
                    ? `${m.ratingBefore} → ${m.rating}` +
                        (Number.isFinite(m.ratingDelta)
                            ? ` (${m.ratingDelta > 0 ? "+" : ""}` +
                                `${m.ratingDelta})`
                            : "")
                    : "—"),
            this._row("Balance",
                Number.isFinite(m.balanceUnits)
                    ? formatUsdt(m.balanceUnits) : "—"));
        grid.appendChild(facts);

        const care = this._card("ms-card--lime");
        const streak = Number.isInteger(m.streak) ? m.streak : 3;
        care.append(
            this._el("span", "ms-tag",
                streak === 3
                    ? "Three losses in a row"
                    : `${streak} losses in a row`),
            this._el("p", "ms-sub",
                "That happens to everyone. If you'd like " +
                "something lighter for the next game:"));
        grid.appendChild(care);
        this.wrap.appendChild(grid);

        const actions = this._el("div", "ms-actions");
        actions.appendChild(this._button(
            "Free practice", "ms-btn--lime",
            () => this.options.onPractice?.(),
            "Against the MODEL computer. No USDT in or out."));

        if (lower) {
            actions.appendChild(this._button(
                lower.name, "",
                () => this.options.onLowerVenue?.(lower),
                `${formatUsdt(lower.entryFeeUnits)} entry, ` +
                    "a lighter table."));
        }

        actions.appendChild(this._button(
            "Take a break", "",
            () => this.options.onLimits?.(),
            "Set a limit or pause paid matches. " +
                "Practice stays open."));
        this.wrap.appendChild(actions);

        const next = this._el("div", "ms-actions");
        const rematch = this._button(
            Number.isFinite(m.entryFeeUnits) &&
            m.entryFeeUnits > 0
                ? `Rematch · ${formatUsdt(m.entryFeeUnits)}`
                : "Rematch",
            "", () => this.options.onRematch?.());
        this.rematchButton = rematch;
        next.append(rematch, this._button(
            "Home", "ms-btn--lime",
            () => this.options.onHome?.()));
        this.wrap.appendChild(next);

        const today = m.today;
        const todayText = today &&
            Number.isFinite(today.matches)
            ? `Today: ${today.matches} ` +
                `${today.matches === 1 ? "match" : "matches"}` +
                (Number.isFinite(today.minutes)
                    ? ` · ${today.minutes} min` : "") +
                (Number.isFinite(today.netUnits)
                    ? ` · net ${formatUsdt(today.netUnits,
                        { sign: true })}`
                    : "")
            : "Today's totals are not available yet.";
        const foot = this._el("div", "ms-row");
        foot.append(
            this._el("span", "ms-label", todayText),
            this._button("Set a limit", "",
                () => this.options.onLimits?.()));
        this.wrap.appendChild(foot);

    }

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
     */
    constructor(options = {}) {

        super(options);
        this.options = options;
        this.model = null;
        this.state = "idle";

        if (this.doc) {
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
        this._head("8BallX", "Streak and goals",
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

        const streakCard = this._card("ms-card--lime");
        const top = this._el("div", "ms-row");
        top.append(
            this._el("span", "ms-big",
                m.dayStreak === null ? "—" : String(m.dayStreak)),
            this._el("span", "ms-tag", "Day streak"));
        streakCard.appendChild(top);
        streakCard.appendChild(this._el("p", "ms-sub",
            m.dayStreak === null
                ? "Your streak could not be loaded."
                : m.todayPlayed
                    ? "Today already counts. Free practice " +
                        "counts too."
                    : `Play any game today to make it ` +
                        `${m.dayStreak + 1}. Free practice counts.`));

        const days = this._el("div", "ms-days");
        for (const day of m.days) {
            days.appendChild(this._el("span",
                "ms-day" +
                (day.played ? " ms-day--played" : "") +
                (day.today ? " ms-day--today" : ""),
                day.today ? "•" : day.letter));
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
        streakCard.appendChild(this._el("p", "ms-note",
            "Streak shield · SOON — a shield that covers one " +
            "missed day is not live yet, and it can't be bought."));
        grid.appendChild(streakCard);

        const goalsCard = this._card();
        goalsCard.append(
            this._el("span", "ms-kicker", "This week's goals"),
            this._el("p", "ms-note", "New goals on Monday."));

        for (const goal of m.goals) {

            const box = this._el("div", "ms-goal");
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
            box.append(row, bar);
            goalsCard.appendChild(box);

        }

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
            "Against the MODEL computer, free."));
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

        this._head("Private lounge",
            model.state === "accepted"
                ? "Your table is ready"
                : model.state === "expired"
                    ? "Invite expired"
                    : `Waiting for ${whoText}`,
            model.free
                ? "Friendly · free · unranked"
                : "Private challenge · your stake is held " +
                    "until they join or you cancel");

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
        const seat = (name, state, ready) => {
            const box = this._el("div", "ms-seat");
            box.append(
                this._el("span", null, name),
                this._el("span",
                    `ms-state${ready ? " ms-state--ready" : ""}`,
                    state));
            return box;
        };
        seatRow.append(
            seat("You", "READY", true),
            this._el("span", "ms-vs", "VS"),
            seat(whoText,
                model.state === "accepted" ? "JOINED"
                    : "INVITE SENT",
                model.state === "accepted"));
        seats.appendChild(seatRow);

        if (model.state === "waiting") {
            const row = this._el("div", "ms-row");
            this.countEl = this._el("span", "ms-count",
                model.countdown || "—");
            row.append(
                this._el("span", "ms-label", "Invite open"),
                this.countEl);
            seats.appendChild(row);
            seats.appendChild(this._el("p", "ms-note",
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
        rules.appendChild(this._el("p", "ms-note",
            model.free
                ? "Same table and shot clock as ranked games. " +
                    "No USDT in or out, and your rating stays put."
                : "Cancel, or let it expire, and your entry " +
                    "comes back in full."));
        grid.appendChild(rules);
        this.wrap.appendChild(grid);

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

        this._head("Avatar · looks only",
            model ? model.name : "Buy an avatar",
            "It changes nothing about how a shot plays.");

        if (!model) {

            const card = this._card();
            card.appendChild(this._el("p", "ms-sub",
                "Pick an avatar in the shop to see it here."));
            this.wrap.appendChild(card);
            return;

        }

        const grid = this._el("div", "ms-grid");
        const hero = this._card("ms-card--lime");
        const art = this._el("div", "ms-avatar-hero");
        try {
            art.appendChild(protoAvatar(
                this.doc, model.id, model.name, 7));
        } catch {
            art.appendChild(this._el("span", "ms-big", "8"));
        }
        hero.append(art,
            this._el("span",
                `ms-tag${model.owned ? "" : " ms-tag--gold"}`,
                model.inUse ? "In use"
                    : model.owned ? "Owned" : "Locked"));
        grid.appendChild(hero);

        const facts = this._card();
        facts.append(
            this._row("Price", "Not set yet"),
            ...(model.tier && model.tier !== "default"
                ? [this._row("Availability",
                    "Earned, never sold")]
                : []),
            this._row("Your balance now",
                model.balanceText || "—"),
            this._row("How to earn it", model.howToEarn));
        facts.appendChild(this._el("p", "ms-note",
            model.owned
                ? "This avatar is already yours. No purchase " +
                    "is needed."
                : "Buying avatars is not open yet — no price " +
                    "has been set and nothing can be charged. " +
                    "Earn it by playing, as above."));
        grid.appendChild(facts);
        this.wrap.appendChild(grid);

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
                model.buyLabel, "ms-btn--lime", null,
                "Avatar buying opens later. Nothing is charged.");
            this.buyButton.disabled = true;
            this.buyButton.setAttribute("aria-disabled", "true");
            actions.appendChild(this.buyButton);
        }

        this.wrap.appendChild(actions);

        if (this.status) {
            this.wrap.appendChild(
                this._el("p", "ms-status", this.status));
        }

    }

}
