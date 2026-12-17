import { paintAvatar } from "./avatars.js";
import { paintBadge } from "./badges.js";
import {
    partnerBadgeLabel
} from "../../../shared/identity/partnerBadge.js";
import RankManager from "../../ranking/RankManager.js";
import { formatUsdt, UNITS_PER_USDT } from "../../shared/money.js";

import { ensureOverlayStyles } from "./overlayPrimitive.js";

import { initialsFor } from "./initials.js";

// ============================================================
// LEADERBOARD VIEW
// ============================================================
//
// The global ladder: a podium for the top three, a compact list
// for everyone else, and the signed-in player pinned to the
// bottom of the screen (2026-12-07 redesign).
//
// ---- THE ORDER IS THE SERVER'S ----
// Rows are rendered in the order they arrive and every position
// number comes from the payload. There is no sort() anywhere in
// this file. A client that reordered the ladder would show a
// different table from the one the server ranks players by, and
// on a competitive ladder that is a correctness bug, not a
// display preference.
//
// The podium does not change that. Its three steps are the first
// three entries of page 1, in the DOM in the order they arrived;
// CSS `order` is what stands #2 to the left of #1 and #3 to the
// right. Every entry is still exactly one .p3d-board__row, podium
// or list, so "one row per entry, in received order" holds for
// the whole ladder.
//
// ---- "YOU" ----
// The pinned bar shows the position the SERVER counted for the
// signed-in player (`me` on the payload, same filter and order as
// the pages). If an older server sends no `me`, the bar appears
// only when the player is on the page being shown, with that
// row's own position. A position is never worked out here.
//
// ---- TABS ----
// Every tab is a server ordering: RATING (the ladder), THIS
// WEEK (the league) and TOP WINNERS (lifetime gross winnings,
// plan §1 2026-12-15). A tab that re-sorted the current page
// client-side would be a lie - it would sort twenty rows out
// of thousands and present it as a global ranking - so there
// is no such tab. (The old WINS / WIN RATE SOON placeholders
// retired when TOP WINNERS landed; three real tabs fit a
// phone, five did not.)
//
// ---- TOTAL WON ----
// Every rating/winnings row, the podium and the pinned "you"
// bar show TOTAL WON: gross lifetime payout, rounded to whole
// USDT by the server, labelled "Total won" and never "profit"
// (it includes the player's own returned stakes). Names
// arrive already starred for strangers ("Rah***s42"); this
// view never stars or un-stars anything itself.
//
// ---- STYLE ORDER ----
// The shared overlay primitive (.p3d-scrim / .p3d-panel) is
// injected before this sheet, so on any property both declare
// this sheet wins the tie without !important. The arena theme
// sheet, kept last in <head>, makes the screen an opaque page
// (no table behind it) and full-bleed on phones.

const STYLE_ID = "pool3d-leaderboard-style";

const CSS = `
.p3d-board {
    --p3d-gold: #e9c877;
    --lb-lime: var(--arena-lime, #C6FF5A);
    --lb-gold: var(--arena-gold, #F7D250);
    --lb-silver: #cfd6dd;
    --lb-bronze: #d58f58;
    --lb-text: var(--arena-text, #EDEFE8);
    --lb-dim: rgba(237, 239, 232, 0.52);
    --lb-line: rgba(237, 239, 232, 0.08);
    --lb-display: var(--arena-font-display, system-ui, sans-serif);
    --lb-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.55);
    transition: opacity 280ms ease;
}
.p3d-board__card {
    min-width: clamp(240px, 26vw, 380px);
    width: min(720px, 96vw);
    max-width: calc(100vw - 24px);
    max-height: 92vh;
    overflow-y: auto;
    overflow-x: hidden;
    text-align: left;
    padding: clamp(14px, 2vw, 24px);
    border-radius: 14px;
    background: rgba(20, 15, 12, 0.94);
    color: var(--lb-text);
}

/* ---- head ---- */
.p3d-board__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 16px;
}
.p3d-board__titles { min-width: 0; }
.p3d-board__eyebrow {
    font: 700 11px/1 var(--lb-body);
    letter-spacing: 0.24em;
    color: var(--lb-lime);
    margin-bottom: 6px;
}
.p3d-board__title {
    font-family: var(--lb-display);
    font-style: italic;
    font-weight: 800;
    font-size: clamp(30px, 5vw, 44px);
    line-height: 0.95;
    letter-spacing: 0.01em;
    color: #fff;
    text-shadow: 0 2px 18px rgba(0, 0, 0, 0.6);
    white-space: nowrap;
}

/* ---- tabs: one segmented control ---- */
.p3d-board__tabs {
    display: flex;
    gap: 4px;
    padding: 4px;
    margin-bottom: 8px;
    border-radius: 14px;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid var(--lb-line);
}
.p3d-board__tab {
    flex: 1 1 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 40px;
    padding: 0 8px;
    border-radius: 10px;
    font: 800 12px/1 var(--lb-body);
    letter-spacing: 0.12em;
    color: var(--lb-dim);
    white-space: nowrap;
}
.p3d-board__tab--on {
    background: linear-gradient(180deg, #d9ff83, #9be22d);
    color: #0b1205;
    box-shadow: 0 6px 18px rgba(155, 226, 45, 0.25);
}
.p3d-board__tab--off { opacity: 0.6; }
.p3d-board__tab--soon { cursor: not-allowed; }
.p3d-board__tab--current { cursor: default; }
.p3d-board__soon {
    font-size: 8px;
    letter-spacing: 0.1em;
    padding: 3px 5px;
    border-radius: 5px;
    border: 1px solid rgba(255, 255, 255, 0.14);
}

/* ---- avatars: initials in a ring ---- */
.p3d-board__ava {
    flex: none;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font: 800 13px/1 var(--lb-display);
    letter-spacing: 0.02em;
    color: #fff;
    background: radial-gradient(circle at 35% 30%, #2b3227, #0b0e0a 72%);
    border: 2px solid rgba(237, 239, 232, 0.25);
}

/* ---- podium ---- */
.p3d-board__podium {
    display: flex;
    align-items: flex-end;
    justify-content: center;
    gap: clamp(8px, 2vw, 16px);
    padding: 22px 0 4px;
    margin-bottom: 18px;
}
.p3d-board__step {
    flex: 1 1 0;
    min-width: 0;
    max-width: 200px;
    display: flex;
    flex-direction: column;
    align-items: center;
}
.p3d-board__step--1 { order: 2; }
.p3d-board__step--2 { order: 1; }
.p3d-board__step--3 { order: 3; }
.p3d-board__crown {
    width: 28px;
    height: 17px;
    margin-bottom: 6px;
    background: var(--lb-gold);
    clip-path: polygon(0 100%, 0 22%, 26% 58%, 50% 0, 74% 58%, 100% 22%, 100% 100%);
    filter: drop-shadow(0 0 8px rgba(247, 210, 80, 0.7));
}
.p3d-board__step .p3d-board__ava {
    width: 62px;
    height: 62px;
    font-size: 21px;
    border-width: 3px;
}
.p3d-board__step--1 .p3d-board__ava {
    width: 80px;
    height: 80px;
    font-size: 26px;
    box-shadow: 0 0 0 5px rgba(247, 210, 80, 0.1),
        0 0 28px rgba(247, 210, 80, 0.45);
}
.p3d-board__step-name {
    max-width: 100%;
    margin-top: 9px;
    font: 800 14px/1.1 var(--lb-display);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: #fff;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.p3d-board__step-sub {
    margin-top: 4px;
    font: 700 10px/1 var(--lb-body);
    letter-spacing: 0.12em;
    color: var(--lb-dim);
    white-space: nowrap;
}
.p3d-board__block {
    width: 100%;
    margin-top: 10px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    border-radius: 12px 12px 4px 4px;
    border: 1px solid rgba(207, 214, 221, 0.22);
    background: linear-gradient(180deg, rgba(207, 214, 221, 0.16), rgba(207, 214, 221, 0.02));
}
.p3d-board__step--1 .p3d-board__block {
    height: 108px;
    border-color: rgba(247, 210, 80, 0.5);
    background: linear-gradient(180deg, rgba(247, 210, 80, 0.3), rgba(247, 210, 80, 0.03));
    box-shadow: 0 -6px 30px rgba(247, 210, 80, 0.12);
}
.p3d-board__step--2 .p3d-board__block { height: 80px; }
.p3d-board__step--3 .p3d-board__block {
    height: 66px;
    border-color: rgba(213, 143, 88, 0.4);
    background: linear-gradient(180deg, rgba(213, 143, 88, 0.24), rgba(213, 143, 88, 0.02));
}
.p3d-board__place {
    font: italic 800 30px/1 var(--lb-display);
    color: var(--lb-silver);
}
.p3d-board__step--1 .p3d-board__place {
    font-size: 38px;
    color: var(--lb-gold);
}
.p3d-board__step--3 .p3d-board__place { color: var(--lb-bronze); }
.p3d-board__pts {
    margin-top: 5px;
    font: 700 11px/1 var(--lb-body);
    letter-spacing: 0.06em;
    color: rgba(237, 239, 232, 0.75);
}
.p3d-board__step.p3d-board__row--me .p3d-board__ava {
    border-color: var(--lb-lime);
    box-shadow: 0 0 0 4px rgba(198, 255, 90, 0.14),
        0 0 24px rgba(198, 255, 90, 0.4);
}
.p3d-board__step.p3d-board__row--me .p3d-board__step-name {
    color: var(--lb-lime);
}

/* ---- list ---- */
.p3d-board__headrow,
.p3d-board__list .p3d-board__row,
.p3d-board__you {
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr) 58px 104px 74px;
    align-items: center;
    gap: 10px;
}
/* THIS WEEK carries no winnings figure, so its rows keep the
   four-column shape instead of a column of dashes. */
.p3d-board__body--week .p3d-board__headrow,
.p3d-board__body--week .p3d-board__list .p3d-board__row,
.p3d-board__youslot--week .p3d-board__you {
    grid-template-columns: 44px minmax(0, 1fr) 66px 74px;
}
.p3d-board__headrow {
    padding: 0 14px 8px;
    font: 700 10px/1 var(--lb-body);
    letter-spacing: 0.16em;
    color: var(--lb-dim);
}
.p3d-board__headrow > :nth-child(3),
.p3d-board__headrow > :nth-child(4),
.p3d-board__headrow > :nth-child(5) { text-align: right; }
.p3d-board__list .p3d-board__row {
    min-height: 58px;
    padding: 8px 14px;
    margin-bottom: 6px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.025);
    border: 1px solid var(--lb-line);
}
.p3d-board__list .p3d-board__row--me {
    border-color: rgba(198, 255, 90, 0.55);
    background: rgba(198, 255, 90, 0.07);
    box-shadow: 0 0 22px rgba(198, 255, 90, 0.1);
}
.p3d-board__pos {
    font: italic 800 17px/1 var(--lb-display);
    color: var(--lb-dim);
}
.p3d-board__who {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
}
.p3d-board__names { min-width: 0; }
.p3d-board__name-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.p3d-board__featured-badge { width: 20px; height: 20px; flex: 0 0 auto; }
.p3d-board__partner-badge {
    flex: 0 0 auto;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid rgba(255, 176, 66, 0.65);
    color: #ffb042;
    font: 800 9px/1.4 var(--lb-body);
    letter-spacing: 0.08em;
    text-transform: uppercase;
}
.p3d-board__player {
    font: 700 14px/1.2 var(--lb-body);
    color: #fff;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.p3d-board__sub {
    margin-top: 3px;
    font: 700 10px/1 var(--lb-body);
    letter-spacing: 0.08em;
    color: var(--lb-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.p3d-board__tier { font-weight: 800; }
.p3d-board__wl {
    text-align: right;
    font: 700 13px/1 var(--lb-body);
    color: rgba(237, 239, 232, 0.72);
    white-space: nowrap;
}
.p3d-board__rating {
    text-align: right;
    font: 800 17px/1 var(--lb-display);
    color: #fff;
    white-space: nowrap;
}
.p3d-board__won {
    text-align: right;
    font: 700 13px/1 var(--lb-body);
    color: var(--lb-gold);
    white-space: nowrap;
}
.p3d-board__step-won {
    margin-top: 3px;
    font: 700 10px/1 var(--lb-body);
    letter-spacing: 0.06em;
    color: var(--lb-gold);
    white-space: nowrap;
}

/* ---- you, pinned ----
 * The SLOT sticks, not the bar: a sticky box cannot leave its
 * parent, and the slot is a direct child of the scrolling card.
 * It also carries the card's bottom room (the arena theme gives
 * the card none), because a sticky box stops at the scroller's
 * padding and rows would show through underneath it. */
.p3d-board__youslot {
    position: sticky;
    bottom: 0;
    z-index: 2;
    padding-bottom: calc(14px + env(safe-area-inset-bottom, 0px));
    background: var(--arena-bg, #050605);
}
.p3d-board__you {
    min-height: 62px;
    margin-top: 12px;
    padding: 10px 14px;
    border-radius: 14px;
    border: 1px solid rgba(198, 255, 90, 0.6);
    background: linear-gradient(180deg, rgba(22, 30, 13, 0.97), rgba(9, 12, 7, 0.98));
    box-shadow: 0 -12px 30px rgba(0, 0, 0, 0.6),
        0 0 24px rgba(198, 255, 90, 0.16);
}
.p3d-board__you .p3d-board__pos { color: var(--lb-lime); }
.p3d-board__you .p3d-board__ava { border-color: var(--lb-lime); }

/* ---- loading / pager ---- */
.p3d-board__skel {
    height: 58px;
    margin-bottom: 6px;
    border-radius: 12px;
    background: linear-gradient(90deg, rgba(255,255,255,0.02), rgba(255,255,255,0.06), rgba(255,255,255,0.02));
    background-size: 200% 100%;
    animation: p3d-board-shimmer 1.2s linear infinite;
}
@keyframes p3d-board-shimmer {
    from { background-position: 100% 0; }
    to { background-position: -100% 0; }
}
.p3d-board__pager {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 12px;
}
.p3d-board__page {
    font: 700 11px/1 var(--lb-body);
    letter-spacing: 0.18em;
    color: var(--lb-dim);
}

/* ---- phones ---- */
@media (max-width: 900px) {
    .p3d-board__card {
        width: 100vw;
        max-width: 100vw;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(12px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-board__card { max-height: 100dvh; }
    }
    .p3d-board__title { font-size: 32px; }
    .p3d-board__headrow,
    .p3d-board__list .p3d-board__row,
    .p3d-board__you {
        grid-template-columns: 34px minmax(0, 1fr) 40px 78px 50px;
        gap: 8px;
    }
    .p3d-board__body--week .p3d-board__headrow,
    .p3d-board__body--week .p3d-board__list .p3d-board__row,
    .p3d-board__youslot--week .p3d-board__you {
        grid-template-columns: 34px minmax(0, 1fr) 46px 56px;
    }
    .p3d-board__won { font-size: 11px; }
    .p3d-board__tab { font-size: 11px; letter-spacing: 0.06em; }
    .p3d-board__headrow { padding: 0 10px 8px; }
    .p3d-board__list .p3d-board__row,
    .p3d-board__you { padding: 8px 10px; }
    .p3d-board__ava { width: 32px; height: 32px; font-size: 12px; }
    .p3d-board__step .p3d-board__ava { width: 54px; height: 54px; font-size: 18px; }
    .p3d-board__step--1 .p3d-board__ava { width: 68px; height: 68px; font-size: 22px; }
    .p3d-board__step--1 .p3d-board__block { height: 96px; }
    .p3d-board__step--2 .p3d-board__block { height: 72px; }
    .p3d-board__step--3 .p3d-board__block { height: 60px; }
    .p3d-board__rating { font-size: 15px; }
    .p3d-board .p3d-btn {
        min-height: 44px;
        padding-left: 14px;
        padding-right: 14px;
    }
}
@media (prefers-reduced-motion: reduce) {
    .p3d-board__skel { animation: none; }
}
`;

function ensureStyle(doc) {

    // The primitive first, so this sheet wins every tie with it
    // (both are one class) without !important.
    ensureOverlayStyles(doc);

    if (doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    doc.head.appendChild(style);

}

/**
 * Every tab is a real server ordering. A tab with no endpoint
 * behind it would be a client-side re-sort of one page dressed
 * as a global ranking, so none is offered.
 */
export const TABS = Object.freeze([
    // Wave 24-B: weekly league first (Sir's direction) - the
    // league is the competition, the ladder is the archive.
    // THE LEAGUE (2026-12-08): this week's table, by rating gained
    // since Monday 00:00 UTC. Real - the server reads it from the
    // week's settled matches (LeagueService).
    Object.freeze({ id: "week", label: "WEEKLY LEAGUE", enabled: true }),
    Object.freeze({ id: "rating", label: "RATING", enabled: true }),
    // TOP WINNERS (plan §1, 2026-12-15): lifetime gross winnings
    // DESC, ordered and paginated by the server like the ladder.
    Object.freeze({ id: "winnings", label: "TOP WINNERS", enabled: true })
]);

/**
 * "12,345 USDT": a row's Total won, whole USDT only. The
 * server already rounds; rounding again here is defence so an
 * older payload can never print a fractional lifetime total.
 * Gross winnings - never labelled profit. Pure.
 */
export function formatTotalWon(units) {

    if (units === null || units === undefined || units === "") {
        return "—";
    }

    const n = Number(units);

    if (!Number.isFinite(n) || n < 0) {
        return "—";
    }

    return formatUsdt(
        Math.round(n / UNITS_PER_USDT) * UNITS_PER_USDT,
        { group: true });

}

/** Podium ring colours, by place. */
const PODIUM_TONES = Object.freeze(["#F7D250", "#cfd6dd", "#d58f58"]);

// initialsFor lives in initials.js, shared with the friends
// screens; re-exported here for anything that imported it from
// this file.
export { initialsFor };

/** "+48", "-16", "0": a week's rating change. */
export const signedPoints = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return "0";
    return n > 0 ? `+${n}` : String(n);
};

/** "4d 6h", "5h", "under an hour": until a moment, from now. Pure. */
export function timeLeft(endMs, nowMs) {
    const ms = endMs - nowMs;
    if (!Number.isFinite(ms) || ms <= 0) return "ended";
    const hours = Math.floor(ms / 3_600_000);
    if (hours < 1) return "under an hour";
    const days = Math.floor(hours / 24);
    return days > 0 ? `${days}d ${hours % 24}h` : `${hours}h`;
}

/** A league row in the shape the list's cells read. Pure. */
export function leagueEntry(e) {

    if (!e || typeof e !== "object") {
        return null;
    }

    const played = Number(e.played) || 0;
    const wins = Number(e.wins) || 0;

    return {
        id: e.id,
        position: Number.isInteger(e.position) ? e.position : null,
        username: typeof e.username === "string" ? e.username : null,
        avatar: typeof e.avatar === "string" ? e.avatar : null,
        level: e.level,
        rating: e.rating,
        wins,
        losses: Math.max(0, played - wins),
        winRate: played > 0 ? Math.round((wins / played) * 100) : 0,
        points: Number(e.points) || 0,
        played
    };

}

/** One row per player id, first occurrence wins, order kept.
 * Duplicate masked names are NOT duplicates: starring is lossy
 * (player_1234 and player_9234 both read "pla***234"), so only
 * the id decides. Rows without an id are kept as sent. Pure. */
export function dedupeEntries(entries) {
    const seen = new Set();
    return (Array.isArray(entries) ? entries : []).filter((e) => {
        if (!e || e.id === undefined || e.id === null) {
            return Boolean(e);
        }
        if (seen.has(e.id)) {
            return false;
        }
        seen.add(e.id);
        return true;
    });
}

const formatNumber = (value) => {

    const n = Number(value);

    return Number.isFinite(n) ? n.toLocaleString("en-US") : "—";

};

/** The tier from the server's own rank object, else the shared ladder. */
const tierOf = (entry) => (entry.rank && entry.rank.rank)
    ? entry.rank.rank
    : RankManager.rankFor(entry.rating);

export default class LeaderboardView {

    /**
     * @param {object} options
     * @param {object} options.profileClient - getLeaderboard()
     * @param {object} [options.authClient] - to highlight "you"
     * @param {Function} [options.onBack]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            profileClient = null,
            leagueClient = null,
            authClient = null,
            onBack = null,
            now = () => Date.now(),
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.profileClient = profileClient;

        // THE LEAGUE: { getLeague() }. Without it the THIS WEEK tab
        // says it cannot load, like any failed request.
        this.leagueClient = leagueClient;
        this.now = now;

        /** "rating", "week" (the league) or "winnings". */
        this.mode = leagueClient ? "week" : "rating";
        this.league = null;

        this.authClient = authClient;
        this.onBack = onBack;
        this.doc = doc;

        this.entries = [];
        this.me = null;
        this.page = 1;
        this.pageSize = 20;
        this.hasMore = false;

        this.state = "idle";

        this._pending = null;

        this.element = null;
        this.youEl = null;

        if (this.doc) {
            this._build();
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

    _build() {

        ensureStyle(this.doc);

        const el = (t, c, x) => this._el(t, c, x);

        // --show is baked in: ViewState mounts and unmounts this
        // view, it has no visibility state of its own.
        this.element = el("div", "p3d-scrim p3d-scrim--show p3d-board");

        this.card = el("div", "p3d-panel p3d-board__card");

        const head = el("div", "p3d-board__head");

        const titles = el("div", "p3d-board__titles");

        this.eyebrowEl = el("div", "p3d-board__eyebrow", "GLOBAL · BY RATING");

        titles.append(
            this.eyebrowEl,
            el("div", "p3d-board__title", "LEADERBOARD")
        );

        head.appendChild(titles);

        this.backButton = el("button", "p3d-btn", "BACK TO LOBBY");
        this.backButton.type = "button";

        this.backButton.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });

        head.appendChild(this.backButton);

        // ---- tabs ----
        const tabs = el("div", "p3d-board__tabs");

        this.tabEls = {};

        for (const tab of TABS) {

            // A real tab is a button; one that is not built yet stays
            // an inert label, exactly as before.
            const node = el(
                tab.enabled ? "button" : "div",
                "p3d-board__tab " + (tab.enabled
                    ? "p3d-board__tab--on"
                    : "p3d-board__tab--off p3d-board__tab--soon"),
                tab.label
            );

            if (tab.enabled) {

                // _markTabs (below) says which one is on screen.
                node.type = "button";
                node.addEventListener("click", () => this.setMode(tab.id));

            } else {

                // The badge is its own node so the label stays
                // exactly "WINS" and SOON is separately assertable.
                node.appendChild(el("span", "p3d-board__soon", "SOON"));

                node.setAttribute?.("aria-disabled", "true");

            }

            // No listener on a tab with no endpoint behind it.
            tabs.appendChild(node);

            this.tabEls[tab.id] = node;

        }

        this.bodyEl = el("div", "p3d-board__body");

        // The pinned "you" bar lives in its own slot after the
        // body, so it can stick to the bottom of the card while
        // the list scrolls under it.
        this.youSlot = el("div", "p3d-board__youslot");

        this.card.append(head, tabs, this.bodyEl, this.youSlot);

        this._markTabs();

        this.element.appendChild(this.card);

        this._renderLoading();

    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    _clear(node) {

        if (typeof node.replaceChildren === "function") {
            node.replaceChildren();
        } else {
            node.children = [];
        }

    }

    _clearBody() {

        this._clear(this.bodyEl);
        this._clear(this.youSlot);

        this.youEl = null;

    }

    // --------------------------------------------------------
    // Loading
    // --------------------------------------------------------

    /** Marks which real tab is showing. */
    _markTabs() {

        for (const tab of TABS) {

            const node = this.tabEls && this.tabEls[tab.id];

            if (!node || !tab.enabled) {
                continue;
            }

            const current = tab.id === this.mode;

            node.className = "p3d-board__tab p3d-board__tab--on" +
                (current ? " p3d-board__tab--current" : "");

            if (current) {
                node.setAttribute?.("aria-current", "page");
            } else {
                node.removeAttribute?.("aria-current");
            }

        }

        if (this.eyebrowEl) {
            this.eyebrowEl.textContent = this.mode === "week"
                ? "WEEKLY LEAGUE · BY RATING GAINED"
                : this.mode === "winnings"
                    ? "GLOBAL · BY TOTAL WON"
                    : "GLOBAL · BY RATING";
        }

    }

    /** Switches between the ladder, the league and Top winners. */
    setMode(mode) {

        if (mode !== "rating" && mode !== "week" &&
            mode !== "winnings") {
            return null;
        }

        if (mode === this.mode) {
            return this._pending;
        }

        this.mode = mode;
        this.page = 1;
        this._markTabs();

        // A request for the other tab may still be in flight. Its
        // answer is dropped (see the mode checks in refresh); this
        // waits for it to finish and then asks for the right one.
        const wait = this._pending || Promise.resolve();

        return wait.then(() => this.refresh(1), () => this.refresh(1));

    }

    /** The league's own request: this week, me, last week. */
    _refreshWeek() {

        if (!this.leagueClient ||
            typeof this.leagueClient.getLeague !== "function") {

            this.state = "error";
            this._renderError();

            return Promise.resolve(null);

        }

        this._pending = (async () => {

            try {

                const result = await this.leagueClient.getLeague();

                if (this.mode !== "week") {
                    return null;
                }

                if (!result || !result.ok ||
                    !Array.isArray(result.entries)) {

                    this.state = "error";
                    this._renderError();

                    return null;

                }

                this.entries = dedupeEntries(result.entries
                    .map(leagueEntry)
                    .filter((e) => e && e.position !== null));
                this.me = leagueEntry(result.me);
                this.league = {
                    weekEnd: typeof result.weekEnd === "string" ? result.weekEnd : null,
                    reward: result.reward && typeof result.reward === "object"
                        ? result.reward : null,
                    lastWeek: result.lastWeek && Array.isArray(result.lastWeek.top)
                        ? result.lastWeek.top : []
                };
                this.page = 1;
                this.hasMore = false;

                this.state = "ready";

                this._render();

                return result;

            } catch {

                if (this.mode === "week") {
                    this.state = "error";
                    this._renderError();
                }

                return null;

            } finally {

                this._pending = null;

            }

        })();

        return this._pending;

    }

    refresh(page = this.page) {

        if (this._pending) {
            return this._pending;
        }

        if (this.mode === "week") {

            this.state = "loading";
            this._renderLoading();

            return this._refreshWeek();

        }

        this.state = "loading";

        this._renderLoading();

        if (!this.profileClient ||
            typeof this.profileClient.getLeaderboard !== "function") {

            this.state = "error";
            this._renderError();

            return Promise.resolve(null);

        }

        const requestedMode = this.mode;

        this._pending = (async () => {

            try {

                const result = await this.profileClient
                    .getLeaderboard(page, this.pageSize, requestedMode);

                // The player moved to another tab while this was
                // in flight: the answer belongs to a tab that is
                // gone.
                if (this.mode !== requestedMode) {
                    return null;
                }

                if (!result || !result.ok ||
                    !Array.isArray(result.entries)) {

                    this.state = "error";
                    this._renderError();

                    return null;

                }

                // Rendered in the order received. No sort().
                // One row per id (see dedupeEntries).
                this.entries = dedupeEntries(result.entries);
                this.me = (result.me && typeof result.me === "object")
                    ? result.me
                    : null;
                this.page = result.page || page;
                this.hasMore = result.hasMore === true;

                this.state = "ready";

                this._render();

                return result;

            } catch {

                if (this.mode === requestedMode) {
                    this.state = "error";
                    this._renderError();
                }

                return null;

            } finally {

                this._pending = null;

            }

        })();

        return this._pending;

    }

    _renderLoading() {

        this._clearBody();

        this.bodyEl.appendChild(
            this._el("div", "p3d-empty", "Loading…"));

        for (let k = 0; k < 6; k += 1) {
            this.bodyEl.appendChild(this._el("div", "p3d-board__skel"));
        }

    }

    _renderError() {

        this._clearBody();

        const box = this._el(
            "div", "p3d-empty", "Unable to load the leaderboard.");

        this.retryButton = this._el("button", "p3d-btn", "RETRY");
        this.retryButton.type = "button";

        this.retryButton.addEventListener(
            "click", () => this.refresh(this.page));

        box.appendChild(this.retryButton);

        this.bodyEl.appendChild(box);

    }

    /** The signed-in player's id: the server's `me`, else auth. */
    _myId() {

        if (this.me && this.me.id) {
            return this.me.id;
        }

        return this.authClient ? this.authClient.userId : null;

    }

    _render() {

        this._clearBody();

        const el = (t, c, x) => this._el(t, c, x);

        const week = this.mode === "week";

        // The week table has no TOTAL WON column (see the CSS).
        this.bodyEl.className = "p3d-board__body" +
            (week ? " p3d-board__body--week" : "");
        this.youSlot.className = "p3d-board__youslot" +
            (week ? " p3d-board__youslot--week" : "");

        if (week) {
            this.bodyEl.appendChild(this._buildLeagueNote());
        }

        if (!this.entries.length) {

            this.bodyEl.appendChild(
                el("div", "p3d-empty", week
                    ? "NO MATCHES FINISHED THIS WEEK YET"
                    : "NO RANKED PLAYERS YET"));

            this._renderYou(null);

            return;

        }

        const myId = this._myId();

        this.rowEls = [];
        this.myRow = null;

        // Page 1 opens on a podium of its first three entries.
        const podiumCount = this.page === 1
            ? Math.min(3, this.entries.length)
            : 0;

        if (podiumCount > 0) {

            const podium = el("div", "p3d-board__podium");

            this.entries.slice(0, podiumCount).forEach((entry, place) => {
                podium.appendChild(
                    this._buildStep(entry, place, myId));
            });

            this.bodyEl.appendChild(podium);

        }

        const rest = this.entries.slice(podiumCount);

        if (rest.length) {

            const header = el("div", "p3d-board__headrow");

            const labels = week
                ? ["#", "PLAYER", "W–L", "WEEK"]
                : ["#", "PLAYER", "W–L", "TOTAL WON", "RATING"];

            for (const label of labels) {
                header.appendChild(el("div", null, label));
            }

            this.bodyEl.appendChild(header);

            const list = el("div", "p3d-board__list");

            for (const entry of rest) {
                list.appendChild(this._buildRow(entry, myId));
            }

            this.bodyEl.appendChild(list);

        }

        // The league is one page: the week's top fifty.
        if (!week) {
            this.bodyEl.appendChild(this._buildPager());
        }

        // The server's count first; the on-page row only when an
        // older server sent none. Never a guess from the offset.
        const onPage = myId
            ? this.entries.find((e) => e.id === myId)
            : null;

        this._renderYou(this.me || onPage || null);

    }

    _track(node, entry, myId) {

        const mine = Boolean(myId) && entry.id === myId;

        if (mine) {
            node.className += " p3d-board__row--me";
            this.myRow = node;
        }

        this.rowEls.push(node);

        return node;

    }

    _avatar(entry, tone) {

        const ava = this._el(
            "div", "p3d-board__ava", initialsFor(entry.username));

        // the player's chosen emblem, if they chose one (2026-12-08)
        paintAvatar(ava, entry.avatar, initialsFor(entry.username));

        if (tone) {
            ava.style.borderColor = tone;
        }

        return ava;

    }

    /** One podium step. `place` is 0, 1 or 2 down the page. */
    _buildStep(entry, place, myId) {

        const el = (t, c, x) => this._el(t, c, x);

        const step = el(
            "div",
            `p3d-board__row p3d-board__step p3d-board__step--${place + 1}`
        );

        if (place === 0) {
            step.appendChild(el("div", "p3d-board__crown"));
        }

        step.appendChild(this._avatar(entry, PODIUM_TONES[place]));

        const stepName = el(
            "div", "p3d-board__step-name", entry.username || "—");

        step.appendChild(stepName);

        if (entry.featuredBadge) {

            const chip = el("div", "p3d-board__featured-badge");

            if (paintBadge(chip, entry.featuredBadge)) {
                step.appendChild(chip);
            }

        }

        // Partner mark (plan §8): partner accounts are
        // excluded from this board server-side; the chip
        // is defensive so a partner row can never render
        // unmarked if the exclusion is ever relaxed.
        const partnerLabel = partnerBadgeLabel(entry);

        if (partnerLabel) {
            step.appendChild(el(
                "div", "p3d-board__partner-badge",
                partnerLabel));
        }

        const tier = tierOf(entry);

        const sub = el("div", "p3d-board__step-sub",
            `LV ${entry.level ?? 1} · `);

        const tierEl = el("span", "p3d-board__tier", tier.name);

        tierEl.style.color = tier.tone;

        sub.appendChild(tierEl);

        step.appendChild(sub);

        const block = el("div", "p3d-board__block");

        block.append(
            el("div", "p3d-board__place", `#${entry.position}`),
            el("div", "p3d-board__pts",
                this.mode === "week"
                    ? `${signedPoints(entry.points)} THIS WEEK`
                    : `${formatNumber(entry.rating)} RATING`)
        );

        // Total won on the podium too (plan §1) - gross, whole
        // USDT, never "profit". The week table has no figure.
        if (this.mode !== "week") {
            block.appendChild(el(
                "div", "p3d-board__step-won",
                `Total won ${formatTotalWon(entry.totalWinningsUnits)}`));
        }

        step.appendChild(block);

        return this._track(step, entry, myId);

    }

    /** The cells shared by a list row and the pinned bar. */
    _fillCells(node, entry, label) {

        const el = (t, c, x) => this._el(t, c, x);

        node.appendChild(el(
            "div", "p3d-board__pos", `#${entry.position}`));

        const who = el("div", "p3d-board__who");

        const names = el("div", "p3d-board__names");

        // One featured badge beside the name (plan §3), when
        // the server sent one. Cosmetic only.
        const nameRow = el("div", "p3d-board__name-row");

        nameRow.appendChild(el(
            "div", "p3d-board__player", label));

        if (entry.featuredBadge) {

            const chip = el("div", "p3d-board__featured-badge");

            if (paintBadge(chip, entry.featuredBadge)) {
                nameRow.appendChild(chip);
            }

        }

        const partnerLabel = partnerBadgeLabel(entry);

        if (partnerLabel) {
            nameRow.appendChild(el(
                "span", "p3d-board__partner-badge",
                partnerLabel));
        }

        names.appendChild(nameRow);

        const tier = tierOf(entry);

        const sub = el("div", "p3d-board__sub",
            `LV ${entry.level ?? 1} · `);

        const tierEl = el("span", "p3d-board__tier", tier.name);

        tierEl.style.color = tier.tone;

        sub.append(tierEl,
            el("span", null, ` · ${entry.winRate ?? 0}%`));

        names.appendChild(sub);

        who.append(this._avatar(entry, tier.tone), names);

        node.appendChild(who);

        node.appendChild(el(
            "div", "p3d-board__wl",
            `${entry.wins ?? 0}–${entry.losses ?? 0}`));

        // TOTAL WON (plan §1): gross lifetime payout, whole
        // USDT. The pinned "you" bar goes through here too.
        if (this.mode !== "week") {
            node.appendChild(el(
                "div", "p3d-board__won",
                formatTotalWon(entry.totalWinningsUnits)));
        }

        node.appendChild(el(
            "div", "p3d-board__rating",
            this.mode === "week"
                ? signedPoints(entry.points)
                : formatNumber(entry.rating)));

        return node;

    }

    _buildRow(entry, myId) {

        const row = this._el("div", "p3d-board__row");

        this._fillCells(row, entry, entry.username || "—");

        return this._track(row, entry, myId);

    }

    _renderYou(me) {

        this._clear(this.youSlot);

        this.youEl = null;

        if (!me || me.position === undefined || me.position === null) {
            return;
        }

        const bar = this._el("div", "p3d-board__you");

        this._fillCells(bar, me, `You · ${me.username || "—"}`);

        this.youEl = bar;

        this.youSlot.appendChild(bar);

    }

    /**
     * The lines above the league table: when the week ends, what the
     * top places earn, and who took last week. Every figure is the
     * server's; the only thing worked out here is the time left.
     */
    _buildLeagueNote() {

        const el = (t, c, x) => this._el(t, c, x);
        const league = this.league || {};
        const note = el("div", "p3d-board__league");

        const end = league.weekEnd
            ? Date.parse(`${league.weekEnd}T00:00:00Z`)
            : NaN;

        note.appendChild(el("div", "p3d-board__league-line",
            Number.isFinite(end)
                ? `Week ends in ${timeLeft(end, this.now())} · Monday 00:00 UTC`
                : "Week ends Monday 00:00 UTC"));

        const reward = league.reward;

        if (reward && typeof reward.name === "string" &&
            Number.isInteger(reward.top) && Number.isInteger(reward.minMatches)) {
            note.appendChild(el("div", "p3d-board__league-line",
                `Top ${reward.top} with ${reward.minMatches}+ matches and a gain earn ` +
                `the ${reward.name} cue. A look only.`));
        }

        const last = Array.isArray(league.lastWeek) ? league.lastWeek : [];

        if (last.length) {
            note.appendChild(el("div", "p3d-board__league-line p3d-board__league-last",
                "Last week: " + last
                    .filter((r) => r && typeof r.username === "string")
                    .map((r) => `${r.position}. ${r.username} ${signedPoints(r.points)}`)
                    .join(" · ")));
        }

        return note;

    }

    _buildPager() {

        const el = (t, c, x) => this._el(t, c, x);

        const pager = el("div", "p3d-board__pager");

        this.prevButton = el("button", "p3d-btn", "PREVIOUS");
        this.prevButton.type = "button";
        this.prevButton.disabled = this.page <= 1;

        if (this.page <= 1) {
            this.prevButton.className = "p3d-btn p3d-btn--disabled";
        }

        this.prevButton.addEventListener("click", () => {
            if (this.page > 1) {
                this.refresh(this.page - 1);
            }
        });

        this.pageEl = el(
            "div", "p3d-board__page", `PAGE ${this.page}`);

        this.nextButton = el("button", "p3d-btn", "NEXT");
        this.nextButton.type = "button";
        this.nextButton.disabled = !this.hasMore;

        if (!this.hasMore) {
            this.nextButton.className = "p3d-btn p3d-btn--disabled";
        }

        this.nextButton.addEventListener("click", () => {
            if (this.hasMore) {
                this.refresh(this.page + 1);
            }
        });

        pager.append(this.prevButton, this.pageEl, this.nextButton);

        return pager;

    }

}
