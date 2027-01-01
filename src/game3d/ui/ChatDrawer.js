// Step 311: GlobalChatView (World) is NOT imported
// statically - it loads lazily behind this shell (see
// _ensureWorld below). The bar/preview/unread shell, drawer
// chrome and sync entry calls stay eager.
import { ensureProtoTheme, watchProtoFit } from "./protoTheme.js";
import { tabUid, paintTab, wireTabKeys, wireTabPanel }
    from "./tablist.js";
import { paintFrame, isFrame } from "./frames.js";
import { displayUid }
    from "../../../shared/identity/publicUid.js";
import { canAnimate, sheetIn, sheetOut, swapIn }
    from "./motion.js";

// ============================================================
// CHAT DRAWER + LOBBY CHAT BAR (Wave24-A, 2026-12-17)
// ============================================================
//
// Sir's decisions: World chat stays, Clash-of-Clans style
// (level gate + slow mode + moderation, all server-side in
// ChatService); the GLOBAL CHAT full page is REMOVED. In its
// place, PUBG style: a lobby chat bar showing the last World
// message, tap opens this drawer over the lobby (lobby stays
// behind, never navigated away), four tabs:
//
//   World      embedded GlobalChatView (same /api/chat +
//              socket; report/block/slow-mode unchanged)
//   Club       my club's chat (Ws5Client club chat API);
//              Step 193: listens for clubChat:messageHidden
//              on my club's socket room and removes an
//              auto-hidden line live, like ClubsView;
//              Step 195: clubChat:message appends a new
//              line live the same way, deduped by id;
//              Step 199: the club room is reference-
//              counted across this tab and ClubsView (one
//              shared socket), so closing either surface
//              leaves the room only when it was the last
//              holder and the other keeps receiving live
//   Friends    friend list (FriendsClient) + private DMs
//              (DirectMessageClient, /api/dm, migration
//              078): conversation list with unread counts,
//              tap MESSAGE to open the thread, send, live
//              dm:message delivery to my user room, report
//              a received message. Accepted friends only -
//              the server decides, this tab only renders.
//   Challenges open duel cards (ChallengeClient.list),
//              tap JOIN = ChallengeClient.join (server
//              decides money/seat; nothing here charges).
//
// Tapping a player name (World/Club/Friends) opens a profile
// card: CHALLENGE / ADD / WATCH / BLOCK. ADD defaults to
// FriendsClient.request(username), BLOCK to
// ChatClient.blockUser(username) - username only, no ids.
// CHALLENGE/WATCH are callbacks: main3d resolves the name to
// the existing private-challenge compose / watch flows.
//
// INTEGRATION POINT (agent B re-homes nav/home in parallel):
// mount drawer.element + drawer.barElement once, call
// drawer.setLobbyVisible(view === LOBBY) on view change, and
// drawer.open(tab?) from any chat entry point. No PageNav or
// LobbyView layout is owned here; the bar is fixed-position
// and can be re-homed by CSS alone (.p3d-chatbar).

const STYLE_ID = "pool3d-chatdrawer-style";

// Step 277: once the tab bodies chunk has loaded, later
// ChatDrawer instances install it synchronously (rebuilt
// lobby, no placeholder) - the ProtoPopups pattern.
// Step 311: same for the World (GlobalChatView) chunk.
let loadedTabsModule = null;
let loadedWorldModule = null;

export const CHAT_TABS = Object.freeze([
    Object.freeze({ id: "world", label: "Global" }),
    Object.freeze({ id: "club", label: "Club" }),
    Object.freeze({ id: "friends", label: "Friends" }),
    Object.freeze({ id: "challenges", label: "Challenges" })
]);

export function normalizeTab(id) {
    return CHAT_TABS.some((t) => t.id === id) ? id : "world";
}

/** One-line lobby-bar preview of the latest World message. */
export function previewLine(messages) {
    const list = Array.isArray(messages) ? messages : [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
        const m = list[i];
        // Step214: challenge lines belong to the Challenges
        // tab; the World bar preview must not leak them.
        if (m && m.kind !== "challenge" &&
                typeof m.body === "string" && m.body.trim()) {
            const who = m.kind === "message" && m.username
                ? `${m.username}: ` : "";
            const line = `World: ${who}${m.body.trim()}`;
            return line.length > 90 ? `${line.slice(0, 87)}…` : line;
        }
    }
    return "World: say hello — tap to chat";
}

/** Open duel cards for the Challenges tab. Server flags win:
 *  canJoin === false hides the card's join (and the card, if
 *  it is not open); private challenges never appear. */
export function openDuelCards(challenges) {
    return (Array.isArray(challenges) ? challenges : []).filter((c) =>
        c && c.id && c.status === "OPEN" && !c.isPrivate &&
        (c.category === "DUEL" || c.category === "PRACTICE") &&
        c.canJoin !== false);
}

export function profileCardActions(player) {
    if (!player || !player.username) {
        return [];
    }
    return ["challenge", "add", "mute", "watch", "block", "report"];
}

const CSS = `
/* Step 291 (2026-12-22): dead line/dim/section/profile/profile-name/badge removed (pane--world/friends kept: dynamic); provably selector-only in production, no dynamic construction. */
.p3d-chatbar {
    position: fixed; left: 12px; bottom: calc(12px + env(safe-area-inset-bottom));
    z-index: 45; max-width: min(430px, calc(100vw - 24px));
    display: none; align-items: center; gap: 8px;
    padding: 10px 14px; border-radius: 999px; cursor: pointer;
    border: 1px solid rgba(198,255,90,.35);
    background: rgba(7,9,6,.88); color: #eef1e8;
    font: 600 13px/1.2 var(--arena-font-body, system-ui, sans-serif);
    text-align: left;
}
.p3d-chatbar--show { display: flex; }
.p3d-chatbar__preview { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.p3d-chatbar__badge {
    flex: none; min-width: 20px; height: 20px; border-radius: 999px;
    display: none; place-items: center; padding: 0 5px;
    background: #C6FF5A; color: #10140a; font-weight: 800; font-size: 11px;
}
.p3d-chatbar__badge--show { display: grid; }
.p3d-drawer {
    position: fixed; left: 12px; bottom: calc(12px + env(safe-area-inset-bottom));
    z-index: 900; width: min(430px, calc(100vw - 24px));
    height: min(72vh, 640px); display: none; flex-direction: column;
    border-radius: 16px; overflow: hidden;
    border: 1px solid rgba(237,239,232,.16);
    background: rgba(14,12,10,.96); color: #eef1e8;
    box-shadow: 0 18px 50px rgba(0,0,0,.55);
    font-family: var(--arena-font-body, system-ui, sans-serif);
}
.p3d-drawer--open { display: flex; }
.p3d-drawer__head { display: flex; align-items: center; gap: 6px; padding: 10px 10px 0; }
.p3d-drawer__tabs { display: flex; gap: 4px; flex: 1; min-width: 0; }
.p3d-drawer__tab {
    flex: 1; min-height: 40px; border-radius: 10px 10px 0 0; cursor: pointer;
    border: 1px solid rgba(237,239,232,.12); border-bottom: 0;
    background: rgba(237,239,232,.05); color: rgba(237,239,232,.65);
    font: 700 13px/1 var(--arena-font-body, system-ui, sans-serif);
}
.p3d-drawer__tab--on { background: rgba(198,255,90,.14); color: #C6FF5A; }
.p3d-drawer__close {
    flex: none; width: 40px; height: 40px; border-radius: 10px; cursor: pointer;
    border: 1px solid rgba(237,239,232,.16); background: none; color: #eef1e8;
}
.p3d-drawer__pane { flex: 1; min-height: 0; display: none; flex-direction: column; }
.p3d-drawer__pane--on { display: flex; }
.p3d-drawer__scroll { flex: 1; overflow-y: auto; padding: 12px; min-height: 0; }
.p3d-drawer__empty { color: rgba(237,239,232,.55); font-size: 14px; line-height: 1.5; text-align: center; padding: 24px 12px; }
.p3d-drawer__msg { font-size: 14px; line-height: 1.45; margin-bottom: 8px; overflow-wrap: anywhere; }
.p3d-drawer__name { background: none; border: 0; padding: 0; font: inherit; font-weight: 700; color: #C6FF5A; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.p3d-drawer__compose { display: flex; gap: 8px; padding: 10px 12px calc(10px + env(safe-area-inset-bottom)); }
.p3d-drawer__input { flex: 1; min-width: 0; min-height: 44px; border-radius: 10px; border: 1px solid rgba(237,239,232,.16); background: rgba(237,239,232,.06); color: #eef1e8; font-size: 15px; padding: 0 12px; }
.p3d-drawer__status { min-height: 18px; padding: 0 12px; font-size: 13px; color: rgba(237,239,232,.6); }
.p3d-drawer__card { border: 1px solid rgba(247,210,80,.4); border-left: 3px solid #F7D250; border-radius: 12px; padding: 12px; margin-bottom: 10px; }
.p3d-drawer__card-title { font-weight: 800; margin-bottom: 4px; }
.p3d-drawer__card-meta { color: rgba(237,239,232,.65); font-size: 13px; margin-bottom: 10px; }
.p3d-drawer__row { display: flex; align-items: center; gap: 8px; padding: 8px 0; border-bottom: 1px solid rgba(237,239,232,.07); }
.p3d-drawer__row-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.p3d-drawer__dot { width: 9px; height: 9px; border-radius: 50%; background: rgba(237,239,232,.25); flex: none; }
.p3d-drawer__dot--on { background: #C6FF5A; }
.p3d-drawer__unread { flex: none; min-width: 20px; height: 20px; border-radius: 999px; display: grid; place-items: center; padding: 0 5px; background: #C6FF5A; color: #10140a; font-weight: 800; font-size: 11px; }
.p3d-drawer__preview { color: rgba(237,239,232,.55); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.p3d-drawer__dm-head { display: flex; align-items: center; gap: 8px; padding-bottom: 8px; border-bottom: 1px solid rgba(237,239,232,.12); margin-bottom: 10px; }
.p3d-drawer__dm-title { flex: 1; min-width: 0; font-weight: 800; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.p3d-drawer__dm-mine { text-align: right; }
.p3d-drawer__report { background: none; border: 0; padding: 2px 4px; font: inherit; font-size: 11px; color: rgba(237,239,232,.45); cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.p3d-profilecard {
    position: absolute; inset: auto 12px 12px 12px; z-index: 2;
    border-radius: 14px; padding: 16px; display: none;
    border: 1px solid rgba(198,255,90,.4); background: rgba(20,17,13,.98);
    box-shadow: 0 14px 40px rgba(0,0,0,.6);
}
.p3d-profilecard--open { display: block; }
.px .p3d-profilecard__name.h { font-style:normal; text-transform:none; font-size: 20px; font-weight: 800; /* Step431C FinalPlayerCard: name straight */ margin-bottom: 12px; overflow-wrap: anywhere; }
.p3d-profilecard__actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
@media (max-width: 560px) {
    .p3d-drawer { left: 0; right: 0; bottom: 0; width: 100vw; height: min(78dvh, 640px); border-radius: 16px 16px 0 0; }
    .p3d-chatbar { left: 8px; right: 8px; max-width: none; }
}

/* Wave 26 A20/B13: prototype chat drawer + full page. */
.px.p3d-drawer { top:0; left:auto; right:0; bottom:0;
    /* Step214: legacy height:min(72vh,640px) + top/bottom
       over-constrained the drawer at PC (640px tall, pane
       squeezed, Friends row clipped); 42em at PC proto
       font is ~985px wide. Full-height, capped width. */
    height:auto; max-height:none;
    width:min(42em,560px,94vw); max-width:none; background:linear-gradient(180deg,#1a2416,#0a0d08 70%); border-left:.25em solid var(--lm); border-radius:0; box-shadow:-2em 0 5em #000a; padding:0; font-family:var(--fb); color:var(--tx); }
.px.p3d-drawer--full { left:0; width:100%; }
.px.p3d-drawer .dh { flex:none; }
.px.p3d-drawer .tb { flex:none; padding:0 1.2em; }
.px.p3d-drawer .p3d-drawer__pane { flex:1; min-height:0; overflow:auto; padding:1.2em; }
.px.p3d-drawer .p3d-drawer__pane--world { padding:.6em 1.2em; overflow:hidden; }
.px.p3d-drawer .df { flex:none; }
.px.p3d-chatbar { left:1.2em; right:auto; bottom:1.2em; width:min(34em,calc(100% - 2.4em)); height:auto; min-height:5.2em; border-radius:0; background:linear-gradient(90deg,#10130eF2,#10130e88); border:1px solid var(--ln); border-left:.3em solid var(--lm); color:var(--tx); font-family:var(--fb); }
.px.p3d-chatbar .p3d-chatbar__preview { font:600 1.25em/1.3 var(--fb); color:var(--mu); }

.px .p3d-drawer__msg { font:600 1.3em/1.35 var(--fb); }
.px .p3d-drawer__input { height:4em; min-height:4em; border-radius:2px; border:1px solid var(--ln); background:#070a07; font:600 1.4em var(--fb); padding:0 1.1em; }
.px .p3d-btn { min-height:max(41px,3.2em); padding:0 1em; font:800 1.35em/1 var(--fc); letter-spacing:.05em; text-transform:uppercase; border-radius:0; clip-path:polygon(.5em 0,100% 0,100% calc(100% - .5em),calc(100% - .5em) 100%,0 100%,0 .5em); }

.px .p3d-drawer__status { font:600 1.25em/1.4 var(--fb); color:var(--mu); }

.px.p3d-drawer--full .p3d-drawer__pane--friends.p3d-drawer__pane--on { display:flex; flex-direction:column; }
/* Visibility must outrank protoTheme: the drawer/bar mount
   inside a .px ancestor, so .px .drw / .px .chatbar
   (0,2,0, display:flex) beat the plain .p3d-drawer /
   .p3d-chatbar display:none (0,1,0) above and the drawer
   was open on first load and could never close. These
   compound state rules (0,3,0) decide display instead. */
.px.p3d-drawer:not(.p3d-drawer--open) { display:none; }
.px.p3d-drawer.p3d-drawer--open { display:flex; flex-direction:column; }
.px.p3d-chatbar:not(.p3d-chatbar--show) { display:none; }
.px.p3d-chatbar.p3d-chatbar--show { display:flex; }
.px.p3d-drawer .p3d-drawer__pane:not(.p3d-drawer__pane--on) { display:none; }
.px.p3d-drawer .p3d-drawer__pane--on { display:flex; flex-direction:column; }
.px.p3d-drawer .p3d-profilecard:not(.p3d-profilecard--open) { display:none; }
.px.p3d-drawer .p3d-profilecard--open { display:block; }
/* protoTheme .px .msgs{min-height:14em} must not force the
   scroll area taller than the pane (footer overlap). */
.px.p3d-drawer .p3d-drawer__scroll { min-height:0;
    flex:1 1 auto; }
.px.p3d-drawer .p3d-drawer__compose,
.px.p3d-drawer .p3d-drawer__status { flex:none; }
.px.p3d-drawer .p3d-drawer__row { flex:none; }
/* Step214: cap drawer type at PC (fitProto inline font
   is 23px at 1920 wide; tabs/name clipped). Portrait
   keeps proto portrait scale. */
.px.p3d-drawer { font-size:max(11px,min(16px,1.25vw,2.33dvh)) !important; }
@media (orientation:portrait) {
  .px.p3d-drawer { font-size:max(11px,min(16px,2.9vw)) !important; }
}
.px.p3d-drawer .tb button { flex:1 1 0; min-width:0;
    padding:0 .3em; justify-content:center;
    overflow:hidden; text-overflow:ellipsis; }
.px.p3d-drawer .p3d-drawer__pane--world > .p3d-chat { flex:1 1 auto; min-height:0; }
/* Step 328 batch D: desktop/landscape drawer becomes a
   wide panel with a full-page feel (FinalChatL), rounded
   green, type floored (was ~9px at 844x390); PlayerCard
   centres as a card instead of a bottom sheet. Portrait
   drawer unchanged. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-drawer{width:min(600px,74vw);
  font-size:max(11px,min(16px,1.25vw)) !important;
  border-radius:20px 0 0 20px;
  background:linear-gradient(180deg,#20291a,#0d120d 55%)}
}
@media (min-width:1000px){
 .px.p3d-drawer{width:min(760px,58vw);
  border-radius:20px 0 0 20px;
  background:linear-gradient(180deg,#20291a,#0d120d 55%)}
 .px.p3d-drawer .p3d-profilecard--open{
  inset:auto 24px 24px 24px;border-radius:18px;
  padding:22px;background:linear-gradient(180deg,#20291a,#0d120d)}
 .px.p3d-drawer .p3d-profilecard__actions{
  grid-template-columns:repeat(4,1fr)}
 .px.p3d-drawer .p3d-btn{border-radius:12px;clip-path:none}
}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-drawer .p3d-profilecard--open{
  inset:auto 16px 16px 16px;border-radius:18px;
  background:linear-gradient(180deg,#20291a,#0d120d)}
 .px.p3d-drawer .p3d-btn{border-radius:12px;clip-path:none;
  min-height:42px}
}

/* Step 339 Social: drawer tabs/compose rounded like
   FinalChat; four tabs kept (Club/Challenges product,
   design shows Global/Friends only - escalated). */
.px.p3d-drawer .p3d-drawer__input{border-radius:14px!important}
.px.p3d-drawer .b,.px.p3d-drawer button{clip-path:none}
.px.p3d-drawer .p3d-drawer__pane{animation:s339fade2 .25s ease both}
@keyframes s339fade2{from{opacity:0}to{opacity:1}}
/* Step353 batch4 PlayerCard (FinalPlayerCardP/L): centred
   card over dimmed chat, tapped-message quote, action
   list with sublines, report reason chips. L: quote left,
   card right. Drawer L full-width (no 244px void). */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-drawer{width:100vw;border-radius:0;border-left:0}
 .px.p3d-drawer .df{display:none}
.px.p3d-drawer .p3d-drawer__dm-act{min-height:40px;padding:0 14px;font-size:13px}
.px.p3d-drawer .p3d-drawer__preview{white-space:nowrap}
}
.px.p3d-drawer .p3d-profilecard{position:absolute;inset:0;z-index:5;
 display:none;overflow-y:auto;padding:16px;
 background:rgba(3,4,3,.72);backdrop-filter:blur(2px)}
.px.p3d-drawer .p3d-profilecard--open{display:flex;flex-direction:column;
 align-items:center;justify-content:center;gap:12px}
.p3d-profilecard__tapped{width:min(430px,100%)}
.p3d-profilecard__tapped-label{font-size:12px;color:var(--mu);margin:0 0 8px}
.p3d-profilecard__quote{border:1px solid var(--ln);border-radius:16px;
 padding:10px 14px;background:rgba(237,239,232,.05)}
.p3d-profilecard__quote-name{font-size:13px;font-weight:700;color:var(--mu)}
.p3d-profilecard__quote-body{font-size:14.5px;line-height:1.35;overflow-wrap:anywhere}
.p3d-profilecard__card{width:min(430px,100%);border:1px solid rgba(198,255,90,.35);
 border-radius:20px;padding:16px;background:linear-gradient(180deg,#1a2314,#0d120d);
 box-shadow:0 18px 50px rgba(0,0,0,.6)}
.p3d-profilecard__head{display:flex;align-items:center;gap:12px}
.p3d-profilecard__ava{flex:none;width:52px;height:52px;border-radius:50%;
 display:grid;place-items:center;font-size:20px;font-weight:800;
 background:radial-gradient(circle at 35% 30%,#3a4a2c,#10160d 75%);
 border:2px solid rgba(198,255,90,.45)}
.p3d-profilecard__who{flex:1 1 auto;min-width:0}
.px.p3d-drawer .p3d-profilecard__name{font-size:22px;margin:0;white-space:nowrap;
 overflow:hidden;text-overflow:ellipsis}
.p3d-profilecard__meta{font-size:13px;color:var(--mu)}
/* Step455D: UID in place under the name, tap copies. */
.p3d-profilecard__uid{display:flex;align-items:center;gap:6px;
 min-height:44px;padding:2px 0;margin:0;border:0;background:none;
 color:var(--mu,#a9b2a2);cursor:pointer;text-align:left;
 font:600 13px/1.2 var(--arena-font-body,system-ui,sans-serif)}
.p3d-profilecard__uid b{color:#C6FF5A;letter-spacing:.06em}
.p3d-profilecard__uid:focus-visible{outline:2px solid #C6FF5A;
 outline-offset:2px;border-radius:6px}
.p3d-profilecard__close{flex:none;width:40px;height:40px;border-radius:12px;
 border:1px solid var(--ln);color:var(--tx);font-size:16px;cursor:pointer;background:none}
.px.p3d-drawer .p3d-profilecard__actions{display:flex;flex-direction:column;
 gap:0;margin-top:10px}
.p3d-profilecard__action{display:flex;flex-direction:column;align-items:flex-start;
 gap:2px;width:100%;min-height:56px;padding:9px 12px;border-radius:14px;
 background:none;border:0;border-top:1px solid rgba(237,239,232,.07);
 cursor:pointer;text-align:left;color:var(--tx)}
.p3d-profilecard__action:hover{background:rgba(198,255,90,.07)}
.p3d-profilecard__action-label{font-size:15px;font-weight:700}
.p3d-profilecard__actions .p3d-profilecard__action:first-child .p3d-profilecard__action-label{color:#C6FF5A} /* Step431C: Challenge lime as design */
.p3d-profilecard__action-sub{font-size:12.5px;color:var(--mu)}
.p3d-profilecard__report{margin-top:14px}
.p3d-profilecard__report-title{font-size:15px;font-weight:700;margin:0 0 8px}
.p3d-profilecard__chips{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.p3d-profilecard__chip{min-height:44px;display:grid;place-items:center;text-align:center;border-radius:12px;cursor:pointer;
 border:1px solid var(--ln);background:rgba(237,239,232,.05);color:var(--tx);
 font-size:13.5px;padding:0 10px}
.p3d-profilecard__chip:hover{border-color:rgba(198,255,90,.5)}
.p3d-profilecard__note{font-size:12px;color:var(--mu);margin:10px 0 0}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-drawer .p3d-profilecard--open{flex-direction:row;align-items:center;
  justify-content:center}
 .p3d-profilecard__tapped{width:min(380px,42vw)}
 .p3d-profilecard__card{width:min(430px,52vw);max-height:calc(100dvh - 24px);
  overflow-y:auto}
 .p3d-profilecard__action{min-height:48px;padding:7px 12px}
}
@media (prefers-reduced-motion:reduce){.px.p3d-drawer *{animation:none!important;transition:none!important}}

/* Step355B (FinalChatP/L + FinalPlayerCardP/L): design
   drawer head (Chat 26 + online right), segmented tabs
   (selected light blue as drawn), round send, quiet
   OPEN FULL CHAT, DM conversation rows, PlayerCard as
   bottom sheet P / right panel L. Drawer over lobby is
   deliberate (Wave24-A); full mode gains the topbar. */
.px.p3d-drawer .dh{padding:12px 16px 8px;gap:10px}
.px.p3d-drawer .p3d-drawer__title{font:italic 800 var(--type-title-size,28px)/1.1 var(--fc);
  text-transform:none;color:var(--tx)}
.px.p3d-drawer .p3d-drawer__online{margin-left:auto}
.px.p3d-drawer .p3d-drawer__close{width:40px;height:40px;
  border-radius:12px;border:1px solid var(--ln);
  background:rgba(237,239,232,.04);color:var(--tx);cursor:pointer}
.px.p3d-drawer .tb{margin:2px 16px 8px;padding:4px;gap:4px;
  border:1px solid var(--ln);border-radius:14px;
  background:rgba(237,239,232,.04)}
.px.p3d-drawer .tb button{min-height:40px;height:40px;
  border:0;border-radius:10px;background:none;color:var(--mu);
  font:700 13.5px/1 var(--fb);text-transform:none;cursor:pointer}
.px.p3d-drawer .tb button.on,.px.p3d-drawer .tb button[aria-selected="true"]{
  background:#BFE3F2;color:#0A1418}
.px.p3d-drawer .df{padding:6px 16px calc(10px + env(safe-area-inset-bottom))}
.px.p3d-drawer .df .b{width:100%;min-height:40px;border-radius:12px;
  background:none;border:1px solid var(--ln);color:var(--mu);
  font:700 12.5px/1 var(--fb);letter-spacing:.08em;
  text-transform:uppercase;cursor:pointer}
.p3d-drawer__send{flex:none;width:48px;height:48px;border-radius:50%;
  border:0;background:#C6FF5A;color:#070a07;font-size:19px;
  cursor:pointer;display:grid;place-items:center}
.p3d-drawer__send:disabled{opacity:.45;cursor:default}
.p3d-drawer__send-sr{position:absolute;width:1px;height:1px;
  overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.px.p3d-drawer .p3d-drawer__compose{gap:10px;align-items:center}
.px.p3d-drawer .p3d-drawer__input{height:48px;min-height:48px;
  border-radius:14px;padding:0 14px}
.px.p3d-drawer .p3d-drawer__dm-section{font:800 11px/1 var(--fb);
  letter-spacing:.14em;text-transform:uppercase;color:var(--mu);
  margin:4px 2px 10px}
.px.p3d-drawer .p3d-drawer__row{gap:12px;min-height:64px;
  padding:10px 12px;margin-bottom:8px;border:1px solid var(--ln);
  border-radius:14px;background:linear-gradient(180deg,#161F16,#0D120D);
  cursor:pointer}
.px.p3d-drawer .p3d-drawer__row .avw{width:44px;height:44px;
  flex:none;border-radius:50%;display:grid;place-items:center;
  font-weight:800clip-path:none}
.px.p3d-drawer .msg .avw{clip-path:none;border-radius:50%;overflow:hidden}
.px.p3d-drawer .p3d-drawer__name{font-size:15px;color:var(--tx);
  text-decoration:none;text-align:left}
.px.p3d-drawer .p3d-drawer__row-name{flex:1 1 auto;min-width:0;
  gap:2px;align-items:flex-start}
.px.p3d-drawer .p3d-drawer__preview{width:100%;max-width:100%}
.px.p3d-drawer .p3d-drawer__preview{font-size:12.5px;color:var(--mu)}
.px.p3d-drawer .p3d-drawer__dm-act{min-height:38px;padding:0 14px;
  border-radius:999px;font-size:12px}
.px.p3d-drawer .p3d-drawer__dm-time{flex:none;font-size:12px;
  color:var(--mu);white-space:nowrap}
/* Full-mode topbar (same rects as protoPage .ptop) */
.px.p3d-drawer .p3d-drawer__topbar{display:none;align-items:center;
  gap:10px;padding:14px 16px 11px;min-height:71px;box-sizing:border-box}
.px.p3d-drawer--full .p3d-drawer__topbar{display:flex}
.px.p3d-drawer .pbrand{display:flex;flex:none;
  font:italic 800 24px/1.2 var(--fc);color:var(--tx)}
.px.p3d-drawer .pbrand-x{color:var(--li)}
.px.p3d-drawer .p3d-drawer__topbar .f1{flex:1 1 auto}
.px.p3d-drawer .p3d-drawer__topbar .wm{display:flex;align-items:center;
  gap:6px;height:46px;padding:0 8px 0 12px;border:1px solid #5A4C16;
  border-radius:22px;background:#1A1608;color:var(--go);
  font:700 15px/1 var(--fb);cursor:pointer;white-space:nowrap}
.px.p3d-drawer .pplus{width:28px;height:28px;border-radius:50%;
  border:1.5px solid #8A7428;display:grid;place-items:center;
  font-size:18px}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-drawer .p3d-drawer__topbar{min-height:54px;padding:4px 14px}
 .px.p3d-drawer .dh{padding:8px 14px 6px}
 .px.p3d-drawer .tb{margin:0 14px 6px}
}
/* Step385C (FinalChatP): drawer pane pad was ~25px
   (avatar x41 vs design x16, name x83 vs x58); design
   inset 16, tabs 44 tall, names coloured (sky token
   #c6ff5a; per-user gold/lilac needs payload colour). */
/* Step436C cycle10: club/DM send was invisible - the
   bare .p3d-drawer__send lime lost to .px button
   {background:none} on specificity, leaving a lone
   glyph. Drawer BACK (.bk.cut outside .pt) painted as
   a black cut box; DM MESSAGE/avatar carried the
   proto cut-corner clip. Same chip/round language as
   the rest of the drawer. */
.px.p3d-drawer .p3d-drawer__send{background:#C6FF5A;
 color:#070a07;clip-path:none}
.px.p3d-drawer .p3d-drawer__send:disabled{opacity:.45}
.px.p3d-drawer .dh .bk{clip-path:none;border:1px solid var(--ln);
 border-radius:12px;background:rgba(237,239,232,.04);
 color:var(--tx);height:40px;min-height:40px;width:auto;
 min-width:84px;padding:0 14px;white-space:nowrap;
 display:inline-flex;align-items:center;justify-content:center}
.px.p3d-drawer .dh .bk::before{display:none}
.px.p3d-drawer .p3d-drawer__dm-act{clip-path:none;
 border-radius:11px}
.px.p3d-drawer .p3d-drawer__dm-act::before{display:none}
.px.p3d-drawer .p3d-drawer__row .avw{clip-path:none}
.px.p3d-drawer .p3d-drawer__pane{padding:10px 16px}
.px.p3d-drawer .p3d-drawer__pane--world{padding:6px 16px}
.px.p3d-drawer .dh{padding-left:16px;padding-right:16px}
.px.p3d-drawer .tb{padding:0 16px}
.px.p3d-drawer .tb button{min-height:44px}
.px.p3d-drawer .p3d-chat__name{color:#c6ff5a}
.px.p3d-drawer .p3d-drawer__dm-act{border-radius:12px}
/* PlayerCard sheet/panel */
.px.p3d-drawer .p3d-profilecard{padding:16px 16px 0}
.px.p3d-drawer .p3d-profilecard--open{justify-content:flex-end}
.p3d-profilecard__card{border-radius:20px 20px 0 0;
  max-height:calc(100dvh - 120px);overflow-y:auto}
.px.p3d-drawer .p3d-profilecard__name{font-size:26px;
  text-transform:none;font-style:italic}
.p3d-profilecard__close{width:46px;height:46px}
.p3d-profilecard__action{min-height:60px;padding:10px 12px}
.p3d-profilecard__action-label{font-size:15.5px}
.p3d-profilecard__chips{grid-template-columns:1fr 1fr}
.p3d-profilecard__chip{width:auto}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-drawer .p3d-profilecard{padding:0}
 .px.p3d-drawer .p3d-profilecard--open{flex-direction:row;
  align-items:stretch;justify-content:flex-end;gap:0}
 .p3d-profilecard__tapped{align-self:flex-end;
  margin:0 auto 18px 16px;width:min(380px,42vw)}
 .p3d-profilecard__card{width:min(388px,52vw);max-height:none;
  border-radius:0;overflow-y:auto}
 .p3d-profilecard__action{min-height:46px;padding:6px 12px}
}
/* Step421C1 (Batch C FinalChat/PlayerCard): chat is a
   full page with header (brand topbar + CHAT title), no
   OPEN FULL CHAT foot; landscape left tab column + right
   message column; open-challenge ACCEPT card in Global;
   PlayerCard icon rows + report chips. */
.px.p3d-drawer--full{left:0;right:0;width:100vw;
 border-left:0;border-radius:0}
.px.p3d-drawer--full .df{display:none}
.px.p3d-drawer .p3d-drawer__title{text-transform:uppercase;
 letter-spacing:.02em}
.px.p3d-drawer .p3d-drawer__open-card{flex:none;
 display:flex;align-items:center;gap:12px;margin:8px 16px 4px;
 padding:12px 14px;border-radius:16px;
 border:1px solid rgba(198,255,90,.4);
 background:linear-gradient(180deg,#1a2314,#0d120d)}
.px.p3d-drawer .p3d-drawer__open-words{flex:1 1 auto;
 min-width:0;display:flex;flex-direction:column;gap:2px}
.px.p3d-drawer .p3d-drawer__open-title{font-size:14.5px;
 font-weight:800;color:var(--tx)}
.px.p3d-drawer .p3d-drawer__open-meta{font-size:12.5px;
 color:var(--mu)}
.px.p3d-drawer .p3d-drawer__accept{flex:none;min-height:44px;
 padding:0 18px;border:0;border-radius:12px;cursor:pointer;
 background:#C6FF5A;color:#070a07;
 font:italic 800 14px/1 var(--fc);letter-spacing:.05em}
.px.p3d-drawer .p3d-drawer__accept:disabled{opacity:.5;
 cursor:default;background:rgba(247,210,80,.25);
 color:var(--go)}
.p3d-profilecard__action{flex-direction:row;align-items:center;
 gap:12px}
.p3d-profilecard__icon{flex:none;width:42px;height:42px;
 border-radius:12px;display:grid;place-items:center;
 font-size:18px;background:rgba(237,239,232,.06);
 border:1px solid var(--ln)}
.p3d-profilecard__action-words{display:flex;
 flex-direction:column;gap:2px;min-width:0}
.p3d-profilecard__report-title{color:#FF9B8A}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-drawer.p3d-drawer--open{display:grid;
  grid-template-columns:230px minmax(0,1fr);
  grid-template-rows:auto auto minmax(0,1fr)}
 .px.p3d-drawer .p3d-drawer__topbar{grid-column:1/3}
 .px.p3d-drawer .dh{grid-column:1/3}
 .px.p3d-drawer .tb{grid-column:1;grid-row:3;
  flex-direction:column;align-self:start;margin:4px 8px 8px 14px}
 .px.p3d-drawer .tb button{flex:none;width:100%;
  justify-content:flex-start;padding:0 14px;text-align:left}
 .px.p3d-drawer .p3d-drawer__pane{grid-column:2;grid-row:3;
  min-height:0}
 .px.p3d-drawer .df{display:none}
}
/* Step421Loop recheck fix (player-card landscape):
   report chips rendered borderless - the single-class
   chip rule lost to the proto theme's .px button reset
   (border:0) on specificity, same trap as Batch D.
   Scope chip/close under the drawer. Landscape card
   compacts so both chip rows + the review note fit
   the 420px fold (2nd row was below it). */
.px.p3d-drawer .p3d-profilecard__chip{
 border:1px solid rgba(255,155,138,.45);
 background:rgba(237,239,232,.05);color:var(--tx)}
.px.p3d-drawer .p3d-profilecard__close{
 border:1px solid var(--ln);background:none;color:var(--tx)}
@media (orientation:landscape) and (max-height:560px){
 .p3d-profilecard__card{padding:12px 14px}
 .p3d-profilecard__ava{width:40px;height:40px;font-size:16px}
 .px.p3d-drawer .p3d-profilecard__name{font-size:20px}
 .p3d-profilecard__meta{font-size:12px}
 .p3d-profilecard__close{width:38px;height:38px}
 .px.p3d-drawer .p3d-profilecard__actions{margin-top:6px}
 .p3d-profilecard__action{min-height:38px;padding:4px 10px}
 .p3d-profilecard__icon{width:32px;height:32px;
  border-radius:9px;font-size:15px}
 .p3d-profilecard__action-label{font-size:14px}
 .p3d-profilecard__action-sub{font-size:11.5px}
 .p3d-profilecard__report{margin-top:8px}
 .p3d-profilecard__report-title{font-size:14px;margin:0 0 5px}
 .p3d-profilecard__chips{gap:6px}
 .p3d-profilecard__chip{min-height:36px;font-size:13px}
 .p3d-profilecard__note{font-size:11px;margin:6px 0 0}
}

/* Step441C cycle12: drawer Wallet pill 18-19px tall and
   club-chat sender names 15px tap targets. Padded hit
   areas, negative margin keeps message pitch. */
.px.p3d-drawer .dh .wm{min-height:32px;padding:4px 8px;
 align-items:center}
.px.p3d-drawer button.p3d-drawer__name{min-height:28px;
 padding:6px 2px;margin:-6px 0}

`;

function ensureStyle(doc) {
    if (!doc.head || doc.getElementById(STYLE_ID)) {
        return;
    }
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

export default class ChatDrawer {

    constructor(options = {}) {
        const {
            chatClient = null,
            getSocket = null,
            getCurrentUsername = null,
            clubClient = null,
            friendsClient = null,
            dmClient = null,
            challengeClient = null,
            onChallengePlayer = null,
            onWatchPlayer = null,
            onAddFriend = null,
            onBlockPlayer = null,
            onJoinChallenge = null,
            onComposeChallenge = null,
            onWallet = null,
            playerWeeklyClient = null,
            muteStore = null,
            tabsLoader = null,
            worldLoader = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        Object.assign(this, {
            chatClient, getSocket, getCurrentUsername,
            clubClient, friendsClient, dmClient,
            challengeClient, onChallengePlayer, onWatchPlayer,
            onAddFriend, onBlockPlayer, onJoinChallenge,
            onComposeChallenge, onWallet, muteStore, doc,
            playerWeeklyClient
        });
        // Step 277 test seam (precedent: ProtoPopups
        // ctx.screensLoader); seam loads do not populate
        // the module cache.
        this._tabsLoader = tabsLoader;
        // Step 311 test seam, same terms as tabsLoader.
        this._worldLoader = worldLoader;
        this._worldLoaded = false;
        this._worldPromise = null;
        this._worldOpenWanted = false;
        this._worldRefreshQueued = false;
        this._tabsLoaded = false;
        this._tabsPromise = null;
        if (loadedTabsModule) {
            this._installTabs(loadedTabsModule);
        }
        this.tab = "world";
        // Step421C1: full page is the chat surface
        // (FinalChatP/L header), not a drawer.
        this.fullMode = true;
        this.isOpen = false;
        this.lobbyVisible = false;
        this.unread = 0;
        this.profilePlayer = null;
        this.club = null;
        this.clubMessages = [];
        // Steps 193/195 live hide + message: handlers on
        // one socket, joined to at most one club room - the
        // ClubsView pattern. _clubNodes maps public message
        // id -> row.
        this._clubSocket = null;
        this._clubHideHandler = null;
        this._clubMessageHandler = null;
        this._joinedClubId = null;
        this._clubNodes = new Map();
        this.friends = [];
        this.onlineIds = new Set();
        this.conversations = [];
        this.dmUnread = 0;
        this.activeDm = null;
        this.dmMessages = [];
        this._dmSocket = null;
        this.challenges = [];
        this._joining = new Set();
        this._loaded = {};
        this.element = null;
        this.barElement = null;
        this.worldView = null;
        if (this.doc) {
            this._build();
        }
    }

    _el(tag, className, text) {
        const node = this.doc.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    _walletPill() {
        const pill = this._el(
            typeof this.onWallet === "function"
                ? "button" : "span", "r wm");
        pill.type = "button";
        pill.setAttribute?.("aria-label", "Wallet");
        const w = this.wallet;
        if (w && (w.usdt !== undefined)) {
            if (w.usdt !== undefined) {
                pill.appendChild(this._el(
                    "span", "am u", String(w.usdt)));
            }
        } else {
            pill.appendChild(this._el("span", "am", "Wallet"));
        }
        if (typeof this.onWallet === "function") {
            pill.addEventListener("click",
                () => this.onWallet());
        }
        pill.style.display = "none";
        return pill;
    }

    /** Step355B full-mode topbar balance (server text). */
    setBalances({ usdt = null } = {}) {
        if (typeof usdt === "string" && usdt &&
                this.topBarBalance) {
            this.topBarBalance.textContent =
                /USDT\s*$/i.test(usdt) ? usdt : `${usdt} USDT`;
        }
    }

    /** B13: the same four tabs as a full page (prototype
     *  chat-page). Step495: BACK leaves chat (close) - the
     *  full page is the surface, so shrinking to the A20
     *  drawer read as BACK not working. */
    setFullMode(on) {
        this.fullMode = Boolean(on);
        if (this.backButton) {
            this.backButton.style.display =
                this.fullMode ? "" : "none";
        }
        if (this.walletPill) {
            this.walletPill.style.display =
                this.fullMode ? "" : "none";
        }
        if (this.fullChatButton) {
            this.fullChatButton.textContent = this.fullMode
                ? "Close chat" : "Open full chat";
        }
        this._paintOpen();
    }

    _build() {
        ensureStyle(this.doc);
        const el = (t, c, x) => this._el(t, c, x);

        // Lobby chat bar (PUBG): preview + unread, tap = drawer.
        ensureProtoTheme();
        this.barElement = el("button", "px cut chatbar p3d-chatbar");
        this.barElement.type = "button";
        this.barElement.setAttribute?.("aria-label", "Open chat");
        this.barElement.setAttribute?.("data-action", "chat.open");
        const barWords = el("span", "c f1");
        barWords.appendChild(el("span", "h", "World chat"));
        this.previewEl = el("span", "p3d-chatbar__preview",
            previewLine([]));
        barWords.appendChild(this.previewEl);
        this.badgeEl = el("span",
            "bdg p3d-chatbar__badge", "");
        this.barElement.append(el("span", "h lm", "\u25cf"),
            barWords, this.badgeEl);
        this.barElement.addEventListener("click", () => this.open());

        this.element = el("section", "px drw p3d-drawer");
        if (typeof window !== "undefined") {
            this._unwatchProtoFit = watchProtoFit(this.element);
        }
        this.element.setAttribute?.("aria-label", "Chat");
        const head = el("header", "dh p3d-drawer__head");
        this.backButton = el("button", "bk cut", "\u2039 Back");
        this.backButton.type = "button";
        this.backButton.style.display = "none";
        this.backButton.addEventListener("click",
            () => this.close());
        this.titleEl = el("span", "h p3d-drawer__title", "CHAT");
        this.walletPill = this._walletPill();
        this.onlineEl = el("span", "p3d-drawer__online", "");
        this.onlineEl.style.cssText =
            "font-size:12.5px;color:var(--mu);white-space:nowrap";
        head.append(this.backButton, this.titleEl,
            this.onlineEl, this.walletPill);
        // Full-mode topbar: brand + real wallet pill. The
        // drawer itself sits over the lobby header, so the
        // bar only paints in full mode (CSS).
        this.topBarEl = el("div", "p3d-drawer__topbar");
        const brand = el("span", "pbrand");
        brand.setAttribute?.("aria-hidden", "true");
        brand.append(el("span", null, "8BALL"),
            el("span", "pbrand-x", "X"));
        this.topBarBalance = el("span", null, "\u2014 USDT");
        const topPill = el(
            typeof this.onWallet === "function"
                ? "button" : "span", "wm");
        topPill.type = "button";
        topPill.setAttribute?.("aria-label", "Wallet");
        const plus = el("span", "pplus", "+");
        plus.setAttribute?.("aria-hidden", "true");
        topPill.append(this.topBarBalance, plus);
        if (typeof this.onWallet === "function") {
            topPill.addEventListener("click",
                () => this.onWallet());
        }
        this.topBarEl.append(brand, el("span", "f1"), topPill);
        const tabs = el("nav", "tb p3d-drawer__tabs");
        // Step430C: real tablist semantics (was plain
        // buttons; Friends/Clubs/Notifications already had
        // role=tab + roving tabindex + arrow keys).
        tabs.setAttribute?.("role", "tablist");
        tabs.setAttribute?.("aria-label", "Chat");
        this._tabUid = tabUid("p3d-drawer");
        this.tabButtons = {};
        for (const tab of CHAT_TABS) {
            const b = el("button", "p3d-drawer__tab", tab.label);
            b.type = "button";
            b.id = `${this._tabUid}-tab-${tab.id}`;
            b.setAttribute?.("role", "tab");
            b.addEventListener("click", () => this.selectTab(tab.id));
            this.tabButtons[tab.id] = b;
            tabs.appendChild(b);
        }
        wireTabKeys(CHAT_TABS.map((t) => this.tabButtons[t.id]),
            (i) => this.selectTab(CHAT_TABS[i].id));
        this.closeButton = el("button",
            "x p3d-drawer__close", "\u2715");
        this.closeButton.type = "button";
        this.closeButton.setAttribute?.("aria-label", "Close chat");
        this.closeButton.addEventListener("click", () => this.close());
        head.appendChild(this.closeButton);

        this.panes = {};
        for (const tab of CHAT_TABS) {
            this.panes[tab.id] = el("div",
                `pn p3d-drawer__pane p3d-drawer__pane--${tab.id}`);
            wireTabPanel(this.panes[tab.id],
                this.tabButtons[tab.id],
                `${this._tabUid}-panel-${tab.id}`);
        }

        // World: the existing view, embedded (moderation
        // kept), loaded lazily (Step 311). Until the chunk
        // lands the pane holds only this status line - no
        // input, message row or Report/Block button exists
        // yet, so nothing can send/report/block early.
        this.worldStatus = el("div", "p3d-drawer__status", "");
        this.openCardEl = el("div",
            "p3d-drawer__open-card");
        this.openCardEl.style.display = "none";
        this.panes.world.append(this.openCardEl,
            this.worldStatus);
        if (loadedWorldModule && !this._worldLoader) {
            this._installWorld(loadedWorldModule);
        }

        this.clubHead = el("div", "r wr");
        this.clubScroll = el("div", "msgs p3d-drawer__scroll");
        this.clubStatus = el("div", "p3d-drawer__status");
        const clubCompose = el("div", "cin p3d-drawer__compose");
        this.clubInput = el("input", "in p3d-drawer__input");
        this.clubInput.type = "text";
        this.clubInput.placeholder = "Message your club… (max 200)";
        this.clubInput.setAttribute?.("maxlength", "200");
        this.clubInput.addEventListener("keydown", (e) => {
            if (e && e.key === "Enter") this.sendClub(this.clubInput.value);
        });
        this.clubSend = el("button", "p3d-drawer__send");
        this.clubSend.append(el("span", null, "\u27A4"),
            el("span", "p3d-drawer__send-sr", "SEND"));
        this.clubSend.setAttribute?.("aria-label", "Send");
        this.clubSend.type = "button";
        this.clubSend.addEventListener("click",
            () => this.sendClub(this.clubInput.value));
        clubCompose.append(this.clubInput, this.clubSend);
        this.panes.club.append(this.clubHead, this.clubScroll,
            this.clubStatus, clubCompose);

        this.friendsScroll = el("div", "c p3d-drawer__scroll");
        this.friendsStatus = el("div", "p3d-drawer__status");
        const dmCompose = el("div", "cin p3d-drawer__compose");
        this.dmCompose = dmCompose;
        this.dmInput = el("input", "in p3d-drawer__input");
        this.dmInput.type = "text";
        this.dmInput.placeholder = "Open a friend to message…";
        this.dmInput.setAttribute?.("maxlength", "200");
        this.dmInput.disabled = true;
        this.dmInput.addEventListener("keydown", (e) => {
            if (e && e.key === "Enter") this.sendDm(this.dmInput.value);
        });
        this.dmSend = el("button", "p3d-drawer__send");
        this.dmSend.append(el("span", null, "\u27A4"),
            el("span", "p3d-drawer__send-sr", "SEND"));
        this.dmSend.setAttribute?.("aria-label", "Send");
        this.dmSend.type = "button";
        this.dmSend.disabled = true;
        this.dmSend.addEventListener("click",
            () => this.sendDm(this.dmInput.value));
        dmCompose.append(this.dmInput, this.dmSend);
        this.panes.friends.append(
            this.friendsScroll, this.friendsStatus, dmCompose);

        this.challengesScroll = el("div", "c p3d-drawer__scroll");
        this.challengeStatus = el("div", "p3d-drawer__status");
        this.panes.challenges.append(
            this.challengesScroll, this.challengeStatus);

        // Profile card (name tap): centred card over the
        // dimmed chat (FinalPlayerCardP/L).
        this.profileCard = el("div", "p3d-profilecard");
        this.profileCard.setAttribute?.("role", "dialog");
        this.profileCard.setAttribute?.("aria-modal", "true");
        this.profileCard.setAttribute?.(
            "aria-label", "Player card");
        const tapped = el("div", "p3d-profilecard__tapped");
        tapped.appendChild(el("div",
            "p3d-profilecard__tapped-label",
            "The message you tapped"));
        const quote = el("div", "p3d-profilecard__quote");
        this.profileQuoteName = el("div",
            "p3d-profilecard__quote-name", "");
        this.profileQuoteBody = el("div",
            "p3d-profilecard__quote-body", "");
        quote.append(this.profileQuoteName,
            this.profileQuoteBody);
        tapped.appendChild(quote);
        this.profileTapped = tapped;
        const card = el("div", "p3d-profilecard__card");
        const pHead = el("div", "p3d-profilecard__head");
        this.profileAvatar = el("span",
            "p3d-profilecard__ava", "P");
        // Step445A: equipped season frame rings the card
        // avatar. The overlay is painted only from a
        // server-joined equippedFrame (weekly payload /
        // tapped player), never guessed locally.
        const avaWrap = el("span",
            "p3d-profilecard__ava-wrap");
        avaWrap.style.position = "relative";
        avaWrap.style.flex = "none";
        avaWrap.style.display = "inline-flex";
        this.profileFrame = el("span",
            "p3d-profilecard__frame");
        this.profileFrame.style.position = "absolute";
        this.profileFrame.style.inset = "-12%";
        this.profileFrame.style.pointerEvents = "none";
        avaWrap.append(this.profileAvatar, this.profileFrame);
        this.profileAvatarWrap = avaWrap;
        const who = el("div", "p3d-profilecard__who");
        this.profileName = el("div",
            "h p3d-profilecard__name", "");
        this.profileMeta = el("div",
            "t sm m p3d-profilecard__meta", "");
        this.profileUid = el("button",
            "p3d-profilecard__uid", "");
        this.profileUid.type = "button";
        this.profileUid.style.display = "none";
        this.profileUid.addEventListener("click", async () => {
            const uid = this.profilePlayer?.publicUid;
            if (!uid) return;
            // Step457D: no clipboard != copied (optional
            // chaining resolved and still claimed Copied).
            const clip = typeof navigator !== "undefined"
                ? navigator.clipboard : null;
            if (!clip || typeof clip.writeText !== "function") {
                return;
            }
            try {
                await clip.writeText(uid);
                this.profileUid.textContent =
                    `UID ${uid} · Copied`;
            } catch { /* UID stays readable to copy by eye */ }
        });
        who.append(this.profileName, this.profileMeta,
            this.profileUid);
        const dismiss = el("button",
            "p3d-profilecard__close", "\u2715");
        dismiss.type = "button";
        dismiss.setAttribute?.("aria-label", "Close player card");
        dismiss.addEventListener("click",
            () => this.closeProfileCard());
        this.profileClose = dismiss;
        pHead.append(this.profileAvatarWrap, who, dismiss);
        const actions = el("div", "p3d-profilecard__actions");
        this.profileButtons = {};
        this.profileActionLabels = {};
        for (const [id, icon, label, sub] of [
            ["challenge", "\u26A1", "Challenge to a match",
                "Pick the entry on the next screen"],
            ["add", "\uD83D\uDC64+", "Add friend",
                "They have to accept"],
            ["mute", "\uD83D\uDD07", "Mute",
                "You stop seeing their messages. " +
                "They are not told."],
            ["watch", "\uD83D\uDC41", "Watch",
                "See their match if one is live"],
            ["block", "\u26D4", "Block",
                "Hide their chat everywhere, on the server"]
        ]) {
            const b = el("button",
                "p3d-profilecard__action");
            b.type = "button";
            const lab = el("span",
                "p3d-profilecard__action-label", label);
            const words = el("span",
                "p3d-profilecard__action-words");
            words.append(lab, el("span",
                "p3d-profilecard__action-sub", sub));
            const iconEl = el("span",
                "p3d-profilecard__icon", icon);
            iconEl.setAttribute?.("aria-hidden", "true");
            b.append(iconEl, words);
            b.addEventListener("click",
                () => this.profileAction(id));
            this.profileButtons[id] = b;
            this.profileActionLabels[id] = lab;
            actions.appendChild(b);
        }
        const report = el("div", "p3d-profilecard__report");
        report.appendChild(el("div",
            "p3d-profilecard__report-title",
            "\u2691 Report this message"));
        const chips = el("div", "p3d-profilecard__chips");
        this.profileReportChips = {};
        for (const reason of ["Abuse or hate",
                "Spam or selling", "Asking for money",
                "Something else"]) {
            const chip = el("button",
                "p3d-profilecard__chip", reason);
            chip.type = "button";
            chip.addEventListener("click", () =>
                this.profileAction("report", reason));
            this.profileReportChips[reason] = chip;
            chips.appendChild(chip);
        }
        report.append(chips, el("p",
            "p3d-profilecard__note",
            "A person reviews every report, with the " +
            "message attached."));
        this.profileReport = report;
        this.profileStatus = el("div", "p3d-drawer__status");
        card.append(pHead, actions, report,
            this.profileStatus);
        this.profileCard.append(tapped, card);
        this.profileCard.addEventListener("click", (e) => {
            if (e && e.target === this.profileCard) {
                this.closeProfileCard();
            }
        });

        // Step345 item9: every status line announces its text.
        for (const statusEl of [this.worldStatus,
            this.clubStatus, this.friendsStatus,
            this.challengeStatus, this.profileStatus]) {
            statusEl.setAttribute?.("role", "status");
            statusEl.setAttribute?.("aria-live", "polite");
        }

        const foot = el("div", "df");
        // Step421C1: full page is the default surface, so
        // the footer label starts in sync with fullMode.
        this.fullChatButton = el("button", "b q w p3d-btn",
            this.fullMode ? "Close chat" : "Open full chat");
        this.fullChatButton.type = "button";
        this.fullChatButton.addEventListener("click", () => {
            if (this.fullMode) {
                this.close();
            } else if (typeof this.onOpenFullChat === "function") {
                this.onOpenFullChat();
            } else {
                this.setFullMode(true);
            }
        });
        foot.appendChild(this.fullChatButton);
        this.footEl = foot;
        this.element.append(this.topBarEl, head, tabs,
            this.panes.world, this.panes.club,
            this.panes.friends, this.panes.challenges,
            foot, this.profileCard);
        this._paintTabs();
        this._paintOpen();
        this._bindDismiss();
    }

    /** Escape closes; a click outside the drawer (and not on
     *  the bar) closes. The outside-click listener runs in
     *  the CAPTURE phase: the click that opens the drawer
     *  (bar or dock chat entry) reaches it while the drawer
     *  is still closed, so it can never immediately re-close
     *  what that same click is about to open. Clicks inside
     *  the drawer - tabs, profile card, DM thread - are
     *  contained and never dismiss it. */
    _bindDismiss() {
        if (this._dismissBound ||
                typeof this.doc?.addEventListener !== "function") {
            return;
        }
        this._dismissBound = true;
        this.doc.addEventListener("keydown", (event) => {
            if (!this.isOpen) return;
            // Step444C cycle15: the player card claims
            // aria-modal, but Escape closed the whole
            // drawer and Tab escaped to the obscured chat
            // behind it (probe P+L). Escape closes only
            // the card; Tab cycles inside it.
            const cardOpen = this.profilePlayer &&
                this.profileCard?.className?.includes(
                    "p3d-profilecard--open");
            if (event?.key === "Escape" ||
                    event?.key === "Esc") {
                if (cardOpen) {
                    event.preventDefault?.();
                    event.stopPropagation?.();
                    this.closeProfileCard();
                } else {
                    this.close();
                }
            } else if (event?.key === "Tab" && cardOpen &&
                    this.profileCard.querySelectorAll) {
                const items = [...this.profileCard
                    .querySelectorAll("button,input," +
                        "select,textarea,a[href],[tabindex]")]
                    .filter((n) => !n.disabled &&
                        n.getAttribute?.("tabindex") !==
                            "-1" &&
                        (!n.getClientRects ||
                            n.getClientRects().length));
                if (!items.length) return;
                const at = items.indexOf(
                    this.doc.activeElement);
                let target = null;
                if (at === -1) {
                    target = event.shiftKey
                        ? items[items.length - 1] : items[0];
                } else if (event.shiftKey && at === 0) {
                    target = items[items.length - 1];
                } else if (!event.shiftKey &&
                        at === items.length - 1) {
                    target = items[0];
                }
                if (target) {
                    event.preventDefault?.();
                    target.focus?.();
                }
            }
        }, true);
        this.doc.addEventListener("click", (event) => {
            if (!this.isOpen || !event?.target) {
                return;
            }
            if (this._contains(this.element, event.target) ||
                    this._contains(this.barElement, event.target)) {
                return;
            }
            this.close();
        }, true);
    }

    _contains(root, node) {
        for (let n = node; n; n = n.parentNode) {
            if (n === root) {
                return true;
            }
        }
        return false;
    }

    mount(parent) {
        // Step214 live-fail: the bar lives in the Home chat
        // slot, which is display:none in landscape/PC - a
        // drawer mounted there could never show (Friends/
        // Challenges "covered by dock"). Drawer is fixed
        // and body-level, above tab bar/dock (z 900);
        // setLobbyVisible still closes it off-lobby.
        const body = this.doc && this.doc.body;
        const drawerParent = body || parent;
        if (drawerParent && this.element) {
            drawerParent.appendChild(this.element);
        }
        if (parent && this.barElement) parent.appendChild(this.barElement);
        return this.element;
    }

    _paintBadge() {
        if (!this.badgeEl) return;
        this.badgeEl.textContent =
            this.unread > 99 ? "99+" : String(this.unread);
        this.badgeEl.className = "bdg p3d-chatbar__badge" +
            (this.unread > 0 ? " p3d-chatbar__badge--show" : "");
    }

    _paintTabs() {
        for (const tab of CHAT_TABS) {
            const on = tab.id === this.tab;
            if (this.tabButtons?.[tab.id]) {
                this.tabButtons[tab.id].className =
                    "p3d-drawer__tab" +
                    (on ? " on p3d-drawer__tab--on" : "");
                paintTab(this.tabButtons[tab.id], on);
            }
            if (this.panes?.[tab.id]) {
                this.panes[tab.id].className =
                    `pn p3d-drawer__pane p3d-drawer__pane--${tab.id}` +
                    (on ? " on p3d-drawer__pane--on" : "");
            }
        }
    }

    /** Bar only on the lobby; drawer closes when leaving it. */
    setLobbyVisible(visible) {
        this.lobbyVisible = visible === true;
        if (!this.lobbyVisible) this.close();
        this._paintOpen();
        if (this.lobbyVisible) {
            // Keep preview/socket warm without opening a
            // page. Step 311: first lobby entry starts the
            // World chunk; the wanted-open replays on
            // install, and open()'s history fetch adopts
            // the preview/gate/slow-mode state then.
            this._wantWorldOpen();
        }
    }

    _paintOpen() {
        if (this.element) {
            this.element.className = "px drw p3d-drawer" +
                (this.fullMode
                    ? " p3d-drawer--full ly pg bgx" : "") +
                (this.isOpen ? " p3d-drawer--open" : "");
            this.element.setAttribute?.(
                "aria-hidden", this.isOpen ? "false" : "true");
            try {
                this.element.inert = !this.isOpen;
            } catch { /* older webviews: display:none still hides it */ }
        }
        if (this.barElement) {
            const barShown = !this.isOpen && this.lobbyVisible;
            this.barElement.className =
                "px cut chatbar p3d-chatbar" +
                (barShown ? " p3d-chatbar--show" : "");
            this.barElement.setAttribute?.(
                "aria-hidden", barShown ? "false" : "true");
            this.barElement.setAttribute?.(
                "aria-expanded", this.isOpen ? "true" : "false");
            try {
                this.barElement.inert = !barShown;
            } catch { /* as above */ }
        }
    }

    open(tab) {
        if (this._exitTimer) {
            clearTimeout(this._exitTimer);
            this._exitTimer = null;
        }
        const wasOpen = this.isOpen;
        if (tab) this.tab = normalizeTab(tab);
        // Via setFullMode so back/wallet/footer label stay
        // in sync with the full-page surface.
        this.setFullMode(true);
        this.isOpen = true;
        this.unread = 0;
        this._paintBadge();
        this._paintTabs();
        this._paintOpen();
        // Step455F: sheet rises in (scale-fade) on first
        // open; re-open mid-exit cancels the exit state.
        if (this.element &&
                typeof this.element.getAnimations ===
                    "function") {
            for (const a of this.element.getAnimations()) {
                try { a.cancel(); } catch { /* done */ }
            }
        }
        if (!wasOpen && this.element) sheetIn(this.element);
        this._loadTab(this.tab);
        return this.tab;
    }

    close() {
        const wasOpen = this.isOpen;
        this.isOpen = false;
        this.closeProfileCard();
        // Steps 193/195: drop the club live listeners and
        // release this tab's hold on the room (Step 199:
        // the socket leaves only if ClubsView is not still
        // holding it); re-entry (open/selectTab ->
        // refreshClub) binds and joins again, exactly once.
        this._unbindClubSocket();
        // Step455F: sheet settles out before it hides; the
        // chat bar returns after it leaves. State (isOpen,
        // listeners) settles now. Reduced motion / fake
        // DOM: instant, exactly as before.
        const anim = wasOpen && this.element &&
                canAnimate(this.element)
            ? sheetOut(this.element) : null;
        if (!anim) {
            this._paintOpen();
            return;
        }
        if (this.element.style) {
            this.element.style.pointerEvents = "none";
        }
        if (this._exitTimer) clearTimeout(this._exitTimer);
        this._exitTimer = setTimeout(() => {
            this._exitTimer = null;
            if (!this.isOpen) {
                if (this.element.style) {
                    this.element.style.pointerEvents = "";
                }
                if (typeof this.element.getAnimations ===
                        "function") {
                    for (const a of
                            this.element.getAnimations()) {
                        try { a.cancel(); } catch {}
                    }
                }
                this._paintOpen();
            }
        }, 220);
        if (this._exitTimer &&
                typeof this._exitTimer.unref === "function") {
            this._exitTimer.unref();
        }
    }

    selectTab(id) {
        const from = CHAT_TABS.findIndex(
            (t) => t.id === this.tab);
        this.tab = normalizeTab(id);
        const to = CHAT_TABS.findIndex(
            (t) => t.id === this.tab);
        this._paintTabs();
        // Step455F: pane swaps in from the direction of
        // travel; node/focus/scroll untouched.
        if (this.isOpen && from !== to && this.panes &&
                this.panes[this.tab]) {
            swapIn(this.panes[this.tab],
                to > from ? "forward" : "back");
        }
        if (this.isOpen) this._loadTab(this.tab);
        return this.tab;
    }

    _loadTab(tab) {
        if (tab === "world") {
            this._wantWorldOpen();
            this.refreshOpenChallenge();
        }
        if (tab === "club") this.refreshClub();
        if (tab === "friends") this.refreshFriends();
        if (tab === "challenges") this.refreshChallenges();
    }

    /** Open-challenge ACCEPT card in Global (FinalChat):
     *  first real open duel the server says this player
     *  can join. PRACTICE accepts here; a USDT duel is
     *  money-OFF, so its ACCEPT is honestly disabled.
     *  Creator stays masked - the payload carries no name. */
    async refreshOpenChallenge() {
        if (!this.openCardEl ||
                !this.challengeClient?.list) {
            return null;
        }
        const result = await this.challengeClient.list()
            .catch(() => null);
        const card = openDuelCards(result?.challenges)
            .find((c) => c.canJoin !== false) || null;
        this.openChallenge = card;
        const el = (t, c, x) => this._el(t, c, x);
        this.openCardEl.replaceChildren?.();
        while (this.openCardEl.firstChild) {
            this.openCardEl.removeChild(
                this.openCardEl.firstChild);
        }
        if (!card) {
            this.openCardEl.style.display = "none";
            return null;
        }
        this.openCardEl.style.display = "";
        const words = el("span",
            "p3d-drawer__open-words");
        let left = "";
        if (card.expiresAt) {
            const ms = Date.parse(card.expiresAt) -
                Date.now();
            if (Number.isFinite(ms) && ms > 0) {
                const s = Math.floor(ms / 1000);
                left = ` \u00b7 ${String(
                    Math.floor(s / 60)).padStart(2, "0")}:` +
                    `${String(s % 60).padStart(2, "0")} left`;
            }
        }
        const free = card.category === "PRACTICE" ||
            !card.entryFeeUnits;
        words.append(
            el("span", "p3d-drawer__open-meta",
                `Open challenge${left}`),
            el("span", "p3d-drawer__open-title",
                `${free ? "Friendly duel" : "1v1 duel"}` +
                (card.tier ? ` \u00b7 ${card.tier}` : "")),
            el("span", "p3d-drawer__open-meta",
                free ? "Free entry \u00b7 friendly"
                    : "USDT entry \u00b7 SOON"));
        const accept = el("button",
            "p3d-drawer__accept", "ACCEPT");
        accept.type = "button";
        accept.disabled = !free;
        accept.setAttribute?.("aria-label",
            free ? "Accept this open challenge"
                : "USDT challenges are not live yet");
        accept.addEventListener("click", async () => {
            accept.disabled = true;
            await this.joinChallenge(card);
            this.refreshOpenChallenge();
        });
        this.openCardEl.append(words, accept);
        return card;
    }

    // ---- profile card ----
    openProfileCard(player) {
        if (!player?.username) return false;
        this.profilePlayer = {
            username: player.username,
            id: player.id || null,
            // Step455D: exact UID for show/copy/add.
            publicUid: displayUid(player.publicUid,
                player.id),
            messageId: player.messageId || null,
            message: player.message || null
        };
        if (this.profileName) {
            this.profileName.textContent = player.username;
        }
        if (this.profileUid) {
            const uid = this.profilePlayer.publicUid;
            this.profileUid.style.display = uid ? "" : "none";
            this.profileUid.textContent = uid
                ? `UID ${uid} · Copy` : "";
            this.profileUid.setAttribute?.("aria-label",
                uid ? `Copy UID ${uid}` : "");
        }
        // Step455D: fresh card, fresh Add state.
        this._addSentFor = null;
        if (this.profileButtons?.add) {
            this.profileButtons.add.disabled = false;
        }
        if (this.profileActionLabels?.add) {
            this.profileActionLabels.add.textContent =
                "Add friend";
        }
        if (this.profileAvatar) {
            this.profileAvatar.textContent =
                player.username.slice(0, 1).toUpperCase();
        }
        this._paintProfileFrame(player.equippedFrame);
        if (this.profileMeta) {
            // Rating from the tap; the real week is
            // fetched below (Step421C1 endpoint).
            const parts = [];
            if (Number.isFinite(player.rating)) {
                parts.push(
                    `Rating ${player.rating.toLocaleString()}`);
            }
            this.profileMeta.textContent = parts.join(" \u00b7 ");
        }
        // Real week (wins/losses Mon UTC) from the server;
        // no rating delta exists, so none is shown.
        if (this.playerWeeklyClient?.getPlayerWeekly) {
            const name = player.username;
            this.playerWeeklyClient.getPlayerWeekly(name)
                .then((r) => {
                    const w = r && (r.weekly || r);
                    if (!w || !this.profilePlayer ||
                            this.profilePlayer.username !==
                                name || !this.profileMeta) {
                        return;
                    }
                    const bits = [];
                    if (Number.isFinite(w.rating)) {
                        bits.push(`Rating ${
                            w.rating.toLocaleString()}`);
                    }
                    if (Number.isInteger(w.wins) &&
                            Number.isInteger(w.losses)) {
                        bits.push(`this week \u00b7 ` +
                            `${w.wins} win${w.wins === 1
                                ? "" : "s"}, ${w.losses} ` +
                            `loss${w.losses === 1
                                ? "" : "es"}`);
                    }
                    if (bits.length) {
                        this.profileMeta.textContent =
                            bits.join(" \u00b7 ");
                    }
                    // Step445A: the weekly payload carries the
                    // player's equipped frame (server-joined
                    // against the grant row).
                    this._paintProfileFrame(w.equippedFrame);
                }).catch(() => {});
        }
        const hasMessage = typeof player.message === "string" &&
            player.message.trim() !== "";
        if (this.profileTapped) {
            this.profileTapped.style.display =
                hasMessage ? "" : "none";
        }
        if (hasMessage) {
            this.profileQuoteName.textContent = player.username;
            this.profileQuoteBody.textContent =
                player.message.trim();
        }
        if (this.profileReport) {
            this.profileReport.style.display =
                player.messageId ? "" : "none";
        }
        this._paintMuteLabel();
        if (this.profileStatus) this.profileStatus.textContent = "";
        if (this.profileCard) {
            this.profileCard.className =
                "p3d-profilecard p3d-profilecard--open";
        }
        // Step452C: remember the opener (the tapped name)
        // so close returns focus there, not to BODY
        // (Escape probe P+L).
        const opener = this.doc?.activeElement;
        this._profileOpener = opener &&
            opener !== this.doc.body &&
            !this.profileCard?.contains?.(opener)
            ? opener : null;
        // Step444C: aria-modal card takes focus on open.
        this.profileClose?.focus?.();
        return true;
    }

    /** Step445A: paint / clear the card's avatar frame. */
    _paintProfileFrame(frameId) {
        if (!this.profileFrame) return;
        if (isFrame(frameId)) {
            paintFrame(this.profileFrame, frameId);
        } else {
            paintFrame(this.profileFrame, null);
        }
    }

    _paintMuteLabel() {
        const lab = this.profileActionLabels?.mute;
        if (!lab || !this.profilePlayer) return;
        // Tabs chunk owns the store check once loaded;
        // before that the label is the design's "Mute".
        const muted = typeof this.isPlayerMuted === "function"
            ? this.isPlayerMuted(this.profilePlayer.username)
            : false;
        lab.textContent = muted ? "Unmute" : "Mute";
    }

    closeProfileCard() {
        this.profilePlayer = null;
        if (this.profileCard) {
            this.profileCard.className = "p3d-profilecard";
        }
        // Step444C: never leave focus on the hidden card.
        // Step452C: hand it back to the opener when there
        // is one still in the page.
        const active = this.doc?.activeElement;
        if (active && this.profileCard?.contains?.(active)) {
            const opener = this._profileOpener;
            this._profileOpener = null;
            if (opener && opener.isConnected !== false &&
                    typeof opener.focus === "function") {
                try { opener.focus({ preventScroll: true }); }
                catch { opener.focus(); }
            } else {
                active.blur?.();
            }
        }
    }

    // ---- Step 311: lazy World (GlobalChatView) ----
    // State adoption, not event replay: before the chunk
    // lands there is no socket handler and no chat:join, so
    // live chat:message / messageHidden / slowMode events
    // are simply not received. Nothing is lost that the
    // view's own open() cannot re-adopt: open() refetches
    // history (last 50, viewer-filtered server-side -
    // blocked authors and auto-hidden rows excluded) with
    // canPost/minLevel/level/slowMode, renders it (which
    // sets the bar preview via onActivity(null,...)), then
    // binds the socket and emits chat:join, whose
    // chat:history re-renders the same adopted state.
    // Honest degradation, bounded to the chunk flight:
    // the preview stays on its default line and messages
    // arriving before the bind do not increment the unread
    // badge (history adoption never increments it). After
    // install, behaviour is the eager view byte-identical
    // (GlobalChatView.js untouched). Challenge cards are
    // not rendered embedded and accept lives in the
    // Challenges tab/board, so no accept flow waits on
    // this chunk; a challenge-posted refresh before load
    // queues and replays after install (refreshWorld).

    _installWorld(mod) {
        if (this.worldView) return;
        const GlobalChatView = mod.default;
        this.worldView = new GlobalChatView({
            chatClient: this.chatClient,
            getSocket: this.getSocket,
            // Step 184: a getter, read at render time - the
            // drawer is built before sign-in, so a snapshot
            // here would be null (or a previous player) for
            // the whole session. Own World messages then
            // carry no Report/Block.
            getCurrentUsername: this.getCurrentUsername,
            embedded: true,
            onComposeChallenge: this.onComposeChallenge,
            onNameTap: (player) => this.openProfileCard(player),
            onOnlineCount: (count) => {
                if (this.onlineEl) {
                    this.onlineEl.textContent =
                        `${count} here now`;
                }
            },
            onOpenChallenges: () => this.selectTab("challenges"),
            muteStore: this.muteStore || undefined,
            onActivity: (message, messages) => {
                this.previewEl.textContent = previewLine(messages);
                if (message && !this.isOpen) {
                    this.unread += 1;
                    this._paintBadge();
                }
            },
            document: this.doc
        });
        this._worldLoaded = true;
        if (this.worldStatus) {
            this.worldStatus.textContent = "";
            this.worldStatus.style.display = "none";
        }
        if (this.worldView.element && this.panes?.world) {
            this.panes.world.appendChild(this.worldView.element);
        }
        // Replay queued intent in order: a wanted open
        // (lobby warming / World entry) supersedes a queued
        // refresh - open() refreshes history too, and also
        // binds the socket the refresh alone would not.
        if (this._worldOpenWanted) {
            this._worldOpenWanted = false;
            this._worldRefreshQueued = false;
            this.worldView.open();
        } else if (this._worldRefreshQueued) {
            this._worldRefreshQueued = false;
            this.worldView.refresh();
        }
    }

    /** Load the World chunk once; retry on failure (a
     *  failed chunk is not cached and queued intent is
     *  kept). Resolves true/false, never throws. */
    _ensureWorld() {
        if (this._worldLoaded) return Promise.resolve(true);
        if (!this._worldPromise) {
            const load = this._worldLoader ||
                (() => import("./GlobalChatView.js"));
            this._worldPromise = Promise.resolve()
                .then(load)
                .then((mod) => {
                    if (!this._worldLoader) {
                        loadedWorldModule = mod;
                    }
                    this._installWorld(mod);
                    this._worldPromise = null;
                    return true;
                })
                .catch(() => {
                    this._worldPromise = null;
                    if (this.worldStatus) {
                        this.worldStatus.style.display = "";
                        this.worldStatus.textContent =
                            "World chat could not load. " +
                            "Close it and try again.";
                    }
                    return false;
                });
        }
        return this._worldPromise;
    }

    /** Lobby warming / World entry: open now if loaded,
     *  else queue the open and start the chunk. Sync -
     *  the drawer/bar never wait on the download. */
    _wantWorldOpen() {
        if (this.worldView) {
            this.worldView.open();
            return;
        }
        this._worldOpenWanted = true;
        if (this.worldStatus) {
            this.worldStatus.style.display = "";
            this.worldStatus.textContent =
                "Loading World chat\u2026";
        }
        void this._ensureWorld();
    }

    /** Challenge-posted / block refresh delegate (Step
     *  311): refresh now if loaded, else queue it behind
     *  the chunk - the history adopted on install already
     *  carries the posted card / block filtering. */
    refreshWorld() {
        if (this.worldView) return this.worldView.refresh();
        this._worldRefreshQueued = true;
        return this._ensureWorld();
    }

    // ---- Step 277: lazy tab bodies ----
    // Club / Friends+DM / Challenges bodies and the
    // profile-card actions live in ChatDrawerTabs.js,
    // loaded on first tab entry or lobby-idle prefetch.
    // Every tab refetches on entry and binds its socket
    // handlers only on entry, so nothing is lost while
    // the chunk is in flight; the World tab, chat bar,
    // preview warming and unread badge above stay eager.
    // A failed chunk is not cached: the next entry,
    // action or preload retries (lazyView pattern).
    // (Step 311: World is lazy too - see above; the bar,
    // preview shell and unread badge stay eager.)

    _installTabs(mod) {
        Object.assign(this, mod.chatDrawerTabs);
        this._tabsLoaded = true;
    }

    /** Idle-prefetch / first-entry load of the tab bodies
     *  and (Step 311) the World view. Construction only -
     *  no socket bind or history fetch unless an open was
     *  already wanted. Resolves true when both installed,
     *  false on failure; never throws into a tap handler. */
    preload() {
        return Promise.all(
            [this._ensureTabs(), this._ensureWorld()])
            .then(([tabs, world]) => tabs && world);
    }

    _ensureTabs() {
        if (this._tabsLoaded) return Promise.resolve(true);
        if (!this._tabsPromise) {
            const load = this._tabsLoader ||
                (() => import("./ChatDrawerTabs.js"));
            this._tabsPromise = Promise.resolve()
                .then(load)
                .then((mod) => {
                    if (!this._tabsLoader) {
                        loadedTabsModule = mod;
                    }
                    this._installTabs(mod);
                    this._tabsPromise = null;
                    return true;
                })
                .catch(() => {
                    this._tabsPromise = null;
                    return false;
                });
        }
        return this._tabsPromise;
    }

    async _tabCall(name, args, statusEl) {
        if (await this._ensureTabs()) {
            return this[name](...args);
        }
        if (statusEl) {
            statusEl.textContent =
                "Chat could not load. Close it and try again.";
        }
        return { ok: false, reason: "UNAVAILABLE" };
    }

    profileAction(action, reason) {
        return this._tabCall(
            "profileAction", [action, reason],
            this.profileStatus);
    }

    refreshClub() {
        return this._tabCall(
            "refreshClub", [], this.clubStatus);
    }

    sendClub(text) {
        return this._tabCall(
            "sendClub", [text], this.clubStatus);
    }

    refreshFriends() {
        return this._tabCall(
            "refreshFriends", [], this.friendsStatus);
    }

    openDm(username) {
        return this._tabCall(
            "openDm", [username], this.friendsStatus);
    }

    closeDm() {
        return this._tabCall(
            "closeDm", [], this.friendsStatus);
    }

    sendDm(text) {
        return this._tabCall(
            "sendDm", [text], this.friendsStatus);
    }

    reportDm(messageId) {
        return this._tabCall(
            "reportDm", [messageId], this.friendsStatus);
    }

    refreshChallenges() {
        return this._tabCall(
            "refreshChallenges", [], this.challengeStatus);
    }

    joinChallenge(challenge) {
        return this._tabCall(
            "joinChallenge", [challenge],
            this.challengeStatus);
    }

    /** close() drops the club live listeners; before the
     *  bodies load there is nothing bound to drop (the
     *  installed body replaces this stub). */
    _unbindClubSocket() {}
}
