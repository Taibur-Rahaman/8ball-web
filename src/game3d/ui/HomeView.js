// ============================================================
// HOME VIEW ADAPTER (Wave 25, 2026-12-17)
// ============================================================
//
// Adapted from Claude's 8BallX_home_lobby.html design file.
// That file's contract is kept, its demo data is NOT:
//   - every control carries data-action="<poolhome action>"
//     (play.1v1, shop, wallet.add, chat.open, rewards.collect…)
//   - PoolHome.update({demo:false, wallet, profile, league})
//     becomes LobbyView.updateHome({...}) here; null renders
//     as a dash, never an invented figure
//   - CONFIG.depositsEnabled comes from the server money
//     rails (LobbyView.setMoneyRails), stake currency is the
//     real one (USDT venue entries, StakeConfig), platform
//     fee text comes from StakeConfig
//
// This module is data + pure helpers + the Wave-25 CSS.
// LobbyView owns the DOM and every handler, reusing its
// existing guarded play/venue/navigation paths. Nothing
// here navigates, charges, or names a stake.

/**
 * Claude poolhome:action -> existing LobbyView destination.
 * kind "nav" goes through onNavigate(id) (cannot carry a
 * stake); kind "home" is handled on the home screen itself.
 */
import {
    slotUrl, brandLogoImage, guardBrandImage
} from "./branding.js";
import {
    tabUid, paintTab, wireTabKeys, wireTabPanel
} from "./tablist.js";
import { glossyIconEl, SETTINGS_GEAR_SVG }
    from "./glossyIcons.js";
import { tabIconName, paintGlyphIcon, emptyArtEl }
    from "./resourceArt.js";
import { paintAvatar, isAvatar } from "./avatars.js";
import { seasonStage } from "./seasonAssets.js";
import { DOCK_CSS_VARS } from "./PageNav.js";
import { dockFace } from "./dock.js";
import { displayUid }
    from "../../../shared/identity/publicUid.js";
import {
    normalizeMoneyRails, sandboxDepositOpen,
    moneyStatusLine
} from "./moneyCopy.js";

export const POOLHOME_ACTIONS = Object.freeze({
    "home": Object.freeze({ kind: "home", id: "play" }),
    "profile": Object.freeze({ kind: "nav", id: "profile" }),
    "uid.copy": Object.freeze({ kind: "home", id: "uid.copy" }),
    "shop": Object.freeze({ kind: "nav", id: "shop" }),
    "wallet": Object.freeze({ kind: "nav", id: "wallet" }),
    "wallet.add": Object.freeze({ kind: "home", id: "wallet.add" }),
    "settings": Object.freeze({ kind: "nav", id: "settings" }),
    "settings.toggle": Object.freeze({ kind: "nav", id: "settings" }),
    "support": Object.freeze({ kind: "nav", id: "settings" }),
    "play.1v1": Object.freeze({ kind: "home", id: "play.1v1" }),
    "play.special": Object.freeze({ kind: "home", id: "special" }),
    "tournaments": Object.freeze({ kind: "nav", id: "tournament" }),
    "challenges": Object.freeze({ kind: "nav", id: "challenges" }),
    "challenge.open": Object.freeze({ kind: "nav", id: "challenges" }),
    "venue.select": Object.freeze({ kind: "home", id: "venue.select" }),
    "venue.prev": Object.freeze({ kind: "home", id: "venue.prev" }),
    "venue.next": Object.freeze({ kind: "home", id: "venue.next" }),
    "leaderboards": Object.freeze({ kind: "nav", id: "leaderboard" }),
    "pass": Object.freeze({ kind: "nav", id: "seasons" }),
    "rewards.collect": Object.freeze({ kind: "home", id: "rewards.collect" }),
    "rewards": Object.freeze({ kind: "nav", id: "rewards" }),
    "mail": Object.freeze({ kind: "nav", id: "notifications" }),
    "friends": Object.freeze({ kind: "nav", id: "friends" }),
    "invite": Object.freeze({ kind: "nav", id: "affiliate" }),
    "cues": Object.freeze({ kind: "nav", id: "cues" }),
    "clubs": Object.freeze({ kind: "nav", id: "clubs" }),
    "chat.open": Object.freeze({ kind: "nav", id: "chat" }),
    "coach": Object.freeze({ kind: "nav", id: "coach" }),
    "replays": Object.freeze({ kind: "nav", id: "replays" }),
    "more": Object.freeze({ kind: "home", id: "more" })
});

export function resolvePoolHomeAction(action) {
    return POOLHOME_ACTIONS[action] || null;
}

/** Bottom dock tiles (Claude dock-right), real destinations. */
export const DOCK_TILES = Object.freeze([
    Object.freeze({ action: "mail", id: "notifications",
        icon: "mail", label: "MAIL" }),
    Object.freeze({ action: "leaderboards", id: "leaderboard",
        icon: "leaderboard", label: "LEAGUE" }),
    Object.freeze({ action: "cues", id: "cues",
        icon: "cues", label: "CUES" }),
    Object.freeze({ action: "clubs", id: "clubs",
        icon: "clubs", label: "CLUBS" })
]);

/** Right-rail promo tiles. Words only - no invented figures. */
export const PROMO_TILES = Object.freeze([
    Object.freeze({ action: "clubs", id: "clubs", icon: "clubs",
        title: "CLUB CLASH", sub: "Team up, climb the club table" }),
    Object.freeze({ action: "cues", id: "cues", icon: "cues",
        title: "YOUR CUE", sub: "Force, aim and time - equip in Cues" }),
    Object.freeze({ action: "invite", id: "affiliate",
        icon: "affiliate", title: "INVITE FRIENDS",
        sub: "Share your invite link" })
]);

/**
 * Right-rail timed tiles. No countdown is shown unless the
 * server supplied an end time (setHomeTimed); the tile is a
 * real door either way.
 */
export const TIMED_TILES = Object.freeze([
    Object.freeze({ action: "challenges", id: "challenges",
        icon: "challenges", title: "CHALLENGES",
        sub: "Duels & king of the table" }),
    Object.freeze({ action: "tournaments", id: "tournament",
        icon: "tournament", title: "KNOCKOUTS",
        sub: "Knockout brackets" }),
    Object.freeze({ action: "coach", id: "coach", icon: "coach",
        title: "COACH & DRILLS", sub: "Practice free, learn the table" })
]);

/** Null/unknown renders as a dash (Claude update contract). */
export function dash(value) {
    if (value === null || value === undefined || value === "" ||
        (typeof value === "number" && !Number.isFinite(value))) {
        return "—";
    }
    return String(value);
}

/**
 * Font size (em) for a venue short name inside a fixed-width
 * card/tile: long names (Manhattan, Las Vegas) scale down
 * instead of being cut with an ellipsis. Pure, pinned by
 * Wave27QuickMatchKnockoutsTest.
 */
export function venueNameFontEm(name, baseEm = 1.4) {
    const len = String(name || "").trim().length;
    if (!len) return baseEm;
    return Math.max(0.95,
        Math.min(baseEm, baseEm * 7 / len));
}

/** "3d 21h" / "1h 3m" / "4m" left, or "—" without a real end. */
export function countdownLabel(endsAt, now = Date.now()) {
    const end = typeof endsAt === "number" ? endsAt
        : (typeof endsAt === "string" ? Date.parse(endsAt) : NaN);
    if (!Number.isFinite(end)) return "—";
    const ms = end - now;
    if (ms <= 0) return "ended";
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d >= 7) return `${Math.floor(d / 7)}w ${d % 7}d left`;
    if (d >= 1) return `${d}d ${h}h left`;
    if (h >= 1) return `${h}h ${m}m left`;
    return `${m}m left`;
}

/**
 * League rows around the player (Claude left panel), from the
 * server's entries verbatim. Entry shape (LeagueClient):
 * { id, username, position, points }. No player row -> the
 * top rows; no entries -> [] (honest empty state upstream).
 */
export function leagueRowsAround(entries, myId, want = 7) {
    const list = (Array.isArray(entries) ? entries : [])
        .filter((e) => e && typeof e === "object");
    if (!list.length) return [];
    const meAt = myId
        ? list.findIndex((e) => String(e.id) === String(myId))
        : -1;
    if (meAt === -1) return list.slice(0, want);
    let from = meAt;
    let to = meAt;
    if (to < list.length - 1) to += 1;
    while (to - from + 1 < want && from > 0) from -= 1;
    while (to - from + 1 < want && to < list.length - 1) to += 1;
    return list.slice(from, to + 1);
}

/**
 * COLLECT wheel state from RewardsClient.me() verbatim:
 * { claimedToday, todayReward, streak, coins }. Unknown ->
 * "unknown" (dash); never claims readiness the server
 * did not report.
 */
/**
 * League prize line from the server reward verbatim
 * (LeagueService overview: { name, top, minMatches }).
 * "Top 3: League Medal · 5+ matches"; null without a real
 * reward name, so the panel hides the line instead of
 * inventing a prize or showing a dash.
 */
export function leaguePrizeLabel(reward) {
    if (!reward || typeof reward !== "object" ||
        typeof reward.name !== "string" || !reward.name.trim()) {
        return null;
    }
    const top = Number.isInteger(reward.top) && reward.top > 0
        ? `Top ${reward.top}: ` : "";
    const min = Number.isInteger(reward.minMatches) &&
        reward.minMatches > 0
        ? ` · ${reward.minMatches}+ matches` : "";
    return `${top}${reward.name.trim()}${min}`;
}

export function rewardCollectState(me) {
    if (!me || typeof me !== "object") {
        return Object.freeze({ state: "unknown", label: "—",
            sub: "FREE REWARDS" });
    }
    if (me.claimedToday === true) {
        return Object.freeze({ state: "claimed",
            label: "CLAIMED", sub: "Come back tomorrow" });
    }
    if (me.claimedToday === false || me.todayReward) {
        return Object.freeze({ state: "ready",
            label: "COLLECT", sub: "Daily reward ready" });
    }
    return Object.freeze({ state: "unknown", label: "—",
        sub: "FREE REWARDS" });
}

// ------------------------------------------------------------
// Wave-25 home CSS, adapted from the Claude file and scoped
// under .p3d-lobby so it cannot leak into other screens.
// Skin tokens read the site --arena-* vars with the staging
// fallbacks (#070a07 / #070a07 / #eef1e8, lime actions).
// Landscape-first three columns; portrait stacks.
// ------------------------------------------------------------
export const HOME_CSS = `
.p3d-lobby__card { width: min(1280px, 98vw); max-height: 96dvh;
    background: var(--arena-bg, #070a07); color: var(--arena-text, #eef1e8);
    font-family: var(--arena-font-body, "Barlow", system-ui, sans-serif);
    border: 1px solid rgba(198,255,90,.22); border-radius: 18px;
    overflow-y: auto; }
.p3d-lobby__header { display: flex; align-items: center; gap: 10px;
    flex-wrap: wrap; }
.p3d-home-brand { display: inline-flex; align-items: center; gap: 8px;
    background: none; border: 0; cursor: pointer; color: inherit;
    font: 800 26px/1 var(--arena-font-display, "Barlow Condensed", sans-serif);
    letter-spacing: .04em; padding: 4px; }
.p3d-home-brand__ball { width: 34px; height: 34px; border-radius: 50%;
    display: grid; place-items: center; color: #0b0b0b; font-size: 17px;
    background: radial-gradient(circle at 38% 32%, #fff 0 34%, #1c1f1d 36% 100%);
    border: 1.5px solid var(--arena-lime, #C6FF5A); }
.p3d-lobby__identity { display: inline-flex; align-items: center; gap: 10px;
    background: var(--arena-card-1, #070a07); color: inherit; cursor: pointer;
    border: 1px solid rgba(237,239,232,.16); padding: 6px 12px 6px 6px;
    clip-path: polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px); }
.p3d-lobby__avatar { width: 42px; height: 42px; display: grid;
    place-items: center; font: 800 19px/1 var(--arena-font-display, sans-serif);
    background: var(--arena-card-2, #0F130E); color: var(--arena-lime, #C6FF5A);
    clip-path: polygon(8px 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%,0 8px); }
.p3d-home-xp { display: flex; align-items: center; gap: 7px;
    font-size: 11px; opacity: .85; }
.p3d-home-xp__bar { width: 92px; height: 6px; border-radius: 999px;
    background: rgba(237,239,232,.16); overflow: hidden; display: inline-block; }
.p3d-home-xp__fill { display: block; height: 100%; width: 0%;
    background: var(--arena-lime, #C6FF5A); }
.p3d-home-uid { display: inline-flex; align-items: center; gap: 5px;
    font-size: 11px; opacity: .75; }
.p3d-home-uid-copy { background: none; border: 1px solid rgba(237,239,232,.25);
    color: inherit; border-radius: 6px; cursor: pointer; padding: 2px 7px;
    font-size: 11px; }
.p3d-home-shop { display: inline-flex; flex-direction: column; gap: 3px;
    margin-inline: auto; }
.p3d-home-shop__btn { background: var(--arena-card-2, #0F130E); color: inherit;
    border: 1px solid rgba(247,210,80,.5); cursor: pointer; padding: 7px 22px;
    font: 800 19px/1 var(--arena-font-display, "Barlow Condensed", sans-serif);
    letter-spacing: .08em;
    clip-path: polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px); }
.p3d-home-demo { display: none; font: 700 11px/1 var(--arena-font-body, sans-serif);
    letter-spacing: .12em; color: #F2C14E; border: 1px solid rgba(242,193,78,.6);
    border-radius: 4px; padding: 2px 4px; margin-left: 6px; vertical-align: middle; }
.p3d-home-demo--show { display: inline-block; }
.p3d-lobby__body { display: grid; gap: 12px; align-items: start;
    grid-template-columns: minmax(210px, .85fr) minmax(0, 1.7fr) minmax(220px, .95fr);
    grid-template-areas: "league centre right" "dock dock dock"; }
.p3d-home-league { grid-area: league; }
.p3d-lobby__main { grid-area: centre; min-width: 0; }
.p3d-home-right { grid-area: right; display: flex; flex-direction: column; gap: 10px; }
.p3d-home-dock { grid-area: dock; }
.p3d-lobby--venue-step .p3d-lobby__body {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: "centre"; }
.p3d-lobby--venue-step .p3d-home-league,
.p3d-lobby--venue-step .p3d-home-right,
.p3d-lobby--venue-step .p3d-home-dock,
.p3d-lobby--venue-step .p3d-home-venues,
.p3d-lobby--venue-step .p3d-lobby__special-btn,
.p3d-lobby--venue-step .p3d-lobby__special,
.p3d-lobby--venue-step .p3d-lobby__rules,
.p3d-lobby--venue-step .p3d-lobby__social { display: none; }
.p3d-home-panel { background: var(--arena-card-1, #070a07);
    border: 1px solid rgba(198,255,90,.2); padding: 14px;
    clip-path: polygon(14px 0,100% 0,100% calc(100% - 14px),calc(100% - 14px) 100%,0 100%,0 14px); }
.p3d-home-panel__kicker { font: 700 11px/1 var(--arena-font-body, sans-serif);
    letter-spacing: .16em; opacity: .65; text-transform: uppercase; }
.p3d-home-league__div { font: 800 30px/1.1 var(--arena-font-display, "Barlow Condensed", sans-serif);
    color: var(--arena-gold, #F7D250); }
.p3d-home-league__stats { display: flex; gap: 18px; margin: 10px 0;
    font-size: 12px; }
.p3d-home-league__stats b { display: block; font-size: 17px; }
.p3d-home-league__rows { list-style: none; margin: 0; padding: 0; }
.p3d-home-league__row { display: flex; gap: 9px; align-items: center;
    padding: 6px 8px; border-top: 1px solid rgba(237,239,232,.08);
    font-size: 13px; }
.p3d-home-league__row--me { background: rgba(198,255,90,.13);
    color: var(--arena-lime, #C6FF5A); font-weight: 700; }
.p3d-home-league__rank { width: 30px; opacity: .75; }
.p3d-home-league__name { flex: 1; min-width: 0; overflow: hidden;
    text-overflow: ellipsis; white-space: nowrap; }
.p3d-home-league__empty { font-size: 13px; opacity: .7; padding: 12px 4px;
    line-height: 1.5; }
.p3d-home-league__more, .p3d-home-tile { width: 100%; text-align: left;
    background: var(--arena-card-2, #0F130E); color: inherit; cursor: pointer;
    border: 1px solid rgba(237,239,232,.16); padding: 11px 13px; margin-top: 10px;
    clip-path: polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px); }
.p3d-home-tile { margin-top: 0; display: flex; gap: 11px; align-items: center; }
.p3d-home-tile__icon { width: 24px; height: 24px; flex: none;
    color: var(--arena-lime, #C6FF5A); display: inline-flex; }
.p3d-home-tile__icon svg { width: 100%; height: 100%; }
.p3d-home-tile__title { display: block;
    font: 800 18px/1.05 var(--arena-font-display, "Barlow Condensed", sans-serif);
    letter-spacing: .05em; }
.p3d-home-tile__sub { display: block; font-size: 12px; opacity: .72;
    margin-top: 2px; }
.p3d-lobby__season { display: block; width: 100%; text-align: left;
    background: linear-gradient(120deg, rgba(198,255,90,.16), var(--arena-card-1, #070a07));
    color: inherit; cursor: pointer; border: 1px solid rgba(198,255,90,.4);
    padding: 13px;
    clip-path: polygon(12px 0,100% 0,100% calc(100% - 12px),calc(100% - 12px) 100%,0 100%,0 12px); }
.p3d-home-venues { margin: 4px 0 14px; }
.p3d-home-venues__head { display: flex; justify-content: space-between;
    align-items: baseline; margin-bottom: 8px; }
.p3d-home-venues__track { display: flex; gap: 9px; overflow-x: auto;
    padding-bottom: 8px; scroll-snap-type: x proximity; }
.p3d-home-venue { flex: 0 0 148px; scroll-snap-align: start; text-align: left;
    background: var(--arena-card-1, #070a07); color: inherit; cursor: pointer;
    border: 1px solid rgba(198,255,90,.22); padding: 11px 12px;
    clip-path: polygon(11px 0,100% 0,100% calc(100% - 11px),calc(100% - 11px) 100%,0 100%,0 11px); }
.p3d-home-venue__name { display: block; min-height: 34px;
    font: 800 16px/1.05 var(--arena-font-display, "Barlow Condensed", sans-serif);
    letter-spacing: .04em; }
.p3d-home-venue__row { display: flex; justify-content: space-between;
    font-size: 11px; opacity: .85; margin-top: 5px; }
.p3d-home-venue__row b { color: var(--arena-gold, #F7D250); }
.p3d-home-venue__rules { display: block; font-size: 11px; opacity: .6;
    margin-top: 7px; letter-spacing: .06em; text-transform: uppercase; }
.p3d-home-dock { display: flex; gap: 10px; align-items: stretch;
    flex-wrap: wrap; background: var(--arena-card-1, #070a07);
    border: 1px solid rgba(237,239,232,.14); padding: 10px;
    clip-path: polygon(14px 0,100% 0,100% calc(100% - 14px),calc(100% - 14px) 100%,0 100%,0 14px); }
.p3d-lobby__chatbar-slot { flex: 1 1 260px; min-width: 220px;
    display: flex; align-items: center; }
.p3d-lobby__chatbar-slot .p3d-chatbar { position: relative; left: auto;
    bottom: auto; max-width: none; width: 100%; }
.p3d-home-dock__btn { position: relative; display: inline-flex;
    flex-direction: column; align-items: center; justify-content: center;
    gap: 3px; min-width: 74px; min-height: 58px; padding: 8px 10px;
    background: var(--arena-card-2, #0F130E); color: inherit; cursor: pointer;
    border: 1px solid rgba(237,239,232,.18);
    font: 800 14px/1 var(--arena-font-display, "Barlow Condensed", sans-serif);
    letter-spacing: .07em;
    clip-path: polygon(9px 0,100% 0,100% calc(100% - 9px),calc(100% - 9px) 100%,0 100%,0 9px); }
.p3d-home-dock__btn .p3d-lobby__nav-icon { width: 22px; height: 22px;
    display: inline-flex; color: var(--arena-lime, #C6FF5A); }
.p3d-home-dock__btn svg { width: 100%; height: 100%; }
.p3d-home-dock__badge { position: absolute; top: 3px; right: 5px;
    min-width: 19px; height: 19px; padding: 0 5px; border-radius: 999px;
    background: var(--arena-lime, #C6FF5A); color: #0B0F05;
    font: 800 11px/19px var(--arena-font-body, sans-serif); text-align: center; }
.p3d-home-dock__badge--hidden { display: none; }
.p3d-home-collect { min-width: 104px; border-color: rgba(247,210,80,.65);
    background: radial-gradient(circle at 50% 0%, rgba(247,210,80,.28), var(--arena-card-2, #0F130E) 72%); }

.p3d-home-collect__sub { font: 600 11px/1 var(--arena-font-body, sans-serif);
    letter-spacing: .04em; opacity: .75; text-transform: none; }
.p3d-home-invite { border-color: rgba(198,255,90,.55); }
.p3d-lobby__mode--big { min-height: clamp(120px, 17vw, 168px); }
.p3d-lobby__mode--big .p3d-lobby__mode-name {
    font-family: var(--arena-font-display, "Barlow Condensed", sans-serif);
    font-size: clamp(34px, 6vw, 54px); letter-spacing: .03em; }
.p3d-lobby__special-btn { font-family: var(--arena-font-display, "Barlow Condensed", sans-serif);
    letter-spacing: .06em; }
@media (max-width: 980px) {
    .p3d-lobby__body { grid-template-columns: minmax(0, 1fr);
        grid-template-areas: "centre" "right" "league" "dock"; }
    .p3d-home-shop { margin-inline: 0; }
}
@media (orientation: portrait) and (max-width: 640px) {
    .p3d-lobby__card { width: 100vw; max-height: 100dvh; border-radius: 0; }
    .p3d-home-dock__btn { min-width: 62px; flex: 1 1 62px; }
    .p3d-lobby__chatbar-slot { flex-basis: 100%; order: 9; }
}
@media (prefers-reduced-motion: reduce) {
    .p3d-home-venues__track { scroll-behavior: auto; }
}
`;

// ============================================================
// WAVE 26 GROUP 1: prototype home (Claude 2026-12-17) DOM.
// Markup/classes mirror homeHTML in the prototype file; the
// .px stylesheet is protoTheme.js (foundation). Sprites from
// the prototype are not in the foundation sheet, so icons are
// the app's own NAV_ICONS line drawings at prototype sizes,
// avatars are the player's initial, venue thumbs are
// venueArt.js scenes. Data is fed by LobbyView._syncProtoHome
// from server-reported state only; absent data is a dash.
// ============================================================

/** Part A screen ids (A1-A27; A20 chat is ChatDrawer). */
export const PROTO_PART_A = Object.freeze([
    "profile-pop", "copy-uid", "shop", "deposit-soon",
    "wallet-pop", "buy-coins", "mail-drawer", "settings-pop",
    "menu", "league-pop", "play-setup", "formats", "venue",
    "special", "practice", "season-pop", "event", "promo",
    "timed", "chat", "friends-pop", "collect", "leaderboard",
    "invite-pop", "player", "challenge-join", "gift",
    "cue-detail", "challenge-create"
]);

/** Prototype icon name -> NAV_ICONS key in LobbyView. */
export const PROTO_ICON_ALIAS = Object.freeze({
    coin: "wallet", chip: "rewards", bag: "shop",
    gear: "settings", trophy: "tournament", target: "coach",
    crest: "seasons", crestB: "seasons", crestS: "seasons",
    crestD: "seasons", chat: "chat", friends: "friends",
    gift: "rewards", wheel: "rewards", shield: "clubs",
    cue: "cues", podium: "leaderboard", mail: "mail",
    bell: "notifications",
    bolt: "challenges", ball8: "play", cueball: "play",
    star: "special", crown: "special", lock: "clubs",
    menu: "more"
});

const PROTO_EXTRA_CSS = `
/* Step 289 (2026-12-22): dead prototype quick-match/
   venue-chip/chat-slot classes pruned (selector-only,
   no dynamic construction); live rules unchanged. */
/* Step 297 (2026-12-22): dead .tile/.nav .px-ic,
   .hero .bg svg and .dock .p3d-chatbar (x3) rules
   removed - no production markup assigns bare
   tile/nav/hero/dock (Final fh-/p3d- classes instead),
   no dynamic construction can produce them; the live
   chatbar sizing is .fh .fh-chat-slot>.p3d-chatbar. */
.px .px-ic{display:inline-flex;flex:none;color:var(--li)}
.px .px-ic svg{width:100%;height:100%;display:block}
.px .pill .px-ic{color:var(--go)}
.px .avw .px-av{display:grid;place-items:center;width:100%;height:100%;
  font:800 1.9em/1 var(--fc);color:var(--li)}
.px .vn{overflow:hidden;background:#070a07}
.px .vn svg{width:100%;height:100%;display:block}
.px .px-cue{display:block;width:100%;height:.9em;border-radius:.45em;
  background:linear-gradient(90deg,#3a2a18,#c9a44a 55%,var(--li));
  box-shadow:0 .4em .5em rgba(0,0,0,.7)}
.px .px-banner{position:absolute;top:5.6em;left:50%;
  transform:translateX(-50%);z-index:30;max-width:92%}
.px .px-banner:empty{display:none}
.px .tst{z-index:120}
/* Wave 27 Group A: Quick Match tile (merged prototype QM).
   Venue name wraps/scales in full - never ellipsis-cut. */

`;

let protoExtraDone = false;
export function ensureProtoExtraCss(doc) {
    if (protoExtraDone || !doc || !doc.head ||
        typeof doc.createElement !== "function") return;
    if (typeof doc.getElementById === "function" &&
        doc.getElementById("px-extra-style")) {
        protoExtraDone = true;
        return;
    }
    protoExtraDone = true;
    const style = doc.createElement("style");
    style.id = "px-extra-style";
    style.textContent = PROTO_EXTRA_CSS;
    doc.head.appendChild(style);
}

/**
 * Tiny DOM builder (the test stub has no innerHTML parser, and
 * user text must never reach innerHTML). Children: nodes,
 * strings, nested arrays, null/false skipped.
 * opts: {attrs, on:{click}, style:{}, dataset, disabled, type,
 *        ariaLabel, title, value, placeholder}
 */
export function protoEl(doc, tag, className, children, opts = {}) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (opts.type) node.type = opts.type;
    if (opts.disabled) node.disabled = true;
    if (opts.title && node.setAttribute) {
        node.setAttribute("title", opts.title);
    }
    if (opts.ariaLabel && node.setAttribute) {
        node.setAttribute("aria-label", opts.ariaLabel);
    }
    if (opts.attrs) {
        for (const [k, v] of Object.entries(opts.attrs)) {
            if (v !== null && v !== undefined && node.setAttribute) {
                node.setAttribute(k, String(v));
            }
        }
    }
    if (opts.dataset) {
        if (!node.dataset) node.dataset = {};
        for (const [k, v] of Object.entries(opts.dataset)) {
            node.dataset[k] = String(v);
            if (node.setAttribute) {
                node.setAttribute(
                    "data-" + k.replace(/[A-Z]/g,
                        (c) => "-" + c.toLowerCase()), String(v));
            }
        }
    }
    if (opts.style && node.style) {
        for (const [k, v] of Object.entries(opts.style)) {
            if (k.startsWith("--")) {
                if (typeof node.style.setProperty === "function") {
                    node.style.setProperty(k, String(v));
                } else {
                    node.style[k] = String(v);
                }
            } else {
                node.style[k] = v;
            }
        }
    }
    if (opts.value !== undefined) node.value = opts.value;
    if (opts.placeholder !== undefined) {
        node.placeholder = opts.placeholder;
        if (node.setAttribute) {
            node.setAttribute("placeholder", opts.placeholder);
        }
    }
    if (opts.on) {
        for (const [ev, fn] of Object.entries(opts.on)) {
            if (typeof node.addEventListener === "function") {
                node.addEventListener(ev, fn);
            }
        }
    }
    const add = (child) => {
        if (child === null || child === undefined ||
            child === false) return;
        if (Array.isArray(child)) { child.forEach(add); return; }
        if (typeof child === "object") {
            node.appendChild(child);
        } else {
            node.appendChild(
                protoEl(doc, "span", null, null, {}));
            node.children[node.children.length - 1].textContent =
                String(child);
        }
    };
    if (typeof children === "string" ||
        typeof children === "number") {
        node.textContent = String(children);
    } else if (children) {
        add(children);
    }
    return node;
}

/**
 * Step 239 (backlog A10): numeric size/width params for the
 * icon/glyph helpers below are interpolated into markup or
 * style strings. Every current caller passes a literal, so
 * this is hardening only: coerce with Number(), fall back to
 * the helper's existing default when the value is not a
 * finite positive number, and clamp to a sane maximum above
 * every current call site. Literal callers render
 * byte-identically.
 */
function safeIconSize(value, fallback, max) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0
        ? Math.min(n, max) : fallback;
}

/** Prototype icon at em size, from the app's NAV_ICONS. */
export function protoIcon(doc, icons, name, sizeEm = 3) {
    const key = PROTO_ICON_ALIAS[name] || name;
    const size = safeIconSize(sizeEm, 3, 16);
    const span = protoEl(doc, "i", "px-ic", null, {
        style: { width: `${size}em`, height: `${size}em` },
        attrs: { "aria-hidden": "true" }
    });
    span.innerHTML = (icons && icons[key]) || "";
    return span;
}

/** Small inline SVG glyphs the prototype draws with SV(). */
const PROTO_GLYPHS = Object.freeze({
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    r: '<path d="M9 5l7 7-7 7"/>',
    up: '<path d="M5 15l7-7 7 7"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="1"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="1"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
    send: '<path d="M4 12l16-7-6 16-3-6z"/>',
    ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>',
    ban: '<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>',
    add: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M18 7v6M15 10h6"/>'
});

export function protoGlyph(doc, name, sizePx = 16, width = 2) {
    const size = safeIconSize(sizePx, 16, 128);
    const stroke = safeIconSize(width, 2, 10);
    const span = protoEl(doc, "span", "px-ic", null, {
        style: {
            width: `${size / 10}em`, height: `${size / 10}em`
        },
        attrs: { "aria-hidden": "true" }
    });
    span.innerHTML =
        '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" ' +
        `stroke="currentColor" stroke-width="${stroke}" ` +
        'stroke-linecap="round" stroke-linejoin="round">' +
        (PROTO_GLYPHS[name] || "") + "</svg>";
    return span;
}

/** Avatar box with level badge + optional presence dot. */
export function protoAvatar(doc, { name = "", level = null,
    sizeEm = 4.4, online = null, avatar = null,
    slot = null, emblem = null } = {}) {
    const initial = typeof name === "string" && name.trim()
        ? name.trim().slice(0, 1).toUpperCase() : "8";
    const face = protoEl(doc, "span", "px-av", initial);
    // Step421B1: real emblem / design slot art before
    // initials (see protoPage.protoAvatar).
    const url = !isAvatar(avatar) && avatar !== "initials" &&
        slot ? slotUrl(slot) : null;
    if (url) {
        const img = protoEl(doc, "img", "p3d-ava-img", null,
            { attrs: { src: url, alt: "", loading: "lazy",
                decoding: "async",
                "data-brand-slot": slot } });
        guardBrandImage(img, slot, doc);
        img.style.width = "100%";
        img.style.height = "100%";
        img.style.objectFit = "cover";
        img.style.borderRadius = "50%";
        img.style.display = "block";
        face.textContent = "";
        face.appendChild(img);
        face.classList?.add?.("p3d-ava-art");
    } else if (isAvatar(avatar)) {
        paintAvatar(face, avatar, initial);
    } else if (avatar !== "initials" && emblem) {
        paintAvatar(face, emblem, initial);
    }
    const box = protoEl(doc, "span", "cut avw", [face],
        { style: { "--s":
            `${safeIconSize(sizeEm, 4.4, 16)}em` } });
    const wrap = protoEl(doc, "span", "avx", [box]);
    if (Number.isInteger(level) && level > 0) {
        wrap.appendChild(
            protoEl(doc, "span", "lv", String(level)));
    }
    if (online !== null && online !== undefined) {
        wrap.appendChild(protoEl(doc, "span",
            "dot" + (online === true || online === 1 ? " on"
                : online === 2 ? " pl2" : "")));
    }
    wrap._initialEl = box.children[0];
    return wrap;
}

export function protoTag(doc, text, tone = "") {
    return protoEl(doc, "span", `tg ${tone}`.trim(), text);
}

export function protoDemoTag(doc) {
    return protoTag(doc, "Demo");
}

export function protoSection(doc, title, extra = null) {
    return protoEl(doc, "div", "sec", [
        protoEl(doc, "h3", "h", title), extra
    ]);
}

export function protoKv(doc, key, value) {
    return protoEl(doc, "div", "kv", [
        protoEl(doc, "span", "t m", key),
        typeof value === "object" && value !== null
            ? value
            : protoEl(doc, "span", "h", dash(value),
                { style: { "--z": "1.6em" } })
    ]);
}

export function protoStat(doc, label, value) {
    return protoEl(doc, "div", "st", [
        protoEl(doc, "span", "lb", label),
        protoEl(doc, "b", null, dash(value))
    ]);
}

/** Force/Aim/Time style meter; null value = dash, empty bar. */
export function protoMeter(doc, label, value) {
    const known = Number.isFinite(value);
    const bar = protoEl(doc, "span", "br", [
        protoEl(doc, "i")
    ], { style: { "--v": known ? `${value}%` : "0%" } });
    return protoEl(doc, "div", "mt", [
        protoEl(doc, "span", "lb", label), bar,
        protoEl(doc, "span", "h", known ? String(value) : "—",
            { style: { "--z": "1.4em", textAlign: "right" } })
    ]);
}

const EMPTY_KIND = Object.freeze({
    mail: "notifications", bell: "notifications",
    friends: "friends", chat: "messages",
    crest: "matches", crestB: "matches", crestS: "matches",
    crestD: "matches", trophy: "matches", podium: "matches",
    lock: "matches", ball8: "matches", cueball: "matches",
    cue: "matches", shield: "club", gift: "matches",
    wheel: "matches", coin: "matches", chip: "matches"
});
export function protoEmpty(doc, icons, icon, title, sub,
    action = null) {
    return protoEl(doc, "div", "emp", [
        emptyArtEl(doc, EMPTY_KIND[icon] || "matches", 76) ||
            protoIcon(doc, icons, icon, 6),
        protoEl(doc, "div", "h", title,
            { style: { "--z": "2em" } }),
        protoEl(doc, "div", "t m", sub,
            { style: { maxWidth: "34em" } }),
        action
    ]);
}

/** Segmented control; options [[value,label,disabled],...]. */
export function protoSeg(doc, options, current, onPick) {
    const seg = protoEl(doc, "div", "sg");
    const buttons = new Map();
    for (const opt of options) {
        const [value, label, disabled] =
            Array.isArray(opt) ? opt : [opt, opt];
        const button = protoEl(doc, "button",
            String(value) === String(current) ? "on" : "",
            label, {
                type: "button",
                disabled: disabled === true,
                attrs: {
                    "aria-pressed":
                        String(String(value) === String(current))
                },
                on: {
                    click: () => {
                        const was =
                            button.className.includes("on");
                        for (const b of buttons.values()) {
                            b.className = "";
                            b.setAttribute?.(
                                "aria-pressed", "false");
                        }
                        button.className = "on";
                        button.setAttribute?.(
                            "aria-pressed", "true");
                        if (onPick) onPick(value, was, button);
                    }
                }
            });
        buttons.set(String(value), button);
        seg.appendChild(button);
    }
    seg._buttons = buttons;
    seg._set = (value) => {
        for (const [v, b] of buttons) {
            b.className = v === String(value) ? "on" : "";
            b.setAttribute?.("aria-pressed",
                String(v === String(value)));
        }
    };
    return seg;
}

/** Tabs + panes; returns {tabsEl, panes, show(i)}. */
export function protoTabs(doc, labels, panes, current = 0) {
    const tabsEl = protoEl(doc, "div", "tb",
        null, { attrs: { role: "tablist" } });
    const tabButtons = [];
    // Step 241 (A9): roving tabindex + arrow keys + real
    // tabpanels (the panes are persistent per tab here).
    const uid = tabUid("p3d-tabs");
    const show = (index) => {
        tabButtons.forEach((b, i) => {
            b.className = i === index ? "on" : "";
            paintTab(b, i === index);
        });
        panes.forEach((p, i) => {
            p.className = "pn" + (i === index ? " on" : "");
        });
    };
    labels.forEach((label, i) => {
        const button = protoEl(doc, "button",
            i === current ? "on" : "", null, {
                type: "button",
                attrs: { role: "tab" },
                on: { click: () => show(i) }
            });
        const iconName = tabIconName(label);
        if (iconName) {
            const ic = protoEl(doc, "span", "tb__icon");
            paintGlyphIcon(ic, iconName, 16);
            button.appendChild(ic);
        }
        button.appendChild(
            protoEl(doc, "span", "tb__label", label));
        button.id = `${uid}-tab-${i}`;
        paintTab(button, i === current);
        tabButtons.push(button);
        tabsEl.appendChild(button);
    });
    panes.forEach((p, i) => {
        p.className = "pn" + (i === current ? " on" : "");
        wireTabPanel(p, tabButtons[i], `${uid}-panel-${i}`);
    });
    wireTabKeys(tabButtons, (i) => show(i));
    return { tabsEl, panes, show, tabButtons };
}

export function protoSwitch(doc, on, label, onToggle,
    disabled = false) {
    const button = protoEl(doc, "button",
        "sw" + (on ? " on" : ""), null, {
            type: "button",
            disabled,
            ariaLabel: label,
            attrs: {
                role: "switch",
                "aria-checked": String(Boolean(on))
            },
            on: {
                click: () => {
                    const next =
                        !button.className.includes("on");
                    button.className =
                        "sw" + (next ? " on" : "");
                    button.setAttribute?.(
                        "aria-checked", String(next));
                    if (onToggle) onToggle(next, button);
                }
            }
        });
    return button;
}

export function protoSwitchRow(doc, label, sub, control) {
    return protoEl(doc, "div", "kv", [
        protoEl(doc, "span", "c f1", [
            protoEl(doc, "span", "nm", label),
            sub ? protoEl(doc, "span", "t sm m", sub) : null
        ], { style: { "--g": ".2em" } }),
        control
    ]);
}

export function protoButton(doc, label, onClick,
    tone = "", opts = {}) {
    return protoEl(doc, "button", `b ${tone}`.trim(), label, {
        type: "button",
        disabled: opts.disabled === true,
        ariaLabel: opts.ariaLabel,
        title: opts.title,
        dataset: opts.dataset,
        on: onClick ? { click: onClick } : undefined
    });
}

/**
 * Step 214: FINAL design Home (FinalHomeP 390x844 /
 * FinalHomeL 844x390, spec: step214-home-spec.md).
 * Inline design styles are ground truth; sizes below are
 * design-px/10 em and .fh root font scales so both
 * artboards render 1:1 at their size (spec D14).
 * Standing rules override design samples: coins hidden,
 * deposits OFF = DEPOSIT SOON, real data or dash, tab bar
 * Leaderboard/Shop/raised PLAY/Clubs/Profile,
 * mode-before-table (PLAY NOW -> play-setup).
 * actions: {open(id,param), navigate(id), copyUid(),
 *   format(size), quickMatch(), chat()} (format/quickMatch
 *   kept for LobbyView compatibility; no Home control
 *   calls them since the Final design has no format seg
 *   or Quick Match tile - knockouts live behind the
 *   KNOCKOUTS tile).
 * venues: [{name, short, entryText, winText, artSvg}]
 * Returns {element, refs, update(state)}.
 */
const FH_CSS = `
${DOCK_CSS_VARS}
/* Step214 live-fail: design lengths are root-relative.
   em compounds with each element's own font-size (PLAY
   height 5.4em at font 2.2em = 11.9 root units), which
   pushed the tab bar off-screen wide/landscape. --u is
   design-px/10 at the artboard, scaled proportionally. */
.px .home.fh{padding:0;gap:0}
.fh{position:absolute;inset:0;display:flex;flex-direction:column;
 overflow:hidden;color:#EEF1E8;
 /* Step460I: dock is fixed like PageNav/Practice; keep
    its exact room (70 + safe-area) out of the scroller. */
 padding-bottom:calc(70px + env(safe-area-inset-bottom,0px));
 font-family:Barlow,system-ui,sans-serif;
 --u:min(2.564vw,1.185dvh);font-size:var(--u);
 background:radial-gradient(90% 34% at 50% -4%,rgba(255,214,140,.11),rgba(255,214,140,0) 70%),radial-gradient(140% 60% at 50% 112%,rgba(18,70,46,.38),rgba(18,70,46,0) 70%),#070A07}
.fh *{box-sizing:border-box}
.fh button{border:0;background:none;padding:0;cursor:pointer;
 font:inherit;color:inherit;text-align:inherit;
 transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.fh button:active{transform:scale(.96);transition-duration:.06s}
@keyframes fh-breathe{0%{transform:scale(1);opacity:.8}100%{transform:scale(1.06,1.4);opacity:0}}
@keyframes fh-rock{0%{transform:rotate(0)}30%{transform:rotate(24deg)}60%{transform:rotate(-11deg)}80%{transform:rotate(4deg)}100%{transform:rotate(0)}}
@keyframes fh-ring{0%,100%{transform:rotate(0)}15%{transform:rotate(16deg)}30%{transform:rotate(-14deg)}45%{transform:rotate(10deg)}60%{transform:rotate(-6deg)}75%{transform:rotate(3deg)}}
@keyframes fh-tilt{0%,100%{transform:rotate(0)}25%{transform:rotate(-9deg)}55%{transform:rotate(6deg)}80%{transform:rotate(-2deg)}}
.fh .fh-breathe{animation:fh-breathe 2.8s ease-out 1.4s infinite}
.fh .fh-rock{animation:fh-rock .9s ease-out 1.1s}
.fh .fh-ring{animation:fh-ring 1s ease-in-out .9s;transform-origin:50% 12%}
.fh .fh-tilt{animation:fh-tilt 1s ease-in-out .7s;transform-origin:50% 90%}
.fh .fh-hero,.fh .fh-tile,.fh .fh-week,.fh .fh-promo,.fh .fh-live{animation:fh-rise .45s cubic-bezier(.2,.8,.2,1) backwards}
.fh .fh-tile{animation-delay:.05s}.fh .fh-week{animation-delay:.1s}
.fh .fh-promo{animation-delay:.15s}.fh .fh-live{animation-delay:.2s}
@keyframes fh-rise{from{opacity:0;transform:translateY(10px)}}
@media (prefers-reduced-motion:reduce){.fh *{animation:none!important;transition:none!important}}
.fh .fh-card{background:linear-gradient(180deg,#161F16,#0D120D);
 border:1px solid #283528;border-radius:calc(var(--u)*1.8);
 box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 calc(var(--u)*1) calc(var(--u)*2.2) rgba(0,0,0,.42)}
.fh .fh-kick{font-size:max(11px,calc(var(--u)*1.05));font-weight:800;letter-spacing:calc(var(--u)*.16);color:#A9B2A2}

.fh .fh-chev{display:inline-flex;flex:none}
.fh .fh-chev svg{width:100%;height:100%;display:block}
.fh .fh-ic{display:inline-flex;flex:none}
.fh .fh-ic svg{width:100%;height:100%;display:block}
.fh .fh-primary{background:linear-gradient(180deg,#D9FF8C,#C6FF5A 45%,#A6E23A);
 color:#070a07;box-shadow:inset 0 1px 0 rgba(255,255,255,.6),0 calc(var(--u)*.4) 0 #5E8A1C,0 calc(var(--u)*1.2) calc(var(--u)*2) rgba(198,255,90,.14);
 font-family:'Barlow Condensed',sans-serif;font-weight:800;letter-spacing:calc(var(--u)*.06);
 display:flex;align-items:center;justify-content:center}
.fh .fh-secondary{background:linear-gradient(180deg,#182118,#0E140E);
 color:#EEF1E8;border:1px solid #2F3F2F;
 box-shadow:inset 0 1px 0 rgba(255,255,255,.07),0 calc(var(--u)*.3) 0 #040604;
 font-family:'Barlow Condensed',sans-serif;font-weight:800;letter-spacing:calc(var(--u)*.06);
 display:flex;align-items:center;justify-content:center}
/* header */
.fh .fh-head{flex:none;display:flex;align-items:center;gap:calc(var(--u)*1);padding:calc(var(--u)*1.4) calc(var(--u)*1.6) calc(var(--u)*1)}
.fh .fh-brand{flex:1;min-width:0;text-align:left;
 font-family:'Barlow Condensed',sans-serif;font-style:italic;
 font-weight:800;font-size:calc(var(--u)*2.15);letter-spacing:calc(var(--u)*.02);line-height:1;white-space:nowrap}
.fh .fh-brand b{color:#C6FF5A;font-weight:800}
.fh .fh-pill{display:flex;align-items:center;gap:calc(var(--u)*.7);min-height:calc(var(--u)*4.4);
 padding:0 calc(var(--u)*.5) 0 calc(var(--u)*1.4);border-radius:calc(var(--u)*2.2);border:1px solid #5A4C16;background:#1A1608}
/* Step 317 (2026-12-22): dead sizing declarations pruned
   sheet-wide - the Step 223E tap-floor rules at the end of
   this sheet redeclare each for the identical selector
   unconditionally, so none of them ever won. */
.fh .fh-pill-bal{display:flex;flex-direction:column;
 justify-content:center;color:#F7D250;font-weight:700;font-size:calc(var(--u)*1.35);
 font-variant-numeric:tabular-nums;white-space:nowrap;line-height:1.05}
.fh .fh-pill-bal .fh-dep{display:none}/* Step420B: design pill is one line; DEPOSIT SOON lives on the + button label/title */
.fh .fh-pill-plus{flex:none;display:flex;
 align-items:center;justify-content:center;color:#F7D250}
.fh .fh-pill-plus span{width:calc(var(--u)*3);height:calc(var(--u)*3);border-radius:calc(var(--u)*1.5);
 border:1.5px solid #8A7428;display:flex;align-items:center;justify-content:center}
.fh .fh-iconbtn{position:relative;flex:none;background:#0D120D;
 border-radius:calc(var(--u)*1.2);border:1px solid #283528;color:#EEF1E8;
 display:flex;align-items:center;justify-content:center}
.fh .fh-outline-ic{width:calc(var(--u)*2.2);height:calc(var(--u)*2.2);display:block}
.fh .p3d-settings-gear>svg{width:100%;height:100%;display:block}
.fh .fh-dot{position:absolute;top:calc(var(--u)*.8);right:calc(var(--u)*.9);width:calc(var(--u)*.9);height:calc(var(--u)*.9);
 border-radius:50%;background:#F7D250}
/* Step420B issue 12: gear visible in portrait too (was landscape-only). */
.fh .fh-gear{display:flex}
/* main portrait */
.fh .fh-main{flex:1;min-height:0;overflow-y:auto;scrollbar-width:none;
 display:flex;flex-direction:column;gap:calc(var(--u)*1);padding:calc(var(--u)*.2) calc(var(--u)*1.4) calc(var(--u)*3.2);scroll-padding-bottom:calc(var(--u)*3.2)}
.fh .fh-main::-webkit-scrollbar{display:none}
.fh .fh-hero{position:relative;flex:none;height:calc(var(--u)*23.6);border-radius:calc(var(--u)*2);
 overflow:hidden;border:1px solid #4C6A1E;background:#06090A;
 box-shadow:0 calc(var(--u)*1.2) calc(var(--u)*2.6) rgba(0,0,0,.5);text-align:left;width:100%}
.fh .fh-hero-bg{position:absolute;inset:0}
.fh .fh-hero-bg svg{width:100%;height:100%;display:block}
.fh .fh-hero-scrim{position:absolute;inset:0;
 background:linear-gradient(90deg,#06090A 0,#06090A 30%,rgba(6,9,10,.7) 52%,rgba(6,9,10,0) 70%),linear-gradient(0deg,rgba(6,9,10,.95),rgba(6,9,10,0) 36%)}
.fh .fh-hero-in{position:absolute;inset:calc(var(--u)*1.4);display:flex;
 flex-direction:column;align-items:flex-start}
.fh .fh-tag{display:inline-flex;align-items:center;gap:calc(var(--u)*.5);
 padding:calc(var(--u)*.55) calc(var(--u)*1.4) calc(var(--u)*.55) calc(var(--u)*.9);background:#C6FF5A;color:#070a07;
 font-family:'Barlow Condensed',sans-serif;font-style:normal;/* Step447A: label straight */
 font-weight:800;font-size:calc(var(--u)*1.4);letter-spacing:calc(var(--u)*.03);line-height:1;
 clip-path:polygon(calc(var(--u)*.7) 0,100% 0,calc(100% - calc(var(--u)*.7)) 100%,0 100%)}
/* Step421: no uppercase transform on the hero heading —
   source copy is exact "PLAY 1v1" (PLAY capital, v small),
   Sir's 1v1 writing must not render as 1V1. */
.fh .fh-h1{margin:calc(var(--u)*1.3) 0 calc(var(--u)*.9);font-family:'Barlow Condensed',sans-serif;text-transform:none;
 font-style:italic;font-weight:800;font-size:calc(var(--u)*4.6);line-height:.92;
 letter-spacing:calc(var(--u)*.01);
 text-shadow:0 1px 0 #9BE22D,0 2px 0 #78B81C,0 3px 0 #4F7D12,0 calc(var(--u)*1) calc(var(--u)*1.8) rgba(0,0,0,.7)}
.fh .fh-entry{display:flex;align-items:baseline;gap:calc(var(--u)*.6);
 font-size:calc(var(--u)*1.3);color:#A9B2A2}
.fh .fh-entry .fh-elab{font-weight:700;letter-spacing:calc(var(--u)*.16);font-size:max(11px,calc(var(--u)*1.05))}
.fh .fh-entry .fh-eamt{font-family:'Barlow Condensed',sans-serif;
 font-weight:800;font-size:calc(var(--u)*2);color:#F7D250;font-variant-numeric:tabular-nums}
.fh .fh-hero-sub{margin-top:calc(var(--u)*.8);font-size:calc(var(--u)*1.25);line-height:1.35;
 color:#A9B2A2;max-width:calc(var(--u)*17)}
.fh .fh-playnow{position:relative;margin-top:auto;align-self:stretch;
 min-height:calc(var(--u)*5.4);border-radius:calc(var(--u)*1.4);gap:calc(var(--u)*.8);font-style:italic;font-size:calc(var(--u)*2.5)}
.fh .fh-playnow .fh-ring2{position:absolute;inset:0;border-radius:inherit;
 border:2px solid #C6FF5A;opacity:0;pointer-events:none}
/* mode tiles */
.fh .fh-modes{flex:none;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:calc(var(--u)*.8)}
.fh .fh-tile{padding:calc(var(--u)*.8) calc(var(--u)*.4) calc(var(--u)*1.2);display:flex;flex-direction:column;
 align-items:center;gap:calc(var(--u)*.1);color:#EEF1E8;min-width:0}
.fh .fh-tile-art{width:calc(var(--u)*5.8);height:calc(var(--u)*5.4);display:flex;align-items:center;
 justify-content:center;color:#C6FF5A;filter:drop-shadow(0 calc(var(--u)*.4) calc(var(--u)*.6) rgba(0,0,0,.5))}
.fh .fh-tile-art .fh-ic{width:calc(var(--u)*4.6);height:calc(var(--u)*4.6)}
.fh .fh-tile-t{font-family:'Barlow Condensed',sans-serif;font-style:italic;text-transform:uppercase;
 font-weight:800;font-size:calc(var(--u)*1.58);letter-spacing:calc(var(--u)*.01);white-space:nowrap;line-height:1.1}/* Lane4: KNOCKOUTS sw117>cw105 at 390px overflowed its tile */
.fh .fh-tile-s{font-size:calc(var(--u)*1.15);color:#A9B2A2;white-space:nowrap}
.fh .fh-tile-mid{min-width:0;max-width:100%;text-align:center}
.fh .fh-tile-t,.fh .fh-tile-s{display:block;max-width:100%;
 overflow:hidden;text-overflow:ellipsis}
/* Step354: italic title overhang was clipped by the
   ellipsis box (CHALLENGE/WORLD CHAT last letter). */
.fh .fh-tile-t{overflow:visible;text-overflow:clip;
 padding-right:.18em}
.fh .fh-tile-chat{display:none}
/* week */
.fh .fh-week{flex:none;padding:calc(var(--u)*1) calc(var(--u)*1.2) calc(var(--u)*1.2);display:flex;
 flex-direction:column;gap:calc(var(--u)*.8);min-width:0}
.fh .fh-rowhead{display:flex;align-items:center;gap:calc(var(--u)*.8)}
.fh .fh-rowhead .fh-sp{flex:1}
.fh .fh-ends{font-size:calc(var(--u)*1.15);color:#A9B2A2}
.fh .fh-rank{display:flex;align-items:center;gap:calc(var(--u)*1);color:inherit;
 width:100%}
.fh .fh-medal{flex:none;width:calc(var(--u)*4);height:calc(var(--u)*4);border-radius:50%;
 display:flex;align-items:center;justify-content:center;
 background:radial-gradient(circle at 35% 30%,#FFE59A,#C99A1E 60%,#6A4C0C);
 box-shadow:inset 0 0 0 2px rgba(255,255,255,.25),0 calc(var(--u)*.4) calc(var(--u)*1) rgba(0,0,0,.45);
 color:#2A1E02;font-family:'Barlow Condensed',sans-serif;font-style:normal;/* Step434A: rank number straight */
 font-weight:800;font-size:calc(var(--u)*1.7)}
.fh .fh-rank-mid{flex:1;min-width:0;display:flex;flex-direction:column;gap:calc(var(--u)*.4)}
.fh .fh-rank-top{display:flex;align-items:baseline;gap:calc(var(--u)*.6);white-space:nowrap}
.fh .fh-points{font-size:calc(var(--u)*1.4);font-weight:700}
.fh .fh-rating{font-size:calc(var(--u)*1.2);color:#A9B2A2}
.fh .fh-bar{display:block;height:calc(var(--u)*.5);border-radius:calc(var(--u)*.5);background:#253125;overflow:hidden}
.fh .fh-bar i{display:block;height:100%;border-radius:calc(var(--u)*.5);background:#C6FF5A}
.fh .fh-bar.gold{height:calc(var(--u)*.4);border-radius:calc(var(--u)*.4)}
.fh .fh-bar.gold i{background:#F7D250;border-radius:calc(var(--u)*.4)}
.fh .fh-caption{font-size:calc(var(--u)*1.15);color:#A9B2A2}
.fh .fh-goals{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:calc(var(--u)*.6)}/* Step421A1 equal chips */
.fh .fh-goal{min-width:0;display:flex;flex-direction:column;gap:calc(var(--u)*.4);
 padding:calc(var(--u)*.7) calc(var(--u)*.8);border-radius:calc(var(--u)*1);background:#161f16;border:1px solid #222E22}
.fh .fh-goal-n{font-size:max(11px,calc(var(--u)*1.08));font-weight:700;line-height:1.15;
 overflow-wrap:break-word}
.fh .fh-goal-v{font-size:max(11px,calc(var(--u)*1.1));color:#A9B2A2;font-variant-numeric:tabular-nums}
/* promo */
.fh .fh-promo{position:relative;flex:none;display:flex;align-items:center;
 gap:calc(var(--u)*1.2);min-height:calc(var(--u)*8.4);padding:0 calc(var(--u)*1.2);width:100%;
 background:radial-gradient(120% 140% at 10% 0%,rgba(255,90,20,.20),rgba(255,90,20,0) 60%),linear-gradient(180deg,#1C0E0A,#0E0807);
 border:1px solid #5A2410;border-radius:calc(var(--u)*1.8);overflow:hidden;color:#EEF1E8;
 box-shadow:inset 0 1px 0 rgba(255,170,120,.10),0 calc(var(--u)*1) calc(var(--u)*2.4) rgba(0,0,0,.5),0 0 calc(var(--u)*2.6) rgba(255,90,20,.10)}
.fh .fh-promo-av{position:relative;flex:none;width:calc(var(--u)*5.8);height:calc(var(--u)*5.8);
 border-radius:50%;display:flex;align-items:center;justify-content:center;
 background:radial-gradient(circle at 35% 30%,#3a3a3a,#0a0a0a 70%);color:#FF9A5A}
.fh .fh-promo-av .fh-ic{width:calc(var(--u)*3.4);height:calc(var(--u)*3.4)}
.fh .fh-promo-mid{position:relative;z-index:1;flex:1;min-width:0;display:flex;
 flex-direction:column;gap:calc(var(--u)*.2);align-items:flex-start}
.fh .fh-promo-badge{padding:calc(var(--u)*.2) calc(var(--u)*.7);border-radius:calc(var(--u)*.6);background:#FF6A1A;
 color:#1A0700;font-size:max(11px,calc(var(--u)*1));font-weight:800;letter-spacing:calc(var(--u)*.12)}
.fh .fh-promo-t{font-family:'Barlow Condensed',sans-serif;font-style:italic;text-transform:uppercase;
 font-weight:800;font-size:calc(var(--u)*2.3);line-height:1;text-shadow:0 calc(var(--u)*.2) calc(var(--u)*.8) rgba(0,0,0,.6)}
.fh .fh-promo-s{font-size:calc(var(--u)*1.2);color:#E5C9B8}
/* live */
.fh .fh-live{flex:none;padding:calc(var(--u)*1) calc(var(--u)*1.2) calc(var(--u)*1.2);display:flex;
 flex-direction:column;gap:calc(var(--u)*.8);min-width:0}
.fh .fh-live-head{display:flex;align-items:center;gap:calc(var(--u)*.7)}
.fh .fh-livedot{width:calc(var(--u)*.8);height:calc(var(--u)*.8);border-radius:50%;
 background:#FF4D4D;box-shadow:0 0 calc(var(--u)*.8) #FF4D4D;flex:none}
.fh .fh-live-sub{font-size:calc(var(--u)*1.15);color:#A9B2A2}
.fh .fh-live-rail{display:flex;gap:calc(var(--u)*.8);overflow-x:auto;scrollbar-width:none;
 scroll-snap-type:x mandatory;margin:0 calc(var(--u)*-1.2);padding:0 calc(var(--u)*1.2)}
.fh .fh-live-rail::-webkit-scrollbar{display:none}
.fh .fh-match{flex:0 0 calc(var(--u)*23.2);scroll-snap-align:start;display:flex;
 flex-direction:column;gap:calc(var(--u)*.6);padding:calc(var(--u)*.9) calc(var(--u)*1);border-radius:calc(var(--u)*1.4);
 background:#161f16;border:1px solid #222E22;color:inherit;min-width:0}
.fh .fh-match-top{display:flex;align-items:center;gap:calc(var(--u)*.8)}
.fh .fh-avas{display:flex;flex:none}
.fh .fh-ava{flex:none;width:calc(var(--u)*2.8);height:calc(var(--u)*2.8);border-radius:50%;
 box-shadow:0 0 0 2px #0D120D;display:flex;align-items:center;
 justify-content:center;color:#070a07;font-weight:800;font-size:calc(var(--u)*1.3)}
.fh .fh-ava+.fh-ava{margin-left:calc(var(--u)*-.62)}
.fh .fh-match-names{flex:1;min-width:0;font-weight:700;font-size:calc(var(--u)*1.3);
 white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fh .fh-match-names .fh-vs{color:#A9B2A2;font-weight:500}
.fh .fh-match-sub{display:flex;align-items:center;gap:calc(var(--u)*.6);
 font-size:calc(var(--u)*1.15);color:#A9B2A2}
.fh .fh-match-venue{flex:1;min-width:0;white-space:nowrap;
 overflow:hidden;text-overflow:ellipsis}
.fh .fh-watching{flex:none;display:inline-flex;align-items:center;
 gap:calc(var(--u)*.4);color:#C9D6CB}
.fh .fh-empty{font-size:calc(var(--u)*1.25);color:#A9B2A2;padding:calc(var(--u)*.4) 0;line-height:1.4}
/* friends */
.fh .fh-friends{flex:none;padding:calc(var(--u)*.8) calc(var(--u)*1.2) calc(var(--u)*.4)}
.fh .fh-ftabs{display:flex;align-items:center;gap:calc(var(--u)*1.4)}
.fh .fh-ftab{font-family:'Barlow Condensed',sans-serif;font-style:normal;text-transform:uppercase;/* Step447A: tabs straight */
 font-weight:800;font-size:calc(var(--u)*1.8);color:#A9B2A2;
 display:flex;align-items:center}
.fh .fh-ftab.on{color:#C6FF5A;border-bottom:2px solid #C6FF5A}
.fh .fh-online{display:flex;align-items:center;gap:calc(var(--u)*.5);
 font-size:calc(var(--u)*1.25);color:#A9B2A2}
.fh .fh-onlinedot{width:calc(var(--u)*.8);height:calc(var(--u)*.8);border-radius:50%;
 background:#C6FF5A;box-shadow:0 0 calc(var(--u)*.6) #C6FF5A;flex:none}
.fh .fh-all{display:flex;align-items:center;gap:calc(var(--u)*.2);
 font-weight:700;font-size:calc(var(--u)*1.3);color:#C6FF5A}
.fh .fh-frow{display:flex;align-items:center;gap:calc(var(--u)*1);padding:calc(var(--u)*.6) 0;
 border-top:1px solid #1E2A1E}
.fh .fh-fava{position:relative;flex:none;width:calc(var(--u)*4);height:calc(var(--u)*4)}
.fh .fh-fava .fh-fini{width:calc(var(--u)*4);height:calc(var(--u)*4);border-radius:50%;
 background:#0E1A10;box-shadow:0 0 0 2px #C6FF5A;display:flex;
 align-items:center;justify-content:center;color:#C6FF5A;
 font-weight:800;font-size:calc(var(--u)*1.6)}
.fh .fh-fava .fh-pres{position:absolute;right:calc(var(--u)*-.1);bottom:calc(var(--u)*-.1);
 width:calc(var(--u)*1.1);height:calc(var(--u)*1.1);border-radius:50%;background:#5C665A;
 box-shadow:0 0 0 2px #0D120D}
.fh .fh-fava .fh-pres.on{background:#C6FF5A}
.fh .fh-fava .fh-pres.busy{background:#F7D250}
.fh .fh-fmid{flex:1;min-width:0}
.fh .fh-fname{font-weight:700;font-size:calc(var(--u)*1.5);white-space:nowrap;
 overflow:hidden;text-overflow:ellipsis}
.fh .fh-fstatus{font-size:calc(var(--u)*1.25);color:#A9B2A2;white-space:nowrap;
 overflow:hidden;text-overflow:ellipsis}
.fh .fh-fact{flex:none;min-height:max(44px,calc(var(--u)*4));padding:0 calc(var(--u)*1.4);border-radius:calc(var(--u)*1.2);
 font-size:calc(var(--u)*1.6);gap:calc(var(--u)*.8)}
.fh .fh-fact.watch{padding:0 calc(var(--u)*1.6)}
.fh .fh-allfriends{display:none}
/* spin + season + chat */
.fh .fh-spin{position:relative;flex:none;height:calc(var(--u)*7.6);width:100%;
 background:radial-gradient(120% 90% at 20% 50%,rgba(247,210,80,.16),rgba(247,210,80,0) 60%),linear-gradient(180deg,#172113,#0D120D);
 border:1px solid #5A4C16;border-radius:calc(var(--u)*1.8);display:flex;align-items:center;
 gap:calc(var(--u)*1.2);padding:0 calc(var(--u)*1.4) 0 calc(var(--u)*.8);color:#EEF1E8;overflow:hidden;
 box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 calc(var(--u)*1) calc(var(--u)*2.2) rgba(0,0,0,.42)}
.fh .fh-spin-art{flex:none;width:calc(var(--u)*7.6);height:calc(var(--u)*7.6);display:flex;
 align-items:center;justify-content:center;color:#F7D250}
.fh .fh-spin-art .fh-ic{width:calc(var(--u)*5.6);height:calc(var(--u)*5.6)}
.fh .fh-spin-mid{flex:1;min-width:0;text-align:left}
.fh .fh-spin-t{font-family:'Barlow Condensed',sans-serif;font-style:italic;text-transform:uppercase;
 font-weight:800;font-size:calc(var(--u)*2.7);line-height:1}
.fh .fh-spin-state{margin-top:calc(var(--u)*.3);font-family:'Barlow Condensed',sans-serif;
 /* Step441A: subheading straight, only DAILY SPIN display italic */
 font-style:normal;font-weight:700;font-size:calc(var(--u)*1.6);color:#F7D250;line-height:1.1}
.fh .fh-spin-sub{margin-top:calc(var(--u)*.2);font-size:calc(var(--u)*1.15);color:#A9B2A2}
.fh .fh-season{display:none}
.fh .fh-chat{flex:none;height:calc(var(--u)*5.2);display:flex;align-items:center;
 gap:calc(var(--u)*1);padding:0 calc(var(--u)*1.4) 0 calc(var(--u)*.8);color:#EEF1E8;width:100%}
.fh .fh-chat-art{flex:none;width:calc(var(--u)*4.6);height:calc(var(--u)*4.2);display:flex;
 align-items:center;justify-content:center;color:#C6FF5A}
.fh .fh-chat-art .fh-ic{width:calc(var(--u)*3.6);height:calc(var(--u)*3.6)}
.fh .fh-chat-t{flex:1;font-family:'Barlow Condensed',sans-serif;text-transform:uppercase;
 font-style:italic;font-weight:800;font-size:calc(var(--u)*2.2);text-align:left}
.fh .fh-chat-n{font-size:calc(var(--u)*1.25);color:#A9B2A2;white-space:nowrap}
.fh .fh-chat-slot{display:flex;flex:none;min-width:0}
.fh .fh-chat-slot:has(>.p3d-chatbar) .fh-chat-fallback{display:none}
.fh .fh-chat-slot>.p3d-chatbar{position:relative;left:auto;right:auto;
 bottom:auto;width:auto;max-width:none;height:calc(var(--u)*5.2);min-height:0}
/* tab bar */
/* Step458C: dock icon/text fixed tokens, never --u
   scaled (wide Home icon was 50.7px vs Ranks 26px). */
/* Step460I (Sir 29 Dec placement STILL wrong): Home dock
   was in-flow with NO safe-area, so on a gesture-bar
   phone it sat a safe-area (34px measured) lower than
   the fixed PageNav/Practice docks. Same fixed anchor,
   same height/padding/safe-area as PageNav now. */
.fh .fh-tabs{position:fixed;left:0;right:0;bottom:0;z-index:40;
 display:grid;box-sizing:border-box;
 grid-template-columns:repeat(2,minmax(0,1fr)) minmax(0,1.2fr) repeat(2,minmax(0,1fr));
 align-items:end;gap:2px;height:calc(70px + env(safe-area-inset-bottom,0px));
 padding:0 6px calc(8px + env(safe-area-inset-bottom,0px));
 -webkit-text-size-adjust:100%;text-size-adjust:100%
 border-top:1px solid rgba(198,255,90,.28);
 background:linear-gradient(180deg,#10180C,#070906);
 box-shadow:0 calc(var(--u)*-1) calc(var(--u)*2.6) rgba(0,0,0,.5)}
.fh .fh-tab{position:relative;display:flex;min-height:56px;
 flex-direction:column;align-items:center;justify-content:center;gap:4px;
 color:#A9B2A2;font-family:var(--dock-font);font-weight:700;
 font-size:var(--dock-label);line-height:1;letter-spacing:var(--dock-label-spacing);text-transform:uppercase;
 transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.fh .fh-tab .fh-tabimg{transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.fh .fh-tab:active .fh-tabimg{transform:scale(.88)}
.fh .fh-tab .fh-ic{width:var(--dock-icon);height:var(--dock-icon)}
.fh .fh-tab .fh-tabimg{width:var(--dock-icon);height:var(--dock-icon);object-fit:contain;filter:drop-shadow(0 3px 6px rgba(0,0,0,.65))}
.fh .fh-tab-play .fh-tabimg{width:var(--dock-play-icon);height:var(--dock-play-icon);object-fit:contain;margin-top:-10px;filter:drop-shadow(0 4px 8px rgba(0,0,0,.55))}

.fh .fh-tabdot{position:absolute;top:6px;left:calc(50% + 6px);
 width:7px;height:7px;border-radius:50%;background:#F7D250;
 box-shadow:0 0 5px #F7D250}
.fh .fh-tab-play{position:relative;z-index:2;align-self:end;margin-top:-20px;
 height:70px;border-radius:16px 16px 12px 12px;
 background:linear-gradient(180deg,#E6FFA0,#C6FF5A 40%,#9BE22D);color:#070a07;
 box-shadow:0 0 22px rgba(198,255,90,.5),inset 0 1px 0 rgba(255,255,255,.6),0 4px 0 #5E8A1C;
 display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;
 font-family:var(--dock-font);font-style:italic;
 font-weight:800;font-size:var(--dock-play-font);line-height:1;letter-spacing:var(--dock-play-spacing)}
/* Step460I: label text carries the dock tokens itself
   (never inherited page type, never a __label class for
   arenaTypography to restyle). */
.fh .fh-tabtxt{font:700 var(--dock-label)/1 var(--dock-font);
 letter-spacing:var(--dock-label-spacing);text-transform:uppercase}
.fh .fh-tab-play .fh-tabtxt{font:italic 800 var(--dock-play-font)/1 var(--dock-font);
 letter-spacing:var(--dock-play-spacing)}
/* icon() inlines a --u size; the dock token wins. */
.fh .fh-tab-play .fh-ic{width:var(--dock-play-icon)!important;height:var(--dock-play-icon)!important;margin-top:-10px}
.fh .fh-hidden{display:none!important}
.fh .fh-img{display:block;object-fit:contain}
.fh .fh-hero-img{position:absolute;inset:0;width:100%;height:100%;
 object-fit:cover;object-position:62% 50%}
.fh .fh-tile-art .fh-img{width:calc(var(--u)*5.8);height:calc(var(--u)*5.4)}
.fh .fh-spin-art .fh-img{width:calc(var(--u)*7.6);height:calc(var(--u)*7.6)}
.fh .fh-chat-art .fh-img{width:calc(var(--u)*4.6);height:calc(var(--u)*4.2)}
.fh .fh-season-art .fh-img{width:calc(var(--u)*4.4);height:calc(var(--u)*3.5)}
.fh .fh-promo-av .fh-img{width:calc(var(--u)*5.8);height:calc(var(--u)*5.8);border-radius:50%}
.fh .fh-promo-cue{position:absolute;right:calc(var(--u)*1.6);top:calc(var(--u)*1.1);width:calc(var(--u)*17);
 height:calc(var(--u)*2.5);overflow:hidden;transform:rotate(-7deg);opacity:.95}
.fh .fh-promo-cue img{display:block;width:calc(var(--u)*19);height:calc(var(--u)*24.59);
 max-width:none;transform:translateY(calc(var(--u)*-22.13))}
/* landscape */
@media (orientation:landscape){
.fh{--u:min(1.185vw,2.564dvh);font-size:var(--u);
 background:radial-gradient(60% 50% at 50% -10%,rgba(255,214,140,.11),rgba(255,214,140,0) 70%),radial-gradient(140% 60% at 50% 112%,rgba(18,70,46,.38),rgba(18,70,46,0) 70%),#070A07}
.fh .fh-head{gap:calc(var(--u)*.8);padding:calc(var(--u)*.5) calc(var(--u)*1.4) calc(var(--u)*.3)}
.fh .fh-brand{flex:none;font-size:calc(var(--u)*2.3)}
.fh .fh-head .fh-sp{flex:1}
.fh .fh-dot{top:calc(var(--u)*.7);right:calc(var(--u)*.8);width:calc(var(--u)*.8);height:calc(var(--u)*.8)}
.fh .fh-gear{display:flex}
.fh .fh-main{display:grid;grid-template-columns:calc(var(--u)*21) minmax(0,1fr) calc(var(--u)*16.6);
 grid-template-rows:calc(var(--u)*20.2) calc(var(--u)*6.2) auto;gap:calc(var(--u)*.8);padding:calc(var(--u)*.4) calc(var(--u)*1.2) calc(var(--u)*2.8);scroll-padding-bottom:calc(var(--u)*2.8)}
.fh .fh-friends{grid-column:1;grid-row:1/3;min-height:0;border-radius:calc(var(--u)*1.6);
 padding:calc(var(--u)*.6) calc(var(--u)*1) calc(var(--u)*.8);display:flex;flex-direction:column}
.fh .fh-ftabs{gap:calc(var(--u)*1.2)}
.fh .fh-ftab{font-size:calc(var(--u)*1.6)}
.fh .fh-friends .fh-online{padding:calc(var(--u)*.6) 0 calc(var(--u)*.2);font-size:calc(var(--u)*1.15)}
.fh .fh-friends .fh-onlinedot{width:calc(var(--u)*.7);height:calc(var(--u)*.7)}
.fh .fh-friends .fh-all{display:none}
.fh .fh-frow{gap:calc(var(--u)*.8)}
.fh .fh-fava{width:calc(var(--u)*3.2);height:calc(var(--u)*3.2)}
.fh .fh-fava .fh-fini{width:calc(var(--u)*3.2);height:calc(var(--u)*3.2);box-shadow:0 0 0 1.5px #C6FF5A;font-size:calc(var(--u)*1.3)}
.fh .fh-fava .fh-pres{width:calc(var(--u)*.9);height:calc(var(--u)*.9)}
.fh .fh-fname{font-size:calc(var(--u)*1.35)}
.fh .fh-fstatus{font-size:max(11px,calc(var(--u)*1.1))}
.fh .fh-fact{min-height:max(44px,calc(var(--u)*3.6));/* Step442A: L tap 38.8->44px */padding:0 calc(var(--u)*.9);border-radius:calc(var(--u)*1);
 font-size:calc(var(--u)*1.25);letter-spacing:calc(var(--u)*.04);gap:calc(var(--u)*.4)}
.fh .fh-allfriends{display:flex;margin-top:auto;
 border-radius:calc(var(--u)*1.1);font-size:calc(var(--u)*1.4);gap:calc(var(--u)*.8);width:100%}
.fh .fh-hero{grid-column:2;grid-row:1;height:auto;min-height:0;border-radius:calc(var(--u)*1.8)}
.fh .fh-hero-scrim{background:linear-gradient(90deg,#06090A 0,#06090A 26%,rgba(6,9,10,.6) 46%,rgba(6,9,10,0) 62%)}
.fh .fh-hero-in{inset:calc(var(--u)*1.2) calc(var(--u)*1.4)}
.fh .fh-tag{padding:calc(var(--u)*.3) calc(var(--u)*1.2) calc(var(--u)*.3) calc(var(--u)*.8);font-size:calc(var(--u)*1.3);
 clip-path:polygon(calc(var(--u)*.6) 0,100% 0,calc(100% - calc(var(--u)*.6)) 100%,0 100%)}
.fh .fh-h1{margin:calc(var(--u)*.7) 0 calc(var(--u)*.4);font-size:calc(var(--u)*3.6)}
.fh .fh-entry{font-size:calc(var(--u)*1.2);gap:calc(var(--u)*.5)}
/* Step432A: landscape ENTRY FROM computed 8.9px, below
   the 10.5-11px label token; 1.0u lands ~10.8px. */
.fh .fh-entry .fh-elab{font-size:max(11px,calc(var(--u)*1.0))}
.fh .fh-entry .fh-eamt{font-size:calc(var(--u)*1.5)}
.fh .fh-hero-sub{margin-top:calc(var(--u)*.2);font-size:calc(var(--u)*1.15);max-width:calc(var(--u)*13.9)}
.fh .fh-playnow{width:calc(var(--u)*19.6);align-self:flex-start;min-height:calc(var(--u)*4.4);
 border-radius:calc(var(--u)*1.3);font-size:calc(var(--u)*2.1)}
.fh .fh-rail{grid-column:3;grid-row:1;min-height:0;display:flex;
 flex-direction:column;gap:calc(var(--u)*.8)}
.fh .fh-spin{flex:1;min-height:0;height:auto;border-radius:calc(var(--u)*1.6);
 flex-direction:column;align-items:center;justify-content:center;
 gap:calc(var(--u)*.1);padding:calc(var(--u)*.6);text-align:center}
.fh .fh-spin-art{width:calc(var(--u)*6.8);height:calc(var(--u)*6.8)}
.fh .fh-spin-art .fh-ic{width:calc(var(--u)*5.2);height:calc(var(--u)*5.2)}
.fh .fh-spin-mid{text-align:center;flex:none}
.fh .fh-spin-t{font-size:calc(var(--u)*2)}
.fh .fh-spin-state{margin-top:0;font-size:calc(var(--u)*1.3)}
.fh .fh-spin-sub{display:none}
.fh .fh-spin .fh-chev{display:none}
.fh .fh-season{display:flex;flex:none;height:calc(var(--u)*5);width:100%;
 background:radial-gradient(120% 90% at 20% 50%,rgba(247,210,80,.16),rgba(247,210,80,0) 60%),linear-gradient(180deg,#172113,#0D120D);
 border:1px solid #5A4C16;border-radius:calc(var(--u)*1.4);align-items:center;gap:calc(var(--u)*.6);
 padding:0 calc(var(--u)*.8) 0 calc(var(--u)*.4);color:#EEF1E8;
 box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 calc(var(--u)*1) calc(var(--u)*2.2) rgba(0,0,0,.42)}
.fh .fh-season-art{flex:none;width:calc(var(--u)*4.4);height:calc(var(--u)*3.5);display:flex;
 align-items:center;justify-content:center;color:#F7D250}
.fh .fh-season-art .fh-ic{width:calc(var(--u)*3);height:calc(var(--u)*3)}
.fh .fh-season-mid{flex:1;min-width:0;text-align:left}
.fh .fh-season-t{display:block;font-family:'Barlow Condensed',sans-serif;
 font-style:italic;font-weight:800;font-size:calc(var(--u)*1.45);line-height:1.05}
.fh .fh-season-row{display:flex;align-items:center;gap:calc(var(--u)*.5);
 font-size:max(11px,calc(var(--u)*1.05));color:#F7D250;white-space:nowrap}
.fh .fh-season-row .fh-bar{flex:1;height:calc(var(--u)*.5);border-radius:calc(var(--u)*.3);background:#283528}
.fh .fh-modes{grid-column:2/4;grid-row:2;grid-template-columns:repeat(4,minmax(0,1fr))}
.fh .fh-tile{border-radius:calc(var(--u)*1.4);padding:calc(var(--u)*.4) calc(var(--u)*.8) calc(var(--u)*.4) calc(var(--u)*.4);
 flex-direction:row;align-items:center;gap:calc(var(--u)*.6);text-align:left}
.fh .fh-tile-art{width:calc(var(--u)*4.1);height:calc(var(--u)*4.2);flex:none}
.fh .fh-tile-art .fh-ic{width:calc(var(--u)*3.8);height:calc(var(--u)*3.8)}
.fh .fh-tile-mid{min-width:0}
.fh .fh-tile-t{display:block;font-size:calc(var(--u)*1.42);line-height:1.05;white-space:nowrap;letter-spacing:calc(var(--u)*-.02)}
.fh .fh-tile-s{display:block;font-size:max(11px,calc(var(--u)*1.05));overflow:hidden;text-overflow:ellipsis}
.fh .fh-tile-chat{display:flex}
.fh .fh-tile-chat .fh-tile-t{font-size:max(11px,calc(var(--u)*1.05));letter-spacing:calc(var(--u)*-.03)}
.fh .fh-tile-chat .fh-tile-art{width:calc(var(--u)*3.3)}
.fh .fh-tile-chat .fh-tile-art .fh-img{width:calc(var(--u)*3.3);height:calc(var(--u)*3.3)}
.fh .fh-bottom{grid-column:1/4;grid-row:3;display:grid;
 grid-template-columns:minmax(0,1.15fr) minmax(0,1fr) minmax(0,1fr);
 gap:calc(var(--u)*.8);align-items:stretch}
.fh .fh-week{padding:calc(var(--u)*.8) calc(var(--u)*1);gap:calc(var(--u)*.6)}
.fh .fh-promo{min-height:calc(var(--u)*11.2)}
.fh .fh-promo-cue{display:none}
.fh .fh-hero-img{object-position:64% 55%}
.fh .fh-tile-art .fh-img{width:calc(var(--u)*4.6);height:calc(var(--u)*4.2)}
.fh .fh-spin-art .fh-img{width:calc(var(--u)*6.8);height:calc(var(--u)*6.8)}
.fh .fh-promo-av .fh-img{width:calc(var(--u)*5.6);height:calc(var(--u)*5.6)}
.fh .fh-promo-av{width:calc(var(--u)*5.6);height:calc(var(--u)*5.6)}
.fh .fh-promo-t{font-size:calc(var(--u)*2.1)}
.fh .fh-live{padding:calc(var(--u)*.8) calc(var(--u)*1);gap:calc(var(--u)*.6)}
.fh .fh-live-rail{flex-direction:column;overflow:visible;margin:0;padding:0}
.fh .fh-match{flex:none;width:100%}
.fh .fh-chat{display:none}
.fh .fh-chat-slot{display:none}
/* Step458C: landscape/wide dock = same floating pill
   and fixed tokens as PageNav (56px, row items). */
.fh{padding-bottom:calc(64px + env(safe-area-inset-bottom,0px))}
.fh .fh-tabs{left:50%;right:auto;transform:translateX(-50%);
 bottom:calc(8px + env(safe-area-inset-bottom,0px));
 width:min(860px,calc(100% - 24px));
 margin:0;height:56px;padding:0 10px 4px;
 border:1px solid rgba(198,255,90,.32);border-radius:18px;
 background:linear-gradient(180deg,#161F16,#0D120D);
 box-shadow:0 14px 34px rgba(0,0,0,.55)}
.fh .fh-tab{flex-direction:row;gap:7px;height:48px;min-height:48px;border-radius:12px}
.fh .fh-tabdot{top:8px;left:calc(50% - 18px)}
.fh .fh-tab-play{margin-top:-16px;height:64px;flex-direction:row;
 gap:8px;border-radius:16px 16px 14px 14px}/* Step460B raised centre PLAY, same as PageNav */
.fh .fh-tab-play .fh-ic{margin-top:0}
.fh .fh-tab-play .fh-tabimg{margin-top:0}
}
/* Step 223E tap floors: the --u scale shrinks these under
   40px on phones (brand 21px, tabs 30px, pill 39px measured
   at 360px portrait / 844px landscape). max() keeps the
   design size wherever it is already >= 40px (PC). */
.fh .fh-brand{min-height:44px}/* Step442A tap */
.fh .fh-pill-bal,.fh .fh-rank{min-height:max(41px,calc(var(--u)*4.4))}/* Step460B: dock tab height fixed 56/48 like PageNav, never --u (PC wide tabs grew to 83px and clipped below the dock) */
.fh .fh-pill-plus,.fh .fh-iconbtn{width:max(41px,calc(var(--u)*4.4));height:max(41px,calc(var(--u)*4.4))}
.fh .fh-ftab,.fh .fh-all,.fh .fh-allfriends{min-height:max(44px,calc(var(--u)*3.4));min-width:44px}/* Step442A tap 41->44 */
/* Step443A cycle14: L WORLD CHAT title 1.05u (11.3px) vs
   sibling tiles 1.42u (15.3px), design same size; raise
   within tile. Pill-plus/icon buttons 41 -> 44 tap. */
@media (orientation:landscape) and (max-height:560px){
.fh .fh-tile-chat .fh-tile-t{font-size:calc(var(--u)*1.32)}
.fh .fh-tile-chat .fh-tile-art{width:calc(var(--u)*3.8)}
}
.fh .fh-pill-plus,.fh .fh-iconbtn{width:max(44px,calc(var(--u)*4.4));height:max(44px,calc(var(--u)*4.4))}/* Step443A tap */
/* Step460B: PC portrait >=1000px gets the same floating
   dock pill as PageNav/Practice (was full-width 70px bar
   on Home only, 860x56 floating on every other page). */
@media (min-width:1000px){
.fh{padding-bottom:calc(64px + env(safe-area-inset-bottom,0px))}
.fh .fh-tabs{left:50%;right:auto;transform:translateX(-50%);
 bottom:calc(8px + env(safe-area-inset-bottom,0px));
 width:min(860px,calc(100% - 24px));
 margin:0;height:56px;padding:0 10px 4px;
 border:1px solid rgba(198,255,90,.32);border-radius:18px;
 background:linear-gradient(180deg,#161F16,#0D120D);
 box-shadow:0 14px 34px rgba(0,0,0,.55)}
.fh .fh-tab{flex-direction:row;gap:7px;height:48px;min-height:48px;border-radius:12px}
.fh .fh-tabdot{top:8px;left:calc(50% - 18px)}
.fh .fh-tab-play{margin-top:-16px;height:64px;flex-direction:row;
 gap:8px;border-radius:16px 16px 14px 14px}/* Step460B raised centre PLAY, same as PageNav */
.fh .fh-tab-play .fh-ic{margin-top:0}
.fh .fh-tab-play .fh-tabimg{margin-top:0}
}
/* Step 353 batch 1 wide: --u was width-led, so at
   1366x768 the bottom row (week/promo/live) overflowed
   under the tab bar (PLAY overlapped CUES & AVATARS).
   Wide screens cap --u by height so head+rows+tabs fit
   the viewport; landscape phone keeps the artboard u. */
@media (orientation:landscape) and (min-width:1000px){
.fh{--u:min(1.185vw,1.76dvh)}
/* Step385B wide: WORLD CHAT type/art match sibling tiles
   (was 1.05u vs 1.42u, tiny at 1920); tab row capped to
   1100px centred (PLAY was 387px wide). */
.fh .fh-tile-chat .fh-tile-t{font-size:calc(var(--u)*1.42);
 letter-spacing:calc(var(--u)*-.02)}
.fh .fh-tile-chat .fh-tile-art{width:calc(var(--u)*4.1)}
.fh .fh-tile-chat .fh-tile-art .fh-img{
 width:calc(var(--u)*4.6);height:calc(var(--u)*4.2)}
/* Step458C: wide dock width capped by the landscape
   floating-pill rule above (was 1100px padding cap). */
.fh .fh-bottom>*{min-width:0}
.fh .fh-week,.fh .fh-promo,.fh .fh-live{min-width:0;
 overflow:hidden}
}
/* Step353 batch7 (FinalHomeNewP/L): zero-balance hero
   (gold ADD FUNDS, honest SOON while deposits are off)
   + PLAY FREE WHILE YOU DECIDE card (portrait; the
   landscape artboard keeps hero+modes only). */
.fh .fh-hero--zero .fh-playnow{background:linear-gradient(180deg,#FFE59A,#F7D250 45%,#D9A91E);color:#241A02;box-shadow:inset 0 1px 0 rgba(255,255,255,.6),0 calc(var(--u)*.4) 0 #8A6A10}
.fh .fh-free{flex:none;padding:calc(var(--u)*1.1) calc(var(--u)*1.3);display:flex;flex-direction:column;gap:calc(var(--u)*.7)}
.fh .fh-free-kick{font-size:max(11px,calc(var(--u)*1.05));font-weight:800;letter-spacing:calc(var(--u)*.16);color:#A9B2A2}
.fh .fh-free-row{display:flex;align-items:center;gap:calc(var(--u)*1);width:100%;min-height:44px;text-align:left;color:#EEF1E8}
.fh .fh-free-mid{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.fh .fh-free-t{font-size:calc(var(--u)*1.45);font-weight:700}
.fh .fh-free-s{font-size:calc(var(--u)*1.15);color:#A9B2A2}
.fh .fh-free-note{font-size:calc(var(--u)*1.15);color:#A9B2A2;margin:0}
@media (orientation:landscape){.fh .fh-free{display:none!important}}
@media (orientation:portrait){
.fh .fh-head .fh-sp{display:none}
.fh .fh-rail{display:contents}
.fh .fh-bottom{display:contents}
.fh .fh-frows .fh-frow:nth-child(n+3){display:none}
}`;

let fhCssDone = false;
function ensureFhCss(doc) {
    if (fhCssDone || !doc || !doc.head ||
        typeof doc.createElement !== "function") return;
    if (typeof doc.getElementById === "function" &&
        doc.getElementById("fh-home-style")) {
        fhCssDone = true;
        return;
    }
    fhCssDone = true;
    const style = doc.createElement("style");
    style.id = "fh-home-style";
    style.textContent = FH_CSS;
    doc.head.appendChild(style);
}

const FH_AVA_FILLS = ["#B9A3E8", "#c6ff5a", "#FF9B8C", "#9BE22D"];

export function buildProtoHome(doc, { icons = {}, actions = {},
    venues = [], chatBarSlot = null } = {}) {
    ensureProtoExtraCss(doc);
    ensureFhCss(doc);
    const el = (t, c, kids, opts) =>
        protoEl(doc, t, c, kids, opts);
    const ic = (n, s) => protoIcon(doc, icons, n, s);
    const open = (id, param) => () => {
        if (actions.open) actions.open(id, param);
    };
    const nav = (id) => () => {
        if (actions.navigate) actions.navigate(id);
    };
    const chev = (px, w = 1.8) => {
        const size = safeIconSize(px, 16, 128);
        const s = protoGlyph(doc, "r", size, w);
        s.className = "fh-chev";
        s.style.width = `calc(var(--u) * ${size / 10})`;
        s.style.height = `calc(var(--u) * ${size / 10})`;
        return s;
    };
    const icon = (name, em) => {
        const size = safeIconSize(em, 3, 16);
        const s = ic(name, size);
        s.className = "fh-ic";
        s.style.width = `calc(var(--u) * ${size})`;
        s.style.height = `calc(var(--u) * ${size})`;
        return s;
    };
    // Step397: Home carries its OWN header (CurrencyHud is
    // hidden on LOBBY), so the glossy sequence must render
    // here - Step395 wired only CurrencyHud and live Home
    // kept flat bell / sun gear / no wallet icon.
    const glossy = (name, em) => {
        const size = safeIconSize(em, 3, 16);
        const s = glossyIconEl(doc, name, size);
        s.className = "fh-ic p3d-glossy-icon";
        s.style.width = `calc(var(--u) * ${size})`;
        s.style.height = `calc(var(--u) * ${size})`;
        return s;
    };
    // Design images resolve through the branding slots
    // (Step 214B adoption): slotUrl answers the shipped
    // /assets/design default until an admin upload exists,
    // and data-brand-slot lets the boot payload swap an
    // already-rendered image in place.
    const img = (slot, cls = "fh-img") => {
        // Lazy: the home tree is built behind the sign-in card,
        // so its design art must not compete with first paint
        // (Step 223E measured ~4.5 MB of eager venue/hero art
        // downloading on the sign-in screen).
        const n = el("img", cls, null,
            { attrs: { src: slotUrl(slot), alt: "",
                "aria-hidden": "true",
                loading: "lazy", decoding: "async" } });
        n.setAttribute?.("data-brand-slot", slot);
        guardBrandImage(n, slot, doc);
        return n;
    };
    const refs = {};

    // ---- header: brand / wallet pill / bell (+gear L) ----
    const brandText = el("span", null, [
        el("span", null, "8BALL"), el("b", null, "X")
    ]);
    brandText.setAttribute?.("data-brand-logo-text", "");
    const brandLogo = brandLogoImage(doc, "fh-brand-logo");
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
    brandLogo.style.maxHeight = "calc(var(--u) * 3)";
    brandLogo.style.width = "auto";
    // Step446E (Sir 21:22): logo click -> Home, never the
    // menu. On Home that means clean Home (popups/drawer
    // closed by the shell's goHome); the drawer keeps its
    // own doors (gear/profile/dock + drawer HOME row).
    refs.brandButton = el("button", "fh-brand", [
        brandText, brandLogo
    ], {
        type: "button", ariaLabel: "8BallX home",
        dataset: { go: "home" },
        on: { click: () => {
            if (actions.home) actions.home();
            else if (actions.navigate) {
                actions.navigate("home");
            }
        } }
    });
    refs.nameEl = el("span", "fh-hidden", "—");
    refs.levelEl = el("span", "fh-hidden", "Level —");
    refs.uidText = el("span", "fh-hidden", "UID —");
    refs.uidButton = el("button", "fh-hidden", [refs.uidText], {
        type: "button", ariaLabel: "Copy UID",
        dataset: { act: "copyuid" },
        on: {
            click: () => {
                if (actions.copyUid) actions.copyUid();
            }
        }
    });
    refs.xpFill = el("i");
    refs.xpBar = el("span", "fh-hidden", [refs.xpFill]);

    refs.usdtEl = el("span", null, "— USDT");
    refs.usdtDemoEl = el("span", null, "Demo ");
    refs.usdtDemoEl.style.display = "none";
    refs.depositLabelEl = el("span", "fh-dep", "DEPOSIT SOON");
    const balanceButton = el("button", "fh-pill-bal", [
        el("span", null, [refs.usdtDemoEl, refs.usdtEl]),
        refs.depositLabelEl
    ], {
        type: "button",
        ariaLabel: "Balance. Open wallet",
        dataset: { go: "wallet-pop" },
        on: { click: open("wallet-pop") }
    });
    refs.depositButton = el("button", "fh-pill-plus", [
        el("span", null, [protoGlyph(doc, "plus", 16, 2.4)])
    ], {
        type: "button",
        ariaLabel: "Deposit soon",
        title: "Deposit soon",
        dataset: { go: "deposit-soon" },
        on: { click: () => open(refs._depositReady
            ? "wallet-pop" : "deposit-soon")() }
    });
    // Compat: update() flips label text on this node.
    refs.depositButton._labelEl = refs.depositLabelEl;
    // Step420B issue 12: design wallet pill is amount + plus
    // only (no glossy wallet tile crowding the header).
    const pill = el("div", "fh-pill", [
        balanceButton, refs.depositButton
    ]);
    refs.coinsEl = el("span", "fh-hidden", "—");
    refs.coinsDemoEl = el("span", "fh-hidden", "Demo ");
    refs.coinsDemoEl.style.display = "none";
    refs.coinsPillEl = el("div", "fh-hidden",
        [refs.coinsDemoEl, refs.coinsEl]);
    refs.coinsPillEl.setAttribute?.("aria-hidden", "true");

    refs.mailBadgeEl = el("span", "fh-dot", "");
    refs.mailBadgeEl.style.display = "none";
    // Step420B issue 12: design bell is a white outline in a
    // dark rounded box with a yellow unread dot - not the
    // orange glossy tile. Gear matches it.
    const outlineIcon = (paths) => {
        const s = el("span", "fh-ic fh-outline-ic");
        s.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" ' +
            'width="100%" height="100%" fill="none" ' +
            'stroke="currentColor" stroke-width="1.8" ' +
            'stroke-linecap="round" stroke-linejoin="round">' +
            paths + "</svg>";
        return s;
    };
    const bellIcon = outlineIcon(
        '<path d="M18 8.5a6 6 0 1 0-12 0c0 6.5-2.5 7.5-2.5 7.5h17S18 15 18 8.5"/>' +
        '<path d="M10.3 20a2 2 0 0 0 3.4 0"/>');
    bellIcon.className = "fh-ic fh-outline-ic fh-ring";
    refs.mailButton = el("button", "fh-iconbtn", [
        bellIcon, refs.mailBadgeEl
    ], {
        type: "button", ariaLabel: "Notifications",
        dataset: { go: "mail-drawer" },
        on: { click: open("mail-drawer") }
    });
    // Step427B I3: shared outline gear (glossyIcons).
    const gearIcon = el("span",
        "fh-ic fh-outline-ic p3d-settings-gear");
    gearIcon.innerHTML = SETTINGS_GEAR_SVG;
    refs.settingsButton = el("button", "fh-iconbtn fh-gear",
        [gearIcon], {
            type: "button", ariaLabel: "Settings",
            dataset: { go: "settings-pop" },
            on: { click: open("settings-pop") }
        });
    const head = el("header", "fh-head", [
        refs.brandButton, el("span", "fh-sp"),
        refs.nameEl, refs.levelEl, refs.uidButton, refs.xpBar,
        pill, refs.coinsPillEl, refs.mailButton,
        refs.settingsButton
    ], { attrs: { "aria-label": "8BallX" } });
    refs.hudEl = head;

    // ---- hero ----
    // Step420A (issue 16): hero art is above the fold - eager,
    // like the current venue card, or first paint is a black
    // hero with no London table.
    const heroImg = img("hero-london-table", "fh-hero-img");
    heroImg.setAttribute?.("loading", "eager");
    heroImg.setAttribute?.("fetchpriority", "high");
    refs.heroBg = el("div", "fh-hero-bg", [heroImg]);
    refs.heroEntryEl = el("span", "fh-eamt", "— USDT");
    refs.heroTablesEl = el("span", null, "· — tables");
    // Step424B: demo-beta wording until the server says BOTH
    // money rails are open (state.moneyLive, LobbyView). The
    // pot/fee line is a real-money promise and must not render
    // while deposits and payouts are off.
    refs.heroSubEl = el("div", "fh-hero-sub",
        "Demo beta - demo balance, no cash value. " +
        "Practice is free.");
    refs.heroVenueEl = el("span", "fh-hidden", "—");
    refs.heroWinEl = el("span", "fh-hidden", "—");
    refs.heroDemoEl = el("span", "fh-hidden", "Demo");
    refs.heroDemoEl.style.display = "none";
    refs.heroCtaEl = el("span", null, "PLAY NOW");
    const hero = el("button", "fh-hero", [
        refs.heroBg,
        el("div", "fh-hero-scrim",
            null, { attrs: { "aria-hidden": "true" } }),
        el("div", "fh-hero-in", [
            el("span", "fh-tag", "8-BALL · 1v1"),
            el("h1", "fh-h1", "PLAY 1v1"),
            el("div", "fh-entry", [
                el("span", "fh-elab", "ENTRY FROM"),
                refs.heroEntryEl, refs.heroTablesEl,
                refs.heroVenueEl, refs.heroWinEl,
                refs.heroDemoEl
            ]),
            refs.heroSubEl,
            el("span", "fh-primary fh-playnow", [
                el("span", "fh-ring2 fh-breathe", null,
                    { attrs: { "aria-hidden": "true" } }),
                refs.heroCtaEl, chev(22, 3)
            ])
        ])
    ], {
        type: "button",
        ariaLabel: "Play now, then choose your table",
        dataset: { go: "play-setup" },
        on: { click: () => open(refs._zeroBalance
            ? (refs._depositReady
                ? "wallet-pop" : "deposit-soon")
            : "play-setup")() }
    });
    refs.heroEl = hero;

    // ---- mode tiles ----
    const tile = (iconName, title, sub, onClick, goId,
        cls = "", artCls = "", artSrc = null) => {
        const subEl = typeof sub === "object" && sub !== null
            ? sub : el("span", "fh-tile-s", sub);
        return el("button", `fh-card fh-tile ${cls}`.trim(), [
            el("span", `fh-tile-art ${artCls}`.trim(),
                [artSrc ? img(artSrc)
                    : icon(iconName, 4.6)]),
            el("span", "fh-tile-mid", [
                el("span", "fh-tile-t", title), subEl
            ])
        ], {
            type: "button",
            dataset: goId ? { go: goId } : undefined,
            ariaLabel: title,
            on: { click: onClick }
        });
    };
    refs.challengeTile = tile("challenges", "CHALLENGE",
        "Play a friend", open("challenge-create"),
        "challenge-create", "", "",
        "icon-challenge-crossed-cues");
    // Step454F (Sir): KNOCKOUTS goes DIRECTLY to the
    // Knockout Choose-a-table page (4/8/16, no 2) - never
    // the PLAY SPECIAL intermediate, which duplicated the
    // Challenges options already on the CHALLENGE tile.
    refs.knockoutsTile = tile("trophy", "KNOCKOUTS",
        "4, 8 or 16 players", nav("knockouts"), "knockouts",
        "", "",
        "icon-knockouts-trophy");
    refs.practiceTile = tile("coach", "PRACTICE",
        "vs the computer", open("practice"), "practice",
        "", "fh-tilt",
        "robot-practice-cpu");
    // Step456D: caption is "Practice vs the computer"
    // (Sir), never "CPU" jargon; tile sub carries the
    // second half, aria carries the whole caption.
    refs.practiceTile.setAttribute?.("aria-label",
        "Practice vs the computer");
    refs.chatCountEl = el("span", "fh-tile-s", "—");
    refs.chatTile = tile("chat", "WORLD CHAT",
        refs.chatCountEl,
        () => {
            if (actions.chat) actions.chat();
            else if (actions.navigate) {
                actions.navigate("chat");
            }
        }, "chat", "fh-tile-chat", "",
        "icon-world-chat");
    const modes = el("div", "fh-modes", [
        refs.challengeTile, refs.knockoutsTile,
        refs.practiceTile, refs.chatTile
    ]);

    // ---- play free while you decide (zero balance) ----
    const freeRow = (title, sub, onClick, goId) =>
        el("button", "fh-free-row", [
            el("span", "fh-free-mid", [
                el("span", "fh-free-t", title),
                el("span", "fh-free-s", sub)
            ]),
            chev(18)
        ], {
            type: "button", ariaLabel: title,
            dataset: { go: goId },
            on: { click: onClick }
        });
    refs.playFreeEl = el("section", "fh-card fh-free", [
        el("span", "fh-free-kick",
            "PLAY FREE WHILE YOU DECIDE"),
        freeRow("Practice vs the computer",
            "Free, unranked, any time",
            open("practice"), "practice"),
        freeRow("Friendly game with a friend",
            "Free, in the private lounge",
            open("challenge-create"), "challenge-create"),
        el("p", "fh-free-note",
            "No USDT goes in or out of either.")
    ], { attrs: { "aria-label": "Play free" } });
    refs.playFreeEl.style.display = "none";

    // ---- this week ----
    refs.leagueEndsEl = el("span", "fh-ends", "Ends in —");
    refs.leagueMedalEl = el("span", "fh-medal", "#—");
    refs.leaguePointsEl = el("span", "fh-points", "— points");
    refs.leagueRatingEl = el("span", "fh-rating", "— rating");
    refs.leagueFill = el("i");
    refs.leagueFill.style.width = "0%";
    refs.leagueCaptionEl = el("span", "fh-caption",
        "Play a ranked match to enter this week.");
    refs.leagueDivEl = el("span", "fh-hidden", "—");
    refs.leagueResetEl = el("span", "fh-hidden",
        "Resets in —");
    refs.leaguePrizeEl = el("span", "fh-hidden", "");
    refs.leaguePrizeRowEl = el("div", "fh-hidden",
        [refs.leaguePrizeEl]);
    refs.leaguePrizeRowEl.style.display = "none";
    const goalChip = (name) => {
        const value = el("span", "fh-goal-v", "—");
        const fill = el("i");
        fill.style.width = "0%";
        const chip = el("span", "fh-goal", [
            el("span", "fh-goal-n", name),
            el("span", "fh-bar gold", [fill]),
            value
        ]);
        return { chip, value, fill };
    };
    const gSeason = goalChip("Season");
    const gSpin = goalChip("Daily spin");
    const gFriends = goalChip("Friends online");
    refs.goalSeasonEl = gSeason;
    refs.goalSpinEl = gSpin;
    refs.goalFriendsEl = gFriends;
    refs.leagueRowsEl = el("div", "fh-goals", [
        gSeason.chip, gSpin.chip, gFriends.chip
    ]);
    const week = el("section", "fh-card fh-week", [
        el("div", "fh-rowhead", [
            el("span", "fh-kick", "THIS WEEK"),
            el("span", "fh-sp"), refs.leagueEndsEl
        ]),
        el("button", "fh-rank", [
            refs.leagueMedalEl,
            el("span", "fh-rank-mid", [
                el("span", "fh-rank-top", [
                    refs.leaguePointsEl,
                    refs.leagueRatingEl
                ]),
                el("span", "fh-bar", [refs.leagueFill]),
                refs.leagueCaptionEl
            ]),
            chev(18)
        ], {
            type: "button",
            ariaLabel: "This week, open ranks",
            dataset: { go: "leaderboard" },
            on: { click: nav("leaderboard") }
        }),
        refs.leagueRowsEl,
        refs.leagueDivEl, refs.leagueResetEl,
        refs.leaguePrizeRowEl
    ], { attrs: { "aria-label": "This week" } });
    refs.leagueEl = week;

    // ---- promo (honest shop card, spec D8) ----
    refs.eventSubEl = el("span", "fh-promo-s",
        "Equip a cue that fits your game");
    const promo = el("button", "fh-promo", [
        el("span", "fh-promo-cue", [
            img("cue-sprite-sheet-large",
                "")
        ], { attrs: { "aria-hidden": "true" } }),
        el("span", "fh-promo-av", [
            img("avatar-doomsday-8ball")
        ]),
        el("span", "fh-promo-mid", [
            el("span", "fh-promo-badge", "SHOP"),
            el("span", "fh-promo-t", "CUES & AVATARS"),
            refs.eventSubEl
        ]),
        (() => {
            const c = chev(18);
            c.style.color = "#FF9A5A";
            return c;
        })()
    ], {
        type: "button",
        ariaLabel: "Cues and avatars, open shop",
        dataset: { go: "shop" },
        on: { click: nav("shop") }
    });

    // ---- live now ----
    refs.liveRailEl = el("div", "fh-live-rail", [
        el("div", "fh-empty",
            "No watchable matches right now.")
    ]);
    const live = el("section", "fh-card fh-live", [
        el("div", "fh-live-head", [
            el("span", "fh-livedot", null,
                { attrs: { "aria-hidden": "true" } }),
            el("span", "fh-kick", "LIVE NOW",
                { style: { color: "#EEF1E8" } }),
            el("span", "fh-live-sub",
                "Matches you can watch")
        ]),
        refs.liveRailEl
    ], { attrs: { "aria-label": "Live now" } });

    // ---- friends / league ----
    refs.friendsOnlineEl = el("span", null, "— online");
    refs.friendsBadgeEl = el("span", "fh-hidden", "");
    refs.friendsBadgeEl.style.display = "none";
    refs.friendsRowsEl = el("div", "fh-frows", [
        el("div", "fh-empty",
            "Find friends by name and see when " +
            "they're online.")
    ]);
    const friends = el("section", "fh-card fh-friends", [
        el("div", "fh-ftabs", [
            el("span", "fh-ftab on", "FRIENDS",
                { attrs: { "aria-current": "true" } }),
            el("button", "fh-ftab", "LEAGUE", {
                type: "button",
                dataset: { go: "leaderboard" },
                on: { click: nav("leaderboard") }
            }),
            el("span", "fh-sp", null,
                { style: { flex: "1" } }),
            el("span", "fh-online", [
                el("span", "fh-onlinedot", null,
                    { attrs: { "aria-hidden": "true" } }),
                refs.friendsOnlineEl
            ]),
            el("button", "fh-all", [
                el("span", null, "All"), chev(15, 2.2)
            ], {
                type: "button", ariaLabel: "All friends",
                dataset: { go: "friends" },
                on: { click: nav("friends") }
            })
        ]),
        refs.friendsRowsEl,
        refs.friendsBadgeEl,
        el("button", "fh-secondary fh-allfriends", [
            el("span", null, "ALL FRIENDS"), chev(14, 2.4)
        ], {
            type: "button",
            dataset: { go: "friends" },
            on: { click: nav("friends") }
        })
    ], { attrs: { "aria-label": "Friends" } });
    refs.friendsButton = friends;

    // ---- daily spin + season (rail) ----
    refs.collectLabelEl = el("div", "fh-spin-state", "—");
    refs.collectSubEl = el("div", "fh-spin-sub",
        "Hourly bonus and win box coming soon");
    const spinArt = el("span", "fh-spin-art fh-rock",
        [img("icon-daily-spin-wheel")]);
    refs.collectButton = el("button", "fh-spin", [
        spinArt,
        el("span", "fh-spin-mid", [
            el("div", "fh-spin-t", "DAILY SPIN"),
            refs.collectLabelEl, refs.collectSubEl
        ]),
        (() => {
            const c = chev(24, 2.6);
            c.style.color = "#F7D250";
            return c;
        })()
    ], {
        type: "button",
        ariaLabel: "Daily spin",
        dataset: { go: "collect" },
        on: { click: open("collect") }
    });
    refs.collectWrapEl = refs.collectButton;

    refs.seasonTierEl = el("span", null, "Tier —");
    refs.seasonFill = el("i");
    refs.seasonFill.style.width = "0%";
    refs.seasonBar = el("span", "fh-bar", [refs.seasonFill]);
    const season = el("button", "fh-season", [
        el("span", "fh-season-art", [
            img("icon-season-pass-shield")
        ]),
        el("span", "fh-season-mid", [
            el("span", "fh-season-t", "SEASON PASS"),
            el("span", "fh-season-row", [
                refs.seasonTierEl, refs.seasonBar
            ])
        ])
    ], {
        type: "button", ariaLabel: "Season pass",
        dataset: { go: "season-pop" },
        on: { click: open("season-pop") }
    });
    const rail = el("div", "fh-rail",
        [refs.collectButton, season]);

    // ---- world chat row (portrait) ----
    refs.chatOnlineEl = el("span", "fh-chat-n", "");
    refs.chatFallback = el("button",
        "fh-card fh-chat fh-chat-fallback", [
            el("span", "fh-chat-art", [
                img("icon-world-chat")
            ]),
            el("span", "fh-chat-t", "WORLD CHAT"),
            refs.chatOnlineEl,
            (() => {
                const c = chev(20, 2.4);
                c.style.color = "#C6FF5A";
                return c;
            })()
        ], {
            type: "button",
            dataset: { go: "chat" },
            ariaLabel: "World chat",
            on: {
                click: () => {
                    if (actions.chat) actions.chat();
                    else if (actions.navigate) {
                        actions.navigate("chat");
                    }
                }
            }
        });
    let chatSlot = chatBarSlot;
    if (!chatSlot) {
        chatSlot = el("div", "fh-chat-slot");
        chatSlot.setAttribute?.(
            "data-chatbar-mount", "lobby");
    } else {
        chatSlot.className =
            `${chatSlot.className || ""} fh-chat-slot`
                .trim();
    }
    chatSlot.appendChild(refs.chatFallback);
    refs.chatSlot = chatSlot;

    const bottom = el("div", "fh-bottom", [week, promo, live]);
    const main = el("main", "fh-main", [
        hero, modes, refs.playFreeEl, bottom, friends,
        rail, chatSlot
    ]);

    // ---- tab bar ----
    // Sir 20 Dec: rich design-art tab icons (branding
    // slots), not plain line drawings.
    const tab = (slot, label, onClick, goId,
        extra = null) => el("button", "fh-tab", [
            img(slot, "fh-tabimg"),
            el("span", "fh-tabtxt", label), extra
        ], {
            type: "button",
            dataset: goId ? { go: goId } : undefined,
            ariaLabel: label,
            on: { click: onClick }
        });
    refs.ranksTab = tab("icon-knockouts-trophy", "Ranks",
        nav("leaderboard"), "leaderboard");
    refs.shopButton = tab("icon-win-box-chest", "Shop",
        nav("shop"), "shop-page");
    refs.clubsDotEl = el("span", "fh-tabdot", null,
        { attrs: { "aria-hidden": "true" } });
    refs.clubsDotEl.style.display = "none";
    refs.clubsTab = tab("icon-world-chat", "Clubs",
        nav("clubs"), "clubs", refs.clubsDotEl);
    refs.profileAvaEl = dockFace(doc, "fh-tabimg");
    refs.profileTab = el("button", "fh-tab", [
        refs.profileAvaEl, el("span", "fh-tabtxt", "Profile")
    ], {
        type: "button",
        dataset: { go: "profile" },
        ariaLabel: "Profile",
        on: { click: nav("profile") }
    });
    refs.playTab = el("button", "fh-tab-play", [
        // Step421A1: design dock PLAY is a play triangle
        // in a ring (NAV_ICONS.play), not the 8-ball art.
        icon("play", 2.6),
        el("span", "fh-tabtxt", "PLAY")
    ], {
        type: "button",
        dataset: { go: "play-setup" },
        ariaLabel: "Play",
        attrs: { "aria-current": "page" },
        on: { click: open("play-setup") }
    });
    const tabs = el("nav", "fh-tabs", [
        refs.ranksTab, refs.shopButton, refs.playTab,
        refs.clubsTab, refs.profileTab
    ], { attrs: { "aria-label": "Main" } });
    refs.dockEl = tabs;
    refs.tabBarEl = tabs;

    // Venue strip removed (mode-before-table); refs kept
    // empty for caller compatibility.
    refs.venueCards = [];
    refs.venueTrack = el("div", "fh-hidden");
    refs.venueStripEl = refs.venueTrack;
    refs.formatSeg = null;
    refs.quickButton = null;

    const element = el("div", "home fh", [head, main, tabs]);

    const initial = (name) =>
        typeof name === "string" && name.trim()
            ? name.trim().slice(0, 1).toUpperCase() : "?";

    // Step451A: _syncProtoHome passes friends/live on
    // EVERY sync (activity poll, balance, mode), so a
    // same-data sync rebuilt these rows and dropped
    // focus/scroll (probe P+L btnSame=false). Signature
    // guard: same data keeps every node.
    let friendsSig = null, liveSig = null;
    // Step453A: changed-data rows rebuilt under a focused
    // CHALLENGE/WATCH button (focus to <body>, probe P+L
    // when a friend went in-match / watcher count moved).
    // Remember the focused row action by aria-label (and
    // by person/match name inside it) and hand focus to
    // its successor; scroll of the home scroller stays.
    function captureRowFocus(container) {
        const active = doc && doc.activeElement;
        if (!active || !container ||
                typeof container.contains !== "function" ||
                !container.contains(active)) return null;
        const label = active.getAttribute?.("aria-label") ||
            (active.textContent || "").trim();
        const name = String(label).replace(
            /^(Challenge|Watch|Message)\s+/i, "")
            .split(" against ")[0].trim();
        return { label, name };
    }
    function restoreRowFocus(container, want) {
        if (!want || !container ||
                typeof container.querySelectorAll !==
                    "function") return;
        if (doc && typeof container.contains === "function" &&
                container.contains(doc.activeElement)) {
            return;
        }
        const btns = [...container.querySelectorAll(
            "button")].filter((b) => !b.disabled);
        const next = btns.find((b) =>
            (b.getAttribute?.("aria-label") || "") ===
                want.label) ||
            (want.name && btns.find((b) =>
                (b.getAttribute?.("aria-label") || "")
                    .includes(want.name)));
        if (next && typeof next.focus === "function") {
            try { next.focus({ preventScroll: true }); }
            catch { next.focus(); }
        }
    }
    function renderFriends(state) {
        const rows = refs.friendsRowsEl;
        let sig = null;
        try { sig = JSON.stringify(state ?? null); }
        catch { sig = null; }
        if (sig !== null && sig === friendsSig &&
                rows.children && rows.children.length) return;
        friendsSig = sig;
        const wantFocus = captureRowFocus(rows);
        if (typeof rows.replaceChildren === "function") {
            rows.replaceChildren();
        } else {
            rows.children = [];
        }
        const list = state && Array.isArray(state.list)
            ? state.list : null;
        const online = list
            ? list.filter((f) => f && f.online).length
            : null;
        refs.friendsOnlineEl.textContent =
            online === null ? "— online"
                : `${online} online`;
        gFriends.value.textContent = online === null
            ? "—" : `${online} online`;
        gFriends.fill.style.width = list && list.length
            ? `${Math.round(online / list.length * 100)}%`
            : "0%";
        if (!list) {
            rows.appendChild(el("div", "fh-empty",
                "Find friends by name and see when " +
                "they're online."));
            restoreRowFocus(rows, wantFocus);
            return;
        }
        if (!list.length) {
            rows.appendChild(el("div", "fh-empty",
                state.incoming > 0
                    ? "Someone wants to be your friend " +
                        "— tap All to answer."
                    : "No friends yet — add one by name."));
            restoreRowFocus(rows, wantFocus);
            return;
        }
        const sorted = [...list].sort((a, b) =>
            Number(Boolean(b && b.online)) -
            Number(Boolean(a && a.online)));
        sorted.slice(0, 3).forEach((f) => {
            const name = (f && f.username) || "—";
            const inMatch = Boolean(f && f.inMatch);
            const status = inMatch
                ? `In a match${f.venue
                    ? ` · ${f.venue}` : ""}`
                : f && f.online ? "Available" : "Offline";
            const action = inMatch
                ? el("button",
                    "fh-secondary fh-fact watch", [
                        protoGlyph(doc, "eye", 16),
                        el("span", null, "WATCH")
                    ], {
                        type: "button",
                        ariaLabel: `Watch ${name}`,
                        on: {
                            click: () => {
                                if (actions.watchFriend) {
                                    actions.watchFriend(f);
                                } else if (
                                    actions.navigate) {
                                    actions.navigate(
                                        "friends");
                                }
                            }
                        }
                    })
                : f && f.online
                    ? el("button",
                        "fh-primary fh-fact", "CHALLENGE", {
                            type: "button",
                            ariaLabel:
                                `Challenge ${name}`,
                            dataset: {
                                go: "challenge-create"
                            },
                            on: {
                                click: open(
                                    "challenge-create", f)
                            }
                        })
                    : el("button",
                        "fh-secondary fh-fact watch", [
                            icon("chat", 1.6)
                        ], {
                            type: "button",
                            ariaLabel:
                                `Message ${name}`,
                            on: { click: nav("friends") }
                        });
            rows.appendChild(el("div", "fh-frow", [
                el("span", "fh-fava", [
                    el("span", "fh-fini", initial(name)),
                    el("span", "fh-pres" +
                        (inMatch ? " busy"
                            : f && f.online ? " on" : ""))
                ]),
                el("div", "fh-fmid", [
                    el("div", "fh-fname", name),
                    el("div", "fh-fstatus", status)
                ]),
                action
            ]));
        });
        restoreRowFocus(rows, wantFocus);
    }

    function renderLive(matches) {
        const railEl = refs.liveRailEl;
        let sig = null;
        try { sig = JSON.stringify(matches ?? null); }
        catch { sig = null; }
        if (sig !== null && sig === liveSig &&
                railEl.children && railEl.children.length) return;
        liveSig = sig;
        const wantFocus = captureRowFocus(railEl);
        if (typeof railEl.replaceChildren === "function") {
            railEl.replaceChildren();
        } else {
            railEl.children = [];
        }
        const list = Array.isArray(matches) ? matches : [];
        if (!list.length) {
            railEl.appendChild(el("div", "fh-empty",
                "No watchable matches right now."));
            restoreRowFocus(railEl, wantFocus);
            return;
        }
        list.slice(0, 6).forEach((m, i) => {
            const players = Array.isArray(m.players)
                ? m.players : [];
            const a = (players[0] &&
                players[0].username) || "Player";
            const b = (players[1] &&
                players[1].username) || "Player";
            const ava = (name, k) => {
                const s = el("span", "fh-ava",
                    initial(name));
                s.style.background =
                    FH_AVA_FILLS[(i + k) %
                        FH_AVA_FILLS.length];
                return s;
            };
            railEl.appendChild(el("button", "fh-match", [
                el("span", "fh-match-top", [
                    el("span", "fh-avas",
                        [ava(a, 0), ava(b, 1)]),
                    el("span", "fh-match-names", [
                        el("span", null, `${a} `),
                        el("span", "fh-vs", "vs"),
                        el("span", null, ` ${b}`)
                    ])
                ]),
                el("span", "fh-match-sub", [
                    el("span", "fh-match-venue",
                        m.venue || m.sub || "—"),
                    el("span", "fh-watching", [
                        protoGlyph(doc, "eye", 14),
                        el("span", null,
                            Number.isInteger(
                                m.watcherCount)
                                ? String(m.watcherCount)
                                : "—")
                    ])
                ])
            ], {
                type: "button",
                ariaLabel: `Watch ${a} against ${b}` +
                    (m.venue ? ` at ${m.venue}` : ""),
                on: {
                    click: () => {
                        if (actions.watchMatch) {
                            actions.watchMatch(m);
                        }
                    }
                }
            }));
        });
        restoreRowFocus(railEl, wantFocus);
    }

    function paintZero() {
        const zero = refs._zeroBalance === true;
        if (refs.playFreeEl) {
            refs.playFreeEl.style.display = zero ? "" : "none";
        }
        if (refs.heroEl && refs.heroEl.classList) {
            refs.heroEl.classList.toggle("fh-hero--zero", zero);
        }
        const sandboxOpen =
            sandboxDepositOpen(refs._moneyRails);
        if (zero) {
            refs.heroSubEl.textContent = sandboxOpen
                ? "Your balance is 0.00. Sandbox test " +
                    "deposits are open - test funds have " +
                    "no cash value, payouts and real " +
                    "money are off."
                : refs._depositReady
                ? "Your balance is 0.00. Add funds " +
                    "to sit at a table."
                : "Your demo balance is 0.00. Deposits " +
                    "are off - practice is free.";
            refs.heroCtaEl.textContent = sandboxOpen
                ? "ADD TEST FUNDS"
                : refs._depositReady
                ? "ADD FUNDS" : "ADD FUNDS \u00b7 SOON";
            refs.heroEl.setAttribute?.("aria-label",
                sandboxOpen
                    ? "Add sandbox test funds"
                    : refs._depositReady
                    ? "Add funds"
                    : "Add funds, soon. Deposits are off");
        } else {
            refs.heroSubEl.textContent = refs._moneyLive
                ? "Winner takes the pot, minus the " +
                    `${refs._feeText || "10%"} fee.`
                : sandboxOpen
                ? moneyStatusLine(refs._moneyRails)
                : "Demo beta - demo balance, no cash " +
                    "value. Practice is free.";
            if (refs.heroCtaEl.textContent !== "PLAY NOW") {
                refs.heroCtaEl.textContent = "PLAY NOW";
                refs.heroEl.setAttribute?.("aria-label",
                    "Play now, then choose your table");
            }
        }
    }

    function update(state = {}) {
        if (state.identity) {
            const idn = state.identity;
            refs.nameEl.textContent =
                idn.username || "—";
            refs.levelEl.textContent =
                Number.isInteger(idn.level) && idn.level > 0
                    ? `Level ${idn.level}` : "Level —";
            // profile tab face is the design avatar slot image
            // Compat node stays hidden (UID does not move to
            // Home); text still carries the 8-hex form.
            refs.uidText.textContent =
                `UID ${displayUid(idn.uid) || "—"}`;
        }
        if ("balanceText" in state) {
            const t = state.balanceText || "—";
            refs.usdtEl.textContent =
                /USDT/i.test(t) ? t : `${t} USDT`;
            const num = Number(String(t)
                .replace(/[^0-9.\-]/g, ""));
            refs._zeroBalance =
                Number.isFinite(num) && num === 0 &&
                /\d/.test(String(t));
            paintZero();
        }
        if ("coins" in state) {
            refs.coinsEl.textContent =
                Number.isSafeInteger(state.coins) &&
                state.coins >= 0
                    ? state.coins.toLocaleString("en-US")
                    : "—";
        }
        if ("demo" in state) {
            const show = state.demo === true ? "" : "none";
            refs.usdtDemoEl.style.display = show;
            refs.coinsDemoEl.style.display = show;
            refs.heroDemoEl.style.display = show;
        }
        if ("moneyLive" in state) {
            refs._moneyLive = state.moneyLive === true;
            paintZero();
        }
        if ("moneyRails" in state) {
            refs._moneyRails =
                normalizeMoneyRails(state.moneyRails);
            paintZero();
        }
        if ("depositReady" in state) {
            const ready = state.depositReady === true;
            const sandboxOpen = ready &&
                sandboxDepositOpen(refs._moneyRails);
            refs.depositLabelEl.textContent = sandboxOpen
                ? "SANDBOX DEPOSIT"
                : ready ? "ADD FUNDS" : "DEPOSIT SOON";
            refs.depositButton.setAttribute?.("aria-label",
                sandboxOpen ? "Sandbox test deposit"
                    : ready ? "Add funds" : "Deposit soon");
            refs.depositButton.setAttribute?.("title",
                sandboxOpen ? "Sandbox test deposit"
                    : ready ? "Add funds" : "Deposit soon");
            refs.depositButton.dataset.go =
                ready ? "wallet-pop" : "deposit-soon";
            // Click handler reads this flag.
            refs._depositReady = ready;
            paintZero();
        }
        if ("mailUnread" in state) {
            const n = Number.isInteger(state.mailUnread) &&
                state.mailUnread > 0 ? state.mailUnread : 0;
            refs.mailBadgeEl.style.display =
                n ? "" : "none";
            refs.mailButton.setAttribute?.("aria-label",
                n ? `Notifications, ${n} new`
                    : "Notifications");
        }
        if ("friendsBadge" in state) {
            const n = Number.isInteger(state.friendsBadge) &&
                state.friendsBadge > 0
                ? state.friendsBadge : 0;
            refs.friendsBadgeEl.textContent =
                n > 99 ? "99+" : String(n || "");
            refs.friendsBadgeEl.style.display =
                n ? "" : "none";
        }
        if (state.hero) {
            refs.heroVenueEl.textContent =
                state.hero.venueLabel || "—";
            refs.heroWinEl.textContent =
                state.hero.winText || "—";
            if (state.hero.entryFromText) {
                refs.heroEntryEl.textContent =
                    state.hero.entryFromText;
            } else if (state.hero.entryText) {
                refs.heroEntryEl.textContent =
                    `${state.hero.entryText} USDT`;
            }
            if (Number.isInteger(state.hero.tables)) {
                refs.heroTablesEl.textContent =
                    `· ${state.hero.tables} tables`;
            }
            if (state.hero.feeText) {
                refs._feeText = state.hero.feeText;
            }
            paintZero();
            // Design hero art is the imported webp;
            // venueArt SVG is only a pre-asset fallback
            // and no longer replaces it.
        }
        if (state.league) {
            const lg = state.league;
            refs.leagueDivEl.textContent =
                lg.division || "—";
            // countdownLabel() says "ended" once the time is up:
            // that read "Ends in ended".
            const over = (text) =>
                text.replace(/^(?:Resets|Ends) in ended$/, "Ended");
            refs.leagueResetEl.textContent =
                over(lg.resetText || "Resets in —");
            refs.leagueEndsEl.textContent =
                over((lg.endsText ||
                (lg.resetText
                    ? lg.resetText.replace(
                        /^Resets in/, "Ends in")
                    : "Ends in —"))
                    .replace(/\s+left$/, ""));
            const prize = leaguePrizeLabel(lg.reward);
            refs.leaguePrizeEl.textContent = prize || "";
            refs.leaguePrizeRowEl.style.display =
                prize ? "" : "none";
            const pos = Number.isInteger(lg.position)
                ? lg.position : null;
            refs.leagueMedalEl.textContent =
                pos ? `#${pos}` : "#—";
            refs.leaguePointsEl.textContent =
                Number.isFinite(lg.points)
                    ? `${Number(lg.points)
                        .toLocaleString("en-US")} points`
                    : "— points";
            refs.leagueRatingEl.textContent =
                Number.isFinite(lg.rating) && lg.rating > 0
                    ? `${Number(lg.rating)
                        .toLocaleString("en-US")} rating`
                    : "— rating";
            const frac = Number.isFinite(lg.fraction)
                ? Math.max(0, Math.min(1, lg.fraction))
                : 0;
            refs.leagueFill.style.width =
                `${Math.round(frac * 100)}%`;
            refs.leagueCaptionEl.textContent =
                lg.caption || (pos && pos <= 3
                    ? "You are in the top 3" +
                        (prize ? ` — ${prize}` : "") + "."
                    : lg.emptyText ||
                        "Play a ranked match to " +
                        "enter this week.");
        }
        if (state.season) {
            const tier = state.season.tierLabel &&
                state.season.tierLabel !== "—"
                ? state.season.tierLabel : null;
            refs.seasonTierEl.textContent =
                seasonStage(tier) || "Season —";
            const v = Number.isFinite(state.season.fraction)
                ? Math.round(Math.max(0, Math.min(1,
                    state.season.fraction)) * 100)
                : 0;
            refs.seasonFill.style.width = `${v}%`;
            gSeason.value.textContent =
                seasonStage(tier) || "—";
            gSeason.fill.style.width = `${v}%`;
        }
        if (state.collect) {
            const ready = state.collect.state === "ready" ||
                state.collect.ready === true;
            const claimed =
                state.collect.state === "claimed";
            refs.collectLabelEl.textContent = ready
                ? "1 free spin ready"
                : claimed ? "Come back tomorrow" : "—";
            if (state.collect.sub &&
                state.collect.sub !== "Daily spin") {
                refs.collectSubEl.textContent =
                    state.collect.sub;
            }
            refs.collectWrapEl.className = "fh-spin" +
                (ready ? " px-collect-ready" : "");
            gSpin.value.textContent = ready ? "Ready"
                : claimed ? "Claimed" : "—";
            gSpin.fill.style.width =
                ready ? "100%" : claimed ? "100%" : "0%";
        }
        if ("eventSub" in state &&
            state.eventSub && state.eventSub !== "—") {
            refs.eventSubEl.textContent = state.eventSub;
        }
        if ("friends" in state) {
            renderFriends(state.friends);
        }
        if ("live" in state) {
            renderLive(state.live);
        }
        if ("online" in state) {
            const n = Number.isInteger(state.online) &&
                state.online > 0 ? state.online : null;
            refs.chatOnlineEl.textContent =
                n ? `${n} here now` : "";
            refs.chatCountEl.textContent =
                n ? `${n} here now` : "—";
        }
        if ("clubsBadge" in state) {
            refs.clubsDotEl.style.display =
                state.clubsBadge ? "" : "none";
        }
    }

    return { element, refs, update };
}
