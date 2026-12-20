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
    bolt: "challenges", ball8: "play", cueball: "play",
    star: "special", crown: "special", lock: "wallet",
    menu: "more"
});

const PROTO_EXTRA_CSS = `
.px .px-ic{display:inline-flex;flex:none;color:var(--li)}
.px .px-ic svg{width:100%;height:100%;display:block}
.px .tile .px-ic,.px .nav .px-ic{color:var(--li)}
.px .pill .px-ic{color:var(--go)}
.px .avw .px-av{display:grid;place-items:center;width:100%;height:100%;
  font:900 1.9em/1 var(--fc);color:var(--li)}
.px .vn{overflow:hidden;background:#0B0E0A}
.px .vn svg{width:100%;height:100%;display:block}
.px .hero .bg svg{width:100%;height:100%;display:block}
.px .px-cue{display:block;width:100%;height:.9em;border-radius:.45em;
  background:linear-gradient(90deg,#3a2a18,#c9a44a 55%,var(--li));
  box-shadow:0 .4em .5em rgba(0,0,0,.7)}
.px .px-home-root{position:absolute;inset:0}
.px .proto-chat-slot{display:flex;flex:none;min-width:0}
.px .proto-chat-slot:has(>.p3d-chatbar)>.chatbar:not(.p3d-chatbar){display:none}
/* Wave 26 integration: the ChatDrawer bar lives IN the
   prototype dock slot, so it must not fixed-position
   itself over the dock nav (ChatDrawer.css pins it
   bottom-left for the legacy mount). */
/* Root-em box: the old font:1.25em inflated every em in
   the bar (21em wide = 26.25 root-em, min-height 5.2em
   from ChatDrawer = 6.5 root-em), overflowing the dock
   and pushing INVITE/FRIENDS off the 720p edge. Type
   sizes live on the children instead. */
.px .proto-chat-slot>.p3d-chatbar,.px .dock .p3d-chatbar{
  position:relative;left:auto;right:auto;bottom:auto;
  width:21em;max-width:21em;height:4.6em;min-height:0;
  border-radius:2px;border:1px solid var(--ln);
  background:rgba(9,11,8,.86);
  font:600 1em/1.25 var(--fb)}
.px .dock .p3d-chatbar .h{--z:1.5em}
.px.P .dock .p3d-chatbar{width:100%;max-width:none;flex:none}
.px .px-banner{position:absolute;top:5.6em;left:50%;
  transform:translateX(-50%);z-index:30;max-width:92%}
.px .px-banner:empty{display:none}
.px .tst{z-index:120}
/* Wave 27 Group A: Quick Match tile (merged prototype QM).
   Venue name wraps/scales in full - never ellipsis-cut. */
.px .stiles .tile.qm{flex:2.8;flex-direction:column;
  align-items:stretch;justify-content:center;gap:.35em;
  padding:.7em .8em;
  --f:linear-gradient(180deg,#1d2c12,#0B0E0A 80%)}
.px .qm .qt{display:flex;align-items:center;gap:.4em;min-width:0}
.px .stiles .tile.qm .h{--z:1.55em!important;white-space:nowrap;
  overflow:visible;text-overflow:clip}
.px .qm .qv{color:var(--li);white-space:normal;
  overflow:visible;text-overflow:clip;line-height:1.15;
  letter-spacing:.06em}
.px .qm .qw{display:flex;align-items:center;gap:.6em;min-width:0}
.px .qm .qwa{display:flex;flex-direction:column;gap:.1em;
  flex:1;min-width:0}
.px .qm .qlive{white-space:normal;line-height:1.2}
.px .qm .qgo{display:flex;align-items:center;padding-left:.35em;
  justify-content:center;gap:.3em;flex:none;width:5.6em;
  height:2.6em;font:900 1.5em/1 var(--fc);
  letter-spacing:.05em;text-transform:uppercase;
  color:var(--ink);
  background:linear-gradient(180deg,#E2FF93,var(--li) 40%,var(--l2));
  clip-path:polygon(.5em 0,100% 0,100% calc(100% - .5em),calc(100% - .5em) 100%,0 100%,0 .5em)}
.px .vc .h{white-space:nowrap;overflow:visible;
  text-overflow:clip}
.px .hero .chipv{white-space:nowrap}
.px.P .stiles .tile.qm{flex:1.6;padding:.6em .7em}
.px.P .stiles .tile.qm .h{--z:1.4em!important}
.px.P .qm .qgo{width:4.6em;height:2.3em;font-size:1.3em}
.px .stiles .tile .px-ic{width:2.6em!important;height:2.6em!important}
.px .stiles .tile.qm .qt .px-ic{width:1.6em!important;height:1.6em!important}
.px .stiles .tile.qm .qw .px-ic{width:1.5em!important;height:1.5em!important}
.px .qm .qt{flex-wrap:wrap;row-gap:.1em}
.px .stiles .tile .t{font-size:.95em;line-height:1.15}
.px .stiles .tile{padding:.35em .6em;gap:.45em;flex:1}
.px .stiles .tile .h{--z:1.2em!important}
.px .vc .px-ic{width:1.1em!important;height:1.1em!important}
.px .vc .lb{font-size:.95em}
.px .stiles .tile.qm{padding:.35em .7em;gap:.15em}
.px .stiles .tile.qm .h{--z:1.4em!important}
.px .qm .am{font-size:1.35em}
.px .qm .qgo{width:3.9em;height:1.6em;font-size:1.3em}
.px.P .qm .qgo{width:3.6em}
.px .stiles{gap:.5em}
.px .stiles .tile .h{white-space:nowrap}
.px.P .stiles .tile:not(.qm) .h{white-space:normal}
.px.P .stiles .tile{flex-direction:column;align-items:flex-start;
  justify-content:center;gap:.4em}
.px.P .stiles .tile.qm{align-items:stretch}
.px.P .stiles .tile .h{--z:1.35em!important}
.px.P .stiles .tile.qm .h{--z:1.3em!important}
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

/** Prototype icon at em size, from the app's NAV_ICONS. */
export function protoIcon(doc, icons, name, sizeEm = 3) {
    const key = PROTO_ICON_ALIAS[name] || name;
    const span = protoEl(doc, "i", "px-ic", null, {
        style: { width: `${sizeEm}em`, height: `${sizeEm}em` },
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
    const span = protoEl(doc, "span", "px-ic", null, {
        style: {
            width: `${sizePx / 10}em`, height: `${sizePx / 10}em`
        },
        attrs: { "aria-hidden": "true" }
    });
    span.innerHTML =
        '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" ' +
        `stroke="currentColor" stroke-width="${width}" ` +
        'stroke-linecap="round" stroke-linejoin="round">' +
        (PROTO_GLYPHS[name] || "") + "</svg>";
    return span;
}

/** Avatar box with level badge + optional presence dot. */
export function protoAvatar(doc, { name = "", level = null,
    sizeEm = 4.4, online = null } = {}) {
    const initial = typeof name === "string" && name.trim()
        ? name.trim().slice(0, 1).toUpperCase() : "8";
    const box = protoEl(doc, "span", "cut avw", [
        protoEl(doc, "span", "px-av", initial)
    ], { style: { "--s": `${sizeEm}em` } });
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

export function protoEmpty(doc, icons, icon, title, sub,
    action = null) {
    return protoEl(doc, "div", "emp", [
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
    const show = (index) => {
        tabButtons.forEach((b, i) => {
            b.className = i === index ? "on" : "";
        });
        panes.forEach((p, i) => {
            p.className = "pn" + (i === index ? " on" : "");
        });
    };
    labels.forEach((label, i) => {
        const button = protoEl(doc, "button",
            i === current ? "on" : "", label, {
                type: "button",
                attrs: { role: "tab" },
                on: { click: () => show(i) }
            });
        tabButtons.push(button);
        tabsEl.appendChild(button);
    });
    panes.forEach((p, i) => {
        p.className = "pn" + (i === current ? " on" : "");
    });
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
 * The prototype home lobby (homeHTML), built as DOM.
 * actions: {open(id,param), navigate(id), copyUid(),
 *   format(size), venueScroll(dir), chat()}
 * venues: [{name, short, entryText, winText, artSvg}]
 * chatBarSlot: element ChatDrawer mounts into (dock left);
 *   the prototype chat bar inside it is the fallback and
 *   calls actions.chat (existing ChatDrawer open via nav).
 * Returns {element, refs, update(state)}.
 */
export function buildProtoHome(doc, { icons = {}, actions = {},
    venues = [], chatBarSlot = null } = {}) {
    ensureProtoExtraCss(doc);
    const el = (t, c, kids, opts) =>
        protoEl(doc, t, c, kids, opts);
    const ic = (n, s) => protoIcon(doc, icons, n, s);
    const open = (id, param) => () => {
        if (actions.open) actions.open(id, param);
    };
    const refs = {};

    // ---- top bar ----
    const menuButton = el("button", "ib cut hm",
        [protoGlyph(doc, "menu", 22)], {
            type: "button", ariaLabel: "Menu",
            dataset: { go: "menu" },
            on: { click: open("menu") }
        });
    refs.avatarWrap = protoAvatar(doc, { sizeEm: 4.4 });
    const avatarButton = el("button", null, [refs.avatarWrap], {
        type: "button", ariaLabel: "Open profile",
        dataset: { go: "profile-pop" },
        on: { click: open("profile-pop") }
    });
    refs.nameEl = el("span", "h", "—",
        { style: { "--z": "1.9em" } });
    refs.levelEl = el("span", "h lm lvt", "Level —",
        { style: { "--z": "1.25em" } });
    refs.xpFill = el("i");
    const xpBar = el("span", "br flat", [refs.xpFill], {
        style: { width: "10.5em", height: ".5em", "--v": "0%" }
    });
    refs.xpBar = xpBar;
    const profileButton = el("button", "c", [
        el("span", "r", [refs.nameEl, refs.levelEl],
            { style: { "--g": ".6em" } }),
        xpBar
    ], {
        type: "button",
        ariaLabel: "Profile",
        dataset: { go: "profile-pop" },
        style: { "--g": ".35em" },
        on: { click: open("profile-pop") }
    });
    refs.uidText = el("span", null, "UID —");
    refs.uidButton = el("button", "r t sm m uidb", [
        refs.uidText, protoGlyph(doc, "copy", 12)
    ], {
        type: "button", ariaLabel: "Copy UID",
        dataset: { act: "copyuid" },
        style: { "--g": ".4em" },
        on: {
            click: () => {
                if (actions.copyUid) actions.copyUid();
            }
        }
    });
    const prof = el("div", "prof", [
        avatarButton,
        el("div", "c", [profileButton, refs.uidButton],
            { style: { "--g": ".35em", minWidth: "0" } })
    ]);

    refs.shopButton = el("button", "nav shp", [
        ic("bag", 2.8), el("span", "lb", "Shop")
    ], {
        type: "button",
        dataset: { go: "shop" },
        style: { height: "4.4em", width: "4.6em" },
        on: { click: open("shop") }
    });
    refs.depositButton = el("button", "b s off depb", [
        protoGlyph(doc, "lock", 13, 2.4),
        el("span", null, "Deposit soon")
    ], {
        type: "button",
        dataset: { go: "deposit-soon" },
        ariaLabel: "Deposits coming soon",
        on: { click: open("deposit-soon") }
    });

    const pill = (icon, label, goId, plusLabel) => {
        const amount = el("span", "h go", "—",
            { style: { "--z": "1.9em" } });
        const demo = el("span", "go", "Demo ");
        demo.style.display = "none";
        const node = el("div", "pill cut", [
            ic(icon, 2.8),
            el("button", "c f1", [
                el("span", "lb", [demo,
                    el("span", null, label)]),
                amount
            ], {
                type: "button",
                ariaLabel: plusLabel,
                style: { "--g": ".3em" },
                on: { click: open(goId) }
            }),
            el("button", "pls", [protoGlyph(doc, "plus", 16, 2.6)],
                {
                    type: "button", ariaLabel: plusLabel,
                    dataset: { go: goId },
                    on: { click: open(goId) }
                })
        ]);
        return { node, amount, demo };
    };
    const usdtPill = pill("coin", "USDT", "wallet-pop", "Add USDT");
    usdtPill.node.className = "pill cut pu";
    refs.usdtEl = usdtPill.amount;
    refs.usdtDemoEl = usdtPill.demo;
    const coinsPill = pill("chip", "coins", "buy-coins",
        "Buy coins");
    coinsPill.node.className = "pill cut pc2";
    coinsPill.amount.className = "h";
    refs.coinsEl = coinsPill.amount;
    refs.coinsDemoEl = coinsPill.demo;
    // Step 213: no coins in UI (data path dormant).
    coinsPill.node.style.display = "none";
    coinsPill.node.setAttribute?.("aria-hidden", "true");
    refs.coinsPillEl = coinsPill.node;

    refs.settingsButton = el("button", "ib cut gr",
        [ic("gear", 3.2)], {
            type: "button", ariaLabel: "Settings",
            dataset: { go: "settings-pop" },
            on: { click: open("settings-pop") }
        });

    const hud = el("header", "hud", [
        menuButton, prof, el("span", "f1 sp"),
        refs.shopButton, refs.depositButton,
        usdtPill.node, coinsPill.node, refs.settingsButton,
        el("i", "brk")
    ]);

    // ---- left weekly league ----
    refs.leagueDivEl = el("span", "h go", "—",
        { style: { "--z": "1.3em" } });
    refs.leaguePrizeEl = el("span",
        "t sm go px-league-prize", "");
    refs.leaguePrizeRowEl = el("div", "r", [
        ic("podium", 2), refs.leaguePrizeEl
    ], { style: { "--g": ".45em" } });
    refs.leaguePrizeRowEl.style.display = "none";
    refs.leagueRowsEl = el("div", "lst", [
        el("div", "li", [
            el("span", "nm f1 px-league-empty",
                "League loading — play a ranked match",
                { style: { fontSize: "1.25em" } })
        ])
    ]);
    refs.leagueResetEl = el("span", null, "Resets in —");
    const league = el("section", "lg cut", [
        el("button", "c", [
            el("span", "r sb", [
                el("span", "h", "Weekly league",
                    { style: { "--z": "1.75em" } }),
                ic("podium", 3)
            ]),
            el("span", "r", [refs.leagueDivEl],
                { style: { "--g": ".6em" } })
        ], {
            type: "button",
            dataset: { go: "league-pop" },
            style: { "--g": ".45em" },
            on: { click: open("league-pop") }
        }),
        refs.leaguePrizeRowEl,
        refs.leagueRowsEl,
        el("button", "r t sm m", [
            protoGlyph(doc, "clock", 13), refs.leagueResetEl
        ], {
            type: "button",
            dataset: { go: "league-pop" },
            style: { "--g": ".4em" },
            on: { click: open("league-pop") }
        })
    ], { attrs: { "aria-label": "Weekly league" } });

    // ---- centre hero ----
    refs.heroBg = el("div", "bg hero-bg");
    refs.heroVenueEl = el("span", "chipv", "—");
    refs.heroEntryEl = el("span", null, "—");
    refs.heroWinEl = el("span", null, "—");
    refs.heroDemoEl = protoDemoTag(doc);
    refs.heroDemoEl.style.display = "none";
    refs.heroCtaEl = el("span", null, "Play now");
    refs.formatSeg = protoSeg(doc,
        [[4, "4X"], [8, "8X"], [16, "16X"]], 2,
        (value, was) => {
            // Prototype A12: tap again = back to 1 on 1.
            const size = was ? 2 : Number(value);
            if (was) refs.formatSeg._set(2);
            if (actions.format) actions.format(size);
        });
    refs.formatSeg.id = "fmt";
    const hero = el("div", "hero cut", [
        refs.heroBg,
        el("button", null, null, {
            type: "button",
            ariaLabel: "Play 1 on 1",
            dataset: { go: "play-setup" },
            style: { position: "absolute", inset: "0" },
            on: { click: open("play-setup") }
        }),
        el("div", "tl", [
            el("div", "glass r", [
                refs.heroVenueEl,
                el("span", "r", [
                    el("span", "lb", "Entry"),
                    el("span", "am u",
                        [ic("coin", 1.8), refs.heroEntryEl])
                ], { style: { "--g": ".4em" } }),
                el("span", "r", [
                    el("span", "lb", "Win"),
                    el("span", "am u",
                        [ic("coin", 1.8), refs.heroWinEl])
                ], { style: { "--g": ".4em" } }),
                refs.heroDemoEl
            ], { style: { "--g": ".9em" } }),
            el("h1", "big", [
                el("span", null, "Play "),
                el("br", "pon"),
                el("span", null, "1 on 1")
            ])
        ], { style: { pointerEvents: "none" } }),
        el("span", "b l xl cta", [
            refs.heroCtaEl, protoGlyph(doc, "r", 20, 3)
        ], { style: { pointerEvents: "none" } }),
        el("div", "fmt", [
            el("span", "lb", "Knockout",
                { style: { color: "var(--tx)" } }),
            refs.formatSeg
        ])
    ]);
    refs.heroEl = hero;

    const tile = (icon, title, sub, goId, param, cls = "") =>
        el("button", `tile cut ${cls}`.trim(), [
            ic(icon, 5.4),
            el("span", "c", [
                el("span", "h", title,
                    { style: { "--z": "2em" } }),
                typeof sub === "object" && sub !== null
                    ? sub
                    : el("span", "t sm m", sub)
            ], { style: { "--g": ".4rem" } })
        ], {
            type: "button",
            dataset: { go: goId },
            on: { click: open(goId, param) }
        });
    // Wave 27: Quick Match, one tap into a 1 on 1 at the
    // selected (last-used) venue. LobbyView wires it to the
    // same guarded room path PLAY NOW uses; figures and the
    // live count are fed from real state in update() below.
    refs.quickVenueEl = el("span", "lb qv", "—");
    refs.quickWinEl = el("span", null, "—");
    refs.quickLiveEl = el("span", "t sm lm qlive", "");
    refs.quickLiveEl.style.display = "none";
    refs.quickButton = el("button", "tile cut on qm", [
        el("span", "qt", [
            ic("bolt", 1.6),
            el("span", "h", "Quick match")
        ]),
        el("span", "qw", [
            el("span", "qwa", [
                el("span", "lb", "Win"),
                el("span", "am u",
                    [ic("coin", 1.8), refs.quickWinEl],
                    { style: { "--z": "1.9em" } }),
                refs.quickLiveEl
            ]),
            el("span", "qgo", [
                el("span", null, "Play"),
                protoGlyph(doc, "r", 14, 2.6)
            ])
        ]),
        refs.quickVenueEl
    ], {
        type: "button",
        dataset: { act: "quick" },
        ariaLabel: "Quick match, one tap",
        on: {
            click: () => {
                if (actions.quickMatch) {
                    actions.quickMatch();
                }
            }
        }
    });
    const stiles = el("div", "stiles", [
        refs.quickButton,
        tile("trophy", "Play special", "Cups, duels", "special"),
        tile("cueball", "Practice", "Free vs computer",
            "practice")
    ]);
    const hrow = el("div", "hrow", [hero, stiles]);

    // ---- venue strip ----
    refs.venueTrack = el("div", "vtr");
    refs.venueTrack.id = "vtr";
    refs.venueCards = venues.map((venue, i) => {
        const thumb = el("i", "vn");
        if (venue.artSvg) thumb.innerHTML = venue.artSvg;
        const card = el("button", "vc cut", [
            el("span", "h", venue.short || venue.name,
                { style: { "--z":
                    `${venueNameFontEm(
                        venue.short || venue.name)}em` } }),
            el("span", "r sb", [
                el("span", "am u", [ic("coin", 1.6),
                    el("span", null, venue.entryShort || venue.entryText)],
                    { style: { "--z":
                        `${venueNameFontEm(
                            venue.entryText, 1.2)}em` } }),
                el("span", "am u", [
                    el("span", "lb", "Win"),
                    el("span", null, venue.winShort || venue.winText)
                ], { style: { "--z":
                    `${venueNameFontEm(
                        venue.winText, 1.2)}em` } })
            ], { style: { "--g": ".3em" } })
        ], {
            type: "button",
            dataset: { go: "venue", venue: venue.id || i },
            ariaLabel:
                `${venue.name}, entry ${venue.entryText} USDT`,
            on: { click: open("venue", i) }
        });
        const wrap = el("div", "vcw", [card, thumb]);
        refs.venueTrack.appendChild(wrap);
        return card;
    });
    const ven = el("div", "ven", [
        el("div", "r sb", [
            el("div", "r", [
                el("h2", "h", "Venues",
                    { style: { "--z": "1.6em" } }),
                el("span", "t sm m lon",
                    "Entry doubles each tier")
            ], { style: { "--g": ".7em", minWidth: "0" } }),
            el("div", "r", [
                el("button", "b q s",
                    `All ${venues.length || 16}`, {
                        type: "button",
                        dataset: { go: "venues" },
                        on: { click: open("venues") }
                    }),
                el("button", "x", [protoGlyph(doc, "back")], {
                    type: "button",
                    ariaLabel: "Previous venues",
                    on: {
                        click: () => {
                            if (actions.venueScroll) {
                                actions.venueScroll(-1);
                            } else if (
                                refs.venueTrack.scrollBy) {
                                refs.venueTrack.scrollBy({
                                    left: -refs.venueTrack
                                        .clientWidth * .8,
                                    behavior: "smooth"
                                });
                            }
                        }
                    }
                }),
                el("button", "x", [protoGlyph(doc, "r")], {
                    type: "button",
                    ariaLabel: "Next venues",
                    on: {
                        click: () => {
                            if (actions.venueScroll) {
                                actions.venueScroll(1);
                            } else if (
                                refs.venueTrack.scrollBy) {
                                refs.venueTrack.scrollBy({
                                    left: refs.venueTrack
                                        .clientWidth * .8,
                                    behavior: "smooth"
                                });
                            }
                        }
                    }
                })
            ], { style: { "--g": ".4em" } })
        ]),
        refs.venueTrack
    ]);
    // Step 213: Home carries no venue strip - mode first,
    // Play now opens the table cards (play-setup/venues).
    ven.style.display = "none";
    ven.setAttribute?.("aria-hidden", "true");
    refs.venueStripEl = ven;
    const mid = el("section", "mid", [hrow, ven]);

    // ---- right rail ----
    refs.seasonTierEl = protoTag(doc, "—", "g");
    refs.seasonFill = el("i");
    refs.seasonBar = el("span", "br", [refs.seasonFill],
        { style: { "--v": "0%" } });
    const seasonTile = el("button", "tile cut pass", [
        ic("crest", 4),
        el("span", "c f1", [
            el("span", "r", [
                el("span", "h", "Season pass",
                    { style: { "--z": "1.6em" } }),
                refs.seasonTierEl
            ], { style: { "--g": ".6em" } }),
            refs.seasonBar
        ], { style: { "--g": ".5em" } })
    ], {
        type: "button",
        dataset: { go: "season-pop" },
        on: { click: open("season-pop") }
    });
    const sideTile = (icon, title, subNode, goId, param,
        cls = "") => el("button", `tile cut ${cls}`.trim(), [
            ic(icon, 4),
            el("span", "c", [
                el("span", "h", title,
                    { style: { "--z": "1.5em" } }),
                subNode
            ], { style: { "--g": ".3em" } })
        ], {
            type: "button",
            dataset: { go: goId },
            on: { click: open(goId, param) }
        });
    refs.hourlyEl = el("span", "h lm", "—",
        { style: { "--z": "1.4em" } });
    refs.winBoxEl = el("span", "h go", "— wins",
        { style: { "--z": "1.4em" } });
    refs.eventSubEl = el("span", "t sm go", "No live event");
    const side = el("aside", "side", [
        seasonTile,
        sideTile("bolt", "Hourly bonus",
            el("span", "r", [refs.hourlyEl],
                { style: { "--g": ".5em" } }),
            "timed", 0),
        sideTile("gift", "Win box",
            el("span", "r", [refs.winBoxEl],
                { style: { "--g": ".5em" } }),
            "timed", 1),
        el("button", "tile cut gd", [
            ic("trophy", 4),
            el("span", "c", [
                el("span", "r", [
                    protoTag(doc, "Event", "g"),
                    refs.eventSubEl
                ], { style: { "--g": ".5em" } }),
                el("span", "h", "Knockouts",
                    { style: { "--z": "1.5em" } })
            ], { style: { "--g": ".35em" } })
        ], {
            type: "button",
            dataset: { go: "event" },
            on: { click: open("event") }
        }),
        sideTile("shield", "Club clash",
            el("span", "t sm m", "Weekly club race"),
            "promo", 0)
    ]);

    const lob = el("main", "lob", [league, mid, side]);

    // ---- bottom dock ----
    const chatFallback = el("button", "chatbar cut", [
        ic("chat", 3.2),
        el("span", "c f1", [
            el("span", "h", "World chat",
                { style: { "--z": "1.5em" } }),
            el("span", "t sm m nm",
                "Club, Friends, Challenges",
                { style: { fontWeight: "600" } })
        ], { style: { "--g": ".3em" } }),
        el("span", "lm", [protoGlyph(doc, "up", 16, 2.4)])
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
    refs.chatFallback = chatFallback;
    let chatSlot = chatBarSlot;
    if (!chatSlot) {
        chatSlot = el("div", "proto-chat-slot");
        chatSlot.setAttribute?.("data-chatbar-mount", "lobby");
    } else {
        chatSlot.className =
            `${chatSlot.className || ""} proto-chat-slot`.trim();
    }
    chatSlot.appendChild(chatFallback);
    refs.chatSlot = chatSlot;

    const navBtn = (icon, label, onClick, cls, goId) =>
        el("button", `nav ${cls}`, [
            ic(icon, 3.4), el("span", "lb", label)
        ], {
            type: "button",
            dataset: goId ? { go: goId } : undefined,
            ariaLabel: label,
            on: { click: onClick }
        });
    refs.friendsButton = navBtn("friends", "Friends",
        open("friends-pop"), "fr", "friends-pop");
    refs.friendsBadgeEl = el("span", "bdg", "");
    refs.friendsBadgeEl.style.display = "none";
    refs.friendsButton.appendChild(refs.friendsBadgeEl);

    refs.collectLabelEl = el("span", "h lm", "Collect",
        { style: { "--z": "1.8em" } });
    refs.collectSubEl = el("span", "lb", "Daily spin");
    const collectWrap = el("div", "colw", [
        ic("wheel", 6.4),
        el("button", "col2 cut", [
            el("span", "c", [
                refs.collectSubEl, refs.collectLabelEl
            ], { style: { "--g": ".3em" } })
        ], {
            type: "button",
            dataset: { go: "collect" },
            ariaLabel: "Daily spin, collect",
            on: { click: open("collect") }
        })
    ]);
    refs.collectButton = collectWrap.children[1];
    refs.collectWrapEl = collectWrap;

    refs.mailBadgeEl = el("span", "bdg", "");
    refs.mailBadgeEl.style.display = "none";
    const mailButton = navBtn("mail", "Mail",
        open("mail-drawer"), "n1", "mail-drawer");
    mailButton.appendChild(refs.mailBadgeEl);
    refs.mailButton = mailButton;
    const dockRight = el("div", "r dkr", [
        mailButton,
        navBtn("podium", "League",
            () => actions.navigate &&
                actions.navigate("leaderboard"),
            "n2", "leaderboard"),
        navBtn("cue", "Cues",
            () => actions.navigate &&
                actions.navigate("cues"),
            "n4", "shop-page"),
        navBtn("shield", "Clubs",
            () => actions.navigate &&
                actions.navigate("clubs"),
            "n5", "clubs"),
        el("button", "b y s inv", [
            ic("gift", 2.6), el("span", null, "Invite")
        ], {
            type: "button",
            dataset: { go: "invite-pop" },
            on: { click: open("invite-pop") }
        })
    ], {
        style: { "--g": ".3em", alignItems: "flex-end" }
    });
    const dock = el("footer", "dock", [
        el("div", "r dkl", [chatSlot, refs.friendsButton],
            { style: { "--g": ".7em", alignItems: "flex-end" } }),
        collectWrap,
        dockRight
    ]);
    refs.dockEl = dock;

    const element = el("div", "home bgx",
        [hud, lob, dock]);
    refs.hudEl = hud;
    refs.leagueEl = league;

    function update(state = {}) {
        if (state.identity) {
            const idn = state.identity;
            refs.nameEl.textContent =
                idn.username || "—";
            refs.levelEl.textContent =
                Number.isInteger(idn.level) && idn.level > 0
                    ? `Level ${idn.level}` : "Level —";
            if (refs.avatarWrap._initialEl) {
                refs.avatarWrap._initialEl.textContent =
                    idn.username
                        ? idn.username.trim()
                            .slice(0, 1).toUpperCase()
                        : "8";
            }
            const hasXp = Number.isFinite(idn.xp) &&
                Number.isFinite(idn.xpNext) && idn.xpNext > 0;
            refs.xpBar.style["--v"] = hasXp
                ? `${Math.max(0, Math.min(100,
                    Math.round(idn.xp / idn.xpNext * 100)))}%`
                : "0%";
            if (refs.xpBar.style.setProperty) {
                refs.xpBar.style.setProperty("--v",
                    refs.xpBar.style["--v"]);
            }
            refs.uidText.textContent =
                `UID ${idn.uid || "—"}`;
        }
        if ("balanceText" in state) {
            refs.usdtEl.textContent = state.balanceText || "—";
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
        if ("depositReady" in state) {
            const ready = state.depositReady === true;
            refs.depositButton.className =
                "b s depb " + (ready ? "l" : "off");
            refs.depositButton.children[1].textContent =
                ready ? "Deposit" : "Deposit soon";
            refs.depositButton.setAttribute?.("aria-label",
                ready ? "Deposit" : "Deposits coming soon");
        }
        if ("mailUnread" in state) {
            const n = Number.isInteger(state.mailUnread) &&
                state.mailUnread > 0 ? state.mailUnread : 0;
            refs.mailBadgeEl.textContent =
                n > 99 ? "99+" : String(n || "");
            refs.mailBadgeEl.style.display = n ? "" : "none";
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
            refs.heroEntryEl.textContent =
                state.hero.entryText || "—";
            refs.heroWinEl.textContent =
                state.hero.winText || "—";
            refs.heroCtaEl.textContent =
                state.hero.cta || "Play now";
            if (state.hero.artSvg &&
                refs.heroBg.innerHTML !== state.hero.artSvg) {
                refs.heroBg.innerHTML = state.hero.artSvg;
            }
        }
        if (state.quick) {
            const q = state.quick;
            refs.quickVenueEl.textContent = q.venueLabel
                ? q.venueLabel + (q.entryText
                    ? ` · Entry ${q.entryText}` : "")
                : "—";
            refs.quickVenueEl.style.fontSize =
                `${venueNameFontEm(q.venueLabel, 1.05)}em`;
            refs.quickWinEl.textContent = q.winText || "—";
            // Real server activity only; omitted when the
            // server has not reported anyone there.
            refs.quickLiveEl.textContent = q.liveText || "";
            refs.quickLiveEl.style.display =
                q.liveText ? "" : "none";
            refs.quickButton.setAttribute?.("aria-label",
                "Quick match, one tap" +
                (q.venueLabel
                    ? ` at ${q.venueLabel}` : "") +
                (q.entryText
                    ? `, entry ${q.entryText} USDT` : "") +
                (q.winText
                    ? `, win ${q.winText} USDT` : ""));
        }
        if ("formatSize" in state) {
            refs.formatSeg._set(state.formatSize);
        }
        if ("venueIndex" in state) {
            refs.venueCards.forEach((card, i) => {
                card.className = "vc cut" +
                    (i === state.venueIndex ? " on" : "");
            });
        }
        if (state.league) {
            const lg = state.league;
            refs.leagueDivEl.textContent =
                lg.division || "—";
            refs.leagueResetEl.textContent =
                lg.resetText || "Resets in —";
            const prize = leaguePrizeLabel(lg.reward);
            refs.leaguePrizeEl.textContent = prize || "";
            refs.leaguePrizeRowEl.style.display =
                prize ? "" : "none";
            const rows = Array.isArray(lg.rows) ? lg.rows : [];
            if (typeof refs.leagueRowsEl.replaceChildren ===
                "function") {
                refs.leagueRowsEl.replaceChildren();
            } else {
                refs.leagueRowsEl.children = [];
            }
            if (!rows.length) {
                refs.leagueRowsEl.appendChild(
                    el("div", "li", [
                        el("span", "nm f1 px-league-empty",
                            lg.emptyText ||
                            "No league entries yet this week",
                            { style: { fontSize: "1.25em" } })
                    ]));
            }
            rows.slice(0, 5).forEach((row) => {
                refs.leagueRowsEl.appendChild(
                    el("button",
                        "li" + (row.me ? " me" : ""), [
                            el("span",
                                "rk" + (row.position === 1
                                    ? " t1" : ""),
                                dash(row.position), {
                                    style: {
                                        fontSize: "1.5em",
                                        width: "1.4em"
                                    }
                                }),
                            el("span", "nm f1",
                                dash(row.username),
                                { style: { fontSize: "1.15em" } }),
                            el("span", "h lm",
                                dash(row.points),
                                { style: { "--z": "1.4em" } })
                        ], {
                            type: "button",
                            dataset: { go: "player" },
                            ariaLabel:
                                `Player ${dash(row.username)}`,
                            on: {
                                click: open("player", row)
                            }
                        }));
            });
        }
        if (state.season) {
            refs.seasonTierEl.textContent =
                state.season.tierLabel || "—";
            const v = Number.isFinite(state.season.fraction)
                ? `${Math.round(Math.max(0, Math.min(1,
                    state.season.fraction)) * 100)}%`
                : "0%";
            refs.seasonBar.style["--v"] = v;
            if (refs.seasonBar.style.setProperty) {
                refs.seasonBar.style.setProperty("--v", v);
            }
        }
        if (state.collect) {
            refs.collectLabelEl.textContent =
                state.collect.label || "Collect";
            refs.collectSubEl.textContent =
                state.collect.sub || "Daily spin";
            // Spin only on the server-reported ready state
            // (rewardCollectState state, passed through by
            // the caller); claimed/unknown stay still.
            const ready = state.collect.state === "ready" ||
                state.collect.ready === true;
            refs.collectWrapEl.className =
                "colw" + (ready ? " px-collect-ready" : "");
        }
        if ("eventSub" in state) {
            // Honest empty state instead of a bare dash
            // beside the EVENT tag.
            refs.eventSubEl.textContent =
                state.eventSub && state.eventSub !== "—"
                    ? state.eventSub : "No live event";
        }
    }

    return { element, refs, update };
}
