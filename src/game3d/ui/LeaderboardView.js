import { paintBadge } from "./badges.js";
import { displayUid } from "../../../shared/identity/publicUid.js";
import {
    partnerBadgeLabel
} from "../../../shared/identity/partnerBadge.js";
import RankManager, { RANKS } from "../../ranking/RankManager.js";
import { formatUsdt, UNITS_PER_USDT } from "../../shared/money.js";

import { ensureOverlayStyles } from "./overlayPrimitive.js";

import { initialsFor } from "./initials.js";
import { protoPage, protoEmpty, fmtNum } from "./protoPage.js";
import { paintAvatar } from "./avatars.js";
import { paintCuePreview } from "./cuePainting.js";
import { wireTabPanel, labelTabPanel } from "./tablist.js";
import {
    ensurePageKit, usePageKit, track, ordinal, rankEmblem, openPageSheet
} from "./pageKit.js";
import { pageIcon } from "./pageIcons.js";

// ============================================================
// RANKS
// ============================================================
//
// Players first (redesign of 2 January 2027): the top three stand on
// the podium, everybody else is one row, and your own place stays at
// the foot of the page. What a rank is and how the week counts is one
// tap away, behind "How ranks work", instead of above the list.
//
//   upright phone   week, podium, list scroll together; your card
//                   stays above the bottom bar
//   everything else week, podium and your card on the left, the list
//                   on the right with the whole height to itself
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
// the whole ladder - except your own, which the list leaves to the
// card at the foot.
//
// ---- "YOU" ----
// The card shows the position the SERVER counted for the
// signed-in player (`me` on the payload, same filter and order as
// the pages). If an older server sends no `me`, it appears only when
// the player is on the page being shown, with that row's own
// position. A position is never worked out here. "7 behind 19th" is
// the difference of two numbers the server sent, and only shown when
// the row above is on the page.
//
// ---- TABS ----
// Every tab is a server ordering: THIS WEEK (the league), ALL TIME
// (the ladder) and FRIENDS. A tab that re-sorted the current page
// client-side would be a lie - it would sort twenty rows out of
// thousands and present it as a global ranking - so there is no such
// tab.
//
// ---- TOTAL WON ----
// On a wide screen the All time rows show TOTAL WON: gross lifetime
// payout, rounded to whole USDT by the server, labelled "Total won"
// and never "profit" (it includes the player's own returned stakes).
//
// Names arrive already starred for strangers ("Rah***s42"), in every
// tab; this view never stars or un-stars anything itself.
//
// ---- STYLE ORDER ----
// The shared overlay primitive (.p3d-scrim / .p3d-panel) is
// injected before this sheet, so on any property both declare
// this sheet wins the tie without !important. The frame of the page
// (bar, title, tabs) is pageKit.js.

const STYLE_ID = "pool3d-leaderboard-style";

/** A phone on its side; see pageKit.js. */
const SIDEWAYS = "(orientation: landscape) and (max-height: 560px)";

const CSS = `
/* ---------------------------------------------- upright phone: one scroll, your card under it */
#app .px.np-ranks .p3d-board__card {
    display: flex; flex-direction: column; width: auto; max-width: none; min-height: 0; margin: 0; border: 0; border-radius: 0; background: none; box-shadow: none;
}
#app .px.np-ranks.P .p3d-board__card {
    padding: 0 var(--np-side); scroll-padding: 12px 0 30px;
    -webkit-mask-image: linear-gradient(180deg, #000 calc(100% - 26px), transparent); mask-image: linear-gradient(180deg, #000 calc(100% - 26px), transparent);
}
#app .np-ranks .p3d-board__body { display: block; width: 100%; padding: 0; margin: 0; }
#app .np-ranks .nr-line { display: flex; align-items: center; gap: 7px; min-height: 26px; padding: 12px 0; font: 600 13px/1.3 var(--np-t); }
#app .np-ranks .nr-line > .np-i { color: var(--np-muted); }
#app .np-ranks .nr-line > span { white-space: nowrap; }
#app .np-ranks .nr-line .nr-what { margin-left: auto; font-weight: 500; color: var(--np-muted); }
#app .np-ranks .nr-prize { display: flex; align-items: center; gap: 7px; min-height: 44px; margin: -9px 0 -9px auto; padding: 0; border: 0; background: none; color: var(--np-muted); cursor: pointer; white-space: nowrap; font: 500 13px/1.3 var(--np-t); }
#app .np-ranks .nr-prize__cue { display: block; flex: none; width: 62px; height: 26px; box-sizing: border-box; overflow: hidden; border: 1px solid var(--np-line); border-radius: 6px; background: #0B110B; }
#app .np-ranks .nr-prize__cue canvas { width: 100%; height: 100%; display: block; object-fit: cover; }

/* ---------------------------------------------- podium: cloth, wooden rail, three diamonds */
#app .np-ranks .nr-podium { display: grid; grid-template-columns: 1fr 1.12fr 1fr; align-items: end; gap: 6px; }
#app .np-ranks .nr-step { display: flex; flex-direction: column; align-items: center; min-width: 0; padding: 0; border: 0; border-radius: 0; background: none; }
#app .np-ranks .nr-step:nth-child(1) { order: 2; }
#app .np-ranks .nr-step:nth-child(2) { order: 1; }
#app .np-ranks .nr-step:nth-child(3) { order: 3; }
#app .np-ranks .nr-step__face { --nr-size: 52px; width: var(--nr-size); height: var(--nr-size); box-shadow: 0 0 0 2.5px var(--nr-metal); }
#app .np-ranks .nr-step:nth-child(1) .nr-step__face { --nr-size: 64px; }
#app .np-ranks .nr-step__who { max-width: 100%; margin-top: 7px; padding: 0 3px; box-sizing: border-box; font: 600 14px/1.3 var(--np-t); color: var(--np-text); }
#app .np-ranks .nr-step__points { margin: 1px 0 7px; font: italic 800 17.3px/1.1 var(--np-d); color: var(--np-lime); font-variant-numeric: tabular-nums; }
#app .np-ranks .nr-block {
    position: relative; display: flex; align-items: center; justify-content: center; width: 100%; height: var(--nr-high); box-sizing: border-box;
    border-top: 6px solid #7A4A24; border-radius: 9px 9px 0 0; background: linear-gradient(180deg, #1F6B47, #0D3A26); box-shadow: inset 0 8px 12px rgba(0, 0, 0, .35);
    font: italic 800 var(--nr-digit)/1.1 var(--np-d); color: var(--nr-metal);
}
#app .np-ranks .nr-block::before {
    content: ""; position: absolute; top: -6px; left: 0; right: 0; height: 6px;
    background: radial-gradient(circle at 50% 50%, #F2E6C8 0 1.7px, transparent 2.2px) 0 0 / 33.34% 100%;
}
#app .np-ranks .nr-step:nth-child(1) { --nr-metal: #F7D250; --nr-high: 52px; --nr-digit: 24px; }
#app .np-ranks .nr-step:nth-child(2) { --nr-metal: #C3CBD3; --nr-high: 38px; --nr-digit: 24px; }
#app .np-ranks .nr-step:nth-child(3) { --nr-metal: #D39A63; --nr-high: 30px; --nr-digit: 20px; }
#app .np-ranks .nr-step.me .nr-step__who { color: var(--np-lime); font-weight: 700; }

/* ---------------------------------------------- the rows */
#app .np-ranks .p3d-board__list { display: block; width: 100%; margin: 0; padding: 0; border: 0; border-top: 1px solid var(--np-line); border-radius: 0; background: none; }
#app .np-ranks .nr-row {
    display: flex; align-items: center; gap: 11px; width: 100%; height: 52px; box-sizing: border-box; padding: 0;
    border: 0; border-bottom: 1px solid var(--np-hair); border-radius: 0; background: none; box-shadow: none; color: var(--np-text);
}
#app .np-ranks .nr-row:last-child { border-bottom: 0; }
#app .np-ranks [role="button"] { cursor: pointer; -webkit-tap-highlight-color: transparent; }
#app .np-ranks .nr-row[role="button"]:active, #app .np-ranks .nr-step[role="button"]:active { opacity: .72; }
#app .np-ranks .nr-pos { flex: none; width: 22px; text-align: right; font: italic 800 17.3px/1.1 var(--np-d); color: var(--np-muted); font-variant-numeric: tabular-nums; }
#app .np-ranks .nr-pos.is-long { width: auto; min-width: 22px; }
#app .np-ranks .nr-face { width: 36px; height: 36px; }
#app .np-ranks .nr-who { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; }
#app .np-ranks .nr-first { display: flex; align-items: center; gap: 6px; min-width: 0; }
#app .np-ranks .p3d-board__player { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 600 14.8px/1.3 var(--np-t); color: var(--np-text); }
#app .np-ranks .p3d-board__featured-badge { flex: none; width: 18px; height: 18px; }
#app .np-ranks .p3d-board__featured-badge > * { width: 100%; height: 100%; }
#app .np-ranks .p3d-board__partner-badge { flex: none; padding: 2px 6px; border: 1px solid #5A4C16; border-radius: 6px; background: #1A1608; color: var(--np-gold); font: 700 12px/1.1 var(--np-t); }
#app .np-ranks .nr-second { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 500 12.3px/1.3 var(--np-t); color: var(--np-muted); }
#app .np-ranks .p3d-board__tier { font-size: inherit; }
#app .np-ranks .p3d-board__uid { display: none; }
#app .np-ranks .nr-num { display: none; flex: none; width: 92px; text-align: right; font: 600 14.5px/1.3 var(--np-t); color: #D5DBCF; font-variant-numeric: tabular-nums; }
#app .np-ranks .p3d-board__rating { flex: none; margin-left: auto; text-align: right; font: italic 800 18.4px/1.1 var(--np-d); color: var(--np-lime); font-variant-numeric: tabular-nums; }
#app .np-ranks .p3d-board__colhead { display: none; }
#app .np-ranks .p3d-board__skel { height: 52px; border-bottom: 1px solid var(--np-hair); background: linear-gradient(90deg, rgba(255, 255, 255, .02), rgba(255, 255, 255, .06), rgba(255, 255, 255, .02)); }
#app .np-ranks .p3d-board__pager { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 0 22px; }
#app .np-ranks .p3d-board__page { font: 600 13px/1.3 var(--np-t); color: var(--np-muted); }
#app .np-ranks .nr-only { margin: 0; padding: 20px 4px; text-align: center; font: 500 13.5px/1.45 var(--np-t); color: var(--np-muted); text-wrap: balance; }
#app .np-ranks .emp { display: grid; justify-items: center; gap: 8px; padding: 30px 16px; text-align: center; }

/* ---------------------------------------------- you */
#app .np-ranks .p3d-board__youslot { flex: none; padding: 2px var(--np-side) 8px; margin: 0; border: 0; background: none; }
#app .np-ranks .p3d-board__youslot:empty { display: none; }
#app .np-ranks .nr-you {
    display: flex; align-items: center; gap: 11px; box-sizing: border-box; padding: 10px 12px; min-height: 66px;
    border: 1.5px solid #86B83A; border-radius: 14px; background: linear-gradient(100deg, #26351A, #10170E); box-shadow: none; color: var(--np-text);
}
#app .np-ranks .nr-you__place { flex: none; min-width: 18px; text-align: center; font: italic 800 23.5px/1.1 var(--np-d); color: var(--np-gold); font-variant-numeric: tabular-nums; }
#app .np-ranks .nr-you__face { width: 42px; height: 42px; }
#app .np-ranks .nr-you__mid { flex: 1 1 auto; min-width: 0; }
#app .np-ranks .nr-you__who { display: flex; align-items: center; gap: 6px; min-width: 0; font: 700 14.8px/1.3 var(--np-t); }
#app .np-ranks .nr-you__rank { font-weight: 600; font-size: 13px; }
#app .np-ranks .nr-you .np-track { height: 5px; margin: 5px 0 4px; }
#app .np-ranks .nr-you__next { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 500 12.3px/1.3 var(--np-t); color: var(--np-muted); font-variant-numeric: tabular-nums; }
#app .np-ranks .nr-you__end { flex: none; text-align: right; }
#app .np-ranks .nr-you__points { display: block; font: italic 800 20.4px/1.15 var(--np-d); color: var(--np-text); font-variant-numeric: tabular-nums; }

/* ---------------------------------------------- what a rank is (the sheet) */
#app .np-ranks .nr-ladder { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
#app .np-ranks .nr-rung { display: flex; align-items: center; gap: 9px; min-height: 40px; padding: 0 10px; border: 1px solid var(--np-line); border-radius: 10px; background: #0E140E; font: 600 13.5px/1.25 var(--np-t); }
#app .np-ranks .nr-rung > span:last-child { margin-left: auto; font-weight: 500; color: var(--np-muted); font-variant-numeric: tabular-nums; }
#app .np-ranks .nr-rung.on { border-color: #86B83A; background: #1C2913; }

/* ---------------------------------------------- two columns: phone on its side, tablet, computer */
#app .px.np-ranks:not(.P) {
    display: grid; grid-template-columns: var(--np-side) clamp(300px, 38%, 440px) minmax(0, 1fr) var(--np-side); column-gap: 0;
    grid-template-rows: auto auto auto minmax(0, 1fr);
    grid-template-areas: "bar bar bar bar" ". top list ." ". you list ." ". rest list .";
}
#app .px.np-ranks:not(.P) > .pt { grid-area: bar; }
#app .px.np-ranks:not(.P) > .p3d-board__card, #app .px.np-ranks:not(.P) .p3d-board__body { display: contents; }
#app .px.np-ranks:not(.P) .nr-top { grid-area: top; min-width: 0; padding-right: 14px; }
#app .px.np-ranks:not(.P) .p3d-board__youslot { grid-area: you; padding: 12px 14px 0 0; }
#app .px.np-ranks:not(.P) .nr-rows {
    grid-area: list; min-width: 0; min-height: 0; box-sizing: border-box; margin: 2px 0 12px; padding: 0 16px; overflow-y: auto; overscroll-behavior: contain;
    border: 1px solid var(--np-line); border-radius: 14px; background: var(--np-card); scrollbar-width: thin; scrollbar-color: #33432F transparent;
}
#app .px.np-ranks:not(.P) .p3d-board__list { border-top: 0; }
#app .px.np-ranks:not(.P) .nr-line { padding: 10px 0 14px; }

@media ${SIDEWAYS} {
    #app .px.np-ranks:not(.P) { grid-template-columns: var(--np-side) clamp(284px, 38.5%, 340px) minmax(0, 1fr) var(--np-side); }
    #app .px.np-ranks:not(.P) .nr-line { min-height: 26px; padding: 2px 0 9px; }
    #app .px.np-ranks:not(.P) .nr-rows { margin: 2px 0 0; padding: 0 14px; }
    #app .px.np-ranks:not(.P) .p3d-board__youslot { padding-top: 9px; }
    #app .np-ranks:not(.P) .nr-row { height: 44px; }
    #app .np-ranks:not(.P) .nr-face { width: 30px; height: 30px; }
    #app .np-ranks:not(.P) .nr-you { padding: 8px 12px; min-height: 62px; }
    #app .np-ranks:not(.P) .nr-step__face { --nr-size: 42px; }
    #app .np-ranks:not(.P) .nr-step:nth-child(1) .nr-step__face { --nr-size: 48px; }
    #app .np-ranks:not(.P) .nr-step__who { margin-top: 5px; font-size: 13px; }
    #app .np-ranks:not(.P) .nr-step__points { font-size: 16px; margin-bottom: 5px; }
    #app .np-ranks:not(.P) .nr-step:nth-child(1) { --nr-high: 44px; --nr-digit: 22px; }
    #app .np-ranks:not(.P) .nr-step:nth-child(2) { --nr-high: 32px; --nr-digit: 20px; }
    #app .np-ranks:not(.P) .nr-step:nth-child(3) { --nr-high: 24px; --nr-digit: 15px; }
}
/* low phones on their side: the steps get flatter before anything is cut off */
@media ${SIDEWAYS} and (max-height: 379px) {
    #app .np-ranks:not(.P) .nr-step__face { --nr-size: 34px; }
    #app .np-ranks:not(.P) .nr-step:nth-child(1) .nr-step__face { --nr-size: 40px; }
    #app .np-ranks:not(.P) .nr-step:nth-child(1) { --nr-high: 30px; --nr-digit: 18px; }
    #app .np-ranks:not(.P) .nr-step:nth-child(2) { --nr-high: 24px; --nr-digit: 15px; }
    #app .np-ranks:not(.P) .nr-step:nth-child(3) { --nr-high: 20px; --nr-digit: 12px; }
    #app .px.np-ranks:not(.P) .nr-line { padding-bottom: 5px; }
    #app .px.np-ranks:not(.P) .p3d-board__youslot { padding-top: 6px; }
    #app .np-ranks:not(.P) .nr-you { padding: 5px 10px; min-height: 56px; }
    #app .np-ranks:not(.P) .nr-you__face { width: 34px; height: 34px; }
    #app .np-ranks:not(.P) .nr-you__who > .np-i { display: none; }
}

/* an upright small tablet: the emblem says the rank, its name has no room */
@media (min-height: 561px) and (min-width: 601px) and (max-width: 819px) {
    #app .np-ranks:not(.P) .nr-you__rank { display: none; }
}
/* tablet and computer: taller rows, and the numbers that had no room before */
@media (min-height: 561px) and (min-width: 601px) {
    #app .np-ranks:not(.P) .nr-row { height: 56px; }
    #app .np-ranks:not(.P) .nr-face { width: 38px; height: 38px; }
    #app .np-ranks:not(.P) .nr-pos { width: 30px; }
    #app .np-ranks:not(.P) .nr-step:nth-child(1) { --nr-high: 74px; --nr-digit: 32px; }
    #app .np-ranks:not(.P) .nr-step:nth-child(2) { --nr-high: 54px; --nr-digit: 28px; }
    #app .np-ranks:not(.P) .nr-step:nth-child(3) { --nr-high: 42px; --nr-digit: 24px; }
}
@media (min-width: 1000px) and (min-height: 561px) {
    #app .np-ranks:not(.P) .nr-step__face { --nr-size: 68px; }
    #app .np-ranks:not(.P) .nr-step:nth-child(1) .nr-step__face { --nr-size: 84px; }
    #app .np-ranks:not(.P) .nr-step__who { font-size: 15px; }
    #app .np-ranks:not(.P) .nr-step__points { font-size: 20px; }
    #app .np-ranks:not(.P) .nr-num { display: block; }
    #app .np-ranks:not(.P) .p3d-board__uid { display: inline; flex: none; font: 500 12.3px/1.3 var(--np-t); color: var(--np-muted); }
    #app .np-ranks:not(.P) .p3d-board__rating { width: 104px; font-size: 20px; }
    #app .np-ranks:not(.P) .p3d-board__colhead {
        position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 11px; height: 40px; margin: 0 -16px; padding: 0 16px;
        border-bottom: 1px solid var(--np-line); background: #141C14; font: 600 12.3px/1.2 var(--np-t); color: var(--np-muted);
    }
    #app .np-ranks:not(.P) .p3d-board__colhead > :nth-child(1) { flex: none; width: 30px; text-align: right; }
    #app .np-ranks:not(.P) .p3d-board__colhead > :nth-child(2) { flex: 1 1 auto; }
    #app .np-ranks:not(.P) .p3d-board__colhead > .num { flex: none; width: 92px; text-align: right; }
    #app .np-ranks:not(.P) .p3d-board__colhead > .num:last-child { width: 104px; }
}
`;

function ensureStyle(doc) {

    // The primitive first, so this sheet wins every tie with it
    // (both are one class) without !important.
    ensureOverlayStyles(doc);
    ensurePageKit(doc);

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
    Object.freeze({ id: "week", label: "This week", enabled: true }),
    Object.freeze({ id: "rating", label: "All time", enabled: true }),
    // Step420D issue14: design third tab is Friends - viewer
    // + accepted friends by rating, ordered by the server
    // (sort=friends). Total-won ordering stays server-side.
    Object.freeze({ id: "friends", label: "Friends", enabled: true })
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
        // Step454C: keep the UID the server sent - the
        // player card a row tap opens adds by UID (the
        // league name may be masked).
        publicUid: displayUid(e.publicUid, e.id),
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

/** A real rating, or null: 0/null/unknown is never shown
 * as rating 0 beside the 1,000 starting rating. */
export const knownRating = (value) =>
    Number.isFinite(value) && value > 0 ? value : null;

/** The rank from the server's own rank object, else the
 * shared ladder; null when the rating is unknown. */
const tierOf = (entry) => (entry.rank && entry.rank.rank)
    ? entry.rank.rank
    : knownRating(entry.rating) !== null
        ? RankManager.rankFor(entry.rating) : null;

/** "GOLD" -> "Gold": rank names in plain words. Pure. */
export const plainRankName = (name) => {
    const t = String(name || "").trim();
    return t ? t.charAt(0).toUpperCase() +
        t.slice(1).toLowerCase() : "";
};

/**
 * Plain next-rank line for a skill score: what the rank is,
 * and exactly how many points the next rank needs. Pure.
 */
export function rankProgressText(rating) {
    if (knownRating(rating) === null) {
        return "Play a ranked match to get your first rank.";
    }
    const d = RankManager.describe(rating);
    if (!d.next) {
        return `${plainRankName(d.rank.name)} is the top rank. ` +
            "There is no higher rank to reach.";
    }
    const pts = d.pointsToNext === 1 ? "point" : "points";
    return `${d.pointsToNext} skill ${pts} to ` +
        `${plainRankName(d.next.name)} rank.`;
}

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
            onNavigate = null,
            onPlayer = null,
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
        this.mode = "week"; // Step420D: This week default
        this.league = null;

        this.authClient = authClient;
        this.onBack = onBack;
        this.onNavigate = onNavigate;
        this.onPlayer = onPlayer;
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

        const active = Math.max(0,
            TABS.findIndex((t) => t.id === this.mode));
        const go = (id) => typeof this.onNavigate === "function"
            ? () => this.onNavigate(id) : null;

        this._page = protoPage(this.doc, {
            title: "Ranks",
            tabs: TABS.map((t) => t.label),
            activeTab: active,
            singlePanel: true,
            onTab: (i) => this.setMode(TABS[i].id),
            onBack: () => {
                if (typeof this.onBack === "function") {
                    this.onBack();
                }
            },
            onWallet: go("wallet"),
            onNotifications: go("notifications")
        });
        this.element = this._page.root;
        this.element.className += " p3d-board";
        usePageKit(this.doc, this.element, "ranks");

        this.howButton = this._el("button", "np-more nr-how");
        this.howButton.type = "button";
        this.howButton.append(pageIcon(this.doc, "info", 16),
            this._el("span", null, "How ranks work"));
        this.howButton.addEventListener("click", () => this.openHow());
        this._page.titleRow?.appendChild(this.howButton);

        this.backButton = this._page.backButton;
        this.card = this._page.body;
        this.card.className += " p3d-panel p3d-board__card";
        this.bodyEl = this._el("div", "p3d-board__body");
        // Step 241 (A9): one re-rendered panel for every tab;
        // _markTabs re-points its label at the selected tab.
        wireTabPanel(this.bodyEl, this._page.tabEls[active],
            this._page.tabPanelId(active));
        this.youSlot = this._el("div", "p3d-board__youslot");
        this.card.appendChild(this.bodyEl);
        // Step424A: footer of the page root, after the
        // scrolling body - never over the rows.
        this.element.appendChild(this.youSlot);

        this.tabEls = {};
        TABS.forEach((tab, i) => {
            this.tabEls[tab.id] = this._page.tabEls[i];
        });

        this._markTabs();
        this._renderLoading();

    }

    /** Wallet pill figures from the shell (server text). */
    setBalances(balances = {}) {
        if (this._page) this._page.setBalances(balances);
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

        const active = TABS.findIndex((t) => t.id === this.mode);
        if (this._page) this._page.setTab(active);
        if (this.bodyEl && this._page && active >= 0) {
            labelTabPanel(this.bodyEl,
                this._page.tabEls[active]);
        }

        for (const tab of TABS) {
            const node = this.tabEls && this.tabEls[tab.id];
            if (!node) continue;
            const current = tab.id === this.mode;
            const tokens = String(node.className || "")
                .split(/\s+/)
                .filter((t) => t && !t.startsWith("p3d-board__tab"));
            tokens.push("p3d-board__tab", "p3d-board__tab--on");
            if (current) tokens.push("p3d-board__tab--current");
            node.className = tokens.join(" ");
            if (current) {
                node.setAttribute?.("aria-current", "page");
            } else {
                node.removeAttribute?.("aria-current");
            }
        }

    }

    /** Switches between the ladder, the league and Top winners. */
    setMode(mode) {

        if (mode !== "rating" && mode !== "week" &&
            mode !== "winnings" && mode !== "friends") {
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
    _refreshWeek(stale = false) {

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

                    if (!stale) {
                        this.state = "error";
                        this._renderError();
                    }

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
                this._entriesMode = this.mode;

                this._render();

                return result;

            } catch {

                if (this.mode === "week" && !stale) {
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

        // Step453C: re-entry / pager refresh with rows
        // already shown keeps them (nodes/scroll/focus)
        // during the fresh read - no loading flash. A
        // tab switch to a mode with no rows yet, or the
        // first load, still shows loading. Mode change
        // clears entries in setMode via page reset only
        // when the mode actually differs; the stale rows
        // belong to the old mode, so setMode marks them.
        const stale = this.state === "ready" &&
            this.entries && this.entries.length &&
            this._entriesMode === this.mode;
        if (this.mode === "week") {

            if (!stale) {
                this.state = "loading";
                this._renderLoading();
            }

            return this._refreshWeek(stale);

        }

        if (!stale) {
            this.state = "loading";
            this._renderLoading();
        }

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

                    if (!stale) {
                        this.state = "error";
                        this._renderError();
                    }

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
                this._entriesMode = this.mode;

                this._render();

                return result;

            } catch {

                if (this.mode === requestedMode && !stale) {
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

        const rows = this._el("div", "nr-rows");

        rows.appendChild(this._el("div", "emp p3d-empty", "Loading…"));
        for (let k = 0; k < 6; k += 1) {
            rows.appendChild(this._el("div", "p3d-board__skel"));
        }

        this._show(this._el("div", "nr-top"), rows);

    }

    /** Puts the two halves of the page in place. */
    _show(top, rows) {

        this.topEl = top;
        this.rowsEl = rows;
        this.bodyEl.append(top, rows);

    }

    _renderError() {

        this._clearBody();

        const box = protoEmpty(this.doc, "trophy",
            "Unable to load the ranks.",
            "Check your connection and try again.");

        this.retryButton = this._el("button", "b s l p3d-btn", "Retry");
        this.retryButton.type = "button";

        // Step450C cycle18: RETRY focus restored on
        // re-fail (loading render drops it to BODY),
        // like Clubs Step449C.
        this.retryButton.addEventListener(
            "click", () => {
                this._retryFocus = true;
                this.refresh(this.page);
            });

        box.appendChild(this.retryButton);

        const rows = this._el("div", "nr-rows");

        rows.appendChild(box);
        this._show(this._el("div", "nr-top"), rows);

        if (this._retryFocus) {
            this._retryFocus = false;
            this.retryButton.focus?.();
        }

    }

    /** The signed-in player's id: the server's `me`, else auth. */
    _myId() {

        if (this.me && this.me.id) {
            return this.me.id;
        }

        return this.authClient ? this.authClient.userId : null;

    }

    _render() {

        // Step453C: keep scroll place across rebuilds. Upright the whole
        // page scrolls, sideways only the rows do.
        const pageAt = this._toTop ? 0 : this.card?.scrollTop || 0;
        const rowsAt = this._toTop ? 0 : this.rowsEl?.scrollTop || 0;

        this._toTop = false;

        this._clearBody();

        const week = this.mode === "week";
        const myId = this._myId();

        this.bodyEl.className =
            `p3d-board__body p3d-board__body--${this.mode}`;
        this.youSlot.className =
            `p3d-board__youslot p3d-board__youslot--${this.mode}`;

        this.rowEls = [];
        this.myRow = null;

        const top = this._el("div", "nr-top");
        const rows = this._el("div", "nr-rows");

        top.appendChild(this._buildLine());

        // Step495: the Friends board always includes the viewer, so
        // no-friends arrives as entries=[me]. "Nobody else" is the
        // empty state, never a podium with one step.
        const others = myId
            ? this.entries.filter((e) => e.id !== myId)
            : this.entries;

        if (!others.length) {
            rows.appendChild(this._buildEmpty());
            this._show(top, rows);
            this._renderYou(this.me || null);
            return;
        }

        // The first three of page 1 stand on the podium; every other
        // entry is a row, except mine, which stays in the card below.
        const onPodium = this.page <= 1 ? 3 : 0;

        if (onPodium) {
            const podium = this._el("div", "nr-podium");
            this.entries.slice(0, onPodium).forEach((entry) =>
                podium.appendChild(this._buildStep(entry, myId)));
            top.appendChild(podium);
        }

        const list = this._el("div", "lst p3d-board__list");

        list.appendChild(this._buildColHead());
        for (const entry of this.entries.slice(onPodium)) {
            if (myId && entry.id === myId) continue;
            list.appendChild(this._buildRow(entry, myId));
        }
        if (list.children.length === 1) {
            list.appendChild(this._el("p", "nr-only",
                week ? "Nobody else has finished a ranked match this week yet."
                    : this.mode === "friends"
                        ? "No more friends on the ladder yet."
                        : "No more ranked players yet."));
        }
        rows.appendChild(list);

        if (!week) {
            const pager = this._buildPager();
            // one page only: nothing to turn
            if (this.page > 1 || this.hasMore) {
                rows.appendChild(pager);
            }
        }

        this._show(top, rows);
        this._focusPager();

        if (pageAt > 0 && this.card) {
            this.card.scrollTop = pageAt;
        }
        if (rowsAt > 0) {
            rows.scrollTop = rowsAt;
        }

        const onPage = myId
            ? this.entries.find((e) => e.id === myId) : null;
        this._renderYou(this.me || onPage || null);

    }

    _buildEmpty() {

        const week = this.mode === "week";
        const friends = this.mode === "friends";

        return protoEmpty(this.doc, "trophy",
            week ? "NO MATCHES FINISHED THIS WEEK YET"
                : friends ? "NO FRIENDS ON THE LADDER YET"
                    : "NO RANKED PLAYERS YET",
            week ? "Finish a ranked match to open the week."
                : friends ? "Add friends and play ranked matches."
                    : "Play a ranked match to join the ladder.");

    }

    /** After Previous or Next the keyboard stays on the pager. */
    _focusPager() {

        const label = this._pagerFocus;

        if (!label || this.mode === "week") {
            return;
        }

        this._pagerFocus = null;

        const first = label === "Next" ? this.nextButton : this.prevButton;
        const second = label === "Next" ? this.prevButton : this.nextButton;
        const target = first && !first.disabled ? first : second;

        if (target && !target.disabled &&
                typeof target.focus === "function") {
            try {
                target.focus({ preventScroll: true });
            } catch { target.focus(); }
        }

    }

    /** When the week ends, or what the number on the right is. */
    _endsText() {

        const end = this.league && this.league.weekEnd
            ? Date.parse(/T/.test(this.league.weekEnd)
                ? this.league.weekEnd
                : `${this.league.weekEnd}T00:00:00Z`) : NaN;
        const left = Number.isFinite(end)
            ? timeLeft(end, this.now()) : "";

        return left === "ended" ? "This week is over"
            : left ? `Ends in ${left}` : "Ends Monday 00:00 UTC";

    }

    /** The server's reward, when it sent a whole one. */
    _reward() {

        const reward = this.league && this.league.reward;

        return reward && typeof reward.name === "string" &&
                Number.isInteger(reward.top) &&
                Number.isInteger(reward.minMatches)
            ? reward : null;

    }

    /** The line above the players. */
    _buildLine() {

        const line = this._el("div", "nr-line");

        if (this.mode !== "week") {
            line.append(
                pageIcon(this.doc, this.mode === "friends" ? "users" : "trophy", 15),
                this._el("span", null, this.mode === "friends"
                    ? "You and your friends" : "All players"),
                this._el("span", "nr-what", this.mode === "winnings"
                    ? "Total won" : "Skill score"));
            return line;
        }

        line.append(pageIcon(this.doc, "clock", 15),
            this._el("span", "nr-ends", this._endsText()));

        const reward = this._reward();

        if (reward) {
            const prize = this._el("button", "nr-prize");
            const cue = this._prizeCue(reward.skinId);
            prize.type = "button";
            prize.setAttribute?.("aria-label",
                `The top ${reward.top} with ${reward.minMatches} or more ` +
                `matches win the ${reward.name} cue. How ranks work.`);
            prize.appendChild(this._el("span", null,
                `Top ${reward.top} win this cue`));
            if (cue) {
                const frame = this._el("span", "nr-prize__cue");
                frame.appendChild(cue);
                prize.appendChild(frame);
            }
            prize.addEventListener("click", () => this.openHow());
            line.appendChild(prize);
        }

        return line;

    }

    /** The butt of the cue the week's best win, painted once. */
    _prizeCue(skinId) {

        if (typeof skinId !== "string") {
            return null;
        }

        if (!this._cue || this._cue.id !== skinId) {
            let canvas = null;
            try {
                canvas = paintCuePreview(this.doc, skinId,
                    { width: 248, height: 104, from: 0.02, to: 0.36 });
            } catch { /* a picture is never worth an error */ }
            this._cue = { id: skinId, canvas };
        }

        return this._cue.canvas;

    }

    /** Plain column labels, so no number stands unexplained. */
    _buildColHead() {

        const head = this._el("div", "p3d-board__colhead");
        const labels = ["Place", "Player", "Won\u2013Lost",
            ...(this.mode === "week"
                ? ["Skill score", "Points this week"]
                : this.mode === "friends" ? ["Skill score"]
                    : this.mode === "winnings" ? ["Total won"]
                        : ["Total won", "Skill score"])];

        head.setAttribute?.("aria-hidden", "true");
        labels.forEach((label, i) => head.appendChild(
            this._el("span", i > 1 ? "num" : null, label)));

        return head;

    }

    /** The number a tab ranks by, as the server sent it. */
    _value(entry) {

        const text = this.mode === "week"
            ? signedPoints(entry.points)
            : this.mode === "winnings"
                ? formatTotalWon(entry.totalWinningsUnits)
                : knownRating(entry.rating) !== null
                    ? fmtNum(entry.rating) : "\u2014";

        // a real minus sign, as wide as the plus
        return text.replace(/^-(?=\d)/, "\u2212");

    }

    /** Everything a row shows, in one sentence. */
    _spoken(entry, name) {

        const tier = tierOf(entry);

        return [
            Number.isInteger(entry.position) ? ordinal(entry.position) : "",
            name,
            tier ? plainRankName(tier.name) : "",
            knownRating(entry.rating) !== null
                ? `skill score ${fmtNum(entry.rating)}` : "",
            this.mode === "week" ? `${this._value(entry)} points this week` : ""
        ].filter(Boolean).join(", ");

    }

    _track(node, entry, myId) {

        const mine = Boolean(myId) && entry.id === myId;

        if (mine) {
            node.className += " me p3d-board__row--me";
            this.myRow = node;
        }

        this.rowEls.push(node);

        if (!mine && typeof this.onPlayer === "function") {
            node.setAttribute?.("role", "button");
            node.setAttribute?.("tabindex", "0");
            node.setAttribute?.("aria-label",
                this._spoken(entry, entry.username || "Player"));
            node.addEventListener?.("click", () => this.onPlayer(entry));
            node.addEventListener?.("keydown", (event) => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault?.();
                    this.onPlayer(entry);
                }
            });
        }

        return node;

    }

    /** A player's picture, ringed in the colour of their rank. */
    _face(entry, className, tone = "") {

        const face = this._el("span", `np-face p3d-board__ava ${className}`);

        paintAvatar(face, entry.avatar,
            String(entry.username || "?").slice(0, 1).toUpperCase());
        if (tone && face.style) {
            face.style.boxShadow = `0 0 0 2px ${tone}`;
        }

        return face;

    }

    /** One of the three steps. The place on it is the server's. */
    _buildStep(entry, myId) {

        const mine = Boolean(myId) && entry.id === myId;
        const step = this._el("div",
            "p3d-board__row p3d-board__step nr-step");

        step.append(
            this._face(entry, "nr-step__face"),
            this._el("span", "nr-step__who np-cut",
                mine ? "You" : entry.username || "\u2014"),
            this._el("span", "nr-step__points p3d-board__pts",
                this._value(entry)),
            this._el("span", "nr-block p3d-board__place",
                `${entry.position}`));

        return this._track(step, entry, myId);

    }

    _buildRow(entry, myId) {

        const el = (t, c, x) => this._el(t, c, x);
        const row = el("div", "p3d-board__row nr-row");
        const tier = tierOf(entry);
        const place = String(entry.position ?? "\u2014");
        const who = el("span", "nr-who p3d-board__who");
        const first = el("span", "nr-first p3d-board__names");
        const second = el("span", "nr-second");
        const score = knownRating(entry.rating) !== null
            ? fmtNum(entry.rating) : "\u2014";

        first.appendChild(el("span", "p3d-board__player",
            entry.username || "\u2014"));
        // Step456D: UID in place on the row (8 hex capital); only
        // wide screens have the room, the player card always shows it.
        const uid = displayUid(entry.publicUid, entry.id);
        if (uid) {
            first.appendChild(el("span", "p3d-board__uid", `UID ${uid}`));
        }
        if (entry.featuredBadge) {
            const chip = el("span", "p3d-board__featured-badge");
            if (paintBadge(chip, entry.featuredBadge)) {
                first.appendChild(chip);
            }
        }
        const partner = partnerBadgeLabel(entry);
        if (partner) {
            first.appendChild(el("span", "p3d-board__partner-badge", partner));
        }

        const rank = el("span", "p3d-board__tier",
            tier ? plainRankName(tier.name) : "No rank yet");
        if (tier) rank.style.color = tier.tone;
        // This week the number on the right is the week's points, so the
        // skill score stands here; elsewhere it is on the right already.
        second.append(rank, el("span", null, this.mode === "week"
            ? ` \u00b7 ${score}` : ` \u00b7 Level ${entry.level ?? 1}`));
        who.append(first, second);

        row.append(
            el("span", `nr-pos p3d-board__pos${place.length > 2 ? " is-long" : ""}`,
                place),
            this._face(entry, "nr-face", tier ? tier.tone : ""),
            who,
            el("span", "nr-num p3d-board__wl",
                `${entry.wins ?? 0}\u2013${entry.losses ?? 0}`));
        if (this.mode === "week") {
            row.appendChild(el("span", "nr-num p3d-board__skill", score));
        } else if (this.mode === "rating") {
            row.appendChild(el("span", "nr-num p3d-board__won",
                formatTotalWon(entry.totalWinningsUnits)));
        }
        row.appendChild(el("span", "p3d-board__rating", this._value(entry)));

        return this._track(row, entry, myId);

    }

    /** How far the place above is, when that row is on the page. */
    _gapText(me) {

        if (me.position === 1) {
            return "In front";
        }

        const above = Number.isInteger(me.position)
            ? this.entries.find((e) => e.position === me.position - 1) : null;
        const number = (e) => Number(this.mode === "week" ? e.points
            : this.mode === "winnings" ? NaN : e.rating);

        if (!above || !Number.isFinite(number(above)) ||
                !Number.isFinite(number(me))) {
            return "";
        }

        const gap = number(above) - number(me);
        const place = ordinal(above.position);

        return gap > 0 ? `${fmtNum(gap)} behind ${place}` : `Level with ${place}`;

    }

    /** Your place, your rank and how far the next ones are. */
    _renderYou(me) {

        this._clear(this.youSlot);
        this.youEl = null;

        if (!me || me.position === undefined) {
            return;
        }

        const el = (t, c, x) => this._el(t, c, x);
        const outside = me.position === null;
        // A week's own line comes without the profile when the player is
        // outside the page: no rank is claimed then.
        const rating = knownRating(me.rating);
        const rank = rating !== null ? RankManager.describe(rating) : null;
        const card = el("div", "me p3d-board__you nr-you");
        const middle = el("div", "nr-you__mid");
        const name = el("div", "nr-you__who");
        const end = el("div", "nr-you__end");

        name.appendChild(el("span", null, "You"));
        if (rank) {
            const word = el("span", "nr-you__rank p3d-board__tier np-cut",
                plainRankName(rank.rank.name));
            word.style.color = rank.rank.tone;
            name.append(rankEmblem(this.doc, rank.rank, 17), word);
        }
        middle.appendChild(name);
        if (rank) {
            middle.append(
                track(this.doc, rank.progress, rank.rank.tone),
                el("span", "nr-you__next", rank.next
                    ? `${fmtNum(rank.pointsToNext)} to ${plainRankName(rank.next.name)}`
                    : "The top rank"));
        } else {
            middle.appendChild(el("span", "nr-you__next", outside
                ? `Outside the first ${this.entries.length}`
                : "Win a ranked match to get a rank"));
        }

        const gap = this._gapText(me);

        end.append(el("span", "nr-you__points p3d-board__rating", this._value(me)));
        if (gap) {
            end.appendChild(el("span", "nr-you__next", gap));
        }

        card.append(
            el("span", "nr-you__place p3d-board__pos",
                outside ? "\u2013" : String(me.position)),
            this._face({ ...me, username: me.username || "You" },
                "nr-you__face", rank ? rank.rank.tone : ""),
            middle, end);
        card.setAttribute?.("aria-label",
            `Your position: ${this._spoken(me, "You")}`);

        this.youEl = card;
        this.youSlot.appendChild(card);

    }

    /**
     * "How ranks work": what a rank is, where yours stands, and what
     * the open tab counts. Every figure is the server's or the shared
     * ladder's; nothing here is typed in twice.
     */
    openHow() {

        const el = (t, c, x) => this._el(t, c, x);
        const mine = this.me ? knownRating(this.me.rating) : null;
        const now = mine !== null ? RankManager.rankFor(mine).id : null;
        const ladder = el("div", "nr-ladder");

        for (const rank of RANKS) {
            const rung = el("div", `nr-rung${rank.id === now ? " on" : ""}`);
            rung.append(rankEmblem(this.doc, rank, 22),
                el("span", null, plainRankName(rank.name)),
                el("span", null, rank.min ? fmtNum(rank.min) : "Start"));
            ladder.appendChild(rung);
        }

        const body = [
            el("p", null, "Your rank follows your skill score. Win a ranked match " +
                "and the score goes up, lose one and it comes down. Practice and " +
                "friendly games don't count."),
            el("p", "nr-mine", mine !== null
                ? `Your skill score is ${fmtNum(mine)}: ${rankProgressText(mine)}`
                : rankProgressText(mine)),
            ladder
        ];

        if (this.mode === "week") {
            const reward = this._reward();
            const last = (this.league && Array.isArray(this.league.lastWeek)
                ? this.league.lastWeek : [])
                .filter((r) => r && typeof r.username === "string");

            body.push(el("h3", null, "This week"),
                el("p", null, "Points are the skill score you gained or lost since " +
                    `Monday 00:00 UTC. ${this._endsText()}.` +
                    (reward ? ` The top ${reward.top} with ${reward.minMatches} or ` +
                        `more matches win the ${reward.name} cue.` : "")));
            if (last.length) {
                body.push(el("h3", null, "Last week"),
                    el("p", "nr-last", last.map((r) =>
                        `${r.position}. ${r.username} ${signedPoints(r.points)}`)
                        .join(" \u00b7 ")));
            }
        } else {
            body.push(el("h3", null, this.mode === "friends" ? "Friends" : "All time"),
                el("p", null, this.mode === "friends"
                    ? "You and the friends who accepted you, best skill score first."
                    : this.mode === "winnings"
                        ? "Lifetime prize money before any fee is taken off. Total " +
                          "won is not profit."
                        : "Every ranked player, best skill score first. Total " +
                          "won is lifetime prize money before any fee is taken " +
                          "off, not profit."));
        }

        body.push(el("h3", null, "And the Season pass?"),
            el("p", null, "It has four stages of its own, counted from the same " +
                "score. So your stage and your rank can differ."));

        this._how = openPageSheet(this.doc, this.element,
            { title: "How ranks work", body });

        return this._how;

    }

    _buildPager() {

        const el = (t, c, x) => this._el(t, c, x);
        const pager = el("div", "p3d-board__pager");

        this.prevButton = el("button", "np-quiet", "Previous");
        this.prevButton.type = "button";
        this.prevButton.disabled = this.page <= 1;
        this.prevButton.addEventListener("click", () => {
            if (this.page > 1) {
                // Step452C: loading+render rebuild the pager;
                // focus fell to BODY (Next probe P+L).
                this._pagerFocus = "Previous";
                this._toTop = true;
                this.refresh(this.page - 1);
            }
        });

        this.pageEl = el("div", "p3d-board__page",
            `Page ${this.page}`);

        this.nextButton = el("button", "np-quiet", "Next");
        this.nextButton.type = "button";
        this.nextButton.disabled = !this.hasMore;
        this.nextButton.addEventListener("click", () => {
            if (this.hasMore) {
                this._pagerFocus = "Next";
                this._toTop = true;
                this.refresh(this.page + 1);
            }
        });

        pager.append(this.prevButton, this.pageEl, this.nextButton);
        return pager;

    }

}
