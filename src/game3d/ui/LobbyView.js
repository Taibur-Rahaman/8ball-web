import { modeArtSvg } from "./modeArt.js";
// Step466: season tier derived from rating (one truth).
import { seasonTierState, seasonStage } from "./seasonAssets.js";
import {
    normalizeMoneyRails, moneyLive as railsMoneyLive,
    sandboxDepositOpen
} from "./moneyCopy.js";
import { SETTINGS_GEAR_SVG } from "./glossyIcons.js";
import { formatUsdt } from "../../shared/money.js";

import {
    venueArt,
    venueCardCss,
    venueCardRuleLabel,
    VENUE_RULE_LABEL_CSS
} from "./venueArt.js";

import { ensureTokens } from "./designTokens.js";

import { ensureOverlayStyles } from "./overlayPrimitive.js";

import { uiTicker } from "./uiTicker.js";

import { initialsFor } from "./initials.js";
import { displayUid }
    from "../../../shared/identity/publicUid.js";
import { paintBadge } from "./badges.js";
import {
    partnerBadgeLabel
} from "../../../shared/identity/partnerBadge.js";

import { PRACTICE_LEVELS } from "../practice/practiceLevels.js";
import {
    PLAY_SPECIAL_ITEMS
} from "./HomeShell.js";
import NavDrawer from "./NavDrawer.js";
import {
    HOME_CSS, DOCK_TILES, PROMO_TILES, TIMED_TILES,
    resolvePoolHomeAction, dash, countdownLabel,
    leagueRowsAround, rewardCollectState, buildProtoHome
} from "./HomeView.js";
import ProtoPopups from "./ProtoPopups.js";
import { brandLogoImage } from "./branding.js";
import { ensureProtoTheme, watchProtoFit }
    from "./protoTheme.js";


import {
    FEEDBACK,
    TONE,
    insufficientBalanceText,
    leftKnockoutText
} from "./Feedback.js";

import {
    STAKE_TIERS,
    DEFAULT_STAKE_ID,
    findStake,
    describeStakes,
    winnerPrizeUnits,
    LOBBY_MODES,
    DEFAULT_MODE_ID,
    findMode,
    modePrizeUnits,
    modeWinnerMultiple,
    platformFeePercentText
} from "../../match/StakeConfig.js";

// ============================================================
// LOBBY VIEW
// ============================================================
//
// The commercial lobby: who you are, what you have, and which
// table you want to play on.
//

/**
 * The practice queue's tier, carried for display only (the
 * searching screen's setStake reads name + entryFeeUnits).
 * Deliberately NOT a STAKE_TIERS entry: 0 is not an allowed paid
 * stake (server/config/stakes.js), and StakeConfigTest asserts
 * the tiers match the allowlist exactly. entryFeeUnits 0 is the
 * free practice queue — bot-filled, no wallet, no escrow.
 */
export const PRACTICE_TIER = Object.freeze({
    id: "practice",
    name: "PRACTICE",
    entryFeeUnits: 0
});
//
// ---- what this view does NOT do ----
// No socket, no joinMatchmaking, no readyPaidMatch, no
// ViewState, no navigation, no page reload. Picking a room calls
// onPlay(entryFeeUnits, tier) and stops there; where that goes
// is AppShell's decision. Logout clears the session and hands
// control back through onLogout.
//
// ---- the money rule ----
// Every figure rendered here is presentation. The amounts come
// from src/match/StakeConfig.js, which the server does not read
// and does not trust. A player who edits them sees a lobby
// offering a stake the server refuses - server/config/stakes.js
// decides what may actually be charged, and the wallet row under
// FOR UPDATE decides whether it can be. There is deliberately no
// input control anywhere in this view: a client must never name
// an amount, only pick one of a fixed set.
//
// ---- Play is armed from exactly one place ----
// Buttons start disabled with NO click handler attached. A
// handler that early-returns can be defeated by an accidental
// `disabled = false`; a button with nothing bound to it cannot
// call anything under any circumstance. setPlayEnabled(true)
// attaches them, and main3d.js is the only caller.

const STYLE_ID = "pool3d-lobby-style";

/**
 * Every amount the lobby prints, with thousands separators: the
 * venues run from 1 to 32,768 USDT and a 16-player prize to
 * 471,859.2. Display only - nothing here is read back as a number.
 */
const money = (units) => formatUsdt(units, { group: true });

/** Exact 2dp prize under 1,000 USDT ("1.80", never rounded
 * up past the fee); larger prizes use grouped money. */
/** Venue-strip card amount: 32,768 reads 32.8K so the
 * Manhattan card fits unclipped (prototype fk()). */
function cardAmountText(units) {
    const usdt = units / 1_000_000;
    return usdt >= 10_000
        ? `${(usdt / 1000).toFixed(1).replace(/\.0$/, "")}K`
        : money(units).replace(/\s*USDT$/i, "");
}

function exactWinText(units) {
    return units < 1_000_000_000 && units % 10_000 === 0
        ? `${Math.floor(units / 1_000_000)}.` +
            String(Math.floor((units % 1_000_000) / 10_000))
                .padStart(2, "0")
        : money(units).replace(/\s*USDT$/i, "");
}

/**
 * The default stake, in smallest units.
 *
 * Retained as a named export because AppShell, main3d and the
 * existing suites import it. It is the default venue's fee - the
 * single source is StakeConfig, not a second literal.
 */
export const STAKE_UNITS =
    findStake(DEFAULT_STAKE_ID).entryFeeUnits;

// Three honest states, never conflated (live sweep 2026-12-15:
// the lobby sat on "Balance unavailable" from first paint, so a
// slow/failed wallet read and "not asked yet" looked the same,
// with no way to retry): loading until the server answers,
// the server's figure when it does, and unavailable - with a
// tap-to-retry on the balance chip - only after a failed read.
const BALANCE_LOADING = "Loading balance…";
const BALANCE_UNAVAILABLE = "Balance unavailable — tap to retry";

/**
 * How often an open lobby asks how many people are at the tables.
 * The server shares one read between requests for a few seconds,
 * so this sets freshness, not load.
 */
export const ACTIVITY_POLL_MS = 20_000;

// How long a lobby status message stays on screen before it fades
// (2026-12-07). Long enough to read two lines; a tap dismisses it
// sooner. A BUSY message ("Joining...") stays until it is replaced.
export const STATUS_TOAST_MS = 6_000;

/**
 * `active` means "this is where you already are or can go".
 * Friends stays inert because it has no UI or flow behind it -
 * lighting it up would promise a screen that does not exist.
 * `navigates` marks the ones that leave the lobby.
 *
 * TOURNAMENT became active when the tournament list and bracket
 * screens landed. Like the other two, it reaches them through
 * onNavigate, which takes an id and cannot carry a stake.
 */
// ---- CP163: THE SIDEBAR STOPPED PROMISING THINGS ----
//
// PLAY and 1V1 were both `active: true` with no `navigates`, so
// both rendered in the lit "you can go here" style and neither
// had a click handler. Two of the six entries were decoration
// that looked like navigation.
//
// FRIENDS was honest in intent - the comment above says lighting
// it up "would promise a screen that does not exist" - but 40%
// opacity is the same treatment a temporarily-disabled control
// gets, so it read as "not yet" rather than "not built".
//
// Three corrections, none of which invents a screen:
//
//   play    `current`. It is not a destination, it is where you
//           already are: the room grid to the right IS quick
//           play. Rendered as the selected section, not as a
//           link, and deliberately not clickable.
//
//   1v1     REMOVED. Every room in the grid is 1v1, so it named
//           no destination the lobby did not already show. A nav
//           entry whose honest behaviour is "do nothing, you are
//           already there" is a duplicate of `play`.
//
//   friends `soon`. Still inert, now says so in words instead of
//           relying on opacity to carry the message.
//
// 2026-12-07: FRIENDS is a real screen now (FriendsView, backed by
// /api/friends), so it is `active` and `navigates` like the
// others. Its honesty moved to the screen: there is no challenge
// button there, because there is no challenge flow yet.
// Wave 24-B (2026-12-17): the 15-item nav rail is REMOVED
// (Sir's decision). Home is icon+drawer: HOME_ICON_ITEMS
// around big mode buttons, NavDrawer carrying every
// destination, mail/gear/avatar in the header HUD. The
// old -> new map is HomeShell.REACHABILITY; nothing the
// rail reached is lost.

/** How many friends the lobby strip shows before "+N". */
export const LOBBY_FRIENDS_SHOWN = 8;

/**
 * The unread-count badge text for the NOTIFICATIONS nav
 * entry (Wave 13): "" when there is nothing unread (the
 * badge hides), the count itself, capped at "99+" so a
 * backlog cannot widen the rail. Pure.
 */
export function notificationBadgeText(count) {
    const n = Number.isInteger(count) && count > 0 ? count : 0;
    if (n === 0) {
        return "";
    }
    return n > 99 ? "99+" : String(n);
}

/**
 * Season-pass progress within the player's rating band
 * (bands mirror SeasonService.tierForRating: 1200/1400/1700).
 * Display only - the server owns tier and reward. Pure.
 * @returns {{fraction:number,nextAt:number|null}}
 */
export function seasonProgress(rating) {
    const r = Number.isFinite(rating) ? rating : 1000;
    const bands = [1000, 1200, 1400, 1700];
    for (let i = 0; i < bands.length - 1; i += 1) {
        if (r < bands[i + 1]) {
            return {
                fraction: Math.max(0, Math.min(1,
                    (r - bands[i]) / (bands[i + 1] - bands[i]))),
                nextAt: bands[i + 1]
            };
        }
    }
    return { fraction: 1, nextAt: null };
}

// One small line icon per nav entry, drawn here rather than
// loaded: no image request, no copied artwork, and currentColor
// lets each icon follow its entry's idle / current colour. Static
// strings only - nothing a player types ever reaches innerHTML.
export const NAV_ICONS = Object.freeze({
    play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M10 8.6v6.8l5.4-3.4z" fill="currentColor"/></svg>',
    leaderboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 20h18M5 20v-6h4.5v6M9.5 20V9h5v11M14.5 20v-8H19v8"/><path d="m12 3.2.7 1.4 1.5.2-1.1 1 .3 1.5-1.4-.7-1.4.7.3-1.5-1.1-1 1.5-.2z" fill="currentColor" stroke-width="0.8"/></svg>',
    profile: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="8" r="3.8"/><path d="M4.5 20.5c.6-4 3.6-6.3 7.5-6.3s6.9 2.3 7.5 6.3"/></svg>',
    wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 7.5V5.8A1.8 1.8 0 0 0 16.2 4H5.5A2.5 2.5 0 0 0 3 6.5v11A2.5 2.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V16"/><path d="M3.3 7.5H19a1 1 0 0 1 1 1V10"/><path d="M21 10h-4.5a3 3 0 0 0 0 6H21z"/><circle cx="16.6" cy="13" r=".9" fill="currentColor" stroke="none"/></svg>',
    tournament: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 4h9v5a4.5 4.5 0 0 1-9 0z"/><path d="M7.5 6H4.5a3 3 0 0 0 3.2 4M16.5 6h3a3 3 0 0 1-3.2 4M12 13.5V17M8.5 20.5h7M9.5 17h5v3.5h-5z"/></svg>',
    friends: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="9" cy="8.5" r="3.3"/><path d="M2.8 19.5c.5-3.4 3-5.4 6.2-5.4s5.7 2 6.2 5.4"/><path d="M15.5 5.4a3.2 3.2 0 0 1 0 6.2M17.4 14.3c2 .6 3.4 2.4 3.8 5.2"/></svg>',
    challenges: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 4 14h6l-1 8 9-12h-6l1-8z"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1.1L3 20l1.1-5.3A8.5 8.5 0 1 1 21 11.5z"/><path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01"/></svg>',
    // 2026-12-13: WS5 views (SeasonsView / ClubsView /
    // ReplaysView), same static line drawings as the rest.
    seasons: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/></svg>',
    clubs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8.5" r="3.3"/><path d="M2.8 19.5c.5-3.4 3-5.4 6.2-5.4 1.5 0 2.9.4 4 1.2"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M17.5 14.5c2 .7 3.3 2.5 3.7 5"/></svg>',
    replays: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 2.6-6.3"/><path d="M3 4v5h5"/><path d="M10 9.5v5l4.5-2.5z" fill="currentColor"/></svg>',
    // 2026-12-15: COACH (CoachDrillsView, /api/drills +
    // /api/coach), same static line drawing as the rest - a
    // target with an arrow.
    coach: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="14" r="6.5"/><circle cx="10" cy="14" r="3"/><path d="M14.5 9.5 20 4M15.8 4H20v4.2"/></svg>',
    // 2026-12-13: NOTIFICATIONS (NotificationsView,
    // /api/notifications), same static line drawing as the rest.
    notifications: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8.5a6 6 0 1 0-12 0c0 6.5-2.5 7.5-2.5 7.5h17S18 15 18 8.5"/><path d="M10.3 20a2 2 0 0 0 3.4 0"/></svg>',
    // 2026-12-15: INVITE (AffiliateView, /api/affiliate), same
    // static line drawing as the rest - a share/link glyph.
    affiliate: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="2.6"/><circle cx="17.5" cy="5.5" r="2.6"/><circle cx="17.5" cy="18.5" r="2.6"/><path d="M8.3 10.8 15.2 6.7M8.3 13.2l6.9 4.1"/></svg>',
    // Step454G marketing: passport book + founding table.
    "player-passport": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="10" r="3"/><path d="M8.5 17.5c.8-1.6 2-2.4 3.5-2.4s2.7.8 3.5 2.4"/></svg>',
    "founding-table": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="9" rx="8" ry="3.5"/><path d="M4 9v6c0 2 3.6 3.5 8 3.5s8-1.5 8-3.5V9M8 18.5 6.5 21M16 18.5l1.5 2.5"/></svg>',
    // 2026-12-15: SETTINGS (SettingsView, §2 + §9), same
    // static line drawing as the rest - a gear.
    // Step427B I3: shared outline gear, same as Home.
    settings: SETTINGS_GEAR_SVG,
    // Wave 24-B home icons: cues, free rewards, shop, mail,
    // the drawer (more) and play-special.
    cues: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 20 17.5 6.5M14 3.5l6.5 6.5M3 21l2.5-.5L5 18z"/></svg>',
    rewards: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="8" width="17" height="4"/><path d="M5.5 12v8.5h13V12M12 8v12.5M12 8c-4 0-4.5-4.5-2-4.5C12 3.5 12 8 12 8zm0 0c4 0 4.5-4.5 2-4.5C12 3.5 12 8 12 8z"/></svg>',
    shop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16l-1.2 5.2a2 2 0 0 1-2 1.5H7.2a2 2 0 0 1-2-1.5z"/><path d="M6 13.7V20h12v-6.3M9.5 20v-4h5v4"/></svg>',
    mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="m3.5 7 8.5 6 8.5-6"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
    special: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="m12 3 2.5 5.3 5.8.7-4.3 4 1.2 5.7L12 15.9l-5.2 2.8L8 13l-4.3-4 5.8-.7z"/></svg>'
});

const CSS = `
/* ---- CP163: the local palette declaration is gone ----
 *
 * This opened with a local .p3d-lobby rule re-declaring
 * --p3d-gold as #e9c877, one of ten copies of that hex across
 * this directory. designTokens.js
 * now declares it on :root with the identical value, so the
 * shadow was doing nothing except making the product's accent
 * unchangeable in one place.
 *
 * Every var() below keeps a literal fallback. Not defensiveness
 * for its own sake: the token sheet and this sheet are injected
 * by two different calls, and a lobby that rendered colourless
 * because one of them was skipped would be a worse bug than the
 * duplication this replaces. The fallbacks are the same values
 * the file shipped yesterday, so the computed style is
 * unchanged either way. */
/* ---- CP175: OFF THE LEGACY OVERLAY FAMILY ----
 *
 * The lobby used .p3d-over / .p3d-over--show / .p3d-over__card,
 * which are declared in GameplayHUD and shared by eight other
 * surfaces. It now uses the explicit primitive instead:
 * .p3d-scrim, .p3d-scrim--show and .p3d-panel.
 *
 * The legacy family is NOT touched - the other consumers still
 * depend on it and are migrated one checkpoint at a time.
 *
 * ---- WHAT THE LEGACY BASE WAS QUIETLY PROVIDING ----
 *
 * The primitive is deliberately narrower than .p3d-over was, so
 * three declarations the lobby never wrote for itself have to be
 * written now or they would silently disappear:
 *
 *   scrim background   rgba(6, 8, 10, 0.55) - the backdrop dim
 *   scrim transition   280ms - .p3d-over's, not the tournament
 *                      overlays' 200ms
 *   card background    rgba(20, 15, 12, 0.94)
 *   card border-radius 14px - the mobile block resets it to 0,
 *                      which only reads as a reset if something
 *                      set it first
 *
 * All four are copied at their existing values, so the rendered
 * result is unchanged. They are the reason this migration is
 * larger than the three tournament ones: those views already
 * declared their own scrim and card, the lobby did not.
 *
 * min-width is carried for the same reason. It is arguably inert
 * - the width declaration exceeds it at every viewport - but
 * that is a conclusion from reading, not from running, and a
 * migration is the wrong place to act on one. */
.p3d-lobby {
    background: rgba(6, 8, 10, 0.55);
    transition: opacity 280ms ease;
}

/* The card selector changed from the descendant form
 * .p3d-lobby .p3d-over__card to a class of its own, so the lobby
 * no longer reaches into the legacy family to style itself.
 * overflow-y, overflow-x, border and box-shadow now come from
 * .p3d-panel. */
.p3d-lobby__card {
    min-width: clamp(240px, 26vw, 380px);
    width: min(1100px, 96vw);
    max-width: 96vw;
    max-height: 92vh;
    padding: clamp(14px, 2vw, 26px);
    text-align: left;
    border-radius: 14px;
    background: rgba(20, 15, 12, 0.94);
}

/* ---- CP314: PREMIUM DEPTH, ON ITS OWN ELEMENT ----
 *
 * The reference mock's frame is
 * radial-gradient(circle at center, #2c1b12, #0a0604).
 *
 * It is applied to __main rather than to __card because CP175
 * made the card's background and overflow part of a contract:
 * LobbyViewTest 29f2 requires overflow-x to stay on .p3d-panel,
 * and 29h2 pins the card's own background to the exact
 * rgba(20, 15, 12, 0.94). Both fired when the first draft of
 * this rule put the gradient and an overflow-x on .p3d-lobby__card.
 *
 * They are right and the draft was wrong: the panel primitive
 * owns scroll and surface, and a redesign is not a reason to
 * take them back. The depth goes on the element CP314 actually
 * introduced content into instead, which gets the same look
 * without touching either rule. */
.p3d-lobby__main {
    background:
        radial-gradient(
            ellipse at 50% 0%,
            rgba(74, 45, 28, 0.5) 0%,
            rgba(20, 13, 10, 0.18) 55%,
            rgba(10, 6, 4, 0) 100%);
    border-radius: 12px;
}

/* ============================================================
 * CP314: HERO
 * ============================================================ */
.p3d-lobby__hero {
    text-align: center;
    padding: clamp(10px, 2.4vw, 22px) 0 clamp(8px, 1.6vw, 16px);
}
.p3d-lobby__logo {
    font: 800 clamp(26px, 7vw, 40px)/1 system-ui, sans-serif;
    letter-spacing: 0.08em;
    color: var(--p3d-gold, #e9c877);
    text-shadow: 0 0 14px rgba(243, 198, 73, 0.35);
}
.p3d-lobby__tagline {
    margin-top: 6px;
    font: 700 clamp(11px,2.6vw,13px)/1.2 system-ui, sans-serif;
    letter-spacing: 0.34em;

    /* The mock's green. Reused as the product's "crypto" accent,
     * the same family the balance uses below. */
    color: #2ea94a;

    /* Letter-spacing on a centred line pushes a trailing gap to
     * the right; this pulls it back so the text is optically
     * centred and cannot widen the card. */
    text-indent: 0.34em;
}

/* ============================================================
 * CP314: MODE CARDS
 * ============================================================ */
.p3d-lobby__modes {
    display: grid;
    gap: clamp(10px, 2.4vw, 14px);
    margin-bottom: clamp(14px, 3vw, 22px);
}
.p3d-lobby__mode {
    /* button reset - these are real <button>s so they are
     * focusable and operable from the keyboard. */
    appearance: none;
    width: 100%;
    min-height: 74px;
    padding: 0 clamp(14px, 4vw, 22px);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    border-radius: 16px;
    border: 2px solid rgba(255, 255, 255, 0.22);
    color: #fff;
    cursor: pointer;
    text-align: left;
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.5);
    transition: transform 120ms ease, border-color 120ms ease;
}
.p3d-lobby__mode:active { transform: scale(0.975); }
.p3d-lobby__mode:hover { border-color: rgba(243, 198, 73, 0.6); }
.p3d-lobby__mode:focus-visible {
    outline: 2px solid var(--p3d-gold, #e9c877);
    outline-offset: 2px;
}
/* Step 315 (2026-12-22): .p3d-lobby__mode--1v1/--tournament rules
 * removed - mode ids are only 2x/4x/8x/16x (LOBBY_MODES), sole
 * construction appends the mode id to p3d-lobby__mode--; also the two
 * .p3d-lobby__modes grid-template-columns rules below (repeat(2)/
 * repeat(4)) - arenaTheme's later keep-last sheet redeclares
 * repeat(3) in both contexts; and the @media(max-width:900px)
 * .p3d-lobby__body flex-direction:column-reverse declaration -
 * the later unconditional flex-direction:column in this sheet
 * already won at every width. Cascade unchanged. */
.p3d-lobby__mode-info {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
}
.p3d-lobby__mode-name {
    font: 800 clamp(17px, 5vw, 24px)/1 system-ui, sans-serif;
    letter-spacing: 0.04em;

    /* A long label must wrap or ellipsis rather than widen the
     * flex row and push the count off the card. */
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.p3d-lobby__mode-sub {
    font: 700 clamp(11px,2.8vw,12px)/1.2 system-ui, sans-serif;
    letter-spacing: 0.1em;
    color: var(--p3d-gold, #e9c877);
}
.p3d-lobby__mode-count {
    flex: 0 0 auto;
    font: 800 clamp(12px, 3.4vw, 16px)/1 system-ui, sans-serif;
    letter-spacing: 0.06em;
    padding: 7px 11px;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.32);
    border: 1px solid rgba(255, 255, 255, 0.2);
}

/* The transient marker _focusTables() applies. Purely a cue that
 * the grid below is what 1 VS 1 meant. */
.p3d-lobby__grid--focus {
    animation: p3d-lobby-focus 1200ms ease;
}
@keyframes p3d-lobby-focus {
    0%, 100% { filter: none; }
    35% { filter: drop-shadow(0 0 10px rgba(243, 198, 73, 0.55)); }
}

/* Motion is decoration. Anyone who has asked the platform for
 * less of it gets the cue without the movement. */
@media (prefers-reduced-motion: reduce) {
    .p3d-lobby__mode { transition: none; }
    .p3d-lobby__grid--focus { animation: none; }
}

/* ============================================================
 * CP314: VENUE PREVIEW - 2026-12-07: A CITY BEHIND THE TABLE
 * ============================================================
 *
 * Each card shows its city (venueArt.js: an inline SVG drawn in
 * code, no image file) with a little CSS table in front of it. The
 * table's cloth and rail come from per-venue custom properties that
 * venueArt.js writes below, in the cloth the venue's table wears in
 * game, so the card and the match agree. Nothing here is read by
 * the simulation.
 *
 * NOTE: no backticks in this block. It lives inside the CSS
 * template literal, and one backtick in a comment closes the
 * literal early - the file still parses far enough to fool
 * node --check and then throws on import. That cost CP309-B and
 * CP310 four separate occurrences. */
.p3d-room__preview {
    position: relative;
    height: clamp(56px, 16vw, 84px);
    margin-bottom: 10px;
    border-radius: 10px;
    border: 1px solid rgba(184, 134, 11, 0.55);
    background: linear-gradient(180deg, #3a2518 0%, #1c110a 100%);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    box-shadow: inset 0 2px 10px rgba(0, 0, 0, 0.6);
}
.p3d-room__art {
    position: absolute;
    inset: 0;
    z-index: 0;
    pointer-events: none;
}
.p3d-room__art svg {
    display: block;
    width: 100%;
    height: 100%;
}
.p3d-room__felt {
    position: relative;
    z-index: 2;
    width: 78%;
    height: 58%;
    border-radius: 6px;
    background: radial-gradient(circle,
        var(--p3d-felt, #1d8a4e), var(--p3d-felt-deep, #0d5a32));
    border: 3px solid var(--p3d-felt-rail, #6b4a2a);

    /* Two pocket marks, drawn rather than nested, so the preview
     * stays a two-element structure. */
    box-shadow:
        inset 6px 0 0 -3px rgba(0, 0, 0, 0.85),
        inset -6px 0 0 -3px rgba(0, 0, 0, 0.85),
        0 2px 6px rgba(0, 0, 0, 0.5);
}
/* One rule per venue: the little table's cloth and rail, the glow
 * the scene throws, and the gold frame the top venues wear. */
${venueCardCss()}
${VENUE_RULE_LABEL_CSS}
.p3d-lobby__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding-bottom: clamp(10px, 1.4vw, 16px);
    border-bottom: 1px solid rgba(255, 255, 255, 0.12);
}

.p3d-lobby__wallet {
    display: flex;
    align-items: center;
    gap: clamp(8px, 1.2vw, 14px);
}
.p3d-lobby__balance-block {
    text-align: right;
    cursor: pointer;

    /* CP314: the mock's crypto chip - green on a dark green
     * field. Applied to the block the balance ALREADY lives in,
     * so the value element, its label and refreshBalance() are
     * untouched. */
    padding: 5px 9px;
    border-radius: 9px;
    background: linear-gradient(180deg, #153e1b 0%, #0a220e 100%);
    border: 1px solid #28a745;
}
.p3d-lobby__balance-block .p3d-lobby__value { color: #3ddc6b; }
.p3d-lobby__balance-block .p3d-lobby__label { opacity: 0.8; }

/* The header is the mock's compact top HUD. It was already
 * flex/space-between; this gives it the gold underline and the
 * dark bar behind it. */
.p3d-lobby__header {
    background: linear-gradient(
        180deg, rgba(0, 0, 0, 0.55) 0%, rgba(0, 0, 0, 0) 100%);
    border-bottom-color: rgba(243, 198, 73, 0.28);
}
.p3d-lobby__label {
    opacity: 0.66;
    letter-spacing: 0.08em;
    font-size: clamp(11px,0.8vw,11px);
    display: block;
}
.p3d-lobby__value {
    font-weight: 700;
    color: var(--p3d-gold-bright, #f0d79a);
    font-size: clamp(13px, 1.3vw, 18px);
}
.p3d-lobby__body {
    display: flex;
    gap: clamp(12px, 1.8vw, 24px);
    padding-top: clamp(12px, 1.6vw, 18px);
}

/* ---- you are here, not a link ----
 * PLAY is the section the card is already showing. It is lit so
 * the sidebar reads as a map, and cursor:default so the pointer
 * never claims it will do something. */

/* ---- not built, said in words ----
 * Opacity alone is how a temporarily-disabled control looks, and
 * FRIENDS is not temporarily disabled - it has no screen behind
 * it. The badge says so, so nobody waits for it to load. */

/* ---- unread notifications (Wave 13) ----
 * The count pill on the NOTIFICATIONS entry, fed by the
 * server's unreadCount (refreshNotificationUnread). Hidden
 * at zero: an always-on "0" would be decoration, and this
 * rail does not do decoration that looks like information. */

.p3d-lobby__nav-badge--hidden { display: none; }

/* ---- each entry: icon, then its name ----
 * The icon is appended after the label text, so order: -1 brings
 * it to the front. On the side rail they sit in a row; the phone
 * tab bar (arenaTheme.js) stacks them. SOON keeps to the far end. */

.p3d-lobby__nav-icon {
    order: -1;
    flex: 0 0 auto;
    display: inline-flex;
    width: 18px;
    height: 18px;
}
.p3d-lobby__nav-icon svg { display: block; width: 100%; height: 100%; }
.p3d-lobby__main { flex: 1 1 auto; min-width: 0; }
.p3d-lobby__heading {
    font: 800 clamp(13px, 1.4vw, 18px)/1 system-ui, sans-serif;
    letter-spacing: 0.1em;
    margin-bottom: clamp(10px, 1.3vw, 16px);
    color: rgba(255, 255, 255, 0.9);
}
.p3d-lobby__grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: clamp(10px, 1.2vw, 16px);
}

/* ---- room cards ---- */
.p3d-room {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: clamp(12px, 1.3vw, 18px);
    border-radius: 12px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: linear-gradient(
        160deg,
        rgba(38, 28, 20, 0.92),
        rgba(20, 16, 12, 0.92)
    );
}
.p3d-room__name {
    font: 800 clamp(12px, 1.2vw, 16px)/1 system-ui, sans-serif;
    letter-spacing: 0.08em;
}
.p3d-room__fee {
    font: 800 clamp(17px, 2vw, 26px)/1.1 system-ui, sans-serif;
    color: var(--p3d-gold-bright, #f0d79a);
}
.p3d-room__subtitle {
    font-size: clamp(11px,0.9vw,12px);
    opacity: 0.68;
    margin-bottom: 6px;
}
.p3d-room__prize-label {
    font-size: clamp(11px,0.8vw,11px);
    letter-spacing: 0.08em;
    opacity: 0.6;
}
.p3d-room__prize {
    font-weight: 700;
    color: var(--p3d-prize, #8fe3a8);
    font-size: clamp(12px, 1.15vw, 15px);
    margin-bottom: 10px;
}
.p3d-room__play { width: 100%; }
.p3d-room__lock {
    margin-top: 8px;
    font-size: clamp(11px,0.85vw,11px);
    line-height: 1.35;
    color: #ff9c86;
}

/* ---- the frame: gold for the top venues (venueCardCss) ---- */
.p3d-room { border-color: var(--p3d-room-frame, rgba(255, 255, 255, 0.14)); }

.p3d-lobby__footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    margin-top: clamp(12px, 1.5vw, 18px);
    padding-top: clamp(10px, 1.2vw, 14px);
    border-top: 1px solid rgba(255, 255, 255, 0.12);
}
.p3d-btn--disabled {
    opacity: 0.45;
    pointer-events: none;
    cursor: default;
}
.p3d-lobby__status {
    min-height: 1.2em;
    margin-top: 10px;
    font-size: clamp(11px,0.85vw,12px);
    opacity: 0.78;
}

/* ---- CP163: tones, added WITHOUT a second widget ----
 *
 * The obvious integration was to mount a Feedback element here.
 * It was not taken, for two reasons.
 *
 * First, .p3d-lobby__status is load-bearing in five Playwright
 * specs, and matchmaking.spec.js:56 documents that the searching
 * overlay deliberately shares the class. A new element beside it
 * would leave two status surfaces where the suite expects one -
 * which is precisely the "second parallel feedback system" the
 * lobby should not grow.
 *
 * Second, what is worth sharing is the VOCABULARY, not the
 * widget: one catalogue of states, one set of tones, one rule
 * about never rendering a server string. showFeedback() below
 * takes those from Feedback.js and renders them here, into the
 * element that already exists.
 *
 * Tone is additive - the base class is untouched, so every
 * existing selector and assertion still matches. */
.p3d-lobby__status--busy { opacity: 0.78; }
.p3d-lobby__status--info { opacity: 0.78; }
.p3d-lobby__status--warn {
    opacity: 1;
    color: var(--p3d-warn, #e9c877);
}
.p3d-lobby__status--error {
    opacity: 1;
    color: var(--p3d-error, #ff8080);
}
.p3d-lobby__status--ok {
    opacity: 1;
    color: var(--p3d-ok, #8fe3a8);
}

/* Step 289 (2026-12-22): the legacy searching-overlay
   title/room/fee/vs rules and the old lobby brand/nav/
   icon-grid rules were removed: selector-only in
   production (the searching screen is ProtoVenues, the
   visible lobby is the prototype home). Live nav-icon
   and nav-badge--hidden rules stay. */

/* ---- two-step lobby: modes, then venues ---- */
.p3d-lobby__venue-head {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 4px 0 12px;
}
.p3d-lobby__venue-titles { min-width: 0; }
.p3d-lobby__venue-titles .p3d-lobby__heading { margin: 0; }
.p3d-lobby__venue-mode {
    margin-top: 4px;
    font-size: clamp(11px, 1vw, 13px);
    opacity: 0.75;
}
.p3d-lobby__back {
    pointer-events: auto;
    cursor: pointer;
    flex: 0 0 auto;
    min-height: 40px;
    padding: 0 14px;
    border-radius: 999px;
    font: 700 12px/1 system-ui, sans-serif;
    letter-spacing: 0.08em;
    color: inherit;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.16);
}

/* ---- who is at the tables (the server's counts) ---- */
.p3d-lobby__mode-live,
.p3d-room__live {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font: 700 11px/1.2 system-ui, sans-serif;
    letter-spacing: 0.04em;
    color: #8fe3a8;
}
.p3d-lobby__mode-live::before,
.p3d-room__live::before {
    content: "";
    flex: 0 0 auto;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: currentColor;
    box-shadow: 0 0 6px currentColor;
}
/* An empty mode line keeps its height, so the four mode cards stay
 * level whether or not a mode has players; a venue card has no
 * neighbour to line up with, so its empty line takes no room. */
.p3d-lobby__mode-live { min-height: 1.2em; }
.p3d-lobby__mode-live:empty { visibility: hidden; }
.p3d-room__live:empty { display: none; }

/* ---- play again: the last table, one tap ---- */
.p3d-lobby__again {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: clamp(14px, 3vw, 22px);
    padding: 12px 14px;
    border-radius: 16px;
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: rgba(255, 255, 255, 0.04);
}
.p3d-lobby__again-info {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
}
.p3d-lobby__again-label {
    font: 700 11px/1 system-ui, sans-serif;
    letter-spacing: 0.16em;
    opacity: 0.6;
}
.p3d-lobby__again-table {
    font: 800 15px/1.15 system-ui, sans-serif;
    letter-spacing: 0.04em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.p3d-lobby__again-prize { font-size: 12px; opacity: 0.75; }
.p3d-lobby__again-play {
    flex: 0 0 auto;
    min-height: 44px;
    white-space: nowrap;
}

/* ---- mobile: compact bar, 2-column cards, no overflow ---- */
@media (max-width: 900px) {
    /* ---- CP170: FULL-BLEED CARD, HONEST HEIGHT ----
     *
     * 100vh is the LAYOUT viewport on iOS Safari and does not
     * shrink for the URL bar, so a card capped at 100vh runs
     * under the toolbar and takes its footer - LOG OUT and the
     * balance - with it. style.css:19-39 already documents this
     * for the app shell; the overlay cards never got it.
     *
     * Fallback first, @supports second, exactly as style.css
     * does, so a browser without dynamic units keeps 100vh.
     *
     * The card is full-bleed here (100vw, radius 0), so its
     * bottom edge IS the screen edge - hence the inset on the
     * padding rather than a blanket safe-area rule. */
    /* CP175: selector only - every declaration below is CP170's,
     * unchanged. The card is styled by its own class now instead
     * of by reaching into the legacy .p3d-over__card. */
    .p3d-lobby__card {
        width: 100vw;
        max-width: 100vw;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(12px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-lobby__card { max-height: 100dvh; }
    }
    /* ---- CP314: NAV BECOMES THE BOTTOM BAR ----
     *
     * column-reverse was intended here, so the nav that is FIRST
     * in the DOM would paint LAST on mobile - but the later
     * unconditional flex-direction:column below already overrode
     * it at every width, so Step 315 removed the dead declaration
     * (rendering unchanged). Source order is unchanged, which matters:
     * the nav is still the first thing after the header for
     * keyboard and screen-reader users, and no existing test that
     * walks the DOM sees a different tree.
     *
     * The mock's bar is Gift / Friends / Pass / Wallet / Settings.
     * Those are not this product's sections, and inventing them
     * would put four labels on screen that lead nowhere. The real
     * the old rail - PLAY, LEADERBOARD, PROFILE, WALLET, TOURNAMENT,
     * FRIENDS(soon) - keep their existing destinations and their
     * existing honesty badges, styled as the mock's bar. */
    .p3d-lobby__body { gap: 12px; }



    /* ---- CP314: MODE CARDS ON A PHONE ---- */
    .p3d-lobby__modes { gap: 10px; }
    .p3d-lobby__mode { min-height: 68px; }
    .p3d-lobby__hero { padding: 6px 0 10px; }
    /* CP170: 40px -> 44px. The nav scrolls horizontally on
     * mobile, so these are thumb targets in a row of thumb
     * targets; 44px is the floor the room and footer buttons
     * below already use and the value --p3d-touch-min names. */

    .p3d-lobby__grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
    }
    .p3d-room { padding: 11px; }
    .p3d-room__play { min-height: 44px; }
    .p3d-lobby__footer .p3d-btn { min-height: 44px; }
}
@media (max-width: 380px) {
    .p3d-lobby__grid { grid-template-columns: minmax(0, 1fr); }
}

/* ---- venue carousel: one venue at a time, swipe to change ----
 *
 * A native horizontal scroller with mandatory scroll-snap. The two
 * spacer pseudo-elements let the first and last card reach the
 * centre; card width and spacer width use the same min() so they
 * stay in step at every size. */
.p3d-lobby__carousel {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
}
.p3d-lobby__grid.p3d-lobby__track {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    gap: 12px;
    overflow-x: auto;
    overflow-y: hidden;
    overscroll-behavior-x: contain;
    scroll-snap-type: x mandatory;
    /* Room for the centred card's glow, which a scroller clips. */
    padding: 18px 0 22px;
    margin: -10px 0 -12px;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    outline: none;
}
.p3d-lobby__track::-webkit-scrollbar { display: none; }
.p3d-lobby__track::before,
.p3d-lobby__track::after {
    content: "";
    flex: 0 0 max(0px, calc((100% - min(72%, 380px)) / 2 - 12px));
}
.p3d-lobby__track > .p3d-room {
    flex: 0 0 min(72%, 380px);
    scroll-snap-align: center;
    scroll-snap-stop: always;
    transform: scale(0.94);
    opacity: 0.55;
    cursor: pointer;
    transition: transform 220ms ease, opacity 220ms ease,
        border-color 220ms ease, box-shadow 220ms ease;
}
.p3d-lobby__track > .p3d-room--active {
    transform: none;
    opacity: 1;
    cursor: default;
}
.p3d-lobby__arrow {
    display: none;
    flex: 0 0 auto;
    width: 44px;
    height: 44px;
    align-items: center;
    justify-content: center;
    border-radius: 999px;
    cursor: pointer;
    color: inherit;
    font: 800 24px/1 system-ui, sans-serif;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.16);
}
.p3d-lobby__arrow:disabled { opacity: 0.3; cursor: default; }
@media (hover: hover) and (pointer: fine) {
    .p3d-lobby__arrow { display: inline-flex; }
}
/* Sixteen venues since 2026-12-07, so the dots are narrow: an 8px
 * dot in an 18 x 28 tap strip, the centred one a 20px bar. Sixteen
 * of them span 300px, inside a 320px phone. Swipe and the arrows
 * stay the main way to move; a dot jumps straight to a venue. */
.p3d-lobby__dots {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 0;
    margin: 2px 0 2px;
}
.p3d-lobby__dot {
    position: relative;
    flex: 0 0 auto;
    /* Hit area (Step 223E): the painted dot is ::before;
       the button itself was 18x28px. Height reaches the
       40px floor; width stays narrow so a row of dots
       still fits a 320px screen (see report). */
    width: 24px;
    height: 40px;
    padding: 0;
    border: 0;
    cursor: pointer;
    background: transparent;
    transition: width 200ms ease;
}
.p3d-lobby__dot::before {
    content: "";
    position: absolute;
    left: 50%;
    top: 50%;
    width: 8px;
    height: 8px;
    border-radius: 999px;
    transform: translate(-50%, -50%);
    background-color: var(--p3d-dot, rgba(255, 255, 255, 0.25));
    transition: width 200ms ease, background-color 200ms ease;
}
.p3d-lobby__dot--on { width: 36px; }
.p3d-lobby__dot--on::before {
    width: 20px;
    background-color: var(--p3d-dot-on, var(--p3d-gold, #e9c877));
}
.p3d-lobby__swipe-hint {
    text-align: center;
    font-size: 11px;
    letter-spacing: 0.12em;
    opacity: 0.55;
}
@media (hover: hover) and (pointer: fine) {
    .p3d-lobby__swipe-hint { display: none; }
}
@media (prefers-reduced-motion: reduce) {
    .p3d-lobby__track > .p3d-room,
    .p3d-lobby__dot,
    .p3d-lobby__dot::before { transition: none; }
}

/* ============================================================
 * LIVE NOW + FRIENDS (2026-12-07)
 * ============================================================
 * Above CHOOSE A MATCH. LIVE NOW is one line of the server's
 * counts and hides itself when there are none. FRIENDS is a
 * scrolling row of initials with an online dot; every part of it
 * opens the friends screen. Nothing here starts a match. */
.p3d-lobby__social {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin: 4px 0 6px;
}
.p3d-lobby__pulse {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 40px;
    padding: 8px 14px;
    border-radius: 999px;
    border: 1px solid rgba(198, 255, 90, 0.18);
    background: linear-gradient(90deg, rgba(198, 255, 90, 0.08), rgba(198, 255, 90, 0.015));
    font: 700 12px/1 var(--arena-font-body, system-ui, sans-serif);
    color: var(--arena-text, #eef1e8);
    align-self: center;
    max-width: 100%;
}
.p3d-lobby__pulse--off { display: none; }
.p3d-lobby__pulse-tag {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-weight: 800;
    letter-spacing: 0.16em;
    color: var(--arena-lime, #C6FF5A);
    white-space: nowrap;
}
.p3d-lobby__pulse-tag::before {
    content: "";
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #ff4d4d;
    box-shadow: 0 0 0 0 rgba(255, 77, 77, 0.6);
    animation: p3d-lobby-live 1.6s ease-out infinite;
}
@keyframes p3d-lobby-live {
    0% { box-shadow: 0 0 0 0 rgba(255, 77, 77, 0.55); }
    80%, 100% { box-shadow: 0 0 0 9px rgba(255, 77, 77, 0); }
}
.p3d-lobby__pulse-stats {
    display: inline-flex;
    gap: 12px;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.p3d-lobby__pulse-stat:empty { display: none; }
.p3d-lobby__pulse-stat + .p3d-lobby__pulse-stat::before {
    content: "·";
    margin-right: 12px;
    color: rgba(237, 239, 232, 0.35);
}
.p3d-lobby__friends {
    padding: 12px 12px 10px;
    border-radius: 16px;
    border: 1px solid rgba(237, 239, 232, 0.08);
    background: rgba(255, 255, 255, 0.025);
}
.p3d-lobby__friends-head {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 10px;
}
.p3d-lobby__friends-title {
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
    font: italic 800 17px/1 var(--arena-font-display, system-ui, sans-serif);
    letter-spacing: 0.06em;
    color: #fff;
}
.p3d-lobby__friends-meta {
    flex: 1 1 auto;
    font: 800 11px/1 var(--arena-font-body, system-ui, sans-serif);
    letter-spacing: 0.16em;
    color: var(--arena-lime, #C6FF5A);
}
.p3d-lobby__friends-meta--alert { color: var(--arena-gold, #F7D250); }
.p3d-lobby__friends-add {
    min-height: 32px;
    padding: 0 12px;
    border-radius: 999px;
    border: 1px solid rgba(198, 255, 90, 0.45);
    background: rgba(198, 255, 90, 0.08);
    color: var(--arena-lime, #C6FF5A);
    font: 800 11px/1 var(--arena-font-body, system-ui, sans-serif);
    letter-spacing: 0.12em;
    cursor: pointer;
}
.p3d-lobby__friends-list {
    display: flex;
    gap: 14px;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    padding: 2px 2px 4px;
}
.p3d-lobby__friends-list::-webkit-scrollbar { display: none; }
.p3d-lobby__friend {
    flex: none;
    width: 58px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
    color: inherit;
}
.p3d-lobby__friend-ava {
    position: relative;
    width: 46px;
    height: 46px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font: 800 15px/1 var(--arena-font-display, system-ui, sans-serif);
    color: #fff;
    background: radial-gradient(circle at 35% 30%, #2b3227, #070a07 72%);
    border: 2px solid rgba(237, 239, 232, 0.22);
}
.p3d-lobby__friend--on .p3d-lobby__friend-ava {
    border-color: rgba(198, 255, 90, 0.85);
    box-shadow: 0 0 14px rgba(198, 255, 90, 0.25);
}
.p3d-lobby__friend-dot {
    position: absolute;
    right: -1px;
    bottom: -1px;
    width: 11px;
    height: 11px;
    border-radius: 50%;
    border: 2px solid #070a07;
    background: #59605a;
}
.p3d-lobby__friend--on .p3d-lobby__friend-dot {
    background: var(--arena-lime, #C6FF5A);
}
.p3d-lobby__friend--more .p3d-lobby__friend-ava { font-size: 13px; }
.p3d-lobby__friend-name-row {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 58px;
}
.p3d-lobby__featured-badge {
    width: 16px;
    height: 16px;
    flex: 0 0 auto;
}
.p3d-lobby__partner-badge {
    flex: 0 0 auto;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid rgba(255, 176, 66, 0.65);
    color: #ffb042;
    font: 800 11px/1.4 var(--arena-font-body, system-ui, sans-serif);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    vertical-align: 2px;
}
.p3d-lobby__friend-name {
    max-width: 58px;
    font: 700 11px/1.1 var(--arena-font-body, system-ui, sans-serif);
    color: rgba(237, 239, 232, 0.8);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.p3d-lobby__friends-invite {
    width: 100%;
    min-height: 46px;
    padding: 10px 12px;
    border-radius: 12px;
    border: 1px dashed rgba(237, 239, 232, 0.16);
    background: none;
    color: rgba(237, 239, 232, 0.6);
    font: 600 12px/1.4 var(--arena-font-body, system-ui, sans-serif);
    text-align: left;
    cursor: pointer;
}
/* ---- WATCH strip (§9 finish, 2026-12-15) ----
   Public high-stake live matches (server: spectate:live, entry
   fee at or above 100 USDT), masked seats, one WATCH tap each.
   Hidden entirely when the server lists none - an empty strip
   promising a match that is not there helps nobody. */
.p3d-lobby__watch {
    padding: 12px 12px 10px;
    border-radius: 16px;
    border: 1px solid rgba(255, 77, 77, 0.28);
    background: linear-gradient(90deg, rgba(255, 77, 77, 0.07), rgba(255, 255, 255, 0.02));
}
.p3d-lobby__watch--off { display: none; }
.p3d-lobby__watch-head {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 10px;
}
.p3d-lobby__watch-title {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font: italic 800 17px/1 var(--arena-font-display, system-ui, sans-serif);
    letter-spacing: 0.06em;
    color: #fff;
}
.p3d-lobby__watch-title::before {
    content: "";
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #ff4d4d;
    box-shadow: 0 0 0 0 rgba(255, 77, 77, 0.6);
    animation: p3d-lobby-live 1.6s ease-out infinite;
}
.p3d-lobby__watch-meta {
    font: 800 11px/1 var(--arena-font-body, system-ui, sans-serif);
    letter-spacing: 0.16em;
    color: rgba(237, 239, 232, 0.55);
}
.p3d-lobby__watch-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.p3d-lobby__watch-row {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 48px;
    padding: 6px 8px 6px 12px;
    border-radius: 12px;
    border: 1px solid rgba(237, 239, 232, 0.08);
    background: rgba(255, 255, 255, 0.025);
}
.p3d-lobby__watch-who { flex: 1 1 auto; min-width: 0; }
.p3d-lobby__watch-names {
    font: 700 14px/1.2 var(--arena-font-body, system-ui, sans-serif);
    color: #fff;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.p3d-lobby__watch-featured-badge {
    display: inline-block;
    width: 16px;
    height: 16px;
    flex: 0 0 auto;
    vertical-align: -3px;
}
.p3d-lobby__watch-sub {
    margin-top: 3px;
    font: 700 11px/1 var(--arena-font-body, system-ui, sans-serif);
    letter-spacing: 0.08em;
    color: rgba(237, 239, 232, 0.55);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.p3d-lobby__watch-btn {
    flex: none;
    min-height: 40px;
    padding: 0 16px;
    border-radius: 999px;
    border: 1px solid rgba(255, 77, 77, 0.55);
    background: rgba(255, 77, 77, 0.14);
    color: #fff;
    font: 800 11px/1 var(--arena-font-body, system-ui, sans-serif);
    letter-spacing: 0.12em;
    cursor: pointer;
}
.p3d-lobby__watch-btn[disabled] { opacity: 0.45; cursor: default; }
@media (prefers-reduced-motion: reduce) {
    .p3d-lobby__watch-title::before { animation: none; }
}
@media (max-width: 900px) {
    /* 2026-12-08: LIVE NOW and FRIENDS used to be pulled to the top
     * here (order: -1), ahead of the match modes. They now keep
     * their place in the page, after practice; the theme's spacer
     * (.p3d-lobby__main::before) goes last, so a tall phone's spare
     * room is at the foot of the lobby and not above the modes. */
    .p3d-lobby__social { order: 0; }
    /* The install-as-app card (2026-12-07), when it shows, ahead of
     * those: the very top of the lobby. */
    .p3d-lobby__banner { order: -2; }
}
@media (prefers-reduced-motion: reduce) {
    .p3d-lobby__pulse-tag::before { animation: none; }
}

/* ---- Wave 24-B: icon+drawer home (rail removed) ---- */
.p3d-lobby__body { flex-direction: column; }
.p3d-lobby__identity { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 4px 10px 4px 4px; border-radius: 999px; border: 1px solid rgba(243,198,73,0.45); background: rgba(255,255,255,0.05); color: inherit; cursor: pointer; }
.p3d-lobby__avatar { width: 34px; height: 34px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: radial-gradient(circle at 35% 30%, #3a3a3a, #101010); border: 2px solid rgba(243,198,73,0.65); color: #fff; font: 800 15px/1 system-ui, sans-serif; }
.p3d-lobby__identity-text { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; }
.p3d-lobby__identity-name { font: 800 12px/1 system-ui, sans-serif; letter-spacing: 0.04em; max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.p3d-lobby__identity-level { font: 700 11px/1 system-ui, sans-serif; opacity: 0.75; }
.p3d-lobby__hud-btn { position: relative; width: 44px; height: 44px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.06); color: rgba(255,255,255,0.92); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
.p3d-lobby__hud-btn .p3d-lobby__nav-icon { width: 21px; height: 21px; }
.p3d-lobby__mail-badge { position: absolute; top: -4px; right: -4px; min-width: 18px; padding: 1px 5px; border-radius: 999px; background: #d93b3b; color: #fff; font-size: 11px; font-weight: 800; text-align: center; }
.p3d-lobby__coins-chip { display: inline-flex; align-items: center; gap: 6px; min-height: 40px; padding: 4px 11px; border-radius: 999px; border: 1px solid rgba(243,198,73,0.6); background: rgba(243,198,73,0.08); color: var(--p3d-gold, #e9c877); font: 800 12px/1 system-ui, sans-serif; cursor: pointer; }

.p3d-lobby__season { display: none; width: 100%; margin-bottom: clamp(12px,2.4vw,18px); padding: 11px 14px; border-radius: 14px; border: 1px solid rgba(243,198,73,0.45); background: linear-gradient(90deg, rgba(90,50,163,0.35), rgba(20,15,12,0.4)); color: inherit; cursor: pointer; text-align: left; }
.p3d-lobby__season--show { display: block; }
.p3d-lobby__season-row { display: flex; justify-content: space-between; gap: 10px; font: 800 12px/1.2 system-ui, sans-serif; letter-spacing: 0.06em; }
.p3d-lobby__season-track { margin-top: 8px; height: 9px; border-radius: 999px; background: rgba(255,255,255,0.14); overflow: hidden; }
.p3d-lobby__season-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #c6ff5a, #f3c649); }
.p3d-lobby__mode--big { min-height: clamp(88px,14vw,116px); grid-column: 1 / -1; }
.p3d-lobby__mode--big .p3d-lobby__mode-name { font-size: clamp(24px,6vw,36px); }
.p3d-lobby__special-btn { width: 100%; min-height: 62px; margin-bottom: clamp(12px,2.4vw,18px); border-radius: 16px; border: 2px solid rgba(255,255,255,0.22); background: linear-gradient(135deg, #5a32a3 0%, #331a63 100%); color: #fff; font: 800 clamp(17px,4.5vw,24px)/1 system-ui, sans-serif; letter-spacing: 0.06em; cursor: pointer; }
.p3d-lobby__special { display: none; gap: 10px; margin-bottom: clamp(12px,2.4vw,18px); }
.p3d-lobby__special--show { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); }
.p3d-lobby__special-item { min-height: 64px; padding: 12px 14px; border-radius: 14px; border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.05); color: inherit; cursor: pointer; text-align: left; }
.p3d-lobby__special-title { font: 800 14px/1.2 system-ui, sans-serif; letter-spacing: 0.05em; }
.p3d-lobby__special-sub { margin-top: 4px; font-size: 12px; opacity: 0.75; }
.p3d-lobby__chatbar-slot { margin-top: clamp(12px,2.4vw,18px); }
@media (max-width: 900px) {
    .p3d-lobby__body { flex-direction: column; }

    .p3d-lobby__special--show { grid-template-columns: minmax(0,1fr); }
}
/* ---- Wave 26: prototype home is the visible lobby ----
 * The Wave 25 header/body/footer stay mounted (guarded room
 * PLAY, practice, collect, drawer refs and their tests) but
 * hidden; the Claude prototype home (.px .home) + Part A
 * popups are what the player sees. ChatDrawer mounts into
 * chatBarSlot, which now lives in the prototype dock. */
/* Full-viewport, and TWO classes on purpose: HOME_CSS is
 * concatenated AFTER this block and its one-class
 * .p3d-lobby__card rule (width: min(1280px, 98vw),
 * max-height: 96dvh, border, radius, overflow-y: auto)
 * silently overrode the old one-class --proto caps, so
 * at 1920x1008 the card was 1280px wide while fitProto
 * scaled the 80em design for the 1920px window - the
 * right side (coins HUD, INVITE, settings) clipped off
 * with black beyond it. The prototype fit() used the
 * full window, so the proto card is the full viewport;
 * fitProto now also scales from the card box itself, so
 * the design can never outgrow its container again. */
.p3d-lobby__card.p3d-lobby__card--proto {
    width: 100vw;
    max-width: 100vw;
    height: 100dvh;
    max-height: 100dvh;
    min-width: 0;
    min-height: 0;
    box-sizing: border-box;
    padding: 0;
    overflow: hidden;
    border: 0;
    border-radius: 0;
    background: #070a07;
    position: relative;
}
.p3d-lobby__card--proto > .p3d-lobby__header,
.p3d-lobby__card--proto > .p3d-lobby__body,
.p3d-lobby__card--proto > .p3d-lobby__footer {
    display: none;
}
/* Step214: old dock never shows where the Final tab bar
   is present (Home wide PC showed dock, no tab bar). */
.p3d-lobby__card--proto .p3d-home-dock {
    display: none;
}
.p3d-lobby__card--proto > .px.app {
    width: 100%;
    height: 100%;
    max-width: none;
    max-height: none;
    min-width: 0;
    min-height: 0;
}
.p3d-lobby__card--proto > .p3d-lobby__status {
    position: absolute;
    left: 50%;
    bottom: 88px;
    transform: translateX(-50%);
    z-index: 130;
    max-width: 92%;
}
` + HOME_CSS;

function ensureStyle(doc) {

    // The token sheet first, so every var() below resolves.
    // Idempotent by id, so this costs one Map lookup per render.
    ensureTokens(doc);

    // ---- CP175: THEN THE OVERLAY PRIMITIVE ----
    //
    // .p3d-scrim and .p3d-lobby have identical specificity, as do
    // .p3d-panel and .p3d-lobby__card, so on any property both
    // declare the LATER sheet wins. Injecting the shared one
    // first is what lets the lobby keep its own backdrop,
    // transition, radius and card background. No !important.
    ensureOverlayStyles(doc);

    if (doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    doc.head.appendChild(style);

}

export default class LobbyView {

    /**
     * @param {object} options
     * @param {object} options.authClient - userId + logout().
     * @param {object} options.walletClient - getMyWallet().
     * @param {Function} [options.onPlay] - (entryFeeUnits, tier).
     *   Attached ONLY when setPlayEnabled(true) is called.
     * @param {Function} [options.onLogout]
     * @param {Function} [options.onDeposit]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            authClient = null,
            walletClient = null,
            onPlay = null,
            onLogout = null,
            onDeposit = null,
            onNavigate = null,
            onTournamentPlay = null,
            onFairPlay = null,
            activityClient = null,
            friendsClient = null,
            notificationsClient = null,
            onWatchMatch = null,
            onWatchFriend = null,
            onWatchRefresh = null,
            onCollectDaily = null,
            onOpenDailySpin = null,
            onOpenFirstGame = null,
            onOpenPractice = null,
            protoClients = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.authClient = authClient;
        this.walletClient = walletClient;
        this.onPlay = onPlay;
        this.onLogout = onLogout;
        this.onDeposit = onDeposit;

        // Whether the server says the deposit rail is open
        // (GET /api/lobby/money-rails, fed by main3d). Null =
        // not known yet, and unknown is drawn as SOON: a rail
        // is only shown live when the server said so
        // (live-check defect 2026-12-14 - bright DEPOSIT while
        // deposits were off server-side).
        this.moneyRails = null;

        // 4X / 8X / 16X. Receives { size, entryFeeUnits, tier,
        // mode }; the caller asks the server for a seat
        // (TournamentClient.quickJoin) and calls releasePlay() if
        // that fails. 2X still goes through onPlay.
        this.onTournamentPlay = onTournamentPlay;

        // PRACTICE (2026-12-07): (level) => void, set by main3d. A
        // free game against the computer on this device; nothing a
        // practice button does can reach the wallet or the server.
        this.onPractice = null;
        this.practiceButtons = new Map();
        this.practiceEl = null;

        // PRACTICE QUEUE (2026-12-13): the free online queue,
        // filled with a bot after a wait. The button is a Play
        // surface like the rooms (armed by setPlayEnabled), but
        // its queue is entryFee 0 — no stake, no escrow.
        this.practiceQueueButton = null;
        this.practiceQueueEl = null;
        this.selectedModeId = DEFAULT_MODE_ID;
        this.modeButtons = new Map();

        // Sidebar navigation. Deliberately a different slot from
        // onPlay - nothing reached through here can queue a
        // match or touch a stake.
        this.onNavigate = onNavigate;

        // FAIR PLAY (2026-12-08): opens the page that says how
        // matches are judged and paid. Words only - nothing reached
        // through here can queue a match or touch a stake.
        this.onFairPlay = onFairPlay;
        this.doc = doc;

        this.playEnabled = false;

        // The balance the SERVER last reported, or null for "not
        // known". Never defaulted to 0: an unfetched zero would
        // lock every room on a wallet that may be full.
        this._balanceUnits = null;
        // "loading" | "known" | "unavailable" - see BALANCE_*.
        this._balanceState = "loading";

        /** id -> {tier, button, handler, lockEl, cardEl, prizeEl} */
        this.rooms = new Map();

        // The venue carousel: which card is centred, and its dots.
        // null until a mode is first chosen, then remembered across
        // mode changes, so "8X at CLUB, back, 4X" stays on CLUB.
        this.activeVenueId = null;
        this.venueDots = [];
        this._scrollFrame = null;

        // PLAY AGAIN: the table this player last pressed PLAY on,
        // as ids only ({ userId, modeId, tierId }). The amounts are
        // always read back from StakeConfig, never remembered.
        // In memory, so a reload or a logout forgets it.
        this._lastPlay = null;
        this._playAgainHandler = null;
        this.playAgainEl = null;
        this.playAgainButton = null;

        // Who is at the tables: the server's counts, keyed
        // "size:entryFeeUnits", or null for "not known" - which
        // renders as no numbers at all, never as zero.
        this.activityClient = activityClient;
        this._activity = null;

        // Players with a live socket, from the same answer; null
        // when unknown, which hides the number rather than show 0.
        this._online = null;

        // Friends for the strip above CHOOSE A MATCH: the server's
        // {friends, incoming} or null for "not known yet".
        this.friendsClient = friendsClient;
        // Unread notifications for the nav badge (Wave 13):
        // NotificationClient.list() -> unreadCount. Null =
        // no badge is ever shown, never a guessed zero.
        this.notificationsClient = notificationsClient;
        this._notificationUnread = null;
        this._notificationPending = null;
        this.notificationBadgeEl = null;
        // WATCH strip (§9): (match) => void on a WATCH tap, and
        // () => void when the lobby's own poll wants the server's
        // fresh list (main3d asks over the socket; this view has
        // no socket of its own, as ever).
        this.onWatchMatch = onWatchMatch;
        this.onWatchFriend = onWatchFriend;
        this.onWatchRefresh = onWatchRefresh;
        // Wave 25 COLLECT wheel: main3d supplies the real
        // RewardsClient.claimDaily path; null = the wheel is
        // a door to the rewards section, never a fake claim.
        this.onCollectDaily = onCollectDaily;
        // Step 223D: Home Daily Spin tile -> full page (5/6)
        // instead of the collect popup; first practice ->
        // first-game guide (13/14) when main3d says it is
        // genuinely a first game. Both optional: without
        // them the popup flow is exactly as before.
        this.onOpenDailySpin = onOpenDailySpin;
        this.onOpenFirstGame = onOpenFirstGame;
        // Step 247 (A7): practice level picker -> full page
        // (7/8) instead of the ProtoPopups sheet, same
        // optional-intercept pattern as Daily Spin: without
        // it the popup flow is exactly as before.
        this.onOpenPractice = onOpenPractice;
        // Wave 26 prototype home/popups. protoClients is a
        // test seam only; production uses ProtoPopups' real
        // network clients plus the friends/notifications
        // clients already handed to this view.
        this._protoClients = protoClients;
        this._identity = null;
        this._coins = null;
        this._season = null;
        this._streakWords = null;
        this._protoHome = null;
        this.protoPopups = null;
        this._homeLeague = null;
        this._homeRewards = null;
        this._uid = null;
        this._watchMatches = null;
        this._friends = null;
        this._friendsPending = null;
        this._activityPending = null;
        this._activityStop = null;
        this._activityTick = null;
        this.modeLiveEls = new Map();

        // Mode-card fee figures, kept so refreshFeeDisplays()
        // can repaint them when the configured fee arrives
        // (2026-12-14): id -> { prizeEl, subEl }.
        this.modeFeeEls = new Map();

        // Shared in-flight promise. A second refreshBalance()
        // while one is running returns the SAME promise rather
        // than issuing a second request.
        this._pending = null;

        // Bumped by clearAccountState() on logout / session
        // expiry. Every account-scoped refresh captures it and
        // drops its answer if it changed in flight, so the
        // previous player's balance, friends, badge or counts
        // can never land on the next account's lobby (and the
        // de-dupe slots are freed for that account's own read).
        this._accountGeneration = 0;

        this.element = null;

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

        const doc = this.doc;

        ensureStyle(doc);

        const el = (t, c, x) => this._el(t, c, x);

        // ---- CP175: THE EXPLICIT PRIMITIVE, NOT THE LEGACY ----
        //
        // Was "p3d-over p3d-over--show p3d-lobby". The legacy
        // family stays alive for the eight surfaces still on it;
        // the lobby simply no longer uses it, and carries no
        // .p3d-over alias.
        //
        // --show is baked in because this view has no open/closed
        // state: there is no _applyVisibility here, and ViewState
        // hides the lobby with display:none rather than by
        // removing a modifier. So the element is always shown
        // and always carries both scrim classes.
        this.element = el(
            "div", "p3d-scrim p3d-scrim--show p3d-lobby");

        // Held on `this` so a test can reach it directly and
        // match its classes token-exactly, as the three migrated
        // tournament views already allow.
        const card = el("div", "p3d-panel p3d-lobby__card");

        this.card = card;

        card.appendChild(this._buildHeader());
        card.appendChild(this._buildBody());

        this.statusEl = el("div", "p3d-lobby__status", "");

        // Read out when it changes, and a tap puts it away (see
        // _popStatus). Probed: the DOM-free tests' stand-in nodes
        // carry neither method.
        if (typeof this.statusEl.setAttribute === "function") {
            this.statusEl.setAttribute("role", "status");
            this.statusEl.setAttribute("aria-live", "polite");
        }

        if (typeof this.statusEl.addEventListener === "function") {
            this.statusEl.addEventListener("click", () =>
                this._dismissStatus());
        }

        card.appendChild(this.statusEl);
        card.appendChild(this._buildFooter());

        // Wave 26: prototype home over the (hidden) legacy
        // lobby. Built last so chatBarSlot/bannerSlot/drawer
        // already exist to move into it.
        this._buildProtoHome(card);

        this.element.appendChild(card);

    }

    // --------------------------------------------------------
    // Wave 26 prototype home + Part A popups
    // --------------------------------------------------------

    /** Venue rows for the prototype home/popups (real tiers). */
    _protoVenues() {
        return STAKE_TIERS.map((tier) => {
            const words = tier.name.split(" ");
            const short = tier.id === "las-vegas"
                ? "Las Vegas"
                : words[words.length - 1] === "LONDON"
                    ? "London"
                    : words[0].charAt(0) +
                        words[0].slice(1).toLowerCase();
            return {
                id: tier.id,
                name: tier.name,
                short,
                // Step426A (issue 5): room subheading
                // ("Downtown") for the Choose card line
                // "Downtown · Where every legend starts".
                room: tier.id === "london" ? "Downtown"
                    : tier.name.replace(
                        new RegExp(`^${short} `, "i"), "")
                        .toLowerCase()
                        .replace(/\b\w/g,
                            (c) => c.toUpperCase()),
                subtitle: tier.subtitle || "",
                entryUnits: tier.entryFeeUnits,
                entryText: money(tier.entryFeeUnits)
                    .replace(/\s*USDT$/i, ""),
                // Card-width forms (32.8K) so Manhattan's
                // amounts fit the strip card unclipped.
                entryShort: cardAmountText(tier.entryFeeUnits),
                winShort: cardAmountText(modePrizeUnits(
                    tier.entryFeeUnits, 2)),
                winText: money(modePrizeUnits(
                    tier.entryFeeUnits, 2))
                    .replace(/\s*USDT$/i, ""),
                artSvg: (venueArt(tier.environment) || {}).svg || "",
                online: null,
                // Step420A (issue 1): real server activity.
                // The feed omits empty tables, so once an
                // answer has arrived a missing row is an
                // honest 0/0 - never a dash, never guessed.
                // No answer yet (or a failed read) stays
                // null and renders dash.
                activity: this._activity
                    ? Object.fromEntries(
                        [2, 4, 8, 16].map((size) => [size,
                            this._activity.get(
                                `${size}:` +
                                tier.entryFeeUnits) ||
                            { playing: 0, waiting: 0 }]))
                    : null
            };
        });
    }

    _buildProtoHome(card) {
        const doc = this.doc;
        ensureProtoTheme();
        card.className += " p3d-lobby__card--proto";

        const wrap = this._el("div", "px app px-home-wrap");
        this.protoHomeWrap = wrap;

        this.protoPopups = new ProtoPopups({
            document: doc,
            icons: NAV_ICONS,
            getState: () => this._protoState(),
            navigate: (id, payload) => this._goHome(id, payload),
            playVenue: (index, size) =>
                this._protoPlayVenue(index, size),
            setVenue: (index) => {
                this._setActiveVenue(
                    Math.max(0, Math.min(
                        STAKE_TIERS.length - 1, index)));
                this._syncProtoHome();
            },
            setFormat: (size) => {
                const mode = findMode(`${size}x`);
                if (mode) this._applyMode(mode);
            },
            refreshActivity: () => this.refreshActivity(),
            practice: (levelId) =>
                this._onPracticeClicked(levelId),
            practiceQueue: () =>
                this._onPracticeQueueClicked(),
            collectDaily: async () => {
                if (typeof this.onCollectDaily ===
                    "function") {
                    return this.onCollectDaily();
                }
                this._goHome("rewards");
                return { ok: false };
            },
            copyText: (text, message) =>
                this._protoCopyText(text, message),
            logout: () => this.logout(),
            openMenu: () => this.openDrawer(),
            playAgain: () => this.playAgain(),
            watchFriend: (friend) => {
                if (typeof this.onWatchFriend ===
                        "function") {
                    this.onWatchFriend(friend);
                }
            },
            refreshHome: () => this._protoRefreshHome(),
            clients: {
                ...(this.friendsClient
                    ? { friends: this.friendsClient } : {}),
                ...(this.notificationsClient
                    ? { notifications:
                        this.notificationsClient } : {}),
                ...(this.walletClient
                    ? { wallet: this.walletClient } : {}),
                ...(this._protoClients || {})
            }
        });

        this._protoHome = buildProtoHome(doc, {
            icons: NAV_ICONS,
            venues: this._protoVenues(),
            chatBarSlot: this.chatBarSlot,
            actions: {
                open: (id, param) => {
                    if (id === "venues") {
                        this._goHome("venues");
                    } else if (id === "collect" &&
                        typeof this.onOpenDailySpin ===
                            "function") {
                        this.onOpenDailySpin();
                    } else if (id === "practice") {
                        this.openPractice();
                    } else if (id === "play-setup") {
                        // Step446B: PLAY 1v1 = 1v1 flow only,
                        // never a stale knockout size.
                        const mode = findMode("2x");
                        if (mode) this._applyMode(mode);
                        this._syncProtoHome();
                        this.protoPopups.open(id, param);
                    } else {
                        this.protoPopups.open(id, param);
                    }
                },
                navigate: (id) => this._goHome(id),
                // Step446E: logo -> clean Home.
                home: () => this.goHomeClean(),
                copyUid: () =>
                    this.protoPopups.open("copy-uid"),
                format: (size) => {
                    const mode = findMode(`${size}x`);
                    if (mode) this._applyMode(mode);
                    this._syncProtoHome();
                    this.protoPopups.toast(size > 2
                        ? `${size}X selected. Tap it again ` +
                            "to go back to 1v1"
                        : "1v1 selected");
                },
                quickMatch: () => this._protoQuickMatch(),
                watchMatch: (match) => {
                    if (typeof this.onWatchMatch ===
                        "function") {
                        this.onWatchMatch(match);
                    }
                },
                watchFriend: (friend) => {
                    if (typeof this.onWatchFriend ===
                        "function") {
                        this.onWatchFriend(friend);
                    } else {
                        this._goHome("friends");
                    }
                },
                chat: () => this._goHome("chat")
            }
        });
        wrap.appendChild(this._protoHome.element);

        // Install banner overlays the prototype home instead
        // of sitting in the hidden legacy main column.
        if (this.bannerSlot) {
            this.bannerSlot.className += " px-banner";
            wrap.appendChild(this.bannerSlot);
        }

        this.protoPopups.mount(wrap);
        card.appendChild(wrap);

        // The prototype dock is now THE dock (chat slot lives
        // in it); keep the legacy dock reachable for tests.
        this.legacyDockEl = this.dockEl;
        this.dockEl = this._protoHome.refs.dockEl;
        this.homeIconsEl = this.dockEl;

        if (typeof window !== "undefined") {
            watchProtoFit(wrap);
        }
        this._syncProtoHome();
    }

    /** Real state handed to ProtoPopups (no demo figures). */
    _protoState() {
        const identity = this._identity || {};
        const streak = this._streakWords;
        return {
            identity: {
                username: identity.username || null,
                level: identity.level ?? null,
                xp: identity.xp ?? null,
                xpNext: identity.xpNext ?? null,
                uid: this._uid || identity.uid || null
            },
            balanceUnits: this._balanceUnits,
            balanceText: Number.isInteger(this._balanceUnits)
                ? money(this._balanceUnits)
                    .replace(/\s*USDT$/i, "")
                : "—",
            coins: this._coins,
            moneyRails: this.moneyRails,
            demo: Boolean(this.moneyRails &&
                this.moneyRails.demoTopupEnabled === true),
            league: this._homeLeague,
            season: this._season
                ? {
                    ...this._season,
                    fraction: Number.isFinite(
                        this._season.rating)
                        ? seasonProgress(
                            this._season.rating).fraction
                        : null
                }
                : null,
            rewards: this._homeRewards,
            streak: streak && streak.day
                ? [streak.day, streak.note, streak.earned]
                    .filter(Boolean).join(" · ")
                : null,
            venueIndex: this.activeVenueIndex(),
            depositReady: Boolean(this.moneyRails &&
                this.moneyRails.depositsEnabled === true),
            formatSize: this.currentMode().size,
            venues: this._protoVenues(),
            playAgain: this.playAgainSummary()
        };
    }

    /** Repaint the prototype home from real lobby state. */
    _syncProtoHome() {
        if (!this._protoHome) return;
        const state = this._protoState();
        const venue = state.venues[state.venueIndex] ||
            state.venues[0];
        const size = state.formatSize;
        const lg = this._homeLeague;
        const entries = lg && Array.isArray(lg.entries)
            ? lg.entries : [];
        const me = lg && lg.me && typeof lg.me === "object"
            ? lg.me : null;
        const rows = leagueRowsAround(
            entries, me && me.id, 5).map((row) => ({
                ...row,
                me: Boolean(me &&
                    String(row.id) === String(me.id))
            }));
        const collect = rewardCollectState(this._homeRewards);
        // Step 214 Final Home real-data derivations.
        const cheapest = STAKE_TIERS[0];
        const third = entries.find(
            (e) => e && e.position === 3) ||
            entries[2] || null;
        const myPoints = me && Number.isFinite(me.points)
            ? me.points : null;
        const thirdPoints = third &&
            Number.isFinite(third.points)
            ? third.points : null;
        const leagueCaption = (() => {
            if (!me || !Number.isInteger(me.position)) {
                return lg
                    ? "Play a ranked match to enter " +
                        "this week."
                    : "League unavailable right now.";
            }
            if (me.position <= 3) return null;
            if (myPoints === null ||
                thirdPoints === null) return null;
            const gap = Math.max(1,
                thirdPoints - myPoints + 1);
            const prize = lg && lg.reward &&
                typeof lg.reward.name === "string" &&
                lg.reward.name.trim()
                ? ` and the ${lg.reward.name.trim()}`
                : "";
            return `${gap.toLocaleString("en-US")} more ` +
                `points to reach the top 3${prize}`;
        })();
        const titleCase = (name) => String(name || "")
            .toLowerCase().replace(
                /(^|\s)(\S)/g,
                (m, sp, ch) => sp + ch.toUpperCase());
        this._protoHome.update({
            identity: state.identity,
            balanceText: state.balanceText,
            coins: state.coins,
            demo: state.demo,
            moneyLive: this._moneyLive(),
            moneyRails: this.moneyRails,
            depositReady: Boolean(this.moneyRails &&
                this.moneyRails.depositsEnabled === true &&
                typeof this.onDeposit === "function"),
            mailUnread: this._notificationUnread,
            friendsBadge: this._friends &&
                Array.isArray(this._friends.incoming)
                ? this._friends.incoming.length : 0,
            // Step214 (Sir): no venue/entry-win/Quick Match
            // on Home. Hero is entry-from + tables + fee;
            // venue choice happens in play-setup after
            // player count.
            hero: {
                entryFromText: cheapest
                    ? `${money(cheapest.entryFeeUnits)}`
                    : "— USDT",
                tables: STAKE_TIERS.length,
                feeText: platformFeePercentText()
            },
            formatSize: size,
            venueIndex: state.venueIndex,
            league: {
                division: me &&
                    Number.isInteger(me.position)
                    ? `#${me.position} this week`
                    : "Unranked",
                resetText: lg && lg.weekEnd
                    ? `Resets in ${countdownLabel(
                        `${String(lg.weekEnd).slice(0, 10)}` +
                        "T00:00:00Z")
                        .replace(/\s+left$/, "")}`
                    : "Resets in —",
                rows,
                position: me &&
                    Number.isInteger(me.position)
                    ? me.position : null,
                points: myPoints,
                rating: this._season &&
                    Number.isFinite(this._season.rating)
                    ? this._season.rating : null,
                fraction: myPoints !== null &&
                    thirdPoints
                    ? Math.min(1, myPoints / thirdPoints)
                    : me && Number.isInteger(me.position) &&
                        me.position <= 3 ? 1 : 0,
                caption: leagueCaption,
                reward: lg && lg.reward ? lg.reward : null,
                emptyText: lg
                    ? "No league entries yet this week"
                    : "League unavailable right now"
            },
            season: {
                tierLabel: this._season
                    ? seasonTierState(this._season.tier,
                        this._season.rating).tier : "—",
                fraction: state.season
                    ? state.season.fraction : null
            },
            collect: {
                state: collect.state,
                label: collect.state === "claimed"
                    ? "Claimed" : "Collect",
                sub: "Hourly bonus and win box " +
                    "coming soon"
            },
            friends: this._friends ? {
                list: Array.isArray(this._friends.friends)
                    ? this._friends.friends : [],
                incoming: Array.isArray(
                    this._friends.incoming)
                    ? this._friends.incoming.length : 0
            } : null,
            live: (this._watchMatches || []).map((m) => {
                const tier = STAKE_TIERS.find(
                    (t) => t.entryFeeUnits ===
                        m.entryFeeUnits);
                return {
                    ...m,
                    venue: tier ? titleCase(tier.name)
                        : `${money(m.entryFeeUnits)} table`
                };
            }),
            online: this._online,
            eventSub: "—"
        });
    }

    /**
     * Prototype play-setup/venue confirm: same guarded room
     * path as the legacy PLAY button. Returns false (popup
     * stays open) when the lobby is not armed yet.
     */
    _protoPlayVenue(index, size) {
        const tier = STAKE_TIERS[index];
        const room = tier ? this.rooms.get(tier.id) : null;
        if (!room) return false;
        const mode = findMode(`${size || 2}x`);
        if (mode) this._applyMode(mode);
        this._setActiveVenue(index);
        this._syncProtoHome();
        if (!this.playEnabled ||
            room.button.disabled === true &&
            !room.handler) {
            this.setStatus(
                "Play is still loading — try again " +
                "in a moment.");
            return false;
        }
        this._onRoomClicked(room);
        return true;
    }

    /**
     * Step420A (issues 2/3): show Choose-a-table with the
     * shared selection - the preserved layer refreshed in
     * place when returning from All Venues, a fresh layer
     * otherwise. Selection only; nothing starts a match.
     */
    // Step422: public door for popup sheets (challenge-join/player)
    openProtoPopup(id, param) {
        if (!this.protoPopups) return false;
        this.protoPopups.open(id, param); return true;
    }
    openChooseTable(index = this.activeVenueIndex(),
            size = this.currentMode().size) {
        const clamped = Math.max(0, Math.min(
            STAKE_TIERS.length - 1, Math.trunc(index) || 0));
        const mode = findMode(`${size}x`);
        if (mode) this._applyMode(mode);
        this._setActiveVenue(clamped);
        this._syncProtoHome();
        if (!this.protoPopups) return false;
        if (!this.protoPopups.syncPlaySetup(
                clamped, this.currentMode().size)) {
            this.protoPopups.open("play-setup");
            this.protoPopups.syncPlaySetup(
                clamped, this.currentMode().size);
        }
        this.refreshActivity();
        return true;
    }

    /**
     * Wave 27 Quick Match: one tap into a 1v1 at the
     * selected venue (the last table used; London, the
     * cheapest, before any selection). Same guarded room
     * path as PLAY NOW / play-setup confirm - balance,
     * debounce and onPlay matchmaking are _onRoomClicked's,
     * so Quick Match can never queue differently.
     */
    _protoQuickMatch() {
        return this._protoPlayVenue(
            this.activeVenueIndex(), 2);
    }

    _protoCopyText(text, message) {
        const value = String(text || "");
        if (!value || value === "—") {
            this.setStatus("Nothing to copy yet.");
            return;
        }
        try {
            const clip = typeof navigator !== "undefined"
                ? navigator.clipboard : null;
            if (clip && clip.writeText) {
                clip.writeText(value).then(
                    () => this.setStatus(message || "Copied."),
                    () => this.setStatus(value));
            } else {
                this.setStatus(value);
            }
        } catch {
            this.setStatus(value);
        }
    }

    _protoRefreshHome() {
        try { this.refreshBalance(); } catch { /* retry UI */ }
        try { this.refreshNotificationUnread(); }
        catch { /* badge stays */ }
        try { this.refreshFriends(); } catch { /* strip */ }
        this._syncProtoHome();
    }

    _buildHeader() {

        const el = (t, c, x) => this._el(t, c, x);

        const header = el("div", "p3d-lobby__header");

        // Wave 24-B HUD (left): avatar + level, tap = profile.
        // Fed by setIdentity(); the initial is the player's own
        // username letter, never a guessed identity.
        this.navEls = {};
        // Wave 25 top bar (Claude design): brand, profile
        // tag, centre SHOP + DEPOSIT SOON, USDT/coins HUD,
        // mail, settings, drawer. Every control carries its
        // poolhome data-action; handlers are the existing ones.
        const brand = el("button", "p3d-home-brand");
        brand.type = "button";
        brand.setAttribute?.("data-action", "home");
        brand.setAttribute?.("aria-label", "8BallX home");
        const brandText = el("span", null);
        brandText.setAttribute?.("data-brand-logo-text", "");
        brandText.append(
            el("span", "p3d-home-brand__ball", "8"),
            el("span", null, "8BallX"));
        const brandLogo = brandLogoImage(
            this.doc, "p3d-home-brand__logo");
    // Step 328: no-upload logo img shipped src-less (broken
    // <img> in the live DOM, audit Home x1 / Table x1 of 3).
    // A transparent placeholder keeps data-brand-slot swap
    // behaviour: refreshBrandingImages still replaces src
    // and toggles display when an admin logo exists.
    if (brandLogo.getAttribute &&
            !brandLogo.getAttribute("src")) {
        brandLogo.setAttribute?.("src",
            "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7");
    }
        brandLogo.style.maxHeight = "34px";
        brandLogo.style.width = "auto";
        brand.append(brandText, brandLogo);
        brand.addEventListener("click", () =>
            this._poolAction("home"));
        this.brandButton = brand;
        header.appendChild(brand);
        const identity = el("button", "p3d-lobby__identity");
        identity.type = "button";
        identity.setAttribute?.("aria-label", "Your profile");
        identity.setAttribute?.("data-action", "profile");
        this.avatarEl = el("span", "p3d-lobby__avatar", "8");
        const identityText = el("span", "p3d-lobby__identity-text");
        this.identityNameEl = el(
            "span", "p3d-lobby__identity-name", "8BALLX");
        this.identityLevelEl = el(
            "span", "p3d-lobby__identity-level", "PLAYER");
        // XP bar + UID: dash until the server profile lands
        // (setIdentity), never Claude's demo figures.
        const xpRow = el("span", "p3d-home-xp");
        const xpBar = el("span", "p3d-home-xp__bar");
        this.xpFillEl = el("span", "p3d-home-xp__fill");
        xpBar.appendChild(this.xpFillEl);
        this.xpTextEl = el("span", null, "— XP");
        xpRow.append(xpBar, this.xpTextEl);
        this.uidEl = el("span", "p3d-home-uid", "UID —");
        identityText.append(this.identityNameEl,
            this.identityLevelEl, xpRow, this.uidEl);
        identity.append(this.avatarEl, identityText);
        identity.addEventListener("click", () =>
            this._goHome("profile"));
        this.identityButton = identity;
        this.navEls.profile = identity;
        header.appendChild(identity);
        this.uidCopyButton = el("button",
            "p3d-home-uid-copy", "COPY UID");
        this.uidCopyButton.type = "button";
        this.uidCopyButton.setAttribute?.(
            "data-action", "uid.copy");
        this.uidCopyButton.setAttribute?.(
            "aria-label", "Copy your UID");
        this.uidCopyButton.addEventListener("click", () =>
            this._poolAction("uid.copy"));
        header.appendChild(this.uidCopyButton);

        const wallet = el("div", "p3d-lobby__wallet");

        const block = el("div", "p3d-lobby__balance-block");
        this.balanceBlockEl = block;

        const balanceLabel = el(
            "span", "p3d-lobby__label", "USDT");
        // DEMO tag: shown only while the server says the
        // demo-topup rail is on (moneyRails.demoTopupEnabled),
        // so a demo credit can never read as real money.
        this.demoBadgeEl = el("span", "p3d-home-demo", "DEMO");
        balanceLabel.appendChild(this.demoBadgeEl);
        block.appendChild(balanceLabel);
        block.setAttribute?.("data-action", "wallet");

        // Starts loading rather than "0 USDT" - a zero we have
        // not fetched is a lie, and this one is about money -
        // and rather than "unavailable", which is reserved for
        // a read that actually failed.
        this.balanceEl = el(
            "span", "p3d-lobby__value", BALANCE_LOADING
        );

        block.appendChild(this.balanceEl);

        // The chip is the retry: tapping it re-reads the wallet
        // (refreshBalance de-dupes an in-flight read).
        if (typeof block.addEventListener === "function") {
            block.addEventListener("click", () => {
                this.refreshBalance();
            });
        }
        if (typeof block.setAttribute === "function") {
            block.setAttribute("role", "button");
            block.setAttribute("aria-label",
                "Balance. Tap to refresh.");
            block.setAttribute("title", "Tap to refresh balance");
        }

        // ---- CP163: DEPOSIT STOPPED LOOKING LIVE ----
        //
        // It was a normal-weight button that, when pressed, wrote
        // "Deposits are not available yet." into the status line.
        // So the only way to discover that the platform cannot
        // take money was to try to give it some - and on a page
        // whose entire purpose is staking real USDT, a button
        // that looks like it takes deposits and does not is the
        // worst affordance on the screen.
        //
        // It now states its condition before it is pressed, and
        // follows this file's own rule from the header: a handler
        // that early-returns can be defeated by an accidental
        // `disabled = false`, so an unavailable control gets NO
        // listener rather than a guarded one.
        //
        // The wiring is unchanged and nothing new was built. When
        // onDeposit is supplied - a real deposit flow existing -
        // the button arms itself exactly as before.
        //
        // 2026-12-14: onDeposit existing is no longer enough.
        // The flow exists but the rail is OFF server-side (empty
        // allowlist, the owner's decision), and the button still
        // shone bright. It now also needs the server's own word
        // (moneyRails.depositsEnabled) before it arms; until
        // then it is DEPOSIT SOON, disabled, with no listener.
        this.depositButton = el("button", "p3d-btn p3d-btn--disabled",
            "DEPOSIT SOON");
        this.depositButton.type = "button";
        this._syncDepositButton();

        // Coins chip (tap = SHOP): free currency beside USDT,
        // Miniclip-style. Unknown renders as a dash, never 0.
        this.coinsButton = el("button", "p3d-lobby__coins-chip",
            "— Coins +");
        this.coinsButton.type = "button";
        this.coinsButton.setAttribute?.(
            "aria-label", "Coins balance, open shop");
        this.coinsButton.addEventListener("click", () =>
            this._goHome("shop"));
        this.navEls.shop = this.coinsButton; // re-pointed below

        // Centre SHOP tab with DEPOSIT SOON under it while
        // depositsEnabled is false (server word, _syncDepositButton).
        const shopWrap = el("div", "p3d-home-shop");
        this.shopButton = el("button",
            "p3d-home-shop__btn", "SHOP");
        this.shopButton.type = "button";
        this.shopButton.setAttribute?.("data-action", "shop");
        this.shopButton.setAttribute?.("aria-label",
            "Shop. Deposits open soon");
        this.shopButton.addEventListener("click", () =>
            this._poolAction("shop"));
        this.depositButton.setAttribute?.(
            "data-action", "wallet.add");
        shopWrap.append(this.shopButton, this.depositButton);
        this.coinsButton.setAttribute?.(
            "data-action", "wallet");
        this.coinsButton.style.display = "none"; // Step 213 coins hidden
        wallet.append(shopWrap, block, this.coinsButton);
        this.navEls.shop = this.shopButton;

        // Mail (notifications are a badge, not a page), gear
        // (settings) and the drawer button - every old rail
        // destination is behind one of these or an icon below.
        const hudButton = (id, icon, label, onTap) => {
            const button = el("button", "p3d-lobby__hud-btn");
            button.type = "button";
            button.setAttribute?.("aria-label", label);
            const glyph = el("span", "p3d-lobby__nav-icon");
            glyph.setAttribute?.("aria-hidden", "true");
            glyph.innerHTML = NAV_ICONS[icon] || "";
            button.appendChild(glyph);
            button.addEventListener("click", onTap);
            this.navEls[id] = button;
            return button;
        };
        const mail = hudButton("notifications", "mail",
            "Mail and notifications",
            () => this._goHome("notifications"));
        this.notificationBadgeEl = el("span",
            "p3d-lobby__mail-badge p3d-lobby__nav-badge--hidden",
            "");
        this.notificationBadgeEl.setAttribute?.(
            "aria-hidden", "true");
        mail.appendChild(this.notificationBadgeEl);
        const gear = hudButton("settings", "settings",
            "Settings", () => this._goHome("settings"));
        const more = hudButton("more", "more",
            "All options", () => this.openDrawer());
        wallet.append(mail, gear, more);

        header.appendChild(wallet);

        return header;

    }

    /**
     * The server's word on the money rails (main3d, from
     * GET /api/lobby/money-rails). Only a literal true arms
     * DEPOSIT; anything else - off, unknown, malformed - keeps
     * it SOON.
     */
    setMoneyRails(rails) {

        // Step506: keep sandbox - dropping it made home
        // claim deposits are off while the sandbox test
        // deposit rail was open.
        this.moneyRails = normalizeMoneyRails(rails);

        this._syncDepositButton();
        this._syncTagline();
        this._syncProtoHome();

    }

    /** True only when both REAL rails are open (not sandbox). */
    _moneyLive() {
        return railsMoneyLive(this.moneyRails);
    }

    _syncTagline() {
        if (this.taglineEl) {
            this.taglineEl.textContent = this._moneyLive()
                ? "FIXED ENTRY PER VENUE · REAL USDT"
                : sandboxDepositOpen(this.moneyRails)
                    ? "FIXED ENTRY PER VENUE · " +
                        "SANDBOX TEST FUNDS"
                    : "FIXED ENTRY PER VENUE · DEMO BETA";
        }
    }

    /** Arms DEPOSIT only when a flow exists AND the rail is open. */
    _syncDepositButton() {

        if (!this.depositButton) {
            return;
        }

        const ready = typeof this.onDeposit === "function" &&
            Boolean(this.moneyRails) &&
            this.moneyRails.depositsEnabled === true;

        this.depositButton.className = ready
            ? "p3d-btn"
            : "p3d-btn p3d-btn--disabled";
        this.depositButton.textContent = ready
            ? (sandboxDepositOpen(this.moneyRails)
                ? "SANDBOX DEPOSIT" : "DEPOSIT")
            : "DEPOSIT SOON";
        this.depositButton.disabled = !ready;
        if (this.demoBadgeEl) {
            this.demoBadgeEl.className = "p3d-home-demo" +
                (this.moneyRails &&
                    this.moneyRails.demoTopupEnabled === true
                    ? " p3d-home-demo--show" : "");
        }
        if (this.shopButton) {
            this.shopButton.setAttribute?.("aria-label", ready
                ? "Shop and deposit"
                : "Shop. Deposits open soon");
        }
        if (typeof this.depositButton.setAttribute === "function") {
            const depositWords = ready
                ? (sandboxDepositOpen(this.moneyRails)
                    ? "Sandbox test deposit" : "Deposit")
                : "Deposits coming soon";
            this.depositButton.setAttribute("aria-label",
                depositWords);
            this.depositButton.setAttribute("title",
                depositWords);
        }

        if (ready) {
            this.depositButton.removeAttribute?.("aria-disabled");
            if (!this._depositArmed) {
                this._depositArmed = true;
                this.depositButton.addEventListener("click", () => {
                    if (this.moneyRails &&
                        this.moneyRails.depositsEnabled === true &&
                        typeof this.onDeposit === "function") {
                        this.onDeposit();
                    }
                });
            }
        } else {
            this.depositButton.setAttribute?.("aria-disabled", "true");
        }

    }

    _buildBody() {

        const el = (t, c, x) => this._el(t, c, x);

        const body = el("div", "p3d-lobby__body");

        // Wave 25: the Wave-24 icon row is absorbed into the
        // Claude layout - dock tiles (Mail/League/Cues/Clubs),
        // right rail (season/event/promo/timed) and the top
        // bar (Shop) carry every HOME_ICON_ITEMS door, and the
        // drawer (header) still carries every destination.

        // The drawer: every destination the rail had, grouped.
        // PLAY / PLAY SPECIAL are handled here (already home);
        // the rest go through onNavigate by id, as the rail did.
        this.drawer = new NavDrawer({
            icons: NAV_ICONS,
            document: this.doc,
            onNavigate: (id) => this._goHome(id),
            onLogout: () => this.logout()
        });
        if (this.drawer.element && this.element) {
            this.element.appendChild(this.drawer.element);
        }

        // ---- rooms ----
        const main = el("div", "p3d-lobby__main");

        // ============================================================
        // CP314: THE HERO AND THE TWO MODE CARDS
        // ============================================================
        //
        // From the supplied reference mock: centred "8 POOL" /
        // "MULTIPLAYER CRYPTO" branding above large mode cards.
        //
        // ---- WHY TWO CARDS AND NOT FOUR ----
        //
        // The mock shows 1vs1 / 1vs3 / 1vs7 / 1vs15 with 2x/4x/8x/16x
        // prize pools. Three of those do not exist:
        // StakeConfig.PLAYERS_PER_MATCH is 2, and the only match
        // modes the server knows are 1V1 (MatchmakingService.js:115,
        // 218, 322) and TOURNAMENT (MatchService.js:68). Rendering
        // the other three would be advertising matchmaking that
        // cannot run, so only the two real ones are here.
        //
        // PLATFORM_FEE_BPS is 1000 (10%), so the honest 1v1 figure is
        // a 2x pot paying 1.8x to the winner. The figure shown is derived from
        // winnerPrizeUnits() on each card below, never hard-coded.
        //
        // ---- THESE ARE NAVIGATION, NOT A STATE MACHINE ----
        //
        // 1 VS 1 owns no state. It scrolls to the room grid that is
        // already mounted and marks it as the focused section. The
        // sixteen .p3d-room cards remain the actual matchmaking
        // controls, mounted and actionable from first paint, which
        // is what the 18 e2e specs that click .p3d-room__play
        // immediately after sign-in depend on.
        //
        // TOURNAMENT forwards to the EXISTING onNavigate("tournament")
        // handler - the same one the nav entry uses. No tournament
        // behaviour is added here.
        // LIVE NOW and FRIENDS (2026-12-07). On a phone they take
        // the top of the free space; the match step stays down by
        // the thumb (see .p3d-lobby__social in the stylesheet).
        // A slot for a card main3d hands in (the install-as-app card,
        // 2026-12-07), above everything else in the lobby.
        this.bannerSlot = el("div", "p3d-lobby__banner");
        main.appendChild(this.bannerSlot);

        // Season-pass tile (right rail, tap = SEASONS). Dash
        // until the server reports tier/rating - a guessed bar
        // would be decoration that looks like information.
        this.seasonButton = el("button", "p3d-lobby__season");
        this.seasonButton.type = "button";
        this.seasonButton.setAttribute?.(
            "aria-label", "Season pass progress, open seasons");
        const seasonRow = el("div", "p3d-lobby__season-row");
        this.seasonLabelEl = el("span", null, "SEASON PASS");
        this.seasonMetaEl = el("span", null, "");
        seasonRow.append(this.seasonLabelEl, this.seasonMetaEl);
        const seasonTrack = el("div", "p3d-lobby__season-track");
        this.seasonFillEl = el("div", "p3d-lobby__season-fill");
        if (this.seasonFillEl.style) {
            this.seasonFillEl.style.width = "0%";
        }
        seasonTrack.appendChild(this.seasonFillEl);
        this.seasonButton.append(seasonRow, seasonTrack);
        this.seasonButton.addEventListener("click", () =>
            this._goHome("seasons"));
        this.navEls.seasons = this.seasonButton;
        this.seasonButton.setAttribute?.("data-action", "pass");
        this.seasonMetaEl.textContent = "— rating";

        // 2026-12-08: the friends card used to sit here, above the
        // match modes - an empty box in the best spot on the screen
        // for anyone without friends yet. What the player came for
        // goes first; the card is added after practice, below.

        const hero = el("div", "p3d-lobby__hero");

        hero.appendChild(el("div", "p3d-lobby__logo", "CHOOSE A MATCH"));

        // Step424B: "REAL USDT" only when both rails are open;
        // demo-beta wording while money is OFF (_syncTagline).
        this.taglineEl = el("div", "p3d-lobby__tagline",
            "FIXED ENTRY PER VENUE · DEMO BETA");
        hero.appendChild(this.taglineEl);

        // THE STREAK (2026-12-08): "DAY 3 · 4 more days in a row for
        // the Seven Day cue". Empty - and hidden - until the server
        // has counted today (see setStreak). Words only.
        this.streakEl = el("div", "p3d-lobby__streak", "");
        this.streakEl.setAttribute?.("role", "status");
        hero.appendChild(this.streakEl);

        main.appendChild(hero);
        this.heroEl = hero;

        // ---- STEP 1: FOUR MODES ----
        //
        // 2X is a one-on-one match; 4X / 8X / 16X are knockouts of
        // that many players, winner takes all. Choosing one opens
        // step 2, the venues. Nothing here starts a match.
        const modes = el("div", "p3d-lobby__modes");

        for (const mode of LOBBY_MODES) {

            const card = el(
                "button", `p3d-lobby__mode p3d-lobby__mode--${mode.id}` +
                (mode.id === "2x" ? " p3d-lobby__mode--big" : ""));
            card.type = "button";

            // 2026-12-08, the cards redesigned: a drawing of the mode,
            // the prize first, a colour per mode (arenaTheme.js). The
            // figures are the same ones, from the same function.
            const art = el("span", "p3d-lobby__mode-art");
            art.setAttribute?.("aria-hidden", "true");
            // numbers in, shapes out: see modeArt.js
            art.innerHTML = modeArtSvg(mode.size);
            card.appendChild(art);

            const info = el("span", "p3d-lobby__mode-info");
            const modePrize = el("span", "p3d-lobby__mode-prize",
                `WIN ${modeWinnerMultiple(mode.size)}`);
            info.appendChild(modePrize);
            info.appendChild(
                el("span", "p3d-lobby__mode-name",
                    mode.id === "2x" ? "PLAY 1v1" : mode.title));
            const modeSub = el("span", "p3d-lobby__mode-sub",
                // Plain words (2026-12-08): "Pot 2× · winner 1.8×"
                // needed working out. The figure is the same one,
                // from the same function.
                // One short line for every mode: the title already
                // says how many players, and the venue step says
                // which are knockouts.
                //
                // The fee is said on the card (2026-12-08): 1.8x is
                // what is left of a 2x pot, and a player should not
                // have to work out where the rest went.
                `of your entry · after ${platformFeePercentText()} fee`);
            info.appendChild(modeSub);
            this.modeFeeEls.set(mode.id,
                { prizeEl: modePrize, subEl: modeSub });

            // Who is in this mode right now, from the server's
            // counts. Empty - and hidden - until they arrive.
            const live = el("span", "p3d-lobby__mode-live", "");
            info.appendChild(live);
            this.modeLiveEls.set(mode.id, live);

            card.appendChild(info);
            card.appendChild(
                el("span", "p3d-lobby__mode-count", mode.label));

            card.setAttribute?.(
                "aria-label", `${mode.label}, ${mode.title}: choose a venue`);
            card.setAttribute?.("data-action",
                mode.id === "2x" ? "play.1v1" : "play.special");
            card.addEventListener("click", () => this.selectMode(mode.id));

            this.modeButtons.set(mode.id, card);
            modes.appendChild(card);

        }

        this.modeOneVsOneButton = this.modeButtons.get("2x");
        this.modesEl = modes;
        main.appendChild(modes);
        main.appendChild(this._buildVenueStrip());

        // PLAY SPECIAL: tournament + challenges merged here
        // (Sir's direction), plus friends-as-a-mode and
        // practice/coach. One tap opens the panel; entries
        // navigate by id like everything else.
        this.specialButton = el("button",
            "p3d-lobby__special-btn", "PLAY SPECIAL");
        this.specialButton.type = "button";
        this.specialButton.setAttribute?.(
            "aria-label", "Play special: knockouts, challenges, friends, practice");
        this.specialButton.setAttribute?.(
            "data-action", "play.special");
        this.specialButton.addEventListener("click", () =>
            this.togglePlaySpecial());
        this.navEls.special = this.specialButton;
        main.appendChild(this.specialButton);

        this.specialEl = el("div", "p3d-lobby__special");
        this.specialItems = {};
        for (const item of PLAY_SPECIAL_ITEMS) {
            const button = el("button", "p3d-lobby__special-item");
            button.type = "button";
            button.append(
                el("div", "p3d-lobby__special-title", item.label),
                el("div", "p3d-lobby__special-sub", item.sub));
            button.addEventListener("click", () =>
                this._goHome(item.id));
            this.specialItems[item.id] = button;
            this.specialEl.appendChild(button);
        }
        main.appendChild(this.specialEl);

        // The two house rules a new player meets in their first
        // game (2026-12-08): every shot names its pocket, and every
        // shot has 30 seconds. Said here so neither is a surprise
        // at the table. Words only.
        const rules = el("div", "p3d-lobby__rules");
        rules.appendChild(el("span", "p3d-lobby__rules-tag", "RULES"));
        rules.appendChild(el("span", "p3d-lobby__rules-text",
            "Once groups are set, call your pocket · wrong pocket is a foul · 30 seconds a shot"));

        // How matches are judged and paid, one tap away (2026-12-08).
        const fair = el("button", "p3d-lobby__fair", "FAIR PLAY ›");
        fair.type = "button";
        fair.setAttribute?.("aria-label", "Fair play: how matches are judged and paid");
        fair.addEventListener("click", () => {
            if (typeof this.onFairPlay === "function") {
                this.onFairPlay();
            }
        });
        rules.appendChild(fair);
        this.fairPlayButton = fair;
        main.appendChild(rules);

        // ---- PLAY AGAIN: the last table, one tap ----
        //
        // After a game the player usually wants the same table
        // again. This row names it (mode and venue) and plays it
        // through the venue's OWN guarded path: playAgain() hands
        // the room to _onRoomClicked, so a short balance still goes
        // to Deposit, a double tap still sends one join, and the
        // row can no more name an amount than a venue card can.
        // Hidden until this player has pressed PLAY once, and on
        // the venue step, where that venue's PLAY is on screen.
        const again = el("div", "p3d-lobby__again");
        again.style.display = "none";

        const againInfo = el("div", "p3d-lobby__again-info");
        againInfo.appendChild(
            el("span", "p3d-lobby__again-label", "PLAY AGAIN"));
        this.playAgainTableEl = el("span", "p3d-lobby__again-table", "");
        this.playAgainPrizeEl = el("span", "p3d-lobby__again-prize", "");
        againInfo.append(this.playAgainTableEl, this.playAgainPrizeEl);

        // Starts disabled with nothing bound, like every room.
        this.playAgainButton = el(
            "button", "p3d-btn p3d-lobby__again-play p3d-btn--disabled", "");
        this.playAgainButton.type = "button";
        this.playAgainButton.disabled = true;

        again.append(againInfo, this.playAgainButton);
        this.playAgainEl = again;
        main.appendChild(again);

        // ---- PRACTICE: free, against the computer (2026-12-07) ----
        //
        // One button per level. Each asks main3d for a practice game
        // and nothing else: no stake, no search, no balance check,
        // because none of those apply. The opponent is named
        // COMPUTER on the table for the whole game.
        const practice = el("div", "p3d-lobby__practice");

        const practiceInfo = el("div", "p3d-lobby__practice-info");
        practiceInfo.appendChild(
            el("span", "p3d-lobby__practice-label", "PRACTICE"));
        practiceInfo.appendChild(
            el("span", "p3d-lobby__practice-title", "Practice vs the computer"));
        practiceInfo.appendChild(
            el("span", "p3d-lobby__practice-sub", "Free · no USDT · not ranked"));

        const levels = el("div", "p3d-lobby__practice-levels");
        levels.setAttribute?.("role", "group");
        levels.setAttribute?.("aria-label", "Practice vs the computer");

        for (const level of PRACTICE_LEVELS) {

            const button = el(
                "button", "p3d-btn p3d-lobby__practice-level", level.label);
            button.type = "button";
            button.setAttribute?.(
                "aria-label", `Practice vs the computer, ${level.label}`);
            button.addEventListener("click", () => this._onPracticeClicked(level.id));

            this.practiceButtons.set(level.id, button);
            levels.appendChild(button);

        }

        practice.append(practiceInfo, levels);

        // ---- PRACTICE QUEUE: free, online ----
        // Co-founder decision 9 (13 Dec 2026): NO AI disclosure
        // at all. The queue is presented as ordinary practice
        // play; only "Practice mode" may show on the pot.
        const queue = el("div", "p3d-lobby__practice-queue-row");

        const queueButton = el(
            "button",
            "p3d-btn p3d-lobby__practice-queue p3d-btn--disabled",
            "PLAY PRACTICE ONLINE");
        queueButton.type = "button";
        queueButton.disabled = true;
        queueButton.setAttribute?.(
            "aria-label", "Play a free practice match online");
        queueButton.addEventListener("click", () =>
            this._onPracticeQueueClicked());
        this.practiceQueueButton = queueButton;

        queue.append(queueButton);
        this.practiceQueueEl = queue;
        practice.append(queue);

        this.practiceEl = practice;
        main.appendChild(practice);

        main.appendChild(this._buildSocial());

        // ----------------------------------------------------
        // CHAT-BAR MOUNT POINT (Wave 24-B, for Agent A)
        // ----------------------------------------------------
        // The lobby chat bar/drawer is Agent A's parallel
        // workstream; this slot is where it mounts. Contract:
        // Agent A appends its chat-bar element to
        // lobbyView.chatBarSlot (or replaces its children);
        // the slot is a plain div at the foot of home, full
        // width, with data-chatbar-mount="lobby". Until then
        // it stays empty and GLOBAL CHAT remains reachable
        // from the drawer, so nothing is lost in between.
        // Do NOT implement chat here.
        this.chatBarSlot = el("div", "p3d-lobby__chatbar-slot");
        this.chatBarSlot.setAttribute?.(
            "data-chatbar-mount", "lobby");
        // Wave 25: the slot lives in the bottom dock (below),
        // ChatDrawer mounts its bar+drawer into it as before.

        // ---- STEP 2: VENUES, after a mode is chosen ----
        const venue = el("div", "p3d-lobby__venue");
        venue.style.display = "none";

        const venueHead = el("div", "p3d-lobby__venue-head");
        this.backButton = el("button", "p3d-lobby__back", "‹ MODES");
        this.backButton.type = "button";
        this.backButton.setAttribute?.("aria-label", "Back to modes");
        this.backButton.addEventListener("click", () => this.showModes());

        const venueTitles = el("div", "p3d-lobby__venue-titles");
        venueTitles.appendChild(
            el("div", "p3d-lobby__heading", "SELECT VENUE"));
        this.modeSummaryEl = el("div", "p3d-lobby__venue-mode", "");
        venueTitles.appendChild(this.modeSummaryEl);
        venueHead.append(this.backButton, venueTitles);
        venue.appendChild(venueHead);

        // ---- THE VENUE CAROUSEL ----
        //
        // One venue at a time, centred, with its neighbours peeking
        // in at the sides: swipe, the arrows or the arrow keys
        // change venue. It is a native horizontal scroller with
        // scroll-snap, so momentum, edges and trackpads behave the
        // way the platform does. Every card stays mounted and keeps
        // its own PLAY button, so .p3d-room__play is a real control
        // on every card (the e2e specs click it directly) and PLAY
        // on a peeking card plays that venue.
        const carousel = el("div", "p3d-lobby__carousel");

        this.prevButton = el(
            "button", "p3d-lobby__arrow p3d-lobby__arrow--prev", "‹");
        this.prevButton.type = "button";
        this.prevButton.setAttribute?.("aria-label", "Previous venue");
        this.prevButton.addEventListener("click", () => this.stepVenue(-1));

        this.nextButton = el(
            "button", "p3d-lobby__arrow p3d-lobby__arrow--next", "›");
        this.nextButton.type = "button";
        this.nextButton.setAttribute?.("aria-label", "Next venue");
        this.nextButton.addEventListener("click", () => this.stepVenue(1));

        const grid = el("div", "p3d-lobby__grid p3d-lobby__track");
        grid.setAttribute?.("role", "group");
        grid.setAttribute?.("aria-roledescription", "carousel");
        grid.setAttribute?.("aria-label", "Venues");
        grid.tabIndex = 0;

        const dots = el("div", "p3d-lobby__dots");

        STAKE_TIERS.forEach((tier, index) => {

            const card = this._buildRoom(tier);
            const position = `${index + 1} of ${STAKE_TIERS.length}`;

            card.setAttribute?.("aria-roledescription", "slide");
            card.setAttribute?.("aria-label", `${tier.name}, ${position}`);

            // A tap on a peeking neighbour brings it to the centre.
            // A tap on its PLAY button is left to the button.
            card.addEventListener("click", (event) => {
                const target = event && event.target;
                if (target && typeof target.closest === "function" &&
                    target.closest(".p3d-room__play")) {
                    return;
                }
                this.showVenue(index);
            });

            grid.appendChild(card);

            const dot = el("button", "p3d-lobby__dot", "");
            dot.type = "button";
            dot.setAttribute?.("aria-label", `${tier.name}, venue ${position}`);
            // 2026-12-08: the dots became a stake ladder - each one
            // shows its venue's entry, so a player can jump straight
            // to the stake they want. The figure is the tier's own;
            // it is drawn from this attribute by the stylesheet.
            dot.setAttribute?.("data-fee",
                money(tier.entryFeeUnits).replace(/\s*USDT$/i, ""));
            dot.addEventListener("click", () => this.showVenue(index));
            this.venueDots.push(dot);
            dots.appendChild(dot);

        });

        grid.addEventListener("scroll", () => this._onTrackScroll());

        grid.addEventListener("keydown", (event) => {
            const key = event && event.key;
            if (key === "ArrowRight" || key === "ArrowLeft") {
                event.preventDefault?.();
                this.stepVenue(key === "ArrowRight" ? 1 : -1);
            }
        });

        carousel.append(this.prevButton, grid, this.nextButton);

        this.gridEl = grid;
        this.dotsEl = dots;
        venue.appendChild(carousel);
        venue.appendChild(dots);
        venue.appendChild(
            el("div", "p3d-lobby__swipe-hint", "Swipe to change venue"));
        this.venueEl = venue;
        main.appendChild(venue);
        this.mainEl = main;

        body.append(this._buildLeaguePanel(), main,
            this._buildRightRail(), this._buildDock());

        return body;

    }

    // --------------------------------------------------------
    // Wave 25 home panels (Claude design, real data only)
    // --------------------------------------------------------

    _iconSpan(icon) {
        const item = { id: icon };
        const glyph = this._el("span", "p3d-lobby__nav-icon");
        glyph.setAttribute?.("aria-hidden", "true");
        glyph.innerHTML = NAV_ICONS[item.id] || "";
        return glyph;
    }

    /** Centre venue strip: all 16 real tiers (StakeConfig). */
    _buildVenueStrip() {
        const el = (t, c, x) => this._el(t, c, x);
        const wrap = el("div", "p3d-home-venues");
        const head = el("div", "p3d-home-venues__head");
        head.append(
            el("span", "p3d-home-panel__kicker",
                `VENUES · ${STAKE_TIERS.length} TABLES`),
            el("span", "p3d-home-panel__kicker",
                `WIN AFTER ${platformFeePercentText()} FEE`));
        const track = el("div", "p3d-home-venues__track");
        track.setAttribute?.("aria-label",
            "Venues for 1v1, entry in USDT");
        this.venueStripButtons = [];
        STAKE_TIERS.forEach((tier, index) => {
            const card = el("button", "p3d-home-venue");
            card.type = "button";
            card.setAttribute?.("data-action", "venue.select");
            card.setAttribute?.("data-venue", tier.id);
            card.setAttribute?.("aria-label",
                `${tier.name}: entry ${money(tier.entryFeeUnits)}, ` +
                `winner gets ${money(winnerPrizeUnits(tier))}. ` +
                "Choose this venue");
            const entry = el("span", "p3d-home-venue__row", "Entry");
            entry.appendChild(el("b", null,
                money(tier.entryFeeUnits)));
            const prize = el("span", "p3d-home-venue__row", "Win");
            prize.appendChild(el("b", null,
                money(winnerPrizeUnits(tier))));
            card.append(el("span", "p3d-home-venue__name",
                    tier.name),
                entry, prize,
                el("span", "p3d-home-venue__rules",
                    tier.subtitle || "Call pocket"));
            // A strip tap only chooses: it opens the venue
            // step centred on this tier, where the guarded
            // PLAY button lives. It cannot start a match.
            card.addEventListener("click", () =>
                this._poolAction("venue.select",
                    { venueId: tier.id, venueIndex: index }));
            this.venueStripButtons.push(card);
            track.appendChild(card);
        });
        wrap.append(head, track);
        this.venueStripEl = wrap;
        return wrap;
    }

    /** Left weekly-league panel; dash/empty until fed. */
    _buildLeaguePanel() {
        const el = (t, c, x) => this._el(t, c, x);
        const panel = el("section",
            "p3d-home-panel p3d-home-league");
        panel.setAttribute?.("aria-label", "Weekly league");
        const head = el("button", "p3d-home-league__head");
        head.type = "button";
        head.setAttribute?.("data-action", "leaderboards");
        head.setAttribute?.("aria-label",
            "Weekly league, open full leaderboard");
        head.append(
            el("span", "p3d-home-panel__kicker", "WEEKLY LEAGUE"),
            el("span", "p3d-home-league__div", "—"));
        this.leagueDivisionEl = head.children[1];
        this.leagueTimeEl = el("div", null, "— left");
        const stats = el("div", "p3d-home-league__stats");
        const prizeBox = el("div", null, "Reward");
        this.leaguePrizeEl = el("b", null, "—");
        prizeBox.appendChild(this.leaguePrizeEl);
        const pointsBox = el("div", null, "Your points");
        this.leaguePointsEl = el("b", null, "—");
        pointsBox.appendChild(this.leaguePointsEl);
        stats.append(prizeBox, pointsBox);
        this.leagueRowsEl = el("ol", "p3d-home-league__rows");
        this.leagueRowsEl.appendChild(el("li",
            "p3d-home-league__empty",
            "League loading — play a ranked match to enter " +
            "this week's league."));
        const more = el("button", "p3d-home-league__more",
            "FULL LEADERBOARD ›");
        more.type = "button";
        more.setAttribute?.("data-action", "leaderboards");
        more.addEventListener("click", () =>
            this._poolAction("leaderboards"));
        head.addEventListener("click", () =>
            this._poolAction("leaderboards"));
        panel.append(head, this.leagueTimeEl, stats,
            this.leagueRowsEl, more);
        this.leaguePanelEl = panel;
        this.navEls.leaderboard = more;
        return panel;
    }

    /** Right rail: season pass, event, promos, timed tiles. */
    _buildRightRail() {
        const el = (t, c, x) => this._el(t, c, x);
        const rail = el("aside", "p3d-home-right");
        rail.setAttribute?.("aria-label",
            "Season, events and challenges");
        rail.appendChild(this.seasonButton);
        const tile = (item, extra = "") => {
            const button = el("button",
                `p3d-home-tile ${extra}`.trim());
            button.type = "button";
            button.setAttribute?.("data-action", item.action);
            button.setAttribute?.("aria-label",
                `${item.title}: ${item.sub}`);
            const text = el("span", null);
            text.append(
                el("span", "p3d-home-tile__title", item.title),
                el("span", "p3d-home-tile__sub", item.sub));
            const glyph = this._iconSpan(item.icon);
            glyph.className = "p3d-home-tile__icon";
            button.append(glyph, text);
            button.addEventListener("click", () =>
                this._poolAction(item.action));
            this.navEls[item.id] = this.navEls[item.id] || button;
            return button;
        };
        this.eventTile = tile({
            action: "tournaments", id: "tournament",
            icon: "tournament", title: "EVENT · KNOCKOUTS",
            sub: "Knockout brackets and events"
        }, "p3d-home-event");
        rail.appendChild(this.eventTile);
        for (const item of PROMO_TILES) {
            rail.appendChild(tile(item, "p3d-home-promo"));
        }
        this.timedTiles = {};
        for (const item of TIMED_TILES) {
            const button = tile(item, "p3d-home-timed");
            this.timedTiles[item.id] = button;
            rail.appendChild(button);
        }
        this.rightRailEl = rail;
        return rail;
    }

    /**
     * Bottom dock: chat bar (ChatDrawer slot), Friends,
     * COLLECT wheel, Mail/League/Cues/Clubs, Invite.
     */
    _buildDock() {
        const el = (t, c, x) => this._el(t, c, x);
        const dock = el("footer", "p3d-home-dock");
        dock.setAttribute?.("aria-label", "Lobby dock");
        dock.appendChild(this.chatBarSlot);

        const dockBtn = (action, id, icon, label) => {
            const button = el("button", "p3d-home-dock__btn");
            button.type = "button";
            button.setAttribute?.("data-action", action);
            button.setAttribute?.("aria-label", label);
            button.append(this._iconSpan(icon),
                el("span", null, label));
            button.addEventListener("click", () =>
                this._poolAction(action));
            if (id) this.navEls[id] = button;
            dock.appendChild(button);
            return button;
        };

        this.dockFriendsButton = dockBtn(
            "friends", "friends", "friends", "FRIENDS");
        this.dockFriendsBadgeEl = el("span",
            "p3d-home-dock__badge p3d-home-dock__badge--hidden",
            "");
        this.dockFriendsButton.appendChild(
            this.dockFriendsBadgeEl);

        // COLLECT wheel: real daily-reward state; a ready
        // wheel claims through main3d's RewardsClient path,
        // anything else opens the rewards section.
        const collect = el("button",
            "p3d-home-dock__btn p3d-home-collect");
        collect.type = "button";
        collect.setAttribute?.("data-action",
            "rewards.collect");
        collect.setAttribute?.("aria-label",
            "Free rewards, daily collect");
        this.collectLabelEl = el("span", null, "—");
        this.collectSubEl = el("span",
            "p3d-home-collect__sub", "FREE REWARDS");
        collect.append(this._iconSpan("rewards"),
            this.collectLabelEl, this.collectSubEl);
        collect.addEventListener("click", () =>
            this._poolAction("rewards.collect"));
        this.collectButton = collect;
        this.navEls.rewards = collect;
        dock.appendChild(collect);

        for (const item of DOCK_TILES) {
            const button = dockBtn(item.action, item.id,
                item.icon, item.label);
            if (item.id === "notifications") {
                this.dockMailBadgeEl = el("span",
                    "p3d-home-dock__badge " +
                    "p3d-home-dock__badge--hidden", "");
                button.appendChild(this.dockMailBadgeEl);
            }
        }

        const invite = dockBtn("invite", "affiliate",
            "affiliate", "INVITE");
        invite.className += " p3d-home-invite";
        invite.appendChild(el("span",
            "p3d-home-collect__sub", "and earn"));

        this.dockEl = dock;
        this.homeIconsEl = dock;
        return dock;
    }

    /**
     * One door for Claude poolhome:action controls. Emits
     * the design file's document event (cancelable), then
     * maps to the existing navigation/guarded paths.
     */
    _poolAction(action, detail = {}) {
        try {
            const doc = this.doc;
            if (doc && typeof doc.dispatchEvent === "function" &&
                typeof CustomEvent === "function") {
                const ev = new CustomEvent("poolhome:action", {
                    detail: { action, ...detail },
                    cancelable: true
                });
                if (!doc.dispatchEvent(ev)) return true;
            }
        } catch { /* the event is a hook, never a gate */ }
        const route = resolvePoolHomeAction(action);
        if (!route) return false;
        if (route.kind === "nav") {
            this._goHome(route.id);
            return true;
        }
        if (action === "home" || action === "play.1v1") {
            if (action === "play.1v1") {
                this.selectMode("2x");
            } else {
                // Step446E: legacy brand logo -> clean Home.
                this.goHomeClean();
            }
            return true;
        }
        if (action === "venue.select") {
            this.selectMode("2x");
            if (Number.isInteger(detail.venueIndex)) {
                this.showVenue(detail.venueIndex);
            }
            return true;
        }
        if (action === "uid.copy") {
            const uid = this._uid;
            if (!uid) {
                this.setStatus("UID is still loading.");
                return true;
            }
            try {
                const clip = typeof navigator !== "undefined"
                    ? navigator.clipboard : null;
                if (clip && clip.writeText) {
                    clip.writeText(String(uid)).then(
                        () => this.setStatus("UID copied."),
                        () => this.setStatus(`Your UID is ${uid}`));
                } else {
                    this.setStatus(`Your UID is ${uid}`);
                }
            } catch {
                this.setStatus(`Your UID is ${uid}`);
            }
            return true;
        }
        if (action === "wallet.add") {
            // Deposits SOON while the rail is off: the shop
            // says so in words; nothing here can take money.
            if (this.moneyRails &&
                this.moneyRails.depositsEnabled === true &&
                typeof this.onDeposit === "function") {
                this.onDeposit();
            } else {
                this._goHome("shop");
            }
            return true;
        }
        if (action === "rewards.collect") {
            const state = rewardCollectState(this._homeRewards);
            if (state.state === "ready" &&
                typeof this.onCollectDaily === "function") {
                Promise.resolve(this.onCollectDaily())
                    .catch(() => this._goHome("rewards"));
            } else {
                this._goHome("rewards");
            }
            return true;
        }
        if (action === "more") {
            this.openDrawer();
            return true;
        }
        this._goHome(route.id);
        return true;
    }

    /**
     * PoolHome.update analogue: feed real server data.
     * { profile, wallet:{coins}, league, rewards, season }
     * Null/absent fields keep their dash/empty state.
     */
    updateHome(patch = {}) {
        if (!patch || typeof patch !== "object") return;
        if (patch.profile) this.setIdentity(patch.profile);
        if (patch.wallet &&
            Number.isSafeInteger(patch.wallet.coins)) {
            this.setCoins(patch.wallet.coins);
        }
        if ("league" in patch) this.setLeague(patch.league);
        if ("rewards" in patch) {
            this.setRewardsState(patch.rewards);
        }
        if ("season" in patch) {
            this.setSeasonProgress(patch.season);
        }
    }

    /** Weekly league (LeagueClient.getLeague shape) or null. */
    setLeague(league) {
        this._homeLeague =
            league && typeof league === "object" ? league : null;
        this._syncProtoHome();
        if (!this.leagueRowsEl) return;
        const el = (t, c, x) => this._el(t, c, x);
        const lg = this._homeLeague;
        const entries = lg && Array.isArray(lg.entries)
            ? lg.entries : [];
        const me = lg && lg.me && typeof lg.me === "object"
            ? lg.me : null;
        if (this.leagueDivisionEl) {
            this.leagueDivisionEl.textContent = me &&
                Number.isInteger(me.position)
                ? `#${me.position} THIS WEEK` : "UNRANKED";
        }
        if (this.leagueTimeEl) {
            this.leagueTimeEl.textContent = lg && lg.weekEnd
                ? countdownLabel(
                    `${String(lg.weekEnd).slice(0, 10)}T00:00:00Z`)
                : "— left";
        }
        if (this.leaguePrizeEl) {
            const reward = lg && lg.reward;
            this.leaguePrizeEl.textContent = reward &&
                typeof reward.name === "string" && reward.name
                ? reward.name : "—";
        }
        if (this.leaguePointsEl) {
            this.leaguePointsEl.textContent = me &&
                Number.isFinite(me.points)
                ? String(me.points) : "—";
        }
        const rows = leagueRowsAround(
            entries, me && me.id, 7);
        if (typeof this.leagueRowsEl.replaceChildren ===
            "function") {
            this.leagueRowsEl.replaceChildren();
        } else {
            this.leagueRowsEl.children = [];
        }
        if (!rows.length) {
            this.leagueRowsEl.appendChild(el("li",
                "p3d-home-league__empty",
                lg ? "No league entries yet this week — " +
                    "play a ranked match to enter."
                    : "League unavailable right now — " +
                    "open the full leaderboard to retry."));
            return;
        }
        for (const row of rows) {
            const mine = me && String(row.id) === String(me.id);
            const li = el("li", "p3d-home-league__row" +
                (mine ? " p3d-home-league__row--me" : ""));
            li.append(
                el("span", "p3d-home-league__rank",
                    dash(row.position)),
                el("span", "p3d-home-league__name",
                    `${dash(row.username)}${mine ? " (you)" : ""}`),
                el("span", null, dash(row.points)));
            this.leagueRowsEl.appendChild(li);
        }
    }

    /** Daily-reward state (RewardsClient.me shape) or null. */
    setRewardsState(me) {
        this._homeRewards =
            me && typeof me === "object" ? me : null;
        const state = rewardCollectState(this._homeRewards);
        if (this.collectLabelEl) {
            this.collectLabelEl.textContent = state.label;
        }
        if (this.collectSubEl) {
            this.collectSubEl.textContent = state.sub;
        }
        if (this.collectButton) {
            this.collectButton.setAttribute?.("aria-label",
                state.state === "ready"
                    ? "Collect your daily reward"
                    : "Free rewards, daily collect");
        }
        if (this._homeRewards &&
            Number.isSafeInteger(this._homeRewards.coins)) {
            this.setCoins(this._homeRewards.coins);
        }
        this._syncProtoHome();
    }

    /**
     * One room card.
     *
     * The DEFAULT tier's amount element and button are also
     * exposed as this.stakeEl and this.playButton. They are the
     * same nodes, not copies - the lobby has one Play surface per
     * room and the default room is the canonical one.
     */
    _buildRoom(tier) {

        const el = (t, c, x) => this._el(t, c, x);

        const card = el("div", `p3d-room p3d-room--${tier.id}`);

        // ---- CP314: THE VENUE PREVIEW ----
        //
        // A PURE CSS table - felt, rail, two pocket marks - tinted
        // for the tier's own `environment` id, which is the same
        // value TableEnvironmentConfig.environmentForEntryFee()
        // uses to pick the in-game venue, so the cloth a player
        // sees here is the cloth they get at the table.
        //
        // ---- 2026-12-07: AND THE CITY BEHIND IT ----
        //
        // Behind the table, the venue's city (venueArt.js). The
        // markup is our own inline SVG - presentation attributes
        // only, no script, no handler, no external reference, every
        // id prefixed with the venue - so assigning it is inert.
        // A venue without art still gets its table.
        const preview = el(
            "div",
            "p3d-room__preview " +
            `p3d-room__preview--${tier.environment}`
        );

        const art = venueArt(tier.environment);

        if (art) {
            const scene = el("span", "p3d-room__art", "");
            scene.innerHTML = art.svg;
            preview.appendChild(scene);
        }

        preview.appendChild(el("span", "p3d-room__felt", ""));

        // Decorative only; the card's real text is read from the
        // elements below.
        preview.setAttribute?.("aria-hidden", "true");

        card.appendChild(preview);

        card.appendChild(el("div", "p3d-room__name", tier.name));

        const fee = el(
            "div", "p3d-room__fee", money(tier.entryFeeUnits)
        );

        card.appendChild(fee);

        card.appendChild(
            el("div", "p3d-room__subtitle", tier.subtitle)
        );

        // Venue strictness (section 5): the rule line exists
        // only when the config gives this venue stricter
        // rules than today - advertised before entry, never
        // discovered after paying. Empty (and unpainted)
        // while the config is disabled, the shipped state;
        // setVenueStrictness() fills it when the fetch lands.
        const rules = el("div", "p3d-room__rules", "");
        rules.hidden = true;
        card.appendChild(rules);

        // Who is at this venue in the chosen mode. Empty - and
        // hidden - until the server's counts arrive.
        const live = el("div", "p3d-room__live", "");

        card.appendChild(live);

        // "after 10% fee" (2026-12-08): the figure under this
        // label is the pot less the fee, and now says so. The
        // percent is the configured fee once it has been
        // fetched (2026-12-14); refreshFeeDisplays repaints it.
        const prizeLabel = el("div", "p3d-room__prize-label",
            `WINNER GETS · AFTER ${platformFeePercentText()} FEE`);

        card.appendChild(prizeLabel);

        const prize = el(
            "div",
            "p3d-room__prize",
            money(winnerPrizeUnits(tier))
        );

        card.appendChild(prize);

        const button = el(
            "button", "p3d-btn p3d-room__play p3d-btn--disabled", ""
        );

        button.type = "button";
        button.disabled = true;

        card.appendChild(button);

        const lock = el("div", "p3d-room__lock", "");

        card.appendChild(lock);

        const room = {
            tier,
            cardEl: card,
            feeEl: fee,
            prizeEl: prize,
            prizeLabelEl: prizeLabel,
            rulesEl: rules,
            liveEl: live,
            button,
            lockEl: lock,
            handler: null
        };

        // The balance is not known yet, so this reads
        // "PLAY · <entry>" until the server's figure lands.
        button.textContent = this._roomLabel(room);

        this.rooms.set(tier.id, room);

        if (tier.id === DEFAULT_STAKE_ID) {
            this.stakeEl = fee;
            this.playButton = button;
        }

        return card;

    }

    /**
     * CP314: brings the already-mounted room grid into view.
     *
     * The 1 VS 1 card's entire behaviour. It owns no state, shows
     * and hides nothing, and cannot start a match: the sixteen
     * .p3d-room cards were already on screen and already armed
     * before it was pressed. Deliberately NOT a screen swap - see
     * the note in _buildBody().
     *
     * scrollIntoView is feature-detected because the unit suites
     * run against a DOM double that does not implement it, and a
     * decorative scroll must never be able to throw inside a
     * click handler that the lobby depends on.
     */
    _focusTables() {

        const grid = this.gridEl;

        if (!grid) {
            return false;
        }

        if (typeof grid.scrollIntoView === "function") {

            grid.scrollIntoView({
                behavior: "smooth", block: "start"
            });

        }

        // A transient highlight, removed by the same timer that
        // set it so no stale class survives the animation.
        if (grid.classList &&
            typeof grid.classList.add === "function") {

            grid.classList.add("p3d-lobby__grid--focus");

            if (typeof setTimeout === "function") {

                setTimeout(() => {
                    grid.classList.remove?.(
                        "p3d-lobby__grid--focus");
                }, 1200);

            }

        }

        return true;

    }

    _buildFooter() {

        const el = (t, c, x) => this._el(t, c, x);

        const footer = el("div", "p3d-lobby__footer");

        const who = el("div", "p3d-lobby__balance-block");

        who.appendChild(el("span", "p3d-lobby__label", "PLAYER"));

        this.userEl = el("span", "p3d-lobby__value", "Player");

        // textContent only, never innerHTML: a username is
        // user-controlled and must not be able to inject markup.
        const userId = this.authClient
            ? this.authClient.userId
            : null;

        this.userEl.textContent =
            (typeof userId === "string" && userId.trim())
                ? userId
                : "Player";

        who.appendChild(this.userEl);

        // LOG OUT is on the Profile page now (ProfileView, wired in
        // main3d.js). logout() below is unchanged: it is what that
        // button and the time check both call.
        footer.append(who);

        return footer;

    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    // --------------------------------------------------------
    // Play arming
    // --------------------------------------------------------

    /**
     * Arms or disarms every room.
     *
     * Enabling ATTACHES click handlers; disabling removes them.
     * A room the player cannot afford is never armed, so an
     * unaffordable room has no handler to fire at all.
     */
    setPlayEnabled(enabled) {

        this.playEnabled = enabled === true;

        this._applyAll();

        return this.playEnabled;

    }

    /** Every room, then the PLAY AGAIN row that mirrors one. */
    _applyAll() {

        for (const room of this.rooms.values()) {
            this._applyRoom(room);
        }

        this._applyPlayAgain();

        // The practice-queue button is a Play surface too: armed
        // and handed back with the rooms, by the same lifecycle
        // (setPlayEnabled). Its label is restored here, the way
        // _applyRoom restores a room's — a search that ended
        // hands the button back reading PLAY again.
        if (this.practiceQueueButton) {
            this.practiceQueueButton.disabled = !this.playEnabled;
            this.practiceQueueButton.className = this.playEnabled
                ? "p3d-btn p3d-lobby__practice-queue"
                : "p3d-btn p3d-lobby__practice-queue p3d-btn--disabled";
            if (this.playEnabled) {
                this.practiceQueueButton.textContent = "PLAY PRACTICE ONLINE";
            }
        }

    }

    /**
     * What a venue's PLAY button says.
     *
     * The amount is ON the button, so the tap that commits money
     * names the money: "PLAY · 5 USDT". When the server's last
     * balance cannot cover the entry, the same button says what is
     * missing instead - "ADD 3 USDT" - and the tap goes to Deposit
     * (_onRoomClicked). An unknown balance never guesses: it shows
     * the entry and lets the server decide.
     *
     * Both figures are StakeConfig's entry and the balance the
     * server reported; the subtraction is the same one the
     * Deposit hand-off already makes for its shortfall.
     */
    _roomLabel(room) {

        const fee = room.tier.entryFeeUnits;

        if (this._affordable(room.tier) === false) {
            return `ADD ${money(fee - this._balanceUnits)}`;
        }

        return `PLAY · ${money(fee)}`;

    }

    /**
     * Brings one room's button in line with the current arming
     * and affordability state.
     */
    _applyRoom(room) {

        const { button } = room;

        if (!button) {
            return;
        }

        // No locked rooms. A player who cannot afford a venue can
        // still press PLAY; _onRoomClicked sends them to Deposit.
        this._renderLock(room);

        // Whenever a button is (re)applied it reads its resting
        // label. Only _onRoomClicked writes SEARCHING / JOINING;
        // the callers of this method are the ones that hand PLAY
        // back (setPlayEnabled, releasePlay) or report a new
        // balance, and those reset the labels anyway. Before this
        // line, AppShell's setPlayEnabled(true) after a cancelled
        // search re-armed a button that still read "SEARCHING…".
        button.textContent = this._roomLabel(room);

        const armed = this.playEnabled;

        if (armed) {

            button.disabled = false;

            // A venue the balance does not cover is still a live
            // button; it is drawn as the deposit action it is.
            button.className = this._affordable(room.tier) === false
                ? "p3d-btn p3d-room__play p3d-room__play--add"
                : "p3d-btn p3d-room__play";

            if (!room.handler) {

                room.handler = () => this._onRoomClicked(room);

                button.addEventListener("click", room.handler);

            }

            return;

        }

        button.disabled = true;

        button.className =
            "p3d-btn p3d-room__play p3d-btn--disabled";

        if (room.handler && button.removeEventListener) {
            button.removeEventListener("click", room.handler);
        }

        room.handler = null;

    }

    _renderLock(room) {

        if (!room.lockEl || !room.cardEl) {
            return;
        }

        room.cardEl.className = `p3d-room p3d-room--${room.tier.id}` +
            (room.tier.id === this.activeVenueId ? " p3d-room--active" : "");
        room.lockEl.textContent = "";

    }

    _affordable(tier) {

        if (!Number.isInteger(this._balanceUnits)) {
            return null;
        }

        return this._balanceUnits >= tier.entryFeeUnits;

    }

    /**
     * A room's PLAY button was pressed.
     *
     * ---- SYNCHRONOUS DEBOUNCE ----
     * Every room is disabled BEFORE onPlay runs, in the same
     * tick. Two clicks dispatched back to back - a double tap, or
     * one click on each of two rooms - would otherwise both reach
     * onPlay and emit two matchmaking:join events before any
     * server reply arrived.
     *
     * The server serialises a user's joins on their wallet row,
     * so a second join could not double-lock a stake. This still
     * matters: it stops the second request ever being sent.
     *
     * playEnabled is left TRUE. Only the DOM buttons are switched
     * off, so AppShell can hand them back through setPlayEnabled
     * without turning Play on for a build where it is meant to be
     * off.
     *
     * PLAY AGAIN comes through here too (playAgain()), so every
     * check below applies to it unchanged.
     */
    _onRoomClicked(room) {

        if (room.button.disabled === true) {
            return;
        }

        // Not enough balance: no lock, no dead button - straight to
        // Deposit (showFeedback hands off to onDeposit). An UNKNOWN
        // balance (null) goes ahead and lets the server decide.
        if (this._affordable(room.tier) === false) {
            this.showFeedback("INSUFFICIENT_BALANCE", {
                shortfallUnits:
                    room.tier.entryFeeUnits - this._balanceUnits,
                entryFeeUnits: room.tier.entryFeeUnits
            });
            return;
        }

        const mode = this.currentMode();

        for (const other of this.rooms.values()) {
            other.button.disabled = true;
            other.button.className =
                "p3d-btn p3d-room__play p3d-btn--disabled";
        }

        // The practice queue is a Play surface too: one search
        // at a time, whichever button started it.
        if (this.practiceQueueButton) {
            this.practiceQueueButton.disabled = true;
            this.practiceQueueButton.className =
                "p3d-btn p3d-lobby__practice-queue p3d-btn--disabled";
        }

        room.button.textContent =
            mode.kind === "MATCH" ? "SEARCHING…" : "JOINING…";
        this.selectedStakeId = room.tier.id;
        this._rememberPlay(mode, room);

        if (mode.kind === "MATCH") {
            if (typeof this.onPlay === "function") {
                this.onPlay(room.tier.entryFeeUnits, room.tier);
            }
            return;
        }

        if (typeof this.onTournamentPlay === "function") {
            this.onTournamentPlay({
                size: mode.size,
                entryFeeUnits: room.tier.entryFeeUnits,
                tier: room.tier,
                mode
            });
            return;
        }

        // Knockouts not wired in this build: hand the buttons back.
        this.releasePlay();
        this.showFeedback("SERVER_ERROR");

    }

    // --------------------------------------------------------
    // Play again
    // --------------------------------------------------------

    /**
     * The table PLAY AGAIN will offer: this player's, by id. The
     * amounts are never stored - they are read back from StakeConfig
     * through the tier id. The row mirrors the room it names, so it
     * reads SEARCHING / JOINING at once and has no handler until
     * the buttons are handed back.
     */
    _rememberPlay(mode, room) {

        this._lastPlay = {
            userId: this._userId(),
            modeId: mode.id,
            tierId: room.tier.id
        };

        this._applyPlayAgain();

    }

    /**
     * Venue strictness (section 5, 2026-12-15): paint each
     * card's rule line from the fetched config. Null (the
     * shipped disabled state) leaves every card exactly as
     * today - no label element shown anywhere.
     */
    setVenueStrictness(config) {

        this.venueStrictness = config || null;

        for (const room of this.rooms.values()) {

            if (!room.rulesEl) continue;

            const label = venueCardRuleLabel(
                room.tier.entryFeeUnits, this.venueStrictness);

            room.rulesEl.textContent = label || "";
            room.rulesEl.hidden = !label;

        }

    }

    /** The signed-in player's id, or null. */
    _userId() {

        const id = this.authClient ? this.authClient.userId : null;

        return typeof id === "string" && id.trim() ? id : null;

    }

    /**
     * The room and mode PLAY AGAIN would play, or null.
     *
     * Per player: the remembered table carries the id of the
     * player who pressed PLAY, and a different account signing in
     * on this page - even one that skipped logout(), such as an
     * expired session - never sees it.
     */
    _playAgainTarget() {

        const last = this._lastPlay;

        if (!last || last.userId !== this._userId()) {
            return null;
        }

        const room = this.rooms.get(last.tierId);
        const mode = findMode(last.modeId);

        return room && mode ? { room, mode } : null;

    }

    /**
     * Brings the PLAY AGAIN row in line with its room.
     *
     * The row MIRRORS the venue button it names: shown on the mode
     * step once this player has played, armed exactly when that
     * venue's own PLAY is armed, and labelled the same way (an
     * amount, ADD for a short balance, or SEARCHING while a game is
     * being found). A row with nothing to replay, or whose venue is
     * not armed, carries NO click handler - this file's rule for
     * every control that can lead to a stake.
     */
    _applyPlayAgain() {

        const row = this.playAgainEl;
        const button = this.playAgainButton;

        if (!row || !button) {
            return;
        }

        const target = this._playAgainTarget();

        row.style.display = target && !this.isVenueStep() ? "" : "none";

        if (!target) {
            button.textContent = "";
            this._disarmPlayAgain();
            return;
        }

        const { room, mode } = target;

        this.playAgainTableEl.textContent =
            `${mode.label} · ${room.tier.name}`;

        this.playAgainPrizeEl.textContent =
            `${mode.kind === "MATCH" ? "Winner gets" : "Champion gets"} ` +
            money(modePrizeUnits(room.tier.entryFeeUnits, mode.size));

        button.textContent = room.button.textContent;

        if (room.button.disabled !== false) {
            this._disarmPlayAgain();
            return;
        }

        button.disabled = false;
        button.className = this._affordable(room.tier) === false
            ? "p3d-btn p3d-lobby__again-play p3d-room__play--add"
            : "p3d-btn p3d-lobby__again-play";

        if (!this._playAgainHandler) {
            this._playAgainHandler = () => this.playAgain();
            button.addEventListener("click", this._playAgainHandler);
        }

    }

    _disarmPlayAgain() {

        const button = this.playAgainButton;

        button.disabled = true;
        button.className = "p3d-btn p3d-lobby__again-play p3d-btn--disabled";

        if (this._playAgainHandler && button.removeEventListener) {
            button.removeEventListener("click", this._playAgainHandler);
        }

        this._playAgainHandler = null;

    }

    /**
     * What PLAY AGAIN would replay, for a screen outside the lobby to
     * name it (the result card, 2026-12-07): the mode and venue, and
     * the entry as the venue states it. Null when there is nothing
     * to replay. Display only - pressing goes through playAgain().
     *
     * @returns {{table: string, fee: string}|null}
     */
    playAgainSummary() {

        const target = this._playAgainTarget();

        if (!target) {
            return null;
        }

        const { room, mode } = target;

        return {
            table: `${mode.label} \u00b7 ${room.tier.name}`,
            fee: money(room.tier.entryFeeUnits)
        };

    }

    /**
     * PLAY AGAIN was pressed: the last mode and venue, one tap.
     *
     * Puts the lobby in the state a manual pick would have left it
     * in - that mode, its prizes, that venue centred for when the
     * venue step is next opened - and then hands the room to
     * _onRoomClicked, the venue card's own guarded path. Nothing
     * here starts a game, names an amount or skips a check.
     *
     * @returns {boolean} false when there is nothing to replay or
     *   the lobby is not armed; true when the tap was handed to the
     *   venue's own PLAY (which may still send it to Deposit).
     */
    playAgain() {

        const target = this._playAgainTarget();

        if (!target || target.room.button.disabled === true) {
            return false;
        }

        const { room, mode } = target;

        this._applyMode(mode);
        this._setActiveVenue(
            STAKE_TIERS.findIndex((tier) => tier.id === room.tier.id));

        this._onRoomClicked(room);

        return true;

    }

    // ============================================================
    // MODES AND VENUES
    // ============================================================

    /** The chosen mode, or 2X. */
    currentMode() {
        return findMode(this.selectedModeId) || findMode(DEFAULT_MODE_ID);
    }

    /** Step 2: shows the venues for `modeId`, with its prizes. */
    selectMode(modeId) {

        const mode = findMode(modeId);

        if (!mode) {
            return false;
        }

        this._applyMode(mode);

        if (this.modesEl) this.modesEl.style.display = "none";
        if (this.heroEl) this.heroEl.style.display = "none";
        if (this.practiceEl) this.practiceEl.style.display = "none";
        if (this.venueEl) this.venueEl.style.display = "";
        if (this.card &&
            !this.card.className.includes("p3d-lobby--venue-step")) {
            this.card.className += " p3d-lobby--venue-step";
        }

        // The PLAY AGAIN row belongs to the mode step.
        this._applyPlayAgain();

        // Now that the step is laid out, centre the venue the player
        // was last on - or the first one, never the priciest.
        this.showVenue(this._initialVenueIndex(), { smooth: false });

        return true;

    }

    /**
     * Makes `mode` the current one: the pressed mode card, the
     * venue step's summary line and every venue's prize. Shared by
     * a manual pick (selectMode) and PLAY AGAIN, which changes the
     * mode without leaving the mode step.
     */
    _applyMode(mode) {

        this.selectedModeId = mode.id;

        for (const [id, button] of this.modeButtons) {
            button.setAttribute?.("aria-pressed", String(id === mode.id));
        }

        if (this.modeSummaryEl) {
            this.modeSummaryEl.textContent = mode.kind === "MATCH"
                ? `${mode.label} · ${mode.title} · winner gets ` +
                  `${modeWinnerMultiple(mode.size)} the entry, after the ${platformFeePercentText()} fee`
                : `${mode.label} · ${mode.title} · knockout, winner ` +
                  `takes all (${modeWinnerMultiple(mode.size)} the entry, after the ${platformFeePercentText()} fee)`;
        }

        for (const room of this.rooms.values()) {
            this._paintPrize(room);
        }

        // Venue lines are per mode: 2X counts a 1v1 queue, 8X an
        // 8-player event.
        this._renderActivity();
        this._syncProtoHome();

    }

    /** Step 1 again. */
    showModes() {

        if (this.modesEl) this.modesEl.style.display = "";
        if (this.heroEl) this.heroEl.style.display = "";
        if (this.practiceEl) this.practiceEl.style.display = "";
        if (this.venueEl) this.venueEl.style.display = "none";
        if (this.card) {
            this.card.className = this.card.className
                .replace(" p3d-lobby--venue-step", "");
        }

        this._applyPlayAgain();

        return true;

    }

    /**
     * Puts a card in the slot at the top of the lobby (2026-12-07):
     * the install-as-app card. The card owns whether it shows.
     */
    mountBanner(node) {

        if (!this.bannerSlot || !node) {
            return false;
        }

        this.bannerSlot.appendChild(node);

        return true;

    }

    /**
     * A practice level was tapped (2026-12-07). Hands the level to
     * main3d and nothing more; a level that is not one of the
     * listed levels is ignored.
     */
    _onPracticeClicked(levelId) {

        if (!PRACTICE_LEVELS.some((level) => level.id === levelId)) {
            return false;
        }

        if (typeof this.onPractice === "function") {
            this.onPractice(levelId);
            return true;
        }

        return false;

    }

    /**
     * The practice queue was tapped: a free online match,
     * bot-filled after a wait.
     *
     * Same synchronous debounce as the rooms: every Play surface
     * is disabled in this tick, before onPlay runs, so a double
     * tap cannot emit two matchmaking:join events. The server
     * also guards (duplicate-queue guard + AppShell's
     * _joinRequested); this is the first line, not the only one.
     * The button is handed back by setPlayEnabled(true), the way
     * the rooms are — on cancel, error, or match end.
     */
    _onPracticeQueueClicked() {

        const button = this.practiceQueueButton;

        if (!button || button.disabled === true) {
            return false;
        }

        for (const other of this.rooms.values()) {
            other.button.disabled = true;
            other.button.className =
                "p3d-btn p3d-room__play p3d-btn--disabled";
        }

        button.disabled = true;
        button.className =
            "p3d-btn p3d-lobby__practice-queue p3d-btn--disabled";
        button.textContent = "SEARCHING…";

        if (typeof this.onPlay === "function") {
            this.onPlay(PRACTICE_TIER.entryFeeUnits, PRACTICE_TIER);
            return true;
        }

        // Nowhere to queue: hand the surfaces back.
        this._applyAll();

        return false;

    }

    /** True while the venue step is on screen. */
    isVenueStep() {
        return Boolean(this.venueEl) &&
            this.venueEl.style.display !== "none";
    }

    // --------------------------------------------------------
    // Venue carousel
    // --------------------------------------------------------

    /** Index of the centred venue (0 before any is chosen). */
    activeVenueIndex() {
        const index = STAKE_TIERS.findIndex(
            (tier) => tier.id === this.activeVenueId);
        return index === -1 ? 0 : index;
    }

    /** Moves by delta venues, stopping at either end. */
    stepVenue(delta) {
        return this.showVenue(this.activeVenueIndex() + delta);
    }

    /**
     * Centres venue `index`. Clamped, so pushing past an end stays
     * on the end card. Returns the venue id now in the centre.
     */
    showVenue(index, { smooth = true } = {}) {

        const last = STAKE_TIERS.length - 1;
        const wanted = Math.trunc(Number(index));
        const clamped = Number.isFinite(wanted)
            ? Math.max(0, Math.min(last, wanted))
            : 0;

        this._setActiveVenue(clamped);
        this._scrollToVenue(clamped, smooth);

        return STAKE_TIERS[clamped].id;

    }

    /**
     * Where the carousel opens: the venue the player was last on,
     * else the first. Deliberately never "the most expensive one
     * the balance covers" - the lobby does not nudge stakes up.
     */
    _initialVenueIndex() {
        return this.activeVenueId ? this.activeVenueIndex() : 0;
    }

    /** Marks venue `index` as centred: card class, dots, arrows. */
    _setActiveVenue(index) {

        const tier = STAKE_TIERS[index];

        if (!tier) {
            return;
        }

        this.activeVenueId = tier.id;

        for (const room of this.rooms.values()) {
            this._renderLock(room);
        }

        this.venueDots.forEach((dot, i) => {
            dot.className = i === index
                ? "p3d-lobby__dot p3d-lobby__dot--on"
                : "p3d-lobby__dot";
            if (i === index) {
                dot.setAttribute?.("aria-current", "true");
            } else {
                dot.removeAttribute?.("aria-current");
            }
        });

        // Keep the current stake in view on the ladder. Moved by hand
        // inside the ladder only: scrollIntoView would also drag the
        // page about.
        const ladder = this.dotsEl;
        const current = this.venueDots[index];

        if (ladder && current && typeof ladder.scrollTo === "function" &&
            Number.isFinite(current.offsetLeft)) {
            ladder.scrollTo({
                left: current.offsetLeft -
                    (ladder.clientWidth - current.offsetWidth) / 2,
                behavior: "smooth"
            });
        }

        if (this.prevButton) this.prevButton.disabled = index === 0;
        if (this.nextButton) {
            this.nextButton.disabled = index === STAKE_TIERS.length - 1;
        }
        this._syncProtoHome();

    }

    /** Scrolls the track so venue `index` sits in the middle. */
    _scrollToVenue(index, smooth) {

        const track = this.gridEl;
        const room = this.rooms.get(STAKE_TIERS[index].id);

        // Feature-detected: the unit suites run on a DOM double
        // with no layout, and a decorative scroll must never throw.
        if (!track || !room || typeof track.scrollTo !== "function") {
            return;
        }

        const card = room.cardEl;
        const left = card.offsetLeft -
            (track.clientWidth - card.offsetWidth) / 2;

        track.scrollTo({
            left: Math.max(0, left),
            behavior: smooth && !this._prefersReducedMotion()
                ? "smooth"
                : "auto"
        });

    }

    /** A swipe moved the track: follow it, once per frame. */
    _onTrackScroll() {

        if (this._scrollFrame !== null) {
            return;
        }

        const frame = typeof requestAnimationFrame === "function"
            ? requestAnimationFrame
            : (fn) => setTimeout(fn, 16);

        this._scrollFrame = frame(() => {
            this._scrollFrame = null;
            const index = this._venueNearestCentre();
            if (index !== null &&
                STAKE_TIERS[index].id !== this.activeVenueId) {
                this._setActiveVenue(index);
            }
        });

    }

    /** Which card's centre is closest to the track's centre. */
    _venueNearestCentre() {

        const track = this.gridEl;

        if (!track || typeof track.scrollLeft !== "number" ||
            typeof track.clientWidth !== "number") {
            return null;
        }

        const centre = track.scrollLeft + track.clientWidth / 2;
        let best = null;
        let bestDistance = Infinity;

        STAKE_TIERS.forEach((tier, index) => {
            const card = this.rooms.get(tier.id)?.cardEl;
            if (!card || typeof card.offsetLeft !== "number") {
                return;
            }
            const distance = Math.abs(
                card.offsetLeft + card.offsetWidth / 2 - centre);
            if (distance < bestDistance) {
                bestDistance = distance;
                best = index;
            }
        });

        return best;

    }

    _prefersReducedMotion() {
        const view = this.doc && this.doc.defaultView;
        return Boolean(view && typeof view.matchMedia === "function" &&
            view.matchMedia("(prefers-reduced-motion: reduce)").matches);
    }

    /**
     * Draws the streak chip from the server's answer, as words
     * (StreakChip.streakWords), or clears it for null. Text only:
     * { day: "DAY 3", note: "...", earned: "..."|null }.
     */
    setStreak(words) {

        this._streakWords = words && typeof words === "object"
            ? words : null;
        const host = this.streakEl;

        if (!host) {
            return;
        }

        const el = (t, c, x) => this._el(t, c, x);
        const nodes = [];

        if (words && typeof words.day === "string") {

            nodes.push(el("span", "p3d-lobby__streak-day", words.day));

            if (typeof words.note === "string" && words.note) {
                nodes.push(el("span", "p3d-lobby__streak-note", words.note));
            }

            if (typeof words.earned === "string" && words.earned) {
                nodes.push(el("span", "p3d-lobby__streak-earned", words.earned));
            }

        }

        if (typeof host.replaceChildren === "function") {
            host.replaceChildren(...nodes);
        } else {
            host.children = nodes;
        }

    }

    /**
     * Repaints every fee figure at the current display fee
     * (StakeConfig.setDisplayFeeBps, fed by GET /api/lobby/fee
     * at startup): mode cards, venue prize labels and prizes,
     * the mode summary and PLAY AGAIN. Text only; called once
     * the fetch lands, never blocks play (2026-12-14).
     */
    refreshFeeDisplays() {

        for (const mode of LOBBY_MODES) {
            const els = this.modeFeeEls.get(mode.id);
            if (!els) continue;
            els.prizeEl.textContent =
                `WIN ${modeWinnerMultiple(mode.size)}`;
            els.subEl.textContent =
                `of your entry · after ${platformFeePercentText()} fee`;
        }

        for (const room of this.rooms.values()) {
            if (room.prizeLabelEl) {
                room.prizeLabelEl.textContent =
                    `WINNER GETS · AFTER ${platformFeePercentText()} FEE`;
            }
            this._paintPrize(room);
        }

        const mode = this.currentMode();
        if (mode) {
            this._applyMode(mode);
        }

        this._applyPlayAgain();

    }

    _paintPrize(room) {
        if (room && room.prizeEl) {
            room.prizeEl.textContent = money(modePrizeUnits(
                room.tier.entryFeeUnits, this.currentMode().size));
        }
    }

    /**
     * Gives PLAY back after a knockout join failed or was
     * cancelled. Labels reset; buttons re-arm if play is enabled.
     */
    releasePlay() {

        this._resetRoomLabels();

        this._applyAll();

    }

    /** Restores every room's label after a search ends. */
    _resetRoomLabels() {

        for (const room of this.rooms.values()) {
            room.button.textContent = this._roomLabel(room);
        }

    }

    // --------------------------------------------------------
    // Who is at the tables
    // --------------------------------------------------------

    /**
     * Asks the server how many people are playing and waiting at
     * each table, then redraws the lines. Step427A: a failure
     * KEEPS the last answer (marked stale) instead of blinking
     * the counts to dash/none on a flaky connection; no answer
     * yet still shows dash/none, never a guess. One request at
     * a time (the pending guard is the race guard here).
     */
    refreshActivity() {

        const client = this.activityClient;

        if (!client || typeof client.getActivity !== "function") {
            return Promise.resolve(null);
        }

        if (this._activityPending) {
            return this._activityPending;
        }

        const generation = this._accountGeneration;

        this._activityPending = (async () => {

            let next = null;

            try {

                const result = await client.getActivity();

                if (generation !== this._accountGeneration) {
                    return null;
                }

                if (result && result.ok === true &&
                    Array.isArray(result.tables)) {

                    // Step457D: counts are shown as live
                    // truth, so a negative/fractional/string
                    // figure must never reach a venue card.
                    const count = (v) =>
                        Number.isInteger(v) && v >= 0 ? v : 0;
                    this._online = Number.isInteger(result.online) &&
                            result.online >= 0
                        ? result.online
                        : null;

                    next = new Map();

                    for (const row of result.tables) {
                        if (!row || typeof row !== "object") {
                            continue;
                        }
                        next.set(`${row.size}:${row.entryFeeUnits}`, {
                            playing: count(row.playing),
                            waiting: count(row.waiting)
                        });
                    }

                }

            } catch {

                next = null;

            } finally {

                if (generation === this._accountGeneration) {
                    this._activityPending = null;
                }

            }

            if (generation !== this._accountGeneration) {
                return null;
            }

            if (next) {
                this._activity = next;
                this._activityAt = Date.now();
                this._activityStale = false;
            } else if (this._activity) {
                // Keep last, honestly stale (Step427A).
                this._activityStale = true;
            } else {
                this._online = null;
                this._activity = null;
            }

            this._renderActivity();

            return this._activity;

        })();

        return this._activityPending;

    }

    /**
     * Keeps the counts fresh while the lobby is on screen.
     *
     * A light check every second (uiTicker - a display clock that
     * nothing waits on) asks the server only when the lobby has
     * just come on screen - after sign-in, back from a match or the
     * wallet, the page returning to the foreground - or when
     * ACTIVITY_POLL_MS has passed since the last ask. While the
     * lobby is hidden or the page is in the background it asks
     * nothing at all.
     */
    startActivity({
        everyMs = ACTIVITY_POLL_MS,
        checkMs = 1_000,
        now = () => Date.now()
    } = {}) {

        if (this._activityStop) {
            return false;
        }

        let shown = false;
        let askedAt = -Infinity;

        const tick = () => {

            if (!this._lobbyOnScreen()) {
                shown = false;
                return;
            }

            const at = now();

            if (!shown || at - askedAt >= everyMs) {
                shown = true;
                askedAt = at;
                this.refreshActivity();
                this.refreshFriends();
                this.refreshNotificationUnread();
                if (typeof this.onWatchRefresh === "function") {
                    this.onWatchRefresh();
                }
            }

        };

        tick();

        this._activityStop = uiTicker.every(checkMs, tick);
        this._activityTick = tick;

        return true;

    }

    stopActivity() {

        if (this._activityStop) {
            this._activityStop();
            this._activityStop = null;
            this._activityTick = null;
        }

        this._activity = null;
        this._online = null;
        this._renderActivity();

        this._friends = null;
        this._renderFriends();

        this._watchMatches = null;
        this._renderWatch();

    }

    _lobbyOnScreen() {

        if (!this.element || this.element.style.display === "none") {
            return false;
        }

        return !(this.doc && this.doc.hidden === true);

    }

    /** The counts for one table, or null when nobody is there. */
    _tableActivity(size, entryFeeUnits) {

        const row = this._activity
            ? this._activity.get(`${size}:${entryFeeUnits}`)
            : null;

        return row && (row.playing > 0 || row.waiting > 0) ? row : null;

    }

    /**
     * Writes the live lines from the last answer: one per mode card
     * (that mode's tables added up) and one per venue card (that
     * venue in the chosen mode). A table nobody is at gets no line,
     * and no answer means no lines anywhere.
     */
    _renderActivity() {

        const join = (...parts) => parts.filter(Boolean).join(" · ");

        for (const mode of LOBBY_MODES) {

            const line = this.modeLiveEls.get(mode.id);

            if (!line) {
                continue;
            }

            let playing = 0;
            let waiting = 0;

            for (const tier of STAKE_TIERS) {
                const row = this._tableActivity(
                    mode.size, tier.entryFeeUnits);
                if (row) {
                    playing += row.playing;
                    waiting += row.waiting;
                }
            }

            // Step437: kept-after-failure counts are labelled
            // "last known" (venues already did, Step427A); the
            // lobby lines must not present stale as live.
            line.textContent = join(
                playing > 0 && `${playing} playing`,
                waiting > 0 && `${waiting} waiting`,
                this._activityStale &&
                    (playing > 0 || waiting > 0) &&
                    "last known");

        }

        const mode = this.currentMode();

        for (const room of this.rooms.values()) {

            if (!room.liveEl) {
                continue;
            }

            const row = this._tableActivity(
                mode.size, room.tier.entryFeeUnits);

            if (!row) {
                room.liveEl.textContent = "";
                continue;
            }

            // A 1v1 queue is people waiting for an opponent; a
            // knockout's is seats taken in the event the next join
            // would enter, which is the number a player cares about.
            room.liveEl.textContent = mode.kind === "MATCH"
                ? join(row.playing > 0 && `${row.playing} playing`,
                    row.waiting > 0 && `${row.waiting} waiting`,
                    this._activityStale && "last known")
                : join(row.waiting > 0 &&
                        `${row.waiting} of ${mode.size} seated`,
                    row.playing > 0 && `${row.playing} playing`,
                    this._activityStale && "last known");

        }

        this._renderPulse();
        // Quick Match live count follows the same answer.
        this._syncProtoHome();
        // Step420A (issue 1): an open Choose screen shows
        // the fresh counts too, not the dash it opened with.
        this.protoPopups?.refreshPlaySetup?.();

    }

    // --------------------------------------------------------
    // LIVE NOW and FRIENDS, above CHOOSE A MATCH (2026-12-07)
    // --------------------------------------------------------

    /**
     * The LIVE NOW line: players online and players in matches,
     * both the server's numbers from the activity answer. With no
     * answer, or nothing to report, the line is hidden - never a
     * made-up number. A kept-after-failure answer (Step427A) is
     * shown only labelled "last known" (Step437).
     */
    _renderPulse() {

        if (!this.pulseEl) {
            return;
        }

        let playing = 0;
        let waiting = 0;

        if (this._activity) {
            for (const row of this._activity.values()) {
                playing += Number(row.playing) || 0;
                waiting += Number(row.waiting) || 0;
            }
        }

        const online = this._online;

        this.pulseOnlineEl.textContent = online !== null && online > 0
            ? `${online} online`
            : "";

        this.pulsePlayingEl.textContent = playing > 0
            ? `${playing} in matches`
            : waiting > 0
                ? `${waiting} waiting for a match`
                : "";

        if (this._activityStale &&
            (this.pulsePlayingEl.textContent ||
                this.pulseOnlineEl.textContent)) {
            const host = this.pulsePlayingEl.textContent
                ? this.pulsePlayingEl : this.pulseOnlineEl;
            host.textContent += " \u00b7 last known";
        }

        const any = Boolean(this.pulseOnlineEl.textContent ||
            this.pulsePlayingEl.textContent);

        this.pulseEl.className = "p3d-lobby__pulse" +
            (any ? "" : " p3d-lobby__pulse--off");

    }

    /**
     * Asks the server for the friends list. A failure clears the
     * strip back to "not known" rather than keeping an old list.
     */
    /**
     * One door for every home surface (icons, drawer, HUD
     * chips, special panel). PLAY and PLAY SPECIAL are this
     * screen, so they act here; everything else goes to
     * onNavigate by id - the same handler, and the same
     * no-stake-can-pass rule, as the old rail.
     */
    /**
     * Step446E (Sir 21:22): clean Home - every popup layer
     * and the drawer closed, modes showing. Logo taps and
     * first PLAY taps land here; play options open only on
     * a PLAY tap made while already on clean Home (dock).
     */
    goHomeClean() {
        if (this.protoPopups) this.protoPopups.closeAll();
        if (this.drawer) this.drawer.close();
        this.showModes();
        return true;
    }

    /** PLAY on clean Home: the play options (Choose table). */
    openPlayOptions() {
        // Step446B: PLAY on Home opens the 1v1 flow.
        const mode = findMode("2x");
        if (mode) this._applyMode(mode);
        return this.openChooseTable();
    }

    /** True while a popup/option layer sits over Home. */
    playOptionsOpen() {
        return Boolean(this.protoPopups &&
            this.protoPopups.stack &&
            this.protoPopups.stack.length > 0);
    }

    /**
     * Step452G (Sir priority): Knockouts is the SAME
     * Choose-a-table page as 1v1 - identical layout,
     * cards, carousel, arrows, scrollbar and PLAY/JOIN
     * area; the only difference is the top option row
     * (4/8/16 players, no 2). The old TournamentLobby
     * page is no longer a Knockouts door.
     */
    openKnockouts() {
        const cur = this.currentMode().size;
        const size = cur > 2 ? cur : 4;
        return this.openChooseTable(
            this.activeVenueIndex(), size);
    }

    _goHome(id, payload = null) {
        if (id === "tournament" || id === "tournaments" ||
                id === "knockouts") {
            this.openKnockouts();
            return;
        }
        if (id === "home" || id === "play") {
            // Logo, and generic PLAY from inside an option
            // (drawer/legacy nav): Home only, options closed.
            this.goHomeClean();
            return;
        }
        if (id === "special") {
            this.openPlaySpecial();
            return;
        }
        if (typeof this.onNavigate === "function") {
            this.onNavigate(id, payload);
        }
    }

    openDrawer() {
        if (this.drawer) {
            this.drawer.setNotificationUnread(
                this._notificationUnread);
            this.drawer.show();
        }
    }

    togglePlaySpecial() {
        // Wave 26: the prototype special popup is the panel.
        if (this.protoPopups) {
            if (this.protoPopups.isOpen("special")) {
                this.protoPopups.back();
            } else {
                this.protoPopups.open("special");
            }
            return;
        }
        if (!this.specialEl) return;
        const open = this.specialEl.className
            .includes("p3d-lobby__special--show");
        this.specialEl.className = "p3d-lobby__special" +
            (open ? "" : " p3d-lobby__special--show");
    }

    /** Step 213: Your game PRACTICE lands here. Step 223D:
     * a genuinely first game lands on the guide first -
     * onOpenFirstGame answers true when it showed it. */
    openPractice() {
        if (typeof this.onOpenFirstGame === "function") {
            Promise.resolve(this.onOpenFirstGame())
                .then((handled) => {
                    if (!handled) this.openPracticePopup();
                })
                .catch(() => this.openPracticePopup());
            return;
        }
        this.openPracticePopup();
    }

    /**
     * The practice level picker itself, no guide gate.
     * Step 247: the full Practice page when main3d wired
     * onOpenPractice; the ProtoPopups sheet remains only
     * as the unwired fallback (same pattern as the Daily
     * Spin "collect" popup). Name kept for its callers
     * (first-game start/skip, openPractice above).
     */
    openPracticePopup() {
        if (typeof this.onOpenPractice === "function") {
            this.onOpenPractice();
            return;
        }
        if (this.protoPopups) {
            this.protoPopups.open("practice");
        }
    }

    /** Step 247: the Practice page's Start door - the
     * same guarded level path the popup used. */
    startPractice(levelId) {
        return this._onPracticeClicked(levelId);
    }

    /** Step 247: the Practice page's online-queue door -
     * the same debounced queue path the popup used. */
    startPracticeQueue() {
        return this._onPracticeQueueClicked();
    }

    openPlaySpecial() {
        if (this.protoPopups) {
            this.protoPopups.open("special");
            return;
        }
        if (this.specialEl) {
            this.specialEl.className =
                "p3d-lobby__special p3d-lobby__special--show";
        }
    }

    /**
     * Profile tag data (server-reported, via main3d):
     * { username, level, xp, xpNext, uid }. Absent fields
     * keep their dash - never a guessed level or XP.
     */
    setIdentity({ username = null, level = null, xp = null,
        xpNext = null, uid = null } = {}) {
        this._identity = { username, level, xp, xpNext, uid };
        if (typeof username === "string" && username.trim()) {
            if (this.avatarEl) {
                this.avatarEl.textContent =
                    username.trim().slice(0, 1).toUpperCase();
            }
            if (this.identityNameEl) {
                this.identityNameEl.textContent = username.trim();
            }
        }
        if (this.identityLevelEl) {
            this.identityLevelEl.textContent =
                Number.isInteger(level) && level > 0
                    ? `LEVEL ${level}` : "PLAYER";
        }
        if (this.xpTextEl) {
            const hasXp = Number.isFinite(xp) && xp >= 0;
            const hasNext = Number.isFinite(xpNext) && xpNext > 0;
            this.xpTextEl.textContent = hasXp
                ? (hasNext
                    ? `${Math.floor(xp)}/${Math.floor(xpNext)} XP`
                    : `${Math.floor(xp)} XP`)
                : "— XP";
            if (this.xpFillEl && this.xpFillEl.style) {
                this.xpFillEl.style.width = hasXp && hasNext
                    ? `${Math.max(0, Math.min(100,
                        Math.round((xp / xpNext) * 100)))}%`
                    : "0%";
            }
        }
        // Step452H: whatever shape arrives (stored 8-hex,
        // old full UUID), the UID shown/copied everywhere is
        // the 8-digit capital hex form.
        const shownUid = displayUid(
            typeof uid === "string" ? uid : null);
        if (shownUid) {
            this._uid = shownUid;
        }
        if (this.uidEl) {
            this.uidEl.textContent =
                `UID ${this._uid || "—"}`;
        }
        if (this.drawer &&
            typeof this.drawer.setIdentity === "function") {
            this.drawer.setIdentity({
                username, level, uid: this._uid
            });
        }
        this._syncProtoHome();
    }

    /** Coins chip (server-reported; unknown keeps the dash). */
    setCoins(coins) {
        this._coins = Number.isSafeInteger(coins) && coins >= 0
            ? coins : null;
        if (this.coinsButton) {
            this.coinsButton.textContent =
                this._coins !== null
                    ? `${coins.toLocaleString("en-US")} Coins +`
                    : "— Coins +";
        }
        this._syncProtoHome();
    }

    /**
     * Season-pass bar: { tier, rating, endsAt } from
     * GET /api/seasons/me. Null hides it again.
     */
    setSeasonProgress(season) {
        this._season = season && typeof season === "object"
            ? season : null;
        this._syncProtoHome();
        if (!this.seasonButton) return;
        if (!season || typeof season !== "object" ||
            !Number.isFinite(season.rating) ||
            season.rating <= 0) {
            this.seasonButton.className = "p3d-lobby__season";
            if (this.seasonLabelEl) {
                this.seasonLabelEl.textContent = "SEASON PASS";
            }
            if (this.seasonMetaEl) {
                this.seasonMetaEl.textContent = "— rating";
            }
            if (this.seasonFillEl && this.seasonFillEl.style) {
                this.seasonFillEl.style.width = "0%";
            }
            return;
        }
        const tier = seasonTierState(
            season.tier, season.rating).tier;
        const { fraction, nextAt } = seasonProgress(season.rating);
        this.seasonLabelEl.textContent =
            `SEASON PASS · ${seasonStage(tier)}`;
        const ratingText = Number(season.rating)
            .toLocaleString("en-US");
        this.seasonMetaEl.textContent = nextAt
            ? `${ratingText} / ${nextAt.toLocaleString("en-US")} rating`
            : `${ratingText} rating · last stage`;
        if (this.seasonFillEl && this.seasonFillEl.style) {
            this.seasonFillEl.style.width =
                `${Math.round(fraction * 100)}%`;
        }
        this.seasonButton.className =
            "p3d-lobby__season p3d-lobby__season--show";
    }

    /**
     * Step 203: reveal the drawer's admin reported-messages
     * entry. main3d calls this only after the server has
     * confirmed the platform-admin role; the entry starts
     * hidden, so a non-admin never sees it.
     */
    setAdminReportsVisible(visible) {
        this._adminReportsVisible = visible === true;
        if (this.drawer &&
            typeof this.drawer.setAdminReportsVisible ===
                "function") {
            this.drawer.setAdminReportsVisible(
                this._adminReportsVisible);
        }
    }

    /**
     * Sets the NOTIFICATIONS unread badge from a count the
     * server reported (Wave 13). Zero or unknown hides it.
     */
    setNotificationUnread(count) {

        this._notificationUnread =
            Number.isInteger(count) && count >= 0 ? count : null;
        this._syncProtoHome();

        if (!this.notificationBadgeEl) {
            return;
        }

        const text = notificationBadgeText(
            this._notificationUnread);

        this.notificationBadgeEl.textContent = text;
        this.notificationBadgeEl.className =
            "p3d-lobby__mail-badge" +
            (text ? "" : " p3d-lobby__nav-badge--hidden");
        if (this.drawer) {
            this.drawer.setNotificationUnread(
                this._notificationUnread);
        }

        if (this.dockMailBadgeEl) {
            this.dockMailBadgeEl.textContent = text;
            this.dockMailBadgeEl.className =
                "p3d-home-dock__badge" +
                (text ? "" : " p3d-home-dock__badge--hidden");
        }
        const nav = this.navEls && this.navEls.notifications;

        if (nav && typeof nav.setAttribute === "function") {
            nav.setAttribute("aria-label", text
                ? `Mail and notifications, ${this._notificationUnread} unread`
                : "Mail and notifications");
        }

    }

    /**
     * Asks the server for the unread count and redraws the
     * badge. Runs on the activity tick (lobby shown + poll),
     * so a notification that arrived while the player was
     * elsewhere badges within one poll of returning. A
     * failure hides the badge rather than showing a stale
     * count as current. One request at a time.
     */
    refreshNotificationUnread() {

        const client = this.notificationsClient;

        if (!client || typeof client.list !== "function") {
            return Promise.resolve(null);
        }

        if (this._notificationPending) {
            return this._notificationPending;
        }

        const generation = this._accountGeneration;

        this._notificationPending = (async () => {

            try {

                const result = await client.list();

                if (generation !== this._accountGeneration) {
                    return null;
                }

                if (result && result.ok === true &&
                    Number.isInteger(result.unreadCount)) {
                    this.setNotificationUnread(
                        result.unreadCount);
                    return result.unreadCount;
                }

                this.setNotificationUnread(null);
                return null;

            } catch {

                if (generation === this._accountGeneration) {
                    this.setNotificationUnread(null);
                }
                return null;

            } finally {

                if (generation === this._accountGeneration) {
                    this._notificationPending = null;
                }

            }

        })();

        return this._notificationPending;

    }

    refreshFriends() {

        const client = this.friendsClient;

        if (!client || typeof client.getFriends !== "function") {
            return Promise.resolve(null);
        }

        if (this._friendsPending) {
            return this._friendsPending;
        }

        const generation = this._accountGeneration;

        this._friendsPending = (async () => {

            let next = null;

            try {

                const result = await client.getFriends();

                if (generation !== this._accountGeneration) {
                    return null;
                }

                if (result && result.ok === true &&
                    Array.isArray(result.friends)) {
                    next = {
                        friends: result.friends,
                        incoming: Array.isArray(result.incoming)
                            ? result.incoming
                            : []
                    };
                }

            } catch {

                next = null;

            } finally {

                if (generation === this._accountGeneration) {
                    this._friendsPending = null;
                }

            }

            if (generation !== this._accountGeneration) {
                return null;
            }

            this._friends = next;
            this._renderFriends();

            return next;

        })();

        return this._friendsPending;

    }

    _openFriends() {

        if (typeof this.onNavigate === "function") {
            this.onNavigate("friends");
        }

    }

    _setDockFriendsBadge(count) {
        if (!this.dockFriendsBadgeEl) return;
        const text = notificationBadgeText(count);
        this.dockFriendsBadgeEl.textContent = text;
        this.dockFriendsBadgeEl.className =
            "p3d-home-dock__badge" +
            (text ? "" : " p3d-home-dock__badge--hidden");
    }

    _buildSocial() {

        const el = (t, c, x) => this._el(t, c, x);

        const social = el("div", "p3d-lobby__social");

        // ---- LIVE NOW ----
        const pulse = el("div", "p3d-lobby__pulse p3d-lobby__pulse--off");

        const tag = el("span", "p3d-lobby__pulse-tag", "LIVE NOW");

        const stats = el("span", "p3d-lobby__pulse-stats");

        this.pulseOnlineEl = el("span", "p3d-lobby__pulse-stat");
        this.pulsePlayingEl = el("span", "p3d-lobby__pulse-stat");

        stats.append(this.pulseOnlineEl, this.pulsePlayingEl);

        pulse.append(tag, stats);

        this.pulseEl = pulse;

        // ---- FRIENDS ----
        const friends = el("div", "p3d-lobby__friends");

        const head = el("div", "p3d-lobby__friends-head");

        this.friendsTitleEl = el("button", "p3d-lobby__friends-title", "FRIENDS");
        this.friendsTitleEl.type = "button";
        this.friendsTitleEl.addEventListener("click", () => this._openFriends());

        this.friendsMetaEl = el("span", "p3d-lobby__friends-meta");

        this.friendsAddButton = el("button", "p3d-lobby__friends-add", "+ ADD");
        this.friendsAddButton.type = "button";
        this.friendsAddButton.setAttribute?.("aria-label", "Add friends");
        this.friendsAddButton.addEventListener("click", () => this._openFriends());

        head.append(this.friendsTitleEl, this.friendsMetaEl, this.friendsAddButton);

        this.friendsListEl = el("div", "p3d-lobby__friends-list");

        friends.append(head, this.friendsListEl);

        this.friendsEl = friends;

        // ---- WATCH (§9): public high-stake live matches ----
        const watch = el("div", "p3d-lobby__watch p3d-lobby__watch--off");

        const watchHead = el("div", "p3d-lobby__watch-head");
        watchHead.append(
            el("span", "p3d-lobby__watch-title", "WATCH LIVE"),
            el("span", "p3d-lobby__watch-meta", "100+ USDT TABLES"));

        this.watchListEl = el("div", "p3d-lobby__watch-list");
        watch.append(watchHead, this.watchListEl);
        this.watchEl = watch;

        social.append(pulse, watch, friends);

        this.socialEl = social;

        this._renderPulse();
        this._renderWatch();
        this._renderFriends();

        return social;

    }

    /**
     * The server's public watch list (spectate:live), or null
     * for "not known". Only matches at or above the 100 USDT
     * floor are ever drawn - the server already filters, and
     * this view refuses to advertise a table below it even if
     * handed one. Names arrive masked from the server.
     */
    setWatchMatches(matches) {

        this._watchMatches = Array.isArray(matches)
            ? matches.filter((m) => m &&
                typeof m.matchId === "string" && m.matchId &&
                Number.isFinite(m.entryFeeUnits) &&
                m.entryFeeUnits >= 100_000_000 &&
                Array.isArray(m.players) && m.players.length === 2)
            : null;

        this._renderWatch();
        this._syncProtoHome();

    }

    _renderWatch() {

        if (!this.watchEl || !this.watchListEl) {
            return;
        }
        // Step450A: poll with same data keeps nodes.
        let watchSig = null;
        try {
            watchSig = JSON.stringify(
                this._watchMatches || null);
        } catch { watchSig = null; }
        if (watchSig !== null &&
                watchSig === this._watchSignature &&
                this.watchListEl.children &&
                (this.watchListEl.children.length ||
                    !(this._watchMatches || []).length)) {
            return;
        }
        this._watchSignature = watchSig;

        const el = (t, c, x) => this._el(t, c, x);
        const list = this.watchListEl;

        if (typeof list.replaceChildren === "function") {
            list.replaceChildren();
        } else {
            list.children = [];
        }

        const matches = typeof this.onWatchMatch === "function"
            ? (this._watchMatches || [])
            : [];

        this.watchEl.className = "p3d-lobby__watch" +
            (matches.length ? "" : " p3d-lobby__watch--off");

        for (const m of matches) {

            const names = m.players
                .map((player) => (player && player.username) || "Player")
                .join(" vs ");
            // Partner mark (§8, Wave 4) beside a masked seat
            // name; inert while nobody is marked.
            const partnerLabels = m.players
                .map((player) => partnerBadgeLabel(player));
            // Featured badge (plan §3, Wave 7): the seat's
            // slot-1 badge, chipped beside the masked name
            // exactly as the friends list chips it. The name
            // itself arrives masked and stays masked.
            const featuredBadges = m.players
                .map((player) => player &&
                    typeof player.featuredBadge === "string"
                    ? player.featuredBadge
                    : null);
            const watching = Number.isInteger(m.watcherCount) &&
                m.watcherCount > 0
                ? ` · ${m.watcherCount} watching`
                : "";

            const who = el("div", "p3d-lobby__watch-who");
            const namesEl = el("div", "p3d-lobby__watch-names");
            if (!partnerLabels.some(Boolean) &&
                !featuredBadges.some(Boolean)) {
                // Unmarked seats: one text node, as before.
                namesEl.textContent = names;
            } else m.players.forEach((player, i) => {
                if (i > 0) {
                    namesEl.appendChild(
                        el("span", null, " vs "));
                }
                namesEl.appendChild(el("span", null,
                    (player && player.username) || "Player"));
                if (featuredBadges[i]) {
                    const badgeChip = el(
                        "span",
                        "p3d-lobby__watch-featured-badge");
                    // Unknown ids paint nothing and the chip
                    // is dropped, as in the friends list.
                    if (paintBadge(badgeChip, featuredBadges[i])) {
                        namesEl.appendChild(el("span", null, " "));
                        namesEl.appendChild(badgeChip);
                    }
                }
                if (partnerLabels[i]) {
                    namesEl.appendChild(el("span", null, " "));
                    namesEl.appendChild(el(
                        "span", "p3d-lobby__partner-badge",
                        partnerLabels[i]));
                }
            });
            who.append(
                namesEl,
                el("div", "p3d-lobby__watch-sub",
                    `${money(m.entryFeeUnits)} table${watching}`));

            const button = el("button", "p3d-lobby__watch-btn",
                m.full ? "FULL" : "WATCH");
            button.type = "button";
            button.disabled = m.full === true;
            button.setAttribute?.("aria-label",
                `Watch ${names}, ${money(m.entryFeeUnits)} table`);
            button.addEventListener("click", () => {
                if (typeof this.onWatchMatch === "function") {
                    this.onWatchMatch(m);
                }
            });

            const row = el("div", "p3d-lobby__watch-row");
            row.append(who, button);
            list.appendChild(row);

        }

    }

    _renderFriends() {

        this._syncProtoHome();
        if (!this.friendsListEl) {
            return;
        }
        // Step450A: poll with same data keeps nodes.
        let friendsSig = null;
        try {
            friendsSig = JSON.stringify(this._friends);
        } catch { friendsSig = null; }
        if (friendsSig !== null &&
                friendsSig === this._friendsSignature &&
                this.friendsListEl.children &&
                this.friendsListEl.children.length) {
            return;
        }
        this._friendsSignature = friendsSig;

        const el = (t, c, x) => this._el(t, c, x);

        const list = this.friendsListEl;

        if (typeof list.replaceChildren === "function") {
            list.replaceChildren();
        } else {
            list.children = [];
        }

        const data = this._friends;

        this.friendsMetaEl.className = "p3d-lobby__friends-meta";

        if (!data) {

            // Not known (loading, failed or signed out): no count,
            // no "you have no friends" - just the way in.
            this.friendsMetaEl.textContent = "";
            this._setDockFriendsBadge(0);

            const invite = el("button", "p3d-lobby__friends-invite",
                "Find friends by name and see when they're online");
            invite.type = "button";
            invite.addEventListener("click", () => this._openFriends());
            list.appendChild(invite);

            return;

        }

        const online = data.friends.filter((f) => f.online === true).length;
        this._setDockFriendsBadge(
            Array.isArray(data.incoming) ? data.incoming.length : 0);

        if (data.incoming.length) {
            this.friendsMetaEl.textContent = data.incoming.length === 1
                ? "1 REQUEST"
                : `${data.incoming.length} REQUESTS`;
            this.friendsMetaEl.className += " p3d-lobby__friends-meta--alert";
        } else {
            this.friendsMetaEl.textContent = online ? `${online} ONLINE` : "";
        }

        if (!data.friends.length) {

            const invite = el("button", "p3d-lobby__friends-invite",
                data.incoming.length
                    ? "Someone wants to be your friend - tap to answer"
                    : "No friends yet - add one by name");
            invite.type = "button";
            invite.addEventListener("click", () => this._openFriends());
            list.appendChild(invite);

            return;

        }

        // The server's order: online first, then by name.
        for (const f of data.friends.slice(0, LOBBY_FRIENDS_SHOWN)) {

            const chip = el("button", "p3d-lobby__friend" +
                (f.online ? " p3d-lobby__friend--on" : ""));
            chip.type = "button";
            chip.setAttribute?.("aria-label",
                `${f.username}, ${f.online ? "online" : "offline"}`);
            chip.addEventListener("click", () => this._openFriends());

            const ava = el("span", "p3d-lobby__friend-ava",
                initialsFor(f.username));

            ava.appendChild(el("span", "p3d-lobby__friend-dot"));

            // Featured badge chip beside the name (plan §3,
            // Wave 4): slot 1 only, cosmetic; unknown ids and
            // an empty shelf draw nothing.
            const nameRow = el(
                "span", "p3d-lobby__friend-name-row");
            nameRow.appendChild(el(
                "span", "p3d-lobby__friend-name",
                f.username || "—"));
            if (f.featuredBadge) {
                const badgeChip = el(
                    "span", "p3d-lobby__featured-badge");
                if (paintBadge(badgeChip, f.featuredBadge)) {
                    nameRow.appendChild(badgeChip);
                }
            }
            chip.append(ava, nameRow);

            list.appendChild(chip);

        }

        const more = data.friends.length - LOBBY_FRIENDS_SHOWN;

        if (more > 0) {
            const rest = el("button", "p3d-lobby__friend p3d-lobby__friend--more");
            rest.type = "button";
            rest.addEventListener("click", () => this._openFriends());
            rest.append(el("span", "p3d-lobby__friend-ava", `+${more}`),
                el("span", "p3d-lobby__friend-name", "MORE"));
            list.appendChild(rest);
        }

    }

    // --------------------------------------------------------
    // Status and balance
    // --------------------------------------------------------

    /**
     * A short line under the rooms - "Not enough USDT", or
     * whatever the SERVER said went wrong.
     *
     * Never formats an amount and never invents a reason: it
     * prints what it is given.
     */
    setStatus(text) {

        if (!this.statusEl) {
            return "";
        }

        this.statusEl.className = "p3d-lobby__status";
        this.statusEl.textContent = text ? String(text) : "";

        this._popStatus(false);

        return this.statusEl.textContent;

    }

    /**
     * The status line is a toast near the top of the lobby
     * (2026-12-07; arenaTheme.js styles it). It used to sit under
     * the rooms, which on a phone is behind the bottom bar, so
     * "your entry is back in your balance" and "not enough USDT"
     * were written where nobody could see them.
     *
     * Each new message slides in again and fades after
     * STATUS_TOAST_MS (a BUSY one stays until it is replaced). The
     * text stays on the element when it fades - only its look
     * changes - so nothing that reads the line is affected.
     */
    _popStatus(busy) {

        const el = this.statusEl;

        clearTimeout(this._statusTimer);
        this._statusTimer = null;

        if (!el || !el.textContent) {
            return;
        }

        // Restart the slide-in for a message that replaces another.
        if (el.style) {
            el.style.animation = "none";
            void el.offsetWidth;
            el.style.animation = "";
        }

        if (busy) {
            return;
        }

        this._statusTimer = setTimeout(
            () => this._dismissStatus(), STATUS_TOAST_MS);

        // Never hold a test process open for a toast.
        if (this._statusTimer &&
            typeof this._statusTimer.unref === "function") {
            this._statusTimer.unref();
        }

    }

    _dismissStatus() {

        clearTimeout(this._statusTimer);
        this._statusTimer = null;

        const el = this.statusEl;

        if (!el || typeof el.className !== "string" ||
            el.className.includes("p3d-lobby__status--gone")) {
            return;
        }

        el.className += " p3d-lobby__status--gone";

    }

    /**
     * The safe path: a catalogue KEY, never a sentence.
     *
     * ---- WHY THIS EXISTS ALONGSIDE setStatus ----
     *
     * setStatus prints what it is given, and its own docstring
     * says that includes "whatever the SERVER said went wrong".
     * That was true and is the hazard: PaymentEventIngestion and
     * WithdrawalService both go to real trouble to return stable
     * CODES precisely so a client is never tempted to render the
     * detail - a constraint name, an internal id, a driver
     * message - and printing a server string here undoes that at
     * the last step.
     *
     * showFeedback cannot do that. It accepts a key, looks the
     * copy up in the shared catalogue, and an unknown key resolves
     * to SERVER_ERROR rather than to itself, so a bad call renders
     * "Something went wrong" and never a blank line or a symbol.
     *
     * setStatus is deliberately left in place and unchanged in
     * signature: AppShell calls it, and .p3d-lobby__status is
     * asserted in five Playwright specs. Callers move across as
     * they are next touched, under test.
     *
     * @param {string} key - a FEEDBACK key.
     * @param {object} [options]
     * @param {number} [options.shortfallUnits] - for
     *   INSUFFICIENT_BALANCE only. Omitted, null or unknown
     *   renders the unquantified copy; it is never shown as 0.
     * @returns {string} the text rendered.
     */
    showFeedback(key, options = {}) {

        if (!this.statusEl) {
            return "";
        }

        // Own properties only - see the note in Feedback.show().
        // Object.freeze does not detach Object.prototype, so
        // FEEDBACK.toString and friends are truthy and the
        // fallback below could never fire for them.
        const entry =
            Object.prototype.hasOwnProperty.call(FEEDBACK, key)
                ? FEEDBACK[key]
                : FEEDBACK.SERVER_ERROR;

        const text = key === "INSUFFICIENT_BALANCE"
            ? insufficientBalanceText(options.shortfallUnits)
            : key === "LEFT_KNOCKOUT"
                ? leftKnockoutText(options.refundedUnits)
                : entry.text;

        this.statusEl.className =
            `p3d-lobby__status p3d-lobby__status--${entry.tone}`;

        this.statusEl.textContent = text;

        this._popStatus(entry.tone === "busy");

        // Not enough funds, whether the lobby saw it first or the
        // server refused: take the player to Deposit - but only
        // when the server says deposits are open. While the rail
        // is off, the status line says so instead of opening a
        // form that can only refuse (2026-12-14).
        if (key === "INSUFFICIENT_BALANCE" &&
            this.moneyRails &&
            this.moneyRails.depositsEnabled !== true) {
            this.statusEl.textContent =
                text + " Deposits are coming soon.";
            return this.statusEl.textContent;
        }

        if (key === "INSUFFICIENT_BALANCE" &&
            typeof this.onDeposit === "function") {
            this.onDeposit({
                reason: "INSUFFICIENT_BALANCE",
                shortfallUnits: Number.isInteger(options.shortfallUnits)
                    ? options.shortfallUnits : null,
                entryFeeUnits: Number.isInteger(options.entryFeeUnits)
                    ? options.entryFeeUnits : null
            });
        }

        return text;

    }

    /**
     * Clears the line and its tone.
     *
     * @returns {string}
     */
    clearFeedback() {
        return this.setStatus("");
    }

    /** @returns {string} the tone class suffix on screen. */
    feedbackTone() {

        if (!this.statusEl) {
            return "";
        }

        for (const tone of Object.values(TONE)) {

            if (String(this.statusEl.className)
                .includes(`p3d-lobby__status--${tone}`)) {
                return tone;
            }

        }

        return "";

    }

    /**
     * Reads the authoritative balance.
     *
     * The number shown is whatever the server returned and
     * nothing else - no arithmetic, no cached value adjusted by a
     * payout. On failure the previous figure is replaced with
     * "Balance unavailable" rather than left on screen going
     * stale, and every room reverts to "affordability unknown"
     * rather than being locked on a guess.
     */
    refreshBalance() {

        if (this._pending) {
            return this._pending;
        }

        if (!this.walletClient ||
            typeof this.walletClient.getMyWallet !== "function") {

            this._showUnavailable();

            return Promise.resolve(null);

        }

        // A re-read with no known figure says so; a known
        // figure stays on screen until the server replaces it.
        if (!Number.isInteger(this._balanceUnits) &&
            this.balanceEl) {
            this._balanceState = "loading";
            this.balanceEl.textContent = BALANCE_LOADING;
        }

        const generation = this._accountGeneration;

        this._pending = (async () => {

            try {

                const result =
                    await this.walletClient.getMyWallet();

                if (generation !== this._accountGeneration) {
                    return null;
                }

                if (result && result.ok && result.wallet) {

                    this._showBalance(
                        result.wallet.availableBalance
                    );

                    return result;

                }

                // The reason - UNAUTHENTICATED, NETWORK,
                // MALFORMED - is deliberately not shown. It tells
                // the player nothing useful and can leak state.
                this._showUnavailable();

                return null;

            } catch {

                if (generation === this._accountGeneration) {
                    this._showUnavailable();
                }

                return null;

            } finally {

                if (generation === this._accountGeneration) {
                    this._pending = null;
                }

            }

        })();

        return this._pending;

    }

    _showBalance(units) {

        const before = this._balanceUnits;

        this._balanceUnits = Number.isInteger(units) ? units : null;
        this._balanceState = Number.isFinite(units)
            ? "known" : "unavailable";

        if (this.balanceEl) {

            // A known balance that changed rolls to the new figure
            // (2026-12-07); anything else is written at once.
            if (Number.isInteger(before) && Number.isInteger(units) &&
                before !== units) {

                this._rollBalance(before, units);

            } else {

                this._rollToken = null;

                this.balanceEl.textContent = Number.isFinite(units)
                    ? money(units)
                    : BALANCE_UNAVAILABLE;

            }

        }

        // Re-evaluate every room against the new figure.
        this._resetRoomLabels();

        this._applyAll();
        this._syncProtoHome();

    }

    /**
     * The balance counts from what it was to what the server now
     * says, in about 0.6 s, and glows lime when it went up or red
     * when it went down (arenaTheme.js). The last frame writes
     * money(to) itself, so the figure left on screen is exactly the
     * server's; the frames before it are display only, in whole
     * 0.01 USDT steps. With no requestAnimationFrame (the DOM-free
     * tests) or on a device that asks for reduced motion, the new
     * figure is written at once.
     */
    _rollBalance(from, to) {

        const el = this.balanceEl;
        const final = money(to);

        const raf = typeof requestAnimationFrame === "function"
            ? requestAnimationFrame
            : null;

        let reduce = false;

        try {
            reduce = typeof matchMedia === "function" &&
                matchMedia("(prefers-reduced-motion: reduce)").matches;
        } catch {
            reduce = false;
        }

        const token = {};
        this._rollToken = token;

        if (!raf || reduce) {
            el.textContent = final;
            return;
        }

        // Restart the glow even when it goes the same way twice.
        const base = "p3d-lobby__value";
        el.className = base;
        void el.offsetWidth;
        el.className = `${base} ${base}--${to > from ? "up" : "down"}`;

        const DURATION_MS = 600;
        const STEP_UNITS = 10_000;
        let start = null;

        const frame = (now) => {

            if (this._rollToken !== token) {
                return;
            }

            if (start === null) {
                start = now;
            }

            const t = Math.min(1, (now - start) / DURATION_MS);

            if (t >= 1) {
                el.textContent = final;
                return;
            }

            const eased = 1 - Math.pow(1 - t, 3);
            const shown = from + Math.round((to - from) * eased /
                STEP_UNITS) * STEP_UNITS;

            el.textContent = money(shown);

            raf(frame);

        };

        raf(frame);

    }

    _showUnavailable() {

        this._rollToken = null;

        this._balanceUnits = null;
        this._balanceState = "unavailable";

        if (this.balanceEl) {
            this.balanceEl.textContent = BALANCE_UNAVAILABLE;
        }

        this._resetRoomLabels();

        this._applyAll();
        this._syncProtoHome();

    }

    /**
     * Every tier with its prize and affordability, for callers
     * that want to render the same data elsewhere - the searching
     * screen, or the 3D environment hook.
     */
    describeRooms() {
        return describeStakes(this._balanceUnits);
    }

    /**
     * Clears the session and hands back to the shell.
     *
     * No socket teardown, no ViewState change, no reload - all of
     * those belong to whoever owns the application.
     */
    /**
     * Forget everything that belonged to the signed-in
     * account, in state AND in the DOM, so the next account
     * on this device starts from dashes - never the previous
     * player's name, UID, balance, coins, season, league,
     * rewards, streak, friends, watch list, unread badge or
     * admin entry. Bumping the generation also voids every
     * account-scoped refresh still in flight (their answers
     * are dropped on arrival) and freeing the de-dupe slots
     * lets the next account's own reads run at once instead
     * of joining the previous player's promise.
     *
     * Called by logout() below and by AppShell when the
     * session expires server-side (revoked elsewhere), which
     * reaches the sign-in screen without logout() running.
     * Device-level state (money rails, fee figures) is not
     * account state and stays.
     */
    clearAccountState() {

        this._accountGeneration += 1;
        this._pending = null;
        this._friendsPending = null;
        this._notificationPending = null;
        this._activityPending = null;

        this.selectedModeId = DEFAULT_MODE_ID;
        this.activeVenueId = null;
        this._lastPlay = null;

        // Identity, including the header/footer/drawer DOM
        // setIdentity() painted - nulling the fields alone
        // left the previous name and UID on screen.
        this._identity = null;
        this._uid = null;
        if (this.avatarEl) this.avatarEl.textContent = "8";
        if (this.identityNameEl) {
            this.identityNameEl.textContent = "8BALLX";
        }
        if (this.identityLevelEl) {
            this.identityLevelEl.textContent = "PLAYER";
        }
        if (this.xpTextEl) this.xpTextEl.textContent = "— XP";
        if (this.xpFillEl && this.xpFillEl.style) {
            this.xpFillEl.style.width = "0%";
        }
        if (this.uidEl) this.uidEl.textContent = "UID —";
        if (this.userEl) this.userEl.textContent = "Player";
        if (this.drawer &&
            typeof this.drawer.setIdentity === "function") {
            this.drawer.setIdentity({});
        }

        // The admin reported-messages entry was revealed for
        // THIS account's role; the next account starts hidden
        // until its own probe says otherwise.
        this.setAdminReportsVisible(false);

        // Setters, not bare nulls: each repaints its DOM and
        // the prototype home from the cleared state.
        this.setCoins(null);
        this.setSeasonProgress(null);
        this.setStreak(null);
        this.setLeague(null);
        this.setRewardsState(null);
        this.setNotificationUnread(null);

        this._friends = null;
        this._friendsSignature = null;
        this._renderFriends();

        this._watchMatches = null;
        this._watchSignature = null;
        this._renderWatch();

        // The next player sees no counts until their own arrive.
        this._activity = null;
        this._online = null;
        this._activityAt = null;
        this._activityStale = false;
        this._renderActivity();

        this._showUnavailable();
        this.setStatus("");

        if (this.protoPopups) this.protoPopups.closeAll();
        if (this.drawer) this.drawer.close();
        this._syncProtoHome();

        this.showModes();

    }

    logout() {

        if (this.authClient &&
            typeof this.authClient.logout === "function") {

            this.authClient.logout();

        }

        this.clearAccountState();

        if (typeof this.onLogout === "function") {
            this.onLogout();
        }

    }

}

export { BALANCE_LOADING, BALANCE_UNAVAILABLE };
