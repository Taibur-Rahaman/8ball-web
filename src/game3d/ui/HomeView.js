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
        icon: "affiliate", title: "INVITE & EARN",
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
        icon: "tournament", title: "TOURNAMENTS",
        sub: "Brackets & knockouts" }),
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
// fallbacks (#050605 / #0B0E0A / #EDEFE8, lime actions).
// Landscape-first three columns; portrait stacks.
// ------------------------------------------------------------
export const HOME_CSS = `
.p3d-lobby__card { width: min(1280px, 98vw); max-height: 96dvh;
    background: var(--arena-bg, #050605); color: var(--arena-text, #EDEFE8);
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
    background: var(--arena-card-1, #0B0E0A); color: inherit; cursor: pointer;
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
.p3d-home-demo { display: none; font: 700 9px/1 var(--arena-font-body, sans-serif);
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
.p3d-home-panel { background: var(--arena-card-1, #0B0E0A);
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
    background: linear-gradient(120deg, rgba(198,255,90,.16), var(--arena-card-1, #0B0E0A));
    color: inherit; cursor: pointer; border: 1px solid rgba(198,255,90,.4);
    padding: 13px;
    clip-path: polygon(12px 0,100% 0,100% calc(100% - 12px),calc(100% - 12px) 100%,0 100%,0 12px); }
.p3d-home-venues { margin: 4px 0 14px; }
.p3d-home-venues__head { display: flex; justify-content: space-between;
    align-items: baseline; margin-bottom: 8px; }
.p3d-home-venues__track { display: flex; gap: 9px; overflow-x: auto;
    padding-bottom: 8px; scroll-snap-type: x proximity; }
.p3d-home-venue { flex: 0 0 148px; scroll-snap-align: start; text-align: left;
    background: var(--arena-card-1, #0B0E0A); color: inherit; cursor: pointer;
    border: 1px solid rgba(198,255,90,.22); padding: 11px 12px;
    clip-path: polygon(11px 0,100% 0,100% calc(100% - 11px),calc(100% - 11px) 100%,0 100%,0 11px); }
.p3d-home-venue__name { display: block; min-height: 34px;
    font: 800 16px/1.05 var(--arena-font-display, "Barlow Condensed", sans-serif);
    letter-spacing: .04em; }
.p3d-home-venue__row { display: flex; justify-content: space-between;
    font-size: 11px; opacity: .85; margin-top: 5px; }
.p3d-home-venue__row b { color: var(--arena-gold, #F7D250); }
.p3d-home-venue__rules { display: block; font-size: 10px; opacity: .6;
    margin-top: 7px; letter-spacing: .06em; text-transform: uppercase; }
.p3d-home-dock { display: flex; gap: 10px; align-items: stretch;
    flex-wrap: wrap; background: var(--arena-card-1, #0B0E0A);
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
.p3d-home-collect__wheel { width: 30px; height: 30px; border-radius: 50%;
    border: 3px dashed var(--arena-gold, #F7D250); display: grid;
    place-items: center; font-size: 13px; color: var(--arena-gold, #F7D250); }
.p3d-home-collect__sub { font: 600 10px/1 var(--arena-font-body, sans-serif);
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
