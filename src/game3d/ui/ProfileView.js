import RankManager
    from "../../ranking/RankManager.js";
import XpSystem from "../../ranking/XpSystem.js";
import RewardsView from "./RewardsView.js";
import { AVATARS, AVATAR_IDS, isAvatar, paintAvatar } from "./avatars.js";
import { paintBadge } from "./badges.js";
import { paintFrame, isFrame } from "./frames.js";
import { BADGE_IDS } from "../../../shared/badges/badgeCatalogue.js";
import { slotUrl, guardBrandImage } from "./branding.js";
import {
    partnerBadgeLabel
} from "../../../shared/identity/partnerBadge.js";
import { displayUid }
    from "../../../shared/identity/publicUid.js";
import { protoPage, protoEmpty } from "./protoPage.js";
import { wireTabPanel } from "./tablist.js";
import {
    ensurePageKit, usePageKit, part, moreLink, track, rankEmblem
} from "./pageKit.js";
import { pageIcon } from "./pageIcons.js";
import {
    historyAmountUnits, netText, venueNameForEntry
} from "./matchFigures.js";
// Step466: Season Pass card uses the SEASON tier truth
// (seasonTierState, same as Season page/modal), never the
// 8-rank ladder - rating 1000 is Rank SILVER but Season
// BRONZE, and mixing them read as a contradiction.
import {
    seasonLabel, seasonTierState, seasonStage, toNextStage, TIER_ORDER
} from "./seasonAssets.js";
import {
    normalizeMoneyRails, sandboxDepositOpen
} from "./moneyCopy.js";

// ============================================================
// PROFILE VIEW
// ============================================================
//
// The player's competitive record, on three tabs (2 Jan 2027):
//
//   Overview     who you are, four figures, the season pass, the
//                last matches and six ways on
//   Matches      the last ten with rating and XP, and the
//                figures behind the four
//   Collection   the badges on show, every badge, every avatar
//
// Rewards is a page of its own inside this one: openSection
// ("rewards"). Cues live in the Shop, not here a second time.
//
// ---- DISPLAY ONLY ----
// Every number here came from GET /api/profile/me. Nothing is
// calculated, adjusted or cached-and-patched: no win rate is
// derived, no rating is predicted, no XP is added after a match.
// The server computed all of it inside the settlement
// transaction and this renders what it said. What a match did to
// the balance is worked out in matchFigures.js, which the Match
// history page uses too.
//
// RankManager and XpSystem are imported to LAY OUT the bars -
// where a band starts and ends - not to decide a rating or a
// level. Duplicating the thresholds in CSS or in this file is
// exactly the drift the shared modules exist to prevent.
//
// ---- WHITELIST RENDERING ----
// _render() names every field it draws. A response that gained
// an unexpected `email` or `password_hash` would not appear on
// screen, because nothing here iterates the payload. That is a
// deliberate structural choice, not a filter that could be
// forgotten - see ProfileViewTest section F.

const STYLE_ID = "pool3d-profile-style";

const TABS = Object.freeze([
    Object.freeze(["overview", "Overview"]),
    Object.freeze(["matches", "Matches"]),
    Object.freeze(["collection", "Collection"])
]);
const REWARDS = "rewards";

/** How many matches the page asks for. The whole list has a page of its own. */
const MATCHES = 10;

/** The picture of a player who has not chosen one; the admin page can replace it. */
const USUAL_FACE = "avatar-player-you";

const CSS = `
/* ---------------------------------------------- upright: no title row, the tabs stand under the figures */
#app .px.np-profile.P .ptitle { position: absolute; width: 1px; height: 1px; min-height: 0; padding: 0; overflow: hidden; clip-path: inset(50%); }
#app .px.np-profile.P .pbd { padding: 4px var(--np-side) 14px; }
#app .px.np-profile.P > .pst { display: none; }
#app .px.np-profile.P .nf > .pst { padding: 0; }
#app .np-profile .nf { display: flex; flex-direction: column; gap: 9px; }
#app .np-profile .nf-pane { display: none; }
#app .np-profile .nf-pane.is-on { display: flex; flex-direction: column; gap: 9px; min-width: 0; }
#app .np-profile .nf-note { margin: 0; font: 500 13px/1.45 var(--np-t); color: var(--np-muted); text-wrap: pretty; }
#app .np-profile .nf-said { min-height: 0; margin: 0; font: 600 13px/1.4 var(--np-t); color: var(--np-lime); }
#app .np-profile .nf-said:empty { display: none; }
#app .np-profile .nf-hide { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/* ---------------------------------------------- the player */
#app .np-profile .nf-me {
    display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; column-gap: 15px; padding: 12px 14px 13px;
    background: linear-gradient(180deg, #1C2916, #0E140E);
}
#app .np-profile .nf-face { position: relative; display: block; flex: none; width: 64px; height: 64px; padding: 0; border: 0; border-radius: 50%; background: none; color: inherit; cursor: pointer; }
#app .np-profile .nf-face > .np-face { width: 100%; height: 100%; box-shadow: 0 0 0 2px var(--nf-tone, #33432F); font-size: 30px; }
#app .np-profile .nf-face img { object-fit: cover; }
#app .np-profile .nf-ring { position: absolute; inset: -11%; z-index: 1; pointer-events: none; }
#app .np-profile .nf-ring > * { display: block; width: 100%; height: 100%; }
#app .np-profile .nf-level {
    position: absolute; right: -5px; bottom: -3px; z-index: 2; min-width: 26px; height: 22px; box-sizing: border-box; padding: 0 5px; border-radius: 8px;
    background: var(--np-lime); color: var(--np-ink); text-align: center; font: 800 15.3px/22px var(--np-d); font-variant-numeric: tabular-nums;
}
#app .np-profile .nf-who { min-width: 0; }
#app .np-profile h2.nf-called { margin: 0; font: 800 24.5px/1.1 var(--np-d) !important; letter-spacing: 0; text-transform: uppercase; color: var(--np-text); overflow-wrap: anywhere; }
#app .np-profile h2.nf-called.is-long { font-size: 20.4px !important; }
#app .np-profile h2.nf-called.is-longer { font-size: 16.3px !important; }
#app .np-profile .nf-uid {
    display: inline-flex; align-items: center; gap: 6px; min-height: 44px; margin: -10px 0 -14px; padding: 0; border: 0; background: none; color: var(--np-muted);
    cursor: pointer; font: 500 13px/1.3 var(--np-t); font-variant-numeric: tabular-nums; white-space: nowrap;
}
#app .np-profile .nf-uid > .np-i, #app .np-profile .nf-uid > .nf-copied { color: var(--np-lime); }
#app .np-profile .nf-uid .nf-copied:not(.is-told) { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
#app .np-profile .nf-uid .nf-copied.is-told + .np-i { display: none; }
#app .np-profile .nf-partner { display: inline-block; margin: 2px 0 0 8px; padding: 2px 8px; border: 1px solid #5A4C16; border-radius: 8px; background: #1A1608; color: var(--np-gold); font: 600 12px/1.4 var(--np-t); }
#app .np-profile .nf-rank { grid-column: 1 / -1; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 6px 10px; align-items: baseline; margin-top: 11px; }
#app .np-profile .nf-tier { font: 700 14px/1.3 var(--np-t); color: var(--nf-tone, var(--np-text)); white-space: nowrap; font-variant-numeric: tabular-nums; }
#app .np-profile .nf-tier > span + span { margin-left: .28em; }
#app .np-profile .nf-next { text-align: right; font: 500 13px/1.3 var(--np-t); color: var(--np-muted); font-variant-numeric: tabular-nums; }
#app .np-profile .nf-rank > .np-track { grid-column: 1 / -1; height: 7px; }

/* ---------------------------------------------- four figures */
#app .np-profile .nf-nums { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); padding: 10px 4px; }
#app .np-profile .nf-num { min-width: 0; text-align: center; }
#app .np-profile .nf-num + .nf-num { border-left: 1px solid #222D20; }
#app .np-profile .nf-num > b { display: block; font: italic 800 23.5px/1.15 var(--np-d); color: var(--np-lime); font-variant-numeric: tabular-nums; white-space: nowrap; }
#app .np-profile .nf-num > span { display: block; font: 500 12px/1.3 var(--np-t); color: var(--np-muted); white-space: nowrap; }

/* ---------------------------------------------- season pass */
#app .np-profile .nf-season { display: flex; align-items: center; gap: 12px; width: 100%; padding: 10px 14px; color: var(--np-text); text-align: left; cursor: pointer; }
#app .np-profile div.nf-season { cursor: default; }
#app .np-profile .nf-season > img { flex: none; width: 52px; height: 41px; object-fit: contain; }
#app .np-profile .nf-season .np-row { justify-content: space-between; }
#app .np-profile .nf-season .np-row > span:first-child { font: 700 14px/1.3 var(--np-t); }
#app .np-profile .nf-season .np-row > span:last-child { font: 600 13px/1.3 var(--np-t); color: var(--np-gold); white-space: nowrap; }
#app .np-profile .nf-stages { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; margin: 7px 0 5px; }
#app .np-profile .nf-stages > .np-track > i { background: var(--np-gold); }
#app .np-profile .nf-toward { display: block; font: 500 12px/1.3 var(--np-t); color: var(--np-muted); }

/* ---------------------------------------------- matches */
#app .np-profile .nf-last { padding: 11px 14px 2px; }
#app .np-profile .nf-form { display: flex; flex-wrap: wrap; gap: 4px; height: 22px; margin: 9px 0 7px; overflow: hidden; }
#app .np-profile .nf-form > span { flex: 1 0 18px; height: 22px; display: grid; place-items: center; border-radius: 6px; background: #263026; color: #C9D1C1; font: 800 14.3px/1 var(--np-d); }
#app .np-profile .nf-form > .is-won { background: var(--np-lime); color: var(--np-ink); }
#app .np-profile .nf-game { display: flex; align-items: center; gap: 10px; min-height: 44px; border-top: 1px solid var(--np-hair); }
#app .np-profile .nf-end { flex: none; width: 34px; font: 700 13px/1.3 var(--np-t); color: var(--np-muted); }
#app .np-profile .nf-end.is-won { color: var(--np-lime); }
#app .np-profile .nf-game .np-fill > span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#app .np-profile .nf-rival { font: 600 14px/1.3 var(--np-t); }
#app .np-profile .nf-where { font: 500 12px/1.3 var(--np-t); color: var(--np-muted); }
#app .np-profile .nf-got { flex: none; text-align: right; font: 500 12px/1.3 var(--np-t); color: var(--np-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
#app .np-profile .nf-got > b { display: block; font: italic 800 18.4px/1.15 var(--np-d); color: var(--np-text); }
#app .np-profile .nf-got.is-won > b { color: var(--np-gold); }
#app .np-profile .nf-list .nf-game { min-height: 56px; }
#app .np-profile.P .nf-last .nf-game:nth-child(n + 3) { display: none; }
@media (min-height: 900px) { #app .np-profile.P .nf-last .nf-game:nth-child(3) { display: flex; } }
#app .np-profile .emp { display: grid; justify-items: center; gap: 8px; padding: 18px 10px 20px; text-align: center; }
#app .np-profile .emp > .h { font: italic 800 20.4px/1.15 var(--np-d); text-transform: uppercase; }
#app .np-profile .emp > p { max-width: 34ch; margin: 0; font: 500 14px/1.45 var(--np-t); color: var(--np-muted); text-wrap: balance; }
#app .np-profile .emp > .np-cta { width: auto; min-width: 180px; margin-top: 6px; }

/* ---------------------------------------------- six ways on, and the rest as a list */
#app .np-profile .nf-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
#app .np-profile .nf-tile { display: flex; align-items: center; gap: 9px; height: 54px; padding: 0 10px; color: var(--np-text); text-align: left; cursor: pointer; }
#app .np-profile .nf-tile > .np-i, #app .np-profile .nf-go > .np-i:first-child { color: var(--np-lime); }
#app .np-profile .nf-tile > .np-fill > span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#app .np-profile .nf-tile > .np-fill > span:first-child { font: 600 14px/1.2 var(--np-t); }
#app .np-profile .nf-tile > .np-fill > span:last-child { font: 500 12px/1.25 var(--np-t); color: var(--np-muted); font-variant-numeric: tabular-nums; }
#app .np-profile .nf-tile > .np-fill > span.is-waiting { color: var(--np-gold); }
#app .np-profile .nf-more { padding: 0 14px; }
#app .np-profile .nf-go {
    display: flex; align-items: center; gap: 12px; width: 100%; min-height: 50px; padding: 0; border: 0; background: none; color: var(--np-text); cursor: pointer; text-align: left;
    font: 600 14px/1.3 var(--np-t);
}
#app .np-profile .nf-go + .nf-go { border-top: 1px solid var(--np-hair); }
#app .np-profile .nf-go > span:nth-child(3) { margin-left: auto; font: 500 12px/1.3 var(--np-t); color: var(--np-muted); }
#app .np-profile .nf-go > .np-i:last-child:not(:first-child) { color: var(--np-muted); margin-right: -4px; }
#app .np-profile .nf-out, #app .np-profile .nf-out > .np-i:first-child { color: #FF9B8C; }
#app .np-profile .nf-alone { padding: 0 14px; }

/* ---------------------------------------------- matches tab: the figures behind the four */
#app .np-profile .nf-list, #app .np-profile .nf-extra { padding: 11px 14px 4px; }
#app .np-profile .nf-list > .np-row { margin-bottom: 9px; }
#app .np-profile .nf-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 18px; margin: 6px 0 0; }
#app .np-profile .nf-fact { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 44px; border-top: 1px solid var(--np-hair); font: 500 13px/1.3 var(--np-t); color: var(--np-muted); }
#app .np-profile .nf-fact > b { font: italic 800 17.3px/1.15 var(--np-d); color: var(--np-text); font-variant-numeric: tabular-nums; white-space: nowrap; }
#app .np-profile .nf-fact > b.is-up { color: var(--np-gold); }
#app .np-profile .nf-xp { display: grid; grid-template-columns: auto 1fr; gap: 7px 10px; padding: 12px 0 11px; border-top: 1px solid var(--np-hair); font: 600 13px/1.3 var(--np-t); }
#app .np-profile .nf-xp > span:nth-child(2) { text-align: right; font-weight: 500; color: var(--np-muted); font-variant-numeric: tabular-nums; }
#app .np-profile .nf-xp > .np-track { grid-column: 1 / -1; }

/* ---------------------------------------------- collection tab */
#app .np-profile .nf-shelf { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 10px 0 9px; }
#app .np-profile .nf-place { display: grid; justify-items: center; align-content: center; gap: 6px; min-height: 104px; box-sizing: border-box; padding: 9px 6px; border: 1px dashed #33432F; border-radius: 12px; text-align: center; font: 500 12px/1.3 var(--np-t); color: var(--np-muted); }
#app .np-profile .nf-place.is-full { border: 1px solid #5A4C16; background: #17160B; color: var(--np-text); font-weight: 600; }
#app .np-profile .nf-art { display: block; width: 58px; height: 58px; }
#app .np-profile .nf-art > * { display: block; width: 100%; height: 100%; object-fit: contain; }
#app .np-profile .nf-badges { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 8px; margin-top: 10px; }
#app .np-profile .nf-badge {
    position: relative; display: grid; justify-items: center; align-content: start; gap: 4px; min-height: 116px; padding: 10px 6px 9px; border: 1px solid var(--np-line); border-radius: 12px; background: #10170F; color: var(--np-text);
    cursor: pointer; text-align: center;
}
#app .np-profile .nf-badge > span:nth-child(2) { font: 600 13px/1.25 var(--np-t); overflow-wrap: anywhere; }
#app .np-profile .nf-badge > span:nth-child(3) { font: 500 12px/1.3 var(--np-t); color: var(--np-muted); }
#app .np-profile .nf-badge[aria-pressed="true"] { border-color: var(--np-lime); box-shadow: inset 0 0 0 1px var(--np-lime); }
#app .np-profile .nf-badge > .nf-tick, #app .np-profile .nf-pick > .nf-tick { position: absolute; right: 5px; top: 5px; display: none; place-items: center; width: 20px; height: 20px; border-radius: 50%; background: var(--np-lime); color: var(--np-ink); }
#app .np-profile .nf-badge[aria-pressed="true"] > .nf-tick, #app .np-profile .nf-pick[aria-pressed="true"] > .nf-tick { display: grid; }
#app .np-profile .nf-badge[disabled], #app .np-profile .nf-pick[disabled] { opacity: .6; cursor: default; }
#app .np-profile .nf-faces { display: grid; grid-template-columns: repeat(auto-fill, minmax(58px, 1fr)); gap: 11px 8px; margin: 12px 0 8px; justify-items: center; }
#app .np-profile .nf-pick { position: relative; display: block; width: 58px; height: 58px; padding: 2px; border: 0; border-radius: 50%; background: none; color: inherit; cursor: pointer; }
#app .np-profile .nf-pick > .np-face { width: 100%; height: 100%; font-size: 26px; }
#app .np-profile .nf-pick[aria-pressed="true"] > .np-face { box-shadow: 0 0 0 3px var(--np-lime); }
#app .np-profile .nf-pick > .nf-tick { right: -3px; top: auto; bottom: -1px; }
#app .np-profile h4.nf-still { margin: 16px 0 0; padding-top: 12px; border-top: 1px solid var(--np-hair); font: 700 14px/1.3 var(--np-t) !important; text-transform: none; letter-spacing: 0; color: var(--np-text); }
#app .np-profile .nf-locked { display: grid; grid-template-columns: repeat(auto-fill, minmax(146px, 1fr)); gap: 4px 12px; margin: 6px 0 4px; }
#app .np-profile .nf-lock { display: flex; align-items: center; gap: 10px; min-height: 56px; padding: 4px 0; border: 0; background: none; color: var(--np-text); cursor: pointer; text-align: left; }
#app .np-profile .nf-lock > .np-face { position: relative; width: 44px; height: 44px; opacity: .55; filter: grayscale(.55); }
#app .np-profile .nf-lock > .np-fill > span { display: block; }
#app .np-profile .nf-lock > .np-fill > span:first-child { font: 600 13px/1.25 var(--np-t); }
#app .np-profile .nf-lock > .np-fill > span:last-child { font: 500 12px/1.3 var(--np-t); color: var(--np-muted); }

/* ---------------------------------------------- while it loads */
#app .np-profile .nf-wait { border-color: #1C261C; background: linear-gradient(100deg, #111811 30%, #1A241A 50%, #111811 70%) 0 0 / 300% 100%; animation: nf-wait 1.5s linear infinite; }
#app .np-profile .nf-wait.nf-me { min-height: 132px; }
#app .np-profile .nf-wait.nf-nums { min-height: 66px; }
#app .np-profile .nf-wait.nf-tabs { min-height: 50px; }
#app .np-profile .nf-wait.nf-season { min-height: 74px; cursor: default; }
#app .np-profile .nf-wait.nf-last { min-height: 162px; }
@keyframes nf-wait { from { background-position: 100% 0; } to { background-position: -50% 0; } }

/* ---------------------------------------------- rewards, a page of its own inside this one */
#app .px.np-profile .p3d-rewards { max-width: 720px; margin: 0 auto; padding: 0 0 14px; color: var(--np-text); font: 500 14px/1.45 var(--np-t); }
#app .px.np-profile .p3d-rewards__head { gap: 12px; min-height: 44px; margin-bottom: 11px; }
#app .px.np-profile .p3d-rewards button.p3d-rewards__back { position: relative; width: 44px; height: 44px; min-height: 44px; border: 1px solid var(--np-line); border-radius: 12px; background: none; }
#app .px.np-profile .p3d-rewards button.p3d-rewards__back::after { position: absolute; inset: 0 0 0 4px; margin: auto; border-width: 2px 0 0 2px; }
#app .px.np-profile h3.p3d-rewards__title { font: italic 800 28.5px/1.1 var(--np-d) !important; letter-spacing: 0; }
#app .px.np-profile .p3d-rewards__balance span { padding: 7px 12px; background: #0F150F; font: 700 14.3px/1.2 var(--np-d) !important; font-variant-numeric: tabular-nums; }
#app .px.np-profile .p3d-rewards__daily, #app .px.np-profile .p3d-rewards__soon, #app .px.np-profile .p3d-rewards__prize, #app .px.np-profile .p3d-rewards__card { margin-bottom: 9px; padding: 13px 14px; border: 1px solid var(--np-line); border-radius: 14px; background: var(--np-card); }
#app .px.np-profile .p3d-rewards__prize { border-color: #4C6B22; background: #16210F; }
#app .px.np-profile .p3d-rewards .p3d-rewards__name { font: 700 15px/1.3 var(--np-t) !important; letter-spacing: 0; text-transform: none; }
#app .px.np-profile .p3d-rewards .p3d-rewards__sub, #app .px.np-profile .p3d-rewards .p3d-rewards__empty { margin: 0; font: 500 13px/1.45 var(--np-t) !important; color: var(--np-muted); opacity: 1; text-wrap: pretty; }
#app .px.np-profile .p3d-rewards button.p3d-rewards__claim { min-height: 48px; margin: 3px 0; border-radius: 12px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, .55); font: italic 800 18.4px/1.1 var(--np-d) !important; letter-spacing: 0; }
#app .px.np-profile .p3d-rewards button.p3d-rewards__claim[disabled] { border: 1px solid var(--np-line); background: #131A13; color: var(--np-muted); opacity: 1; filter: none; box-shadow: none; }
#app .px.np-profile .p3d-rewards button.p3d-rewards__soon-btn { min-width: 0; min-height: 30px; padding: 0 12px; border: 1px solid #5A4C16; border-radius: 9px; background: #1A1608; font: 700 13.3px/1.1 var(--np-d) !important; letter-spacing: .02em; opacity: 1; }
#app .px.np-profile .p3d-rewards .p3d-rewards__subhead { margin: 9px 0 6px; font: italic 800 19.4px/1.15 var(--np-d) !important; letter-spacing: 0; text-transform: uppercase; color: var(--np-text) !important; opacity: 1; }
#app .px.np-profile .p3d-rewards__countdown { font: 600 13px/1.3 var(--np-t); color: var(--np-gold); font-variant-numeric: tabular-nums; }

/* ---------------------------------------------- tablet and computer: the player on the left */
#app .px.np-profile:not(.P) .nf { display: grid; grid-template-columns: clamp(210px, 34%, 280px) minmax(0, 1fr); grid-template-rows: auto auto 1fr; gap: 12px; align-items: start; }
#app .px.np-profile:not(.P) .nf-me { grid-area: 1 / 1 / span 3 / auto; align-self: stretch; display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 18px 16px 16px; }
#app .px.np-profile:not(.P) .nf-face { width: 112px; height: 112px; }
#app .px.np-profile:not(.P) .nf-face > .np-face { font-size: 50px; }
#app .px.np-profile:not(.P) .nf-level { right: 0; bottom: 0; min-width: 32px; height: 27px; font-size: 18.4px; line-height: 27px; }
#app .px.np-profile:not(.P) .nf-who { text-align: center; }
#app .px.np-profile:not(.P) .nf-partner { display: table; margin: 8px auto 0; }
#app .px.np-profile:not(.P) .nf-emblem { display: none; }
#app .px.np-profile:not(.P) .nf-rank { align-self: stretch; grid-template-columns: minmax(0, 1fr); margin-top: auto; }
#app .px.np-profile:not(.P) .nf-tier { display: flex; justify-content: space-between; }
#app .px.np-profile:not(.P) .nf-tier > span + span { margin: 0; color: var(--np-text); }
#app .px.np-profile:not(.P) .nf-rank > .np-track { grid-row: 2; }
#app .px.np-profile:not(.P) .nf-next { text-align: left; }
#app .px.np-profile:not(.P) .nf-nums { grid-column: 2; }
#app .px.np-profile:not(.P) .nf-pane--overview.is-on { display: contents; }
#app .px.np-profile:not(.P) .nf-season { grid-column: 2; }
#app .px.np-profile:not(.P) .nf-tiles { grid-area: 3 / 2; gap: 10px; }
#app .px.np-profile:not(.P) .nf-tile { height: 58px; }
#app .px.np-profile:not(.P) .nf-last { grid-area: 4 / 1 / auto / span 2; }
#app .px.np-profile:not(.P) .nf-more { grid-area: 5 / 1 / auto / span 2; }
#app .px.np-profile:not(.P) .nf-pane:not(.nf-pane--overview).is-on { grid-column: 2; display: grid; gap: 12px; }
#app .px.np-profile:not(.P) .nf-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
#app .px.np-profile:not(.P) .nf.is-apart { grid-template-rows: none; }
#app .px.np-profile:not(.P) .nf.is-apart > .nf-me { grid-row: 1 / span 2; align-self: start; position: sticky; top: 0; }
#app .px.np-profile:not(.P) .nf--failed > * { grid-area: auto / 1 / auto / -1; }
#app .px.np-profile:not(.P) .nf-wait.nf-tabs { display: none; }

@media (min-width: 1100px) {
    #app .px.np-profile:not(.P) .nf { grid-template-columns: 260px minmax(0, 1fr) 340px; grid-template-rows: auto auto auto 1fr; gap: 14px; }
    #app .px.np-profile:not(.P) .nf-me { grid-row: 1 / span 4; }
    #app .px.np-profile:not(.P) .nf-face { width: 132px; height: 132px; }
    #app .px.np-profile:not(.P) .nf-tile { height: 62px; padding: 0 14px; gap: 12px; }
    #app .px.np-profile:not(.P) .nf-more { grid-area: 4 / 2; }
    #app .px.np-profile:not(.P) .nf-last { grid-area: 1 / 3 / span 4 / auto; align-self: stretch; height: 0; min-height: 100%; box-sizing: border-box; }
    #app .px.np-profile:not(.P) .nf.is-apart { grid-template-columns: 300px minmax(0, 1fr); }
    #app .px.np-profile:not(.P) .nf-pane:not(.nf-pane--overview).is-on { grid-template-columns: minmax(0, 1fr) minmax(0, 380px); align-items: start; gap: 14px; }
}
@media (min-width: 1240px) {
    #app .px.np-profile:not(.P) .nf:not(.is-apart) { grid-template-columns: 300px minmax(0, 1fr) 404px; }
}
/* as many matches as the height takes: the next one wraps into a column nobody sees */
@media (min-width: 1100px), (orientation: landscape) and (max-height: 560px) and (min-width: 760px) {
    #app .px.np-profile:not(.P) .nf-last { display: flex; flex-direction: column; overflow: hidden; padding-bottom: 0; }
    #app .px.np-profile:not(.P) .nf-games { flex: 1 1 0; min-height: 0; display: flex; flex-flow: column wrap; overflow: hidden; }
    #app .px.np-profile:not(.P) .nf-games > .nf-game { flex: 1 0 auto; width: 100%; max-height: 52px; }
}

/* ---------------------------------------------- phone on its side: three columns, no scrolling */
@media (orientation: landscape) and (max-height: 560px) {
    #app .px.np-profile:not(.P) .pbd { container: nf-page / size; padding: 2px var(--np-side) 0; }
    #app .px.np-profile:not(.P) .nf { grid-template-columns: minmax(176px, 214px) minmax(262px, 300px) minmax(190px, 1fr); grid-template-rows: auto auto 1fr; gap: 6px 11px; padding-bottom: 8px; }
    #app .px.np-profile:not(.P) .nf-me { grid-row: 1 / span 3; justify-content: space-between; gap: 6px; padding: 14px; box-sizing: border-box; min-height: 100cqh; }
    #app .px.np-profile:not(.P) .nf-face { width: 74px; height: 74px; }
    #app .px.np-profile:not(.P) .nf-face > .np-face { font-size: 34px; }
    #app .px.np-profile:not(.P) .nf-level { right: -5px; bottom: -3px; min-width: 26px; height: 22px; font-size: 15.3px; line-height: 22px; }
    #app .px.np-profile:not(.P) .nf-partner { margin-top: 4px; }
    #app .px.np-profile:not(.P) .nf-rank { margin-top: 0; }
    #app .px.np-profile:not(.P) .nf-nums { padding: 6px 4px; }
    #app .px.np-profile:not(.P) .nf-num > b { font-size: 21.5px; }
    #app .px.np-profile:not(.P) .nf-season { padding: 6px 12px; }
    #app .px.np-profile:not(.P) .nf-season > img { width: 44px; height: 35px; }
    #app .px.np-profile:not(.P) .nf-stages { margin: 7px 0 0; }
    #app .px.np-profile:not(.P) .nf-toward { display: none; }
    #app .px.np-profile:not(.P) .nf-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-auto-rows: minmax(44px, 1fr); gap: 6px; align-self: stretch; }
    #app .px.np-profile:not(.P) .nf-tile { height: auto; min-height: 44px; max-height: 58px; padding: 0 10px; gap: 9px; }
    #app .px.np-profile:not(.P) .nf-last { grid-area: 1 / 3 / span 3 / auto; align-self: stretch; height: 0; min-height: 100%; box-sizing: border-box; padding: 11px 14px 0; }
    #app .px.np-profile:not(.P) .nf-form { height: 22px; margin: 9px 0; }
    #app .px.np-profile:not(.P) .nf-last .nf-where { display: none; }
    #app .px.np-profile:not(.P) .nf-games > .nf-game { flex: 1 0 36px; min-height: 36px; max-height: 44px; }
    #app .px.np-profile:not(.P) .nf-more { grid-area: 4 / 1 / auto / -1; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 11px; padding: 0; border: 0; background: none; }
    #app .px.np-profile:not(.P) .nf-go { justify-content: center; gap: 9px; min-height: 46px; padding: 0 12px; border: 1px solid var(--np-line); border-radius: 12px; background: var(--np-card); }
    #app .px.np-profile:not(.P) .nf-go > span:nth-child(3), #app .px.np-profile:not(.P) .nf-go > .np-i:last-child:not(:first-child) { display: none; }
    #app .px.np-profile:not(.P) .nf.is-apart { grid-template-columns: minmax(176px, 214px) minmax(0, 1fr); grid-template-rows: none; gap: 6px 11px; }
    #app .px.np-profile:not(.P) .nf-pane:not(.nf-pane--overview).is-on { gap: 8px; }
    #app .px.np-profile:not(.P) .p3d-rewards { max-width: none; }
    #app .px.np-profile:not(.P) .p3d-rewards__subhead { margin-top: 0; }
}
/* lower still (an iPhone with its address bar): the six ways on in two rows */
@media (orientation: landscape) and (max-height: 384px) {
    #app .px.np-profile:not(.P) .nf:not(.is-apart) { grid-template-columns: minmax(170px, 200px) minmax(306px, 345px) minmax(190px, 1fr); }
    #app .px.np-profile:not(.P) .nf-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    #app .px.np-profile:not(.P) .nf-tile { padding: 0 7px; gap: 7px; }
    #app .px.np-profile:not(.P) .nf-me { padding: 12px 14px; }
}
/* narrow as well: the last matches move below */
@media (orientation: landscape) and (max-height: 560px) and (max-width: 759px) {
    #app .px.np-profile:not(.P) .nf:not(.is-apart) { grid-template-columns: minmax(170px, 200px) minmax(0, 1fr); }
    #app .px.np-profile:not(.P) .nf-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    #app .px.np-profile:not(.P) .nf-last { grid-area: 4 / 1 / auto / span 2; height: auto; min-height: 0; padding-bottom: 2px; }
    #app .px.np-profile:not(.P) .nf-more { grid-row: 5; }
}
@media (max-width: 374px) {
    #app .np-profile.P .nf-tile { padding: 0 8px; gap: 7px; }
}
@media (max-width: 359px) {
    #app .np-profile.P .nf-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    #app .np-profile.P .nf-me { column-gap: 12px; padding: 12px; }
}
@media (prefers-reduced-motion: reduce) {
    #app .np-profile .nf-wait { animation: none; }
}
`;

function ensureStyle(doc) {

    if (doc.getElementById(STYLE_ID)) {
        return;
    }

    ensurePageKit(doc);

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    doc.head.appendChild(style);

}

/** First letter of a username. No upload, no external storage. */
export function initialFor(username) {

    if (typeof username !== "string" || !username.trim()) {
        return "?";
    }

    return username.trim().charAt(0).toUpperCase();

}

/** "24 Aug" - short, local, and never a raw timestamp. */
function shortDate(value) {

    if (!value) {
        return "";
    }

    const d = new Date(value);

    if (Number.isNaN(d.getTime())) {
        return "";
    }

    return d.toLocaleDateString(undefined, {
        day: "numeric", month: "short"
    });

}

const signed = (n) => (n > 0 ? `+${n}` : String(n).replace("-", "\u2212"));
const grouped = (n) => Number(n || 0).toLocaleString("en-US");
const inWords = (word) => {
    const text = String(word || "");
    return `${text.charAt(0).toUpperCase()}${text.slice(1).toLowerCase()}`;
};

export default class ProfileView {

    /**
     * @param {object} options
     * @param {object} options.profileClient - getMyProfile/getHistory
     * @param {Function} [options.onBack]
     * @param {Function} [options.onLogout] - the shell signs out
     * @param {object} [options.rewardsClient] - the rewards view's
     *   client (me / claimDaily / purchaseBoard); without it the
     *   profile has no Rewards
     * @param {object} [options.limitsClient] - getLimits(), for the
     *   line under Limits
     * @param {Function} [options.onBoardEquipped] - (designId) board skin changed
     * @param {Function} [options.onAvatarChanged] - (avatarId|null) saved by the server
     * @param {Function} [options.onBuyAvatar] - (avatarId) one the player has not earned
     * @param {Function} [options.onNavigate] - (id) another page
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            profileClient = null,
            onBack = null,
            onLogout = null,
            rewardsClient = null,
            limitsClient = null,
            onBoardEquipped = null,
            onAvatarChanged = null,
            onBuyAvatar = null,
            onNavigate = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.profileClient = profileClient;
        this.limitsClient = limitsClient;
        this.onBack = onBack;
        this.onLogout = onLogout;
        this.doc = doc;

        this.profile = null;
        this.play = null;
        this.history = [];

        // The player's own limit, for the line under Limits.
        // undefined: not known, null: none set.
        this.limit = undefined;

        // Badges + avatar ownership (plan §3/§4), beside the
        // profile in GET /api/profile/me. Null when the
        // server did not send it: the shelf is empty and the
        // picker shows the default-free twelve as owned.
        this.cosmetics = null;
        this.badgeMessage = "";
        this.badgeSaving = false;
        this.badgeButtons = {};

        // "idle" | "loading" | "ready" | "error"
        this.state = "idle";

        // "overview" | "matches" | "collection" | "rewards"
        this.tab = TABS[0][0];

        this._pending = null;

        this.element = null;

        this.onAvatarChanged = onAvatarChanged;
        this.onBuyAvatar = onBuyAvatar;
        this.onNavigate = onNavigate;
        this.avatarSaving = false;
        this.avatarMessage = "";
        this.avatarButtons = {};

        // Rewards (2026-12-12, plan §12/§13): its own component
        // with its own requests, so the profile loads whether or
        // not it does.
        this.rewardsView = rewardsClient && this.doc
            ? new RewardsView({
                rewardsClient,
                onBoardEquipped,
                onBack: () => this.showTab(TABS[0][0]),
                onChange: () => this._paintRewardsLine(),
                purchasesEnabled: false,
                document: this.doc
            })
            : null;

        if (this.doc) {
            this._build();
        }

    }

    _el(tag, className, text) {

        return part(this.doc, tag, className, text);

    }

    _go(id) {

        if (typeof this.onNavigate === "function") {
            this.onNavigate(id);
        }

    }

    _build() {

        ensureStyle(this.doc);

        const wired = typeof this.onNavigate === "function";

        this._page = protoPage(this.doc, {
            title: "Profile",
            tabs: TABS.map(([, label]) => label),
            activeTab: 0,
            onTab: (i) => this.showTab(TABS[i][0]),
            onBack: () => {
                if (typeof this.onBack === "function") {
                    this.onBack();
                }
            },
            onWallet: wired ? () => this._go("wallet") : null,
            onNotifications: wired
                ? () => this._go("notifications") : null
        });
        this.element = this._page.root;
        this.element.className += " p3d-profile";
        usePageKit(this.doc, this.element, "profile");
        this.backButton = this._page.backButton;
        this.bodyEl = this._page.body;
        this.bodyEl.className += " p3d-profile__body";

        // On an upright phone the tabs stand under the player's
        // figures, so they travel with the page (see _render).
        this.stripEl = [...(this.element.children || [])]
            .find((n) => /(^|\s)pst(\s|$)/.test(String(n.className))) || null;

        // One button for every state: a player can sign out
        // while the page is loading or has failed.
        this.logoutButton = this._goRow("log-out", "Log out", "", () => {
            if (typeof this.onLogout === "function") {
                this.onLogout();
            }
        });
        this.logoutButton.className += " nf-out";

        this._renderLoading();

    }

    /** Money rails from the shell. */
    setMoneyRails(rails) {
        this.moneyRails = normalizeMoneyRails(rails);
        if (this._page &&
                typeof this._page.setMoneyRails ===
                    "function") {
            this._page.setMoneyRails(this.moneyRails);
        }
        this._paintWalletLine();
        const open = Boolean(rails &&
            rails.depositsEnabled === true);
        if (this.rewardsView &&
                typeof this.rewardsView
                    .setPurchasesEnabled === "function") {
            this.rewardsView.setPurchasesEnabled(open);
        }
    }

    /** Wallet pill figures from the shell (server text). */
    setBalances(balances = {}) {
        this._balances = balances || {};
        if (this._page) this._page.setBalances(balances);
        if (this.rewardsView &&
                typeof this.rewardsView.setBalanceText ===
                    "function") {
            this.rewardsView.setBalanceText(
                typeof balances.usdt === "string" &&
                    balances.usdt.includes("USDT") &&
                    !balances.usdt.startsWith("\u2014")
                    ? balances.usdt : null);
        }
        this._paintWalletLine();
    }

    /** The balance with its unit, or null while it is not known. */
    _balanceText() {
        // Step506 (11): the shell hands over a bare figure
        // ("12.40", unit stripped in main3d) - the tile must
        // put the USDT unit back.
        const usdt = this._balances && this._balances.usdt;
        const clean = typeof usdt === "string"
            ? usdt.replace(/^\u2014\s*/, "").trim() : "";
        if (!/\d/.test(clean)) return null;
        return /USDT\s*$/i.test(clean) ? clean : `${clean} USDT`;
    }

    /** What the wallet can do now, for the button's full name. */
    _walletTileSub() {
        const amount = this._balanceText();
        if (sandboxDepositOpen(this.moneyRails)) {
            return `${amount || "\u2014 USDT"} \u00b7 sandbox test funds`;
        }
        if (this.moneyRails &&
                this.moneyRails.depositsEnabled === true) {
            return amount || "\u2014 USDT";
        }
        return amount
            ? `${amount} \u00b7 deposit soon`
            : "USDT \u00b7 deposit soon";
    }

    _paintWalletLine() {
        if (!this.walletTileSubEl) return;
        this.walletTileSubEl.textContent =
            this._balanceText() || "USDT soon";
        this.actionButtons?.wallet?.setAttribute?.("aria-label",
            `Wallet, ${this._walletTileSub()}`);
    }

    /** "1 to claim" comes from the server's own rewards answer. */
    _paintRewardsLine() {
        const line = this.rewardsLineEl;
        const me = this.rewardsView && this.rewardsView.me;
        if (!line) return;
        const waiting = Boolean(me && me.claimedToday === false);
        line.textContent = waiting ? "1 to claim"
            : me && me.claimedToday === true ? "Claimed today"
                : "Daily reward";
        line.className = waiting ? "is-waiting" : "";
    }

    _paintLimitLine() {
        if (!this.limitLineEl) return;
        const limit = this.limit;
        const per = { DAY: "a day", WEEK: "a week", MONTH: "a month" };
        const amount = limit && Number.isSafeInteger(limit.amountUnits)
            ? String(limit.amountUnits / 1_000_000) : null;
        this.limitLineEl.textContent = limit === null ? "None set"
            : amount && per[limit.period] ? `${amount} ${per[limit.period]}`
                : "Set limits";
        if (amount && per[limit.period]) {
            this.actionButtons?.limits?.setAttribute?.("aria-label",
                `Limits, ${amount} USDT ${per[limit.period]}`);
        }
    }

    /**
     * The home icons and the bottom bar land here. Overview,
     * Matches and Collection are tabs, Rewards a page of its own;
     * anything else is not here.
     */
    openSection(name) {
        const known = name === REWARDS
            ? Boolean(this.rewardsView)
            : TABS.some(([id]) => id === name);
        if (known) this.showTab(name, true);
        return known;
    }

    /** Turns to a tab. `top`: starts at the top of the page. */
    showTab(id, top = false) {

        const was = this.tab;
        const place = TABS.findIndex(([name]) => name === id);

        if (place < 0 && id !== REWARDS) {
            return;
        }

        this.tab = id;
        this._page?.setTab(place);
        this._pendingScrollTop = 0;

        if (this.state !== "ready" || id === REWARDS || was === REWARDS) {
            this._draw();
        } else {
            this._showPane();
        }

        // Upright, the tabs move with the page: stay where the
        // finger is, unless that is below what the new tab holds.
        const body = this.bodyEl;

        if (body && Number.isFinite(body.scrollTop) && body.scrollTop > 0) {
            const strip = this.stripEl;
            const upright = strip && strip.offsetParent;

            body.scrollTop = top || !upright || was === REWARDS || id === REWARDS
                ? 0 : Math.min(body.scrollTop, strip.offsetTop - body.offsetTop - 6);
        }

    }

    _showPane() {

        for (const [id] of TABS) {
            const pane = this.panes && this.panes[id];
            if (pane) {
                pane.className = `nf-pane nf-pane--${id}` +
                    (id === this.tab ? " is-on" : "");
            }
        }
        if (this.sheetEl) {
            this.sheetEl.className = `nf${this.tab === TABS[0][0] ? "" : " is-apart"}`;
        }

    }

    /** The whole page again, for the state it is in. */
    _draw() {

        if (this.state === "ready") {
            this._render();
        } else if (this.state === "error") {
            this._renderError();
        } else {
            this._renderLoading();
        }

    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    // Step452C: a redraw replaces every control, so the focused
    // one fell to BODY and the scroll clamped. Keep both: the
    // control by its label, the scroll by its place.
    _captureBodyFocus() {
        if (this.bodyEl &&
                Number.isFinite(this.bodyEl.scrollTop) &&
                this.bodyEl.scrollTop > 0) {
            this._pendingScrollTop = this.bodyEl.scrollTop;
        }
        const a = this.doc?.activeElement;
        if (!a || a === this.doc.body || !this.bodyEl ||
                !this.bodyEl.contains?.(a)) {
            return this._pendingFocusKey || null;
        }
        return a.getAttribute?.("aria-label") ||
            (a.textContent || "").replace(/\s+/g, " ")
                .trim() || this._pendingFocusKey || null;
    }

    _restoreBodyFocus(key) {
        const settle = () => {
            if (this.bodyEl &&
                    Number.isFinite(this._pendingScrollTop) &&
                    this._pendingScrollTop > 0 &&
                    this.bodyEl.scrollTop !==
                        this._pendingScrollTop) {
                this.bodyEl.scrollTop =
                    this._pendingScrollTop;
            }
        };
        settle();
        if (!key || !this.bodyEl?.querySelectorAll) return;
        const active = this.doc?.activeElement;
        if (active && active !== this.doc.body &&
                this.bodyEl.contains?.(active)) {
            this._pendingFocusKey = null;
            return;
        }
        const keyOf = (n) =>
            n.getAttribute?.("aria-label") ||
            (n.textContent || "").replace(/\s+/g, " ")
                .trim();
        const target = [...this.bodyEl.querySelectorAll(
            "button")].find((n) => !n.disabled &&
            keyOf(n) === key) || null;
        if (target && typeof target.focus === "function") {
            this._pendingFocusKey = null;
            try { target.focus({ preventScroll: true }); }
            catch { target.focus(); }
            settle();
        } else {
            this._pendingFocusKey = key;
        }
    }

    _clearBody() {

        if (!this.bodyEl) {
            return;
        }

        // replaceChildren where available, manual otherwise: the
        // headless test DOM implements both.
        if (typeof this.bodyEl.replaceChildren === "function") {
            this.bodyEl.replaceChildren();
        } else {
            this.bodyEl.children = [];
        }

        // Lines that other answers repaint: gone with the page.
        this.walletTileSubEl = null;
        this.rewardsLineEl = null;
        this.limitLineEl = null;
        this.panes = null;
        this.sheetEl = null;

    }

    // --------------------------------------------------------
    // Loading
    // --------------------------------------------------------

    /**
     * Fetches the profile and the history together.
     *
     * Concurrent calls share one promise - the view is refreshed
     * on entry and again after a match, and those can overlap.
     */
    refresh() {

        if (this._pending) {
            return this._pending;
        }

        // Step453C (Sir: transition no refresh): re-entry
        // with a profile already on screen keeps those exact
        // nodes/scroll/focus while the fresh read runs -
        // no loading flash, no blank. First load (or after
        // an error) still shows loading.
        const stale = this.state === "ready" && this.profile;
        if (!stale) {
            this.state = "loading";
            this._renderLoading();
        }

        if (this.rewardsView) {
            this.rewardsView.refresh();
        }

        this._readLimit();

        if (!this.profileClient) {

            this.state = "error";
            this._renderError();

            return Promise.resolve(null);

        }

        this._pending = (async () => {

            try {

                const [profileResult, historyResult] =
                    await Promise.all([
                        this.profileClient.getMyProfile(),
                        typeof this.profileClient.getHistory ===
                            "function"
                            ? this.profileClient.getHistory(MATCHES)
                            : Promise.resolve({ ok: true, history: [] })
                    ]);

                if (!profileResult || !profileResult.ok ||
                    !profileResult.profile) {

                    // Stale profile stays up on a failed
                    // re-read; only a first load errors.
                    if (!stale) {
                        this.state = "error";
                        this._renderError();
                    }

                    return null;

                }

                this.profile = profileResult.profile;

                this.cosmetics = profileResult.cosmetics &&
                    typeof profileResult.cosmetics === "object"
                    ? profileResult.cosmetics
                    : null;

                // NET RESULT (2026-12-07): the server's own sum from
                // this player's ledger, sent beside the profile by
                // GET /api/profile/me. Shown as sent; null when the
                // server did not send it, and then the cell says so.
                this.play = profileResult.play &&
                    Number.isSafeInteger(profileResult.play.netUnits)
                    ? profileResult.play
                    : null;

                // History is OPTIONAL. A profile that loaded is
                // worth showing even if the history call failed -
                // failing the whole screen over the second
                // request would be worse than an empty list.
                this.history =
                    (historyResult && historyResult.ok &&
                        Array.isArray(historyResult.history))
                        ? historyResult.history
                        : [];

                this.state = "ready";

                this._render();

                return profileResult;

            } catch {

                if (!stale) {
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

    /** The line under Limits. Never holds the page up, never throws. */
    async _readLimit() {

        if (!this.limitsClient ||
                typeof this.limitsClient.getLimits !== "function") {
            return;
        }

        let result = null;

        try {
            result = await this.limitsClient.getLimits();
        } catch {
            result = null;
        }

        if (result && result.ok) {
            this.limit = result.limit || null;
            this._paintLimitLine();
        }

    }

    /** Rewards alone fill the page; they load on their own. */
    _drawRewards() {

        if (this.tab !== REWARDS || !this.rewardsView) {
            return false;
        }

        this.bodyEl.appendChild(this.rewardsView.element);

        return true;

    }

    _renderLoading() {

        this._pendingFocusKey =
            this._captureBodyFocus();
        this._clearBody();

        if (this._drawRewards()) {
            return;
        }

        const page = this._el("div", "nf");
        const said = this._el("p", "nf-hide", "Loading profile…");

        said.setAttribute("role", "status");
        this.bodyEl.appendChild(said);

        // The cards to come, as large as they will be: nothing
        // jumps when the answer is here.
        for (const name of ["nf-me", "nf-nums", "nf-tabs", "nf-season", "nf-last"]) {
            page.appendChild(this._el("div", `np-card nf-wait ${name}`));
        }

        page.appendChild(this._foot());
        this.bodyEl.appendChild(page);

    }

    _renderError() {

        this._clearBody();

        if (this._drawRewards()) {
            return;
        }

        const page = this._el("div", "nf nf--failed");
        const box = protoEmpty(this.doc, "cueball",
            "Unable to load profile.",
            "Check your connection and try again.");

        this.retryButton = this._el("button", "np-cta", "Retry");
        this.retryButton.type = "button";

        // Step450C cycle18: RETRY focus restored on
        // re-fail (loading render drops it to BODY),
        // like Clubs Step449C.
        this.retryButton.addEventListener(
            "click", () => {
                this._retryFocus = true;
                this.refresh();
            });

        box.appendChild(this.retryButton);
        page.append(box, this._foot());
        this.bodyEl.appendChild(page);
        this._restoreBodyFocus(
            this._captureBodyFocus());

        if (this._retryFocus) {
            this._retryFocus = false;
            this.retryButton.focus?.();
        }

    }

    /** Log out on its own, where the list around it is missing. */
    _foot() {

        const foot = this._el("nav", "np-card nf-alone nf-more");

        foot.setAttribute("aria-label", "Account");
        foot.appendChild(this.logoutButton);

        return foot;

    }

    // --------------------------------------------------------
    // Rendering
    // --------------------------------------------------------

    /**
     * Every field drawn is named here. Nothing iterates the
     * response, so an unexpected sensitive field cannot reach
     * the screen.
     */
    _render() {

        const focusKey = this._captureBodyFocus();
        this._clearBody();

        if (this._drawRewards()) {
            this._restoreBodyFocus(focusKey);
            return;
        }

        const p = this.profile || {};
        const mark = (node, name) => {
            node.setAttribute?.("data-profile-section", name);
            return node;
        };
        const pane = (id, ...inside) => {
            const box = this._el("div", "nf-pane");
            const at = TABS.findIndex(([name]) => name === id);
            box.append(...inside.filter(Boolean));
            wireTabPanel(box, this._page.tabEls[at],
                this._page.tabPanelId(at));
            return box;
        };

        this.sheetEl = this._el("div", "nf");
        this.sheetEl.append(
            mark(this._buildIdentity(p), "identity"),
            mark(this._buildStats(p), "stats"));
        if (this.stripEl) {
            this.sheetEl.appendChild(this.stripEl);
        }

        this.panes = {
            overview: pane("overview",
                mark(this._buildSeasonPass(p), "season-pass"),
                mark(this._buildLastMatches(p), "last-matches"),
                this._buildTiles() &&
                    mark(this.tilesEl, "tiles"),
                this._buildMore()),
            matches: pane("matches",
                mark(this._buildMatchList(p), "match-list"),
                mark(this._buildFacts(p), "extra-stats")),
            collection: pane("collection",
                mark(this._buildBadges(), "badges"),
                mark(this._buildAvatars(p), "avatars"))
        };
        this.sheetEl.append(this.panes.overview,
            this.panes.matches, this.panes.collection);
        this.bodyEl.appendChild(this.sheetEl);
        this._showPane();
        this._restoreBodyFocus(focusKey);

    }

    /** Paints the player's picture into `holder`. */
    _paintFace(holder, p) {

        const url = slotUrl(USUAL_FACE);

        // Initials chosen on purpose are stored as "initials",
        // apart from null: that one never picked, and gets the
        // design's own player picture (Sir, 20 Dec).
        if (p.avatar === "initials" || isAvatar(p.avatar) || !url) {
            paintAvatar(holder, p.avatar === "initials"
                ? null : p.avatar, initialFor(p.username));
            return;
        }

        const img = this._el("img");

        img.src = url;
        img.alt = "";
        img.setAttribute?.("decoding", "async");
        img.setAttribute?.("data-brand-slot", USUAL_FACE);
        guardBrandImage(img, USUAL_FACE, this.doc);
        holder.textContent = "";
        holder.appendChild(img);

    }

    _buildIdentity(p) {

        const el = (t, c, x) => this._el(t, c, x);
        const rank = this._rank(p);
        const card = el("section", "np-card nf-me");
        const name = p.username || "Player";
        const level = Number.isFinite(p.level)
            ? p.level
            : XpSystem.levelForXp(p.xp);

        if (rank) {
            card.style.setProperty?.("--nf-tone", rank.rank.tone);
        }

        // The picture is the way to another one.
        const face = el("button", "nf-face");
        face.type = "button";
        face.setAttribute("aria-label",
            `Level ${level}. Change your avatar`);
        face.addEventListener("click", () => {
            this.showTab("collection");
            this.avatarsEl?.scrollIntoView?.({
                behavior: "smooth", block: "start" });
        });
        this.avatarEl = el("span", "np-face p3d-avatar");
        this._paintFace(this.avatarEl, p);
        face.appendChild(this.avatarEl);

        // Step445A: the equipped season frame rings the
        // avatar. p.equippedFrame is server-joined only
        // while the grant row proves ownership, and
        // paintFrame draws nothing for an unknown id - so
        // no frame here can be one the player never earned.
        this.avatarFrameEl = null;
        if (isFrame(p.equippedFrame)) {
            this.avatarFrameEl = el("span", "nf-ring");
            paintFrame(this.avatarFrameEl, p.equippedFrame);
            face.appendChild(this.avatarFrameEl);
        }
        this.levelEl = el("span", "nf-level", String(level));
        face.appendChild(this.levelEl);

        const who = el("div", "nf-who");
        this.nameEl = el("h2", "nf-called" +
            (name.length > 18 ? " is-longer"
                : name.length > 13 ? " is-long" : ""), name);
        who.appendChild(this.nameEl);
        this.uidEl = this._buildUid(p);
        if (this.uidEl) {
            who.appendChild(this.uidEl);
        }

        this.partnerBadgeEl = null;
        const partner = partnerBadgeLabel(p);
        if (partner) {
            this.partnerBadgeEl = el("span", "nf-partner", partner);
            who.appendChild(this.partnerBadgeEl);
        }

        const emblem = el("span", "nf-emblem");
        emblem.appendChild(rankEmblem(this.doc, rank && rank.rank, 42));

        card.append(face, who, emblem, this._buildRank(rank));

        return card;

    }

    /** The player's own UID, visible (owner order 2026-12-11); a tap copies it. */
    _buildUid(p) {

        // Step452H: 8-digit capital hex UID; stored publicUid
        // wins, old id derives.
        const uid = displayUid(p.publicUid, p.id);

        if (!uid) {
            return null;
        }

        const button = this._el("button", "nf-uid p3d-profile__uid");
        const said = this._el("span", "nf-copied", "Copy");

        button.type = "button";
        button.setAttribute("aria-label", `Copy UID ${uid}`);
        said.setAttribute("aria-live", "polite");
        button.append(this._el("span", "", `UID ${uid}`), said,
            pageIcon(this.doc, "copy", 14));
        button.addEventListener("click", async () => {
            // Step453C: clipboard API is absent on
            // non-secure contexts - fall back to a
            // select+copy so the UID still copies, and
            // hand focus back to the UID button itself.
            let copied = false;
            try {
                await navigator.clipboard.writeText(uid);
                copied = true;
            } catch {
                try {
                    const ta = this._el("textarea");
                    ta.value = uid;
                    ta.style.position = "fixed";
                    ta.style.opacity = "0";
                    this.doc.body.appendChild(ta);
                    ta.select();
                    copied = this.doc.execCommand?.(
                        "copy") === true;
                    ta.remove();
                } catch { copied = false; }
            }
            said.textContent = copied ? "Copied" : "Copy failed";
            said.className = "nf-copied is-told";
            button.focus?.({ preventScroll: true });
            setTimeout(() => {
                said.textContent = "Copy";
                said.className = "nf-copied";
            }, 1600);
        });

        return button;

    }

    /**
     * The player's place on the rank ladder. The band comes from
     * the server or from RankManager, never from a threshold
     * retyped here. Step506: an unknown or 0 rating is no rank at
     * all, never BRONZE at RATING 0.
     */
    _rank(p) {

        const known = (n) => Number.isFinite(n) && n > 0;

        return p.rank && p.rank.rank && known(p.rank.rating)
            ? p.rank
            : known(p.rating) ? RankManager.describe(p.rating) : null;

    }

    _buildRank(rank) {

        const el = (t, c, x) => this._el(t, c, x);
        const box = el("div", "nf-rank");
        const tier = el("span", "nf-tier");

        this.badgeEl = el("span", "",
            rank ? inWords(rank.rank.name) : "No rank yet");
        tier.appendChild(this.badgeEl);
        if (rank) {
            const rating = el("span", "", grouped(rank.rating));
            rating.setAttribute?.("aria-label", `Rating ${grouped(rank.rating)}`);
            tier.appendChild(rating);
        }
        this.metaEl = tier;

        const left = rank && rank.next ? rank.pointsToNext : 0;
        this.nextRankEl = el("span", "nf-next",
            !rank ? "Play a ranked match"
                : rank.next
                    ? `${grouped(left)} ${left === 1 ? "point" : "points"} to ${inWords(rank.next.name)}`
                    : "Top of the ladder");

        const bar = track(this.doc, rank ? rank.progress : 0,
            rank ? rank.rank.tone : "");
        this.rankFillEl = bar.firstChild || bar.children[0];

        box.append(tier, this.nextRankEl, bar);

        return box;

    }

    /** The four figures. Every value straight from the server. */
    _buildStats(p) {

        const grid = this._el("section", "np-card nf-nums");

        grid.setAttribute("aria-label", "Your figures");
        this.statEls = {};

        for (const [key, value, label] of [
            ["MATCHES", grouped(p.matchesPlayed), "Matches"],
            ["WINS", grouped(p.wins), "Won"],
            ["WIN RATE", `${p.winRate ?? 0}%`, "Win rate"],
            ["BEST STREAK", grouped(p.bestStreak), "Best streak"]
        ]) {
            const cell = this._el("div", "nf-num");
            const figure = this._el("b", "", value);
            cell.append(figure, this._el("span", "", label));
            this.statEls[key] = figure;
            grid.appendChild(cell);
        }

        return grid;

    }

    // --------------------------------------------------------
    // Overview
    // --------------------------------------------------------

    /** Season Pass card: the SEASON tier only, as "Stage 3 of 4".
     *  Step466: derived by seasonTierState (rating wins, same
     *  truth as Season page/modal/home). Stages have numbers
     *  here because the ranks above carry the same names. */
    _buildSeasonPass(p) {

        const el = (t, c, x) => this._el(t, c, x);
        const wired = typeof this.onNavigate === "function";
        const rating = Number.isFinite(p.rating) &&
                p.rating > 0 ? p.rating : null;
        const season = seasonTierState(
            p.season && p.season.tier, rating);
        const card = el(wired ? "button" : "div",
            "np-card nf-season p3d-profile__season");

        if (wired) {
            card.type = "button";
            card.setAttribute("data-nav", "seasons");
            card.setAttribute("aria-label",
                `Season pass, ${seasonStage(season.tier)}. Open seasons`);
            card.addEventListener("click", () => this._go("seasons"));
        }

        const shield = slotUrl("icon-season-pass-shield");
        if (shield) {
            const img = el("img");
            img.src = shield;
            img.alt = "";
            img.setAttribute?.("data-brand-slot",
                "icon-season-pass-shield");
            img.setAttribute?.("decoding", "async");
            guardBrandImage(img, "icon-season-pass-shield", this.doc);
            card.appendChild(img);
        }

        const words = el("span", "np-fill");
        const head = el("span", "np-row");
        head.append(el("span", "", "Season pass"),
            el("span", "p3d-profile__season-tier",
                seasonStage(season.tier)));
        const steps = el("span", "nf-stages");
        TIER_ORDER.forEach((tier, i) => steps.appendChild(track(this.doc,
            i < season.index ? 1
                : i === season.index && rating !== null
                    ? season.fraction : 0)));
        words.append(head, steps, el("span", "nf-toward",
            !season.nextTier ? "You are in the last stage"
                : toNextStage(season, " rating") ||
                    "Win matches to move up"));
        card.appendChild(words);

        return card;

    }

    /** One finished match. `whole`: with date, rating and XP. */
    _buildGame(match, whole = false) {

        const el = (t, c, x) => this._el(t, c, x);
        const off = match.void === true;
        const won = match.won === true && !off;
        const row = el("div", "nf-game");
        const knockout = match.knockout === true ||
            match.mode === "TOURNAMENT" || Boolean(match.tournamentId);
        const where = [
            venueNameForEntry(match.entryFeeUnits) ||
                (knockout ? "Knockout" : ""),
            whole ? shortDate(match.playedAt) : ""
        ].filter(Boolean).join(", ") || shortDate(match.playedAt);

        row.appendChild(el("span", `nf-end${won ? " is-won" : ""}`,
            off ? "Void" : won ? "Won" : "Lost"));

        const middle = el("span", "np-fill");
        middle.appendChild(el("span", "nf-rival", match.opponent || "\u2014"));
        if (where) {
            middle.appendChild(el("span", "nf-where", where));
        }
        row.appendChild(middle);

        const got = el("span", `nf-got${won ? " is-won" : ""}`);
        got.appendChild(el("b", "", netText(historyAmountUnits(match))));
        if (whole) {
            const gained = [
                Number.isFinite(match.ratingDelta)
                    ? `${signed(match.ratingDelta)} rating` : "",
                Number.isFinite(match.xpAwarded)
                    ? `${signed(match.xpAwarded)} XP` : ""
            ].filter(Boolean).join(", ");
            if (gained) {
                got.appendChild(el("span", "", gained));
            }
        }
        row.appendChild(got);

        return row;

    }

    _noMatches() {

        return protoEmpty(this.doc, "cueball", "No matches yet",
            "Play your first match to build your record.");

    }

    /** "All 150": the page with every match and its details. */
    _allMatches(p) {

        if (typeof this.onNavigate !== "function") {
            return null;
        }

        const played = grouped(Number.isFinite(p.matchesPlayed)
            ? p.matchesPlayed : this.history.length);
        const link = moreLink(this.doc, `All ${played}`,
            () => this._go("match-history"), `All ${played} matches`);

        link.setAttribute("data-nav", "match-history");

        return link;

    }

    _buildLastMatches(p) {

        const el = (t, c, x) => this._el(t, c, x);
        const card = el("section", "np-card nf-last");
        const head = el("div", "np-row");

        head.appendChild(el("h3", "np-head", "Last matches"));
        card.appendChild(head);

        if (!this.history.length) {
            card.appendChild(this._noMatches());
            return card;
        }

        const all = this._allMatches(p);
        if (all) {
            head.appendChild(all);
        }

        const form = el("div", "nf-form");
        const ten = this.history.slice(0, MATCHES);
        const word = (m) => m.void === true ? "void"
            : m.won === true ? "won" : "lost";
        form.setAttribute("role", "img");
        form.setAttribute("aria-label",
            `Newest first: ${ten.map(word).join(", ")}`);
        for (const match of ten) {
            const won = word(match) === "won";
            form.appendChild(el("span", won ? "is-won" : "",
                match.void === true ? "\u2013" : won ? "W" : "L"));
        }
        card.appendChild(form);

        const games = el("div", "nf-games");
        games.append(...ten.map((match) => this._buildGame(match)));
        card.appendChild(games);

        return card;

    }

    /** Six ways on: real destinations only, in the order of the drawing. */
    _buildTiles() {

        this.actionButtons = {};
        this.tilesEl = null;

        if (typeof this.onNavigate !== "function") {
            return null;
        }

        const grid = this._el("nav", "nf-tiles");

        grid.setAttribute("aria-label", "Your account");

        for (const [id, icon, label, line] of [
            ["wallet", "wallet", "Wallet", ""],
            this.rewardsView ? [REWARDS, "gift", "Rewards", ""] : null,
            ["affiliate", "user-plus", "Invite", "Share link"],
            ["limits", "gauge", "Limits", ""],
            ["fair-play", "shield-check", "Fair play", "The rules"],
            ["settings", "settings", "Settings", "Account"]
        ].filter(Boolean)) {

            const tile = this._el("button", "np-card nf-tile");
            const words = this._el("span", "np-fill");
            const under = this._el("span", "", line);

            tile.type = "button";
            tile.setAttribute("data-nav", id);
            words.append(this._el("span", "", label), under);
            tile.append(pageIcon(this.doc, icon, 20), words);
            tile.addEventListener("click", () => id === REWARDS
                ? this.showTab(REWARDS, true) : this._go(id));
            this.actionButtons[id] = tile;
            grid.appendChild(tile);

            if (id === "wallet") {
                this.walletTileSubEl = under;
            } else if (id === REWARDS) {
                this.rewardsLineEl = under;
            } else if (id === "limits") {
                this.limitLineEl = under;
            }

        }

        this.tilesEl = grid;
        this._paintWalletLine();
        this._paintRewardsLine();
        this._paintLimitLine();

        return grid;

    }

    /** A line of the list: icon, word, what it is, and on. */
    _goRow(icon, label, line, onTap) {

        const row = this._el("button", "nf-go");

        row.type = "button";
        row.append(pageIcon(this.doc, icon, 20), this._el("span", "", label));
        if (line) {
            row.append(this._el("span", "", line),
                pageIcon(this.doc, "chevron-right", 18));
        }
        row.addEventListener("click", onTap);

        return row;

    }

    _buildMore() {

        const list = this._foot();

        if (typeof this.onNavigate !== "function") {
            return list;
        }

        list.className = "np-card nf-more";
        list.replaceChildren?.();

        // Step454G: both pages stay one tap from the profile.
        for (const [id, icon, label, line] of [
            ["player-passport", "book-user", "Passport", "Your stamps"],
            ["founding-table", "table-2", "Own your table", "Interest only"]
        ]) {
            const row = this._goRow(icon, label, line, () => this._go(id));
            row.setAttribute("data-nav", id);
            this.actionButtons[id] = row;
            list.appendChild(row);
        }
        list.appendChild(this.logoutButton);

        return list;

    }

    // --------------------------------------------------------
    // Matches
    // --------------------------------------------------------

    _buildMatchList(p) {

        const el = (t, c, x) => this._el(t, c, x);
        const card = el("section", "np-card nf-list");
        const head = el("div", "np-row");

        this.trustButtons = {};
        head.appendChild(el("h3", "np-head", "Last matches"));
        card.appendChild(head);

        this.historyEl = el("div", "");

        if (!this.history.length) {
            this.historyEl.appendChild(this._noMatches());
        } else {
            this.historyEl.append(
                ...this.history.map((match) => this._buildGame(match, true)));
            const all = this._allMatches(p);
            if (all) {
                this.trustButtons["match-history"] = all;
                head.appendChild(all);
            }
        }
        card.appendChild(this.historyEl);

        return card;

    }

    /** The figures behind the four. NET RESULT is the server's
     *  ledger sum, never a client total. */
    _buildFacts(p) {

        const el = (t, c, x) => this._el(t, c, x);
        const card = el("section", "np-card nf-extra");
        const head = el("div", "np-row");
        const facts = el("div", "nf-facts");
        const net = this.play ? this.play.netUnits : null;

        head.appendChild(el("h3", "np-head", "More figures"));
        if (typeof this.onNavigate === "function") {
            const mine = moreLink(this.doc, "Your game",
                () => this._go("your-game"));
            mine.setAttribute("data-nav", "your-game");
            this.trustButtons["your-game"] = mine;
            head.appendChild(mine);
        }

        for (const [key, value, label] of [
            ["NET RESULT", net === null
                ? "\u2014" : `${netText(net)} USDT`, "Net result"],
            ["HIGHEST STAKE", `${netText(p.highestStakeUnits ?? 0)
                .replace("+", "")} USDT`, "Highest stake"],
            ["CURRENT STREAK", grouped(p.currentStreak), "Current streak"],
            ["LOSSES", grouped(p.losses), "Lost"]
        ]) {
            const line = el("div", "nf-fact", "");
            const figure = el("b", key === "NET RESULT" && net > 0
                ? "is-up" : "", value);
            line.append(el("span", "", label), figure);
            this.statEls[key] = figure;
            facts.appendChild(line);
        }

        // Level and XP: the bar inside the level, from the server.
        const way = p.progression ||
            XpSystem.describe(p.xp || 0);
        const xp = el("div", "nf-xp");
        const bar = track(this.doc, way.progress);
        this.xpFillEl = bar.firstChild || bar.children[0];
        this.xpLabelEl = el("span", "", way.levelSpan
            ? `${grouped(way.intoLevel)} of ${grouped(way.levelSpan)} XP`
            : `${grouped(way.xp)} XP`);
        xp.append(el("span", "", `Level ${Number.isFinite(p.level)
            ? p.level : way.level}`), this.xpLabelEl, bar);

        card.append(head, facts, xp);

        return card;

    }

    // --------------------------------------------------------
    // Collection
    // --------------------------------------------------------

    /**
     * The badges (plan §3): three places on show, and under them
     * every owned badge with its rarity. A tap puts one on show or
     * takes it down; the server validates ownership again on PATCH
     * and the page changes when it answers.
     */
    _buildBadges() {

        const el = (t, c, x) => this._el(t, c, x);
        const card = el("section", "np-card nf-list");
        const head = el("div", "np-row");
        const owned = this._ownedBadges();
        const shown = this._featuredBadgeIds();
        const byId = new Map(owned.map((badge) => [badge.id, badge]));

        this._badgesSection = card;
        this.badgeButtons = {};
        head.appendChild(el("h3", "np-head", "Badges on show"));
        if (typeof this.onNavigate === "function") {
            head.appendChild(moreLink(this.doc, "All badges",
                () => this._go("shop-badges"), "All badges, in the Shop"));
        }
        card.appendChild(head);

        this.shelfEl = el("div", "nf-shelf");
        for (let place = 0; place < 3; place += 1) {
            const id = shown[place] || null;
            const box = el("div", `nf-place${id ? " is-full" : ""}`);
            if (id) {
                const art = el("span", "nf-art");
                paintBadge(art, id);
                box.appendChild(art);
                box.appendChild(el("span", "",
                    byId.has(id) ? this._badgeName(byId.get(id)) : ""));
            } else {
                box.appendChild(el("span", "", "Empty"));
            }
            this.shelfEl.appendChild(box);
        }
        card.appendChild(this.shelfEl);

        if (!owned.length) {
            card.appendChild(protoEmpty(this.doc, "crest",
                "No badges yet",
                "Earn them from boxes, at the end of a season " +
                "and every 10 levels."));
            return card;
        }

        card.appendChild(el("p", "nf-note",
            "Tap a badge to put it on show or take it down. Three at most."));

        const grid = el("div", "nf-badges");
        for (const badge of owned) {

            const on = shown.includes(badge.id);
            const cell = el("button", "nf-badge");
            const art = el("span", "nf-art");

            cell.type = "button";
            cell.disabled = this.badgeSaving;
            cell.setAttribute("aria-pressed", on ? "true" : "false");
            cell.setAttribute("aria-label",
                `${badge.name} (${badge.rarity})` +
                (on ? " — on show" : ""));
            paintBadge(art, badge.id);
            cell.append(art, el("span", "", this._badgeName(badge)),
                el("span", "", badge.seasonId
                    ? seasonLabel(badge.seasonId)
                    : inWords(badge.rarity)),
                this._tick());
            cell.addEventListener("click",
                () => this.toggleFeaturedBadge(badge.id));
            this.badgeButtons[badge.id] = cell;
            grid.appendChild(cell);

        }
        card.appendChild(grid);

        this.badgeMessageEl = el("p", "nf-said", this.badgeMessage);
        this.badgeMessageEl.setAttribute("role", "status");
        card.appendChild(this.badgeMessageEl);

        return card;

    }

    /** "Season Gold": its month stands under it, in words. */
    _badgeName(badge) {

        return badge.seasonId
            ? badge.name.replace(badge.seasonId, "").trim() : badge.name;

    }

    _tick() {

        const tick = this._el("span", "nf-tick");

        tick.appendChild(pageIcon(this.doc, "check", 13));

        return tick;

    }

    /**
     * Every avatar plus the initial. The original twelve are free
     * for everyone; the ones the player has not earned stand below
     * with how to earn them (plan §4). A tap asks the server to
     * store the id (PATCH /api/profile/me, ownership-checked
     * there); the picture on screen changes when the server says
     * it did.
     */
    _buildAvatars(p) {

        const el = (t, c, x) => this._el(t, c, x);
        const card = el("section", "np-card nf-list");

        this.avatarsEl = card;
        this.avatarButtons = {};

        // Nothing here can store a choice: no buttons then.
        if (!this.profileClient ||
                typeof this.profileClient.updateProfile !== "function") {
            card.style.display = "none";
            return card;
        }

        const head = el("div", "np-row");
        head.appendChild(el("h3", "np-head", "Your avatar"));
        card.appendChild(head);

        // "initials" and null both stand for the letter here.
        const current = isAvatar(p.avatar) ? p.avatar : null;
        const facts = new Map(
            (this.cosmetics && Array.isArray(this.cosmetics.avatars)
                ? this.cosmetics.avatars
                : []).map((a) => [a.id, a]));
        const mine = el("div", "nf-faces");
        const locked = el("div", "nf-locked");

        const face = (id) => {
            const round = el("span", "np-face");
            if (id === null) {
                round.textContent = initialFor(p.username);
            } else {
                paintAvatar(round, id);
            }
            return round;
        };
        const pick = (id, label) => {
            const button = el("button", "nf-pick");
            button.type = "button";
            button.disabled = this.avatarSaving;
            button.setAttribute("aria-label", label);
            button.setAttribute("aria-pressed",
                current === id ? "true" : "false");
            button.append(face(id), this._tick());
            button.addEventListener("click", () => this.chooseAvatar(id));
            this.avatarButtons[id === null ? "initials" : id] = button;
            mine.appendChild(button);
        };

        pick(null, "Use my initial");

        for (const id of AVATAR_IDS) {

            const fact = facts.get(id) || {
                owned: AVATARS[id].tier === "default",
                howToEarn: AVATARS[id].howToEarn,
                seasonId: null
            };

            if (fact.owned) {
                pick(id, fact.seasonId
                    ? `${AVATARS[id].name}, season ${fact.seasonId}`
                    : AVATARS[id].name);
                continue;
            }

            // Locked and explained, never locked and silent: a
            // tap opens the page that says how to get it.
            const button = el("button", "nf-lock");
            const words = el("span", "np-fill");
            button.type = "button";
            button.disabled = this.avatarSaving;
            button.setAttribute("aria-label",
                `${AVATARS[id].name} — locked. ${fact.howToEarn}`);
            button.setAttribute("aria-pressed", "false");
            words.append(el("span", "", AVATARS[id].name),
                el("span", "", fact.howToEarn));
            button.append(face(id), words);
            button.addEventListener("click", () => {
                if (typeof this.onBuyAvatar === "function") {
                    this.onBuyAvatar(id);
                    return;
                }
                this.chooseAvatar(id);
            });
            this.avatarButtons[id] = button;
            locked.appendChild(button);

        }

        card.appendChild(mine);

        this.avatarMessageEl = el("p", "nf-said", this.avatarMessage);
        this.avatarMessageEl.setAttribute("role", "status");
        card.appendChild(this.avatarMessageEl);

        if ((locked.children || []).length) {
            card.append(el("h4", "nf-still", "Still to earn"), locked);
        }

        return card;

    }

    /**
     * Saves an avatar choice. `id` is one of AVATAR_IDS, or null for
     * initials. Never throws.
     */
    async chooseAvatar(id) {

        if (this.avatarSaving || !this.profile ||
            (id !== null && !isAvatar(id))) {
            return;
        }

        const current = isAvatar(this.profile.avatar) ? this.profile.avatar : null;

        // Initials already chosen explicitly: re-tapping sends
        // nothing. (Null = never picked, design default, so
        // choosing initials from there still saves.)
        if (current === id && (id !== null || this.profile.avatar === "initials")) {
            return;
        }

        // Locked here, refused there too: never send an
        // avatar the player has not earned; say how to earn it.
        if (id !== null && !this._avatarOwned(id)) {

            this.avatarMessage = AVATARS[id].howToEarn;
            this._render();
            return;

        }

        this.avatarSaving = true;
        this.avatarMessage = "Saving…";
        this._render();

        let result = null;

        try {
            result = await this.profileClient.updateProfile({ avatar: id === null ? "initials" : id });
        } catch {
            result = null;
        }

        this.avatarSaving = false;

        if (result && result.ok) {

            // What the server stored, not what was tapped.
            const saved = result.profile && typeof result.profile === "object" &&
                    result.profile.avatar !== undefined
                ? result.profile.avatar
                : (id === null ? "initials" : id);

            this.profile = { ...this.profile, avatar: saved };
            this.avatarMessage = "Saved.";

            if (typeof this.onAvatarChanged === "function") {
                this.onAvatarChanged(saved);
            }

        } else {
            // The server's reason when it sent one (an unowned
            // avatar's how-to-earn), never a bare failure.
            this.avatarMessage = (result && result.message) ||
                "Couldn't save your avatar. Try again.";
        }

        this._render();

    }

    /** Featured badge ids in shelf order, from the payload. */
    _featuredBadgeIds() {

        if (this.cosmetics &&
            Array.isArray(this.cosmetics.featuredBadges)) {
            return this.cosmetics.featuredBadges.slice(0, 3);
        }

        return [];

    }

    /**
     * Owned badges from the payload, in catalogue sequence
     * (Step395): level 10 -> 100, season Bronze -> Diamond,
     * box Rack -> Eight. Seasonal stamped ids sort by their
     * template. Unknown ids keep payload order at the end.
     */
    _ownedBadges() {

        const owned = this.cosmetics &&
            Array.isArray(this.cosmetics.badges)
            ? this.cosmetics.badges
            : [];
        const rank = (badge) => {
            const id = badge && typeof badge.id === "string"
                ? badge.id : "";
            const direct = BADGE_IDS.indexOf(id);
            if (direct >= 0) return direct;
            const template = BADGE_IDS.find((tid) =>
                id.startsWith(`${tid}-`));
            return template
                ? BADGE_IDS.indexOf(template)
                : BADGE_IDS.length;
        };
        return [...owned].sort((a, b) => rank(a) - rank(b));

    }

    /** May the player wear this avatar, per the payload? */
    _avatarOwned(id) {

        if (!isAvatar(id)) {
            return false;
        }

        if (AVATARS[id].tier === "default") {
            return true;
        }

        const entry = this.cosmetics &&
            Array.isArray(this.cosmetics.avatars)
            ? this.cosmetics.avatars.find((a) => a.id === id)
            : null;

        return Boolean(entry && entry.owned);

    }

    /**
     * Features or unfeatures one owned badge. Never throws;
     * the shelf changes only when the server confirms.
     */
    async toggleFeaturedBadge(badgeId) {

        if (this.badgeSaving || !this.profileClient ||
            typeof this.profileClient.updateProfile !== "function" ||
            !this._ownedBadges().some((b) => b.id === badgeId)) {
            return;
        }

        const featured = this._featuredBadgeIds();
        const next = featured.includes(badgeId)
            ? featured.filter((id) => id !== badgeId)
            : [...featured, badgeId];

        if (next.length > 3) {
            this.badgeMessage =
                "Your shelf holds three badges — unfeature one first.";
            this._render();
            return;
        }

        this.badgeSaving = true;
        this.badgeMessage = "Saving…";
        this._render();

        let result = null;

        try {
            result = await this.profileClient.updateProfile(
                { featuredBadges: next });
        } catch {
            result = null;
        }

        this.badgeSaving = false;

        if (result && result.ok &&
            Array.isArray(result.featuredBadges)) {

            if (!this.cosmetics) {
                this.cosmetics = { badges: [], avatars: [] };
            }

            this.cosmetics = {
                ...this.cosmetics,
                featuredBadges: result.featuredBadges,
                badges: this._ownedBadges().map((b) => ({
                    ...b,
                    featuredPosition:
                        result.featuredBadges.indexOf(b.id) >= 0
                            ? result.featuredBadges.indexOf(b.id) + 1
                            : null
                }))
            };

            this.badgeMessage = "Saved.";

        } else {
            this.badgeMessage = (result && result.message) ||
                "Couldn't update your shelf. Try again.";
        }

        this._render();

    }

}
