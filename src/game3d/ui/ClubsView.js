import { displayUid } from "../../../shared/identity/publicUid.js";
import { protoPage } from "./protoPage.js";
import { paintAvatar } from "./avatars.js";
import { paintClubEmblem, emptyArtEl } from "./resourceArt.js";
import { wireTabPanel, labelTabPanel } from "./tablist.js";
import { swapIn } from "./motion.js";
import {
    isOwnChatMessage,
    shouldAutoScroll
} from "./GlobalChatView.js";
import {
    holdClubRoom,
    releaseClubRoom
} from "./clubRoomMembership.js";
import {
    ensurePageKit, usePageKit, moreLink, track, ordinal, openPageSheet
} from "./pageKit.js";
import { pageIcon } from "./pageIcons.js";

// ============================================================
// CLUBS VIEW (2026-12-13, WS5 UI)
// ============================================================
//
// The club screen (plan §9, WS5 ClubService): create or join
// a club, leave it, the club leaderboard, club chat under the
// Global Chat rules, and club vs club challenges
// (create / accept / result).
//
// ---- THE PAGE (redesign of 2 January 2027) ----
// The club's name and crest stand in the bar on every tab. The
// Club tab is three cards: the week's race with the clubs just
// above and below yours and the gap in points, the last messages
// with the field to answer, and who is here now.
//   upright phone   the cards under each other
//   everything else beside each other, each with its own scroll
// "Members" puts who is online first and never calls anybody
// online who is not. Leaving the club lies behind the three dots
// and asks once. Challenges have a sheet of their own.
//
// ---- DISPLAY ONLY ----
// Everything shown comes from GET/POST /api/clubs/*, drawn as
// sent. A tap sends an id or a name and nothing else: create
// sends only the name, join/leave only the club id, a chat
// message only its text, a challenge only the two club ids
// and the format. Nothing here knows a fee, a payout or a
// leaderboard rule: club challenges carry NO entry fee in v1
// (paid club challenges need the plan §3 escrow first), and
// the leaderboard order is the server's.
//
// ---- CLUB CHAT REUSES THE GLOBAL CHAT RULES ----
// Text only, max 200 characters, no links, no wallet
// addresses, rate-limited server-side. A message is rendered
// only after the server accepts it: the client never renders
// optimistically, so a refused message can never appear on
// the sender's own screen.
//
// ---- OPEN CHALLENGES LIST (Wave 11) ----
// GET /api/clubs/challenges lists the open club-vs-club
// challenges for my club (thrown by it or at it), and
// refresh() loads it, so "challenges thrown at my club" show
// without anyone sharing an id. The accept-by-id field stays
// as a fallback. An accepted challenge is no longer "open",
// so the list drops it; this session keeps it (merge in
// _refreshChallenges) so its result can still be recorded
// here. Private friend challenges are never in this list:
// the server only ever returns club-vs-club rows.
//
// ---- BLOCK + REPORT IN CLUB CHAT (Steps 186-187) ----
// Another member's message carries Block and Report
// buttons (behind three dots), the Global Chat parity
// Step 184 left open. A
// block is one list for the whole game (POST
// /api/chat/blocks by username, ChatClient.blockUser): the
// server already filters club history per viewer by that
// list (ClubService.listChat), so blocking here hides the
// author in both chats, and unblocking stays in Global
// Chat's blocked panel. Report (Step 187) hits the real
// club route (POST /api/clubs/:id/chat/:messageId/report,
// ChatClient.reportClubMessage): members only, one report
// per reporter, auto-hide at 3 distinct reporters - the
// Global rule, over the club's in-memory store. A report
// that hides the message removes it here at once, and
// since Step 191 every connected member hears it live
// (clubChat:messageHidden on the club's socket room, join
// membership-gated server-side) and removes it without a
// refetch - the Global Chat behaviour, scoped to the club.
// Since Step 195 a new message arrives the same way
// (clubChat:message, membership- and block-filtered per
// viewer server-side) and is appended node-level, deduped
// by public id against history and the author's own
// post-response refetch. Anyone who missed an announce
// still catches up on the next history fetch. The room
// itself is reference-counted across the surfaces sharing
// this socket (Step 199, clubRoomMembership.js): closing
// this view (or the chat drawer's club tab) leaves the
// room only when it was the last surface holding it, so
// the still-open surface keeps receiving live announces.
// Own messages carry no
// buttons (case-insensitive username, read at render time
// via getCurrentUsername - the Step 184 rule; unknown
// identity keeps them and the server refuses
// CANNOT_BLOCK_SELF / CANNOT_REPORT_OWN). System lines
// carry no buttons either - server speech, as in Global.
//
// ---- NO MONEY ON THIS SCREEN ----
// No wallet, no USDT, no stake is ever rendered: the view
// renders only named fields from the club answers, never a
// dump of a payload. The test pins that with adversarial
// payloads.

const STYLE_ID = "pool3d-clubs-style";

/** The tabs in their order: id and word. */
const TABS = Object.freeze([
    ["home", "Club"], ["chat", "Chat"], ["members", "Members"],
    ["leaderboard", "Ranking"], ["find", "Find"]
]);

/** A phone on its side; see pageKit.js. */
const SIDEWAYS = "(orientation: landscape) and (max-height: 560px)";

/** How long a short message stays. */
const STATUS_MS = 4200;

const CSS = `
/* ---------------------------------------------- title: crest, name, members, menu */
#app .px.np-clubs .ptitle { height: 50px; min-height: 50px; padding-top: 0; gap: 11px; }
#app .np-clubs [hidden] { display: none !important; }
#app .np-clubs .nc-crest { display: block; flex: none; width: 44px; height: 44px; }
#app .np-clubs .nc-crest > svg { display: block; width: 100%; height: 100%; }
#app .np-clubs .nc-words { flex: 1 1 auto; min-width: 0; }
#app .px.np-clubs .nc-words > h1 { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: italic 800 25.5px/1.15 var(--np-d) !important; letter-spacing: 0; text-transform: uppercase; }
#app .np-clubs .nc-sub { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 500 13px/1.3 var(--np-t); color: var(--np-muted); }
#app .np-clubs .nc-sub:empty { display: none; }
#app .np-clubs .nc-menu { margin-left: auto; }
#app .px.np-clubs.P .pst { padding-top: 8px; }
#app .px.np-clubs.P .tb { overflow-x: auto; scrollbar-width: none; }
#app .px.np-clubs.P .tb button { flex: 1 0 auto; padding: 0 clamp(6px, 2.2vw, 12px); }

/* ---------------------------------------------- the page */
#app .px.np-clubs .pbd { display: flex; flex-direction: column; gap: 9px; padding-top: 10px; }
#app .px.np-clubs.P .pbd { padding-bottom: 14px; }
#app .np-clubs .np-card { padding: 12px 14px; }
#app .np-clubs .nc-home { display: flex; flex: 1 0 auto; flex-direction: column; gap: 9px; min-height: 0; }
#app .np-clubs .nc-note { margin: 0; font: 500 13px/1.45 var(--np-t); color: var(--np-muted); text-wrap: pretty; }
#app .np-clubs .nc-wait { margin: 0; padding: 28px 8px; text-align: center; font: 500 14px/1.45 var(--np-t); color: var(--np-muted); }
#app .np-clubs .emp { display: grid; justify-items: center; align-content: center; gap: 10px; flex: 1 1 auto; padding: 30px 16px; text-align: center; }
#app .np-clubs .emp > .h { font: italic 800 23px/1.1 var(--np-d); text-transform: uppercase; }
#app .np-clubs .emp > p { max-width: 34ch; margin: 0 0 4px; font: 500 14px/1.45 var(--np-t); color: var(--np-muted); text-wrap: balance; }
#app .np-clubs .emp > .np-cta { width: auto; min-width: 200px; }

/* ---------------------------------------------- the week: the club above, yours, the club below */
#app .np-clubs .nc-clash { display: flex; flex: none; flex-direction: column; gap: 8px; }
#app .np-clubs .nc-time { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; font: 600 13px/1.3 var(--np-t); color: var(--np-muted); white-space: nowrap; }
#app .np-clubs .nc-say { margin: 0; font: 500 13px/1.35 var(--np-t); color: #D5DCCD; }
#app .np-clubs .nc-say b { font-weight: 700; color: var(--np-lime); }
#app .np-clubs .nc-race { display: flex; align-items: center; gap: 9px; height: 42px; box-sizing: border-box; margin: 0 -9px; padding: 0 9px; border-radius: 10px; }
#app .np-clubs .nc-race.is-ours { background: #25341A; }
#app .np-clubs .nc-race > .nc-at { flex: none; min-width: 14px; font: italic 800 16.3px/1.1 var(--np-d); color: var(--np-muted); font-variant-numeric: tabular-nums; }
#app .np-clubs .nc-race.is-ours > .nc-at { color: var(--np-lime); }
#app .np-clubs .nc-race > .nc-crest { width: 26px; height: 26px; }
#app .np-clubs .nc-race > .np-fill > span:first-child { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 600 14px/1.3 var(--np-t); }
#app .np-clubs .nc-race.is-ours > .np-fill > span:first-child { font-weight: 700; }
#app .np-clubs .nc-race .np-track { height: 4px; margin-top: 4px; }
#app .np-clubs .nc-race .np-track > i { background: #6D7F63; }
#app .np-clubs .nc-race.is-ours .np-track > i { background: var(--np-lime); }
#app .np-clubs .nc-race > .nc-points { flex: none; font: italic 800 17.3px/1.1 var(--np-d); font-variant-numeric: tabular-nums; }
#app .np-clubs .nc-clash > .np-cta { min-height: 44px; font-size: 17.3px !important; border-radius: 11px; }
#app .np-clubs .nc-hint { text-align: center; font: 500 12px/1.3 var(--np-t); color: var(--np-muted); }
#app .np-clubs .nc-calls { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 44px; box-sizing: border-box; padding: 0 10px; border: 1px solid #5A4C16; border-radius: 11px; background: #1A1608; color: var(--np-gold); cursor: pointer; text-align: left; font: 600 14px/1.3 var(--np-t); }
#app .np-clubs .nc-calls > .np-i:last-child { margin-left: auto; }

/* ---------------------------------------------- chat */
#app .np-clubs .nc-chat { display: flex; flex: 1 1 auto; flex-direction: column; gap: 10px; min-height: 190px; }
#app .np-clubs .nc-last {
    display: flex; flex: 1 1 0; flex-direction: column; justify-content: flex-end; gap: 10px; min-height: 0; margin: -3px -3px 0; padding: 3px 3px 0; overflow: hidden;
    -webkit-mask-image: linear-gradient(180deg, transparent, #000 12px); mask-image: linear-gradient(180deg, transparent, #000 12px);
}
#app .np-clubs .nc-last > * { flex: none; }
#app .np-clubs .nc-msg { display: flex; align-items: flex-start; gap: 10px; min-width: 0; }
#app .np-clubs .nc-msg > .np-face { width: 30px; height: 30px; font-size: 13px; }
#app .np-clubs .nc-msg > .np-fill { display: block; }
#app .np-clubs .nc-by { display: flex; align-items: baseline; gap: 7px; min-width: 0; font: 700 12px/1.35 var(--np-t); color: var(--np-muted); }
#app .np-clubs .nc-msg.me .nc-by > span:first-child { color: var(--np-lime); }
#app .np-clubs .p3d-clubs__uid { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
#app .np-clubs .nc-said { display: block; font: 500 14px/1.35 var(--np-t); color: var(--np-text); overflow-wrap: anywhere; }
#app .np-clubs .nc-system { align-self: center; max-width: 100%; text-align: center; font: 500 13px/1.4 var(--np-t); color: var(--np-muted); text-wrap: balance; }
#app .np-clubs .nc-write { display: flex; flex: none; gap: 8px; }
#app .np-clubs .nc-in {
    flex: 1 1 auto; min-width: 0; width: 100%; height: 44px; box-sizing: border-box; margin: 0; padding: 0 13px; border: 1px solid #3A4A36; border-radius: 12px; background: #0A0F0A;
    color: var(--np-text); font: 500 16px/1.2 var(--np-t); appearance: none;
}
#app .np-clubs .nc-in::placeholder { color: var(--np-muted); opacity: 1; font-size: 14px; }
#app .np-clubs select.nc-in { padding-right: 36px; background: #0A0F0A url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23B4BDAD' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") right 10px center / 20px no-repeat; }
#app .np-clubs .nc-send { flex: none; width: 46px; height: 44px; display: grid; place-items: center; padding: 0; border: 0; border-radius: 12px; background: var(--np-lime); color: var(--np-ink); cursor: pointer; }
/* the Chat tab: the list scrolls, the field stays above the bottom bar on every screen */
#app .px.np-clubs .pbd.p3d-clubs__body--chat { overflow: hidden; }
#app .np-clubs .nc-room { display: flex; flex: 1 1 auto; flex-direction: column; gap: 10px; min-height: 0; }
#app .np-clubs .nc-room > .nc-all { display: flex; flex: 1 1 0; flex-direction: column; gap: 14px; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 2px 2px 6px; scrollbar-width: thin; scrollbar-color: #33432F transparent; }
#app .np-clubs .nc-all > :first-child { margin-top: auto; }
#app .np-clubs .nc-all .nc-msg > .np-face { width: 36px; height: 36px; }
#app .np-clubs .nc-all .nc-said { font-size: 15px; }
#app .np-clubs .nc-dots { flex: none; width: 44px; height: 44px; margin: -6px -8px -8px 0; display: grid; place-items: center; padding: 0; border: 0; background: none; color: var(--np-muted); cursor: pointer; }
#app .np-clubs .nc-more { display: none; gap: 8px; margin-top: 8px; }
#app .np-clubs .is-open > .np-fill > .nc-more, #app .np-clubs .is-open > .nc-more { display: flex; flex-wrap: wrap; }

/* ---------------------------------------------- members */
#app .np-clubs .nc-short { display: flex; flex: none; align-items: center; gap: 11px; width: 100%; min-height: 62px; padding: 11px 14px; color: var(--np-text); text-align: left; cursor: pointer; }
#app .np-clubs .nc-short > span:first-child { flex: none; }
#app .np-clubs .nc-short .nc-sub { font-size: 12.3px; }
#app .np-clubs .nc-title { display: block; font: italic 800 19.4px/1.15 var(--np-d); text-transform: uppercase; }
#app .np-clubs .nc-faces { display: flex; flex: 1 1 auto; justify-content: flex-end; gap: 9px; min-width: 0; }
#app .np-clubs .nc-short > .np-i { color: var(--np-muted); }
#app .np-clubs .nc-who { position: relative; flex: none; }
#app .np-clubs .nc-who > .np-face { width: 36px; height: 36px; }
#app .np-clubs .nc-who.is-off > .np-face { opacity: .62; }
#app .np-clubs .nc-who.is-on > .np-face { box-shadow: 0 0 0 2px var(--np-lime); }
#app .np-clubs .nc-who.is-on::after { content: ""; position: absolute; right: -1px; bottom: -1px; width: 12px; height: 12px; box-sizing: border-box; border: 2.5px solid #0E140E; border-radius: 50%; background: var(--np-lime); }
#app .np-clubs .nc-who.is-playing::after { background: var(--np-gold); }
#app .np-clubs .nc-who.is-playing > .np-face { box-shadow: 0 0 0 2px var(--np-gold); }
#app .np-clubs .nc-long { display: none; }
#app .np-clubs .nc-person { display: flex; align-items: center; gap: 11px; min-height: 56px; }
#app .np-clubs .nc-person > .np-fill > span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#app .np-clubs .nc-person > .np-fill > span:first-child { font: 600 14.8px/1.3 var(--np-t); }
#app .np-clubs .nc-person > .np-fill > span:last-child { font: 500 12.3px/1.3 var(--np-t); color: var(--np-muted); }
#app .np-clubs .nc-person .is-on { color: var(--np-lime); }
#app .np-clubs .nc-person > .nc-points { flex: none; font: italic 800 16.3px/1.1 var(--np-d); color: var(--np-lime); font-variant-numeric: tabular-nums; }
#app .np-clubs .nc-do { flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-width: 44px; height: 44px; margin: 0 -5px 0 -6px; padding: 0; border: 0; border-radius: 11px; background: none; color: var(--np-muted); cursor: pointer; font: 600 13px/1.2 var(--np-t); }
#app .np-clubs .nc-do.is-main { color: var(--np-lime); }
#app .np-clubs .nc-do > span:last-child:not(.np-i) { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
#app .np-clubs .nc-people { padding: 0 14px; }
#app .np-clubs .nc-people > .nc-member + .nc-member { border-top: 1px solid var(--np-hair); }
#app .np-clubs .nc-member > .nc-more { margin: 0; padding: 0 0 12px; }
#app .np-clubs .nc-more .np-quiet { padding: 0 13px; font-size: 13px; }
#app .np-clubs .nc-more .is-stop { border-color: #5A2F2A; color: #FF9B8C; }
#app .np-clubs .nc-foot { display: flex; flex: none; gap: 9px; }
#app .np-clubs .nc-foot > * { flex: 1 1 0; }
#app .np-clubs .nc-foot .is-stop { color: #FF9B8C; }

/* ---------------------------------------------- ranking and find */
#app .np-clubs .nc-two { display: grid; gap: 9px; align-items: start; }
#app .np-clubs .nc-list { display: flex; flex-direction: column; }
#app .np-clubs .nc-club { display: flex; align-items: center; gap: 11px; min-height: 56px; margin: 0 -9px; padding: 0 9px; border-radius: 10px; }
#app .np-clubs .nc-club.is-ours { background: #25341A; }
#app .np-clubs .nc-club > .nc-at { flex: none; min-width: 20px; text-align: right; font: italic 800 17.3px/1.1 var(--np-d); color: var(--np-muted); font-variant-numeric: tabular-nums; }
#app .np-clubs .nc-club.is-ours > .nc-at { color: var(--np-lime); }
#app .np-clubs .nc-club > .nc-crest { width: 34px; height: 34px; }
#app .np-clubs .nc-club > .np-fill > span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#app .np-clubs .nc-club > .np-fill > span:first-child { font: 600 14.8px/1.3 var(--np-t); }
#app .np-clubs .nc-club > .np-fill > span:last-child { font: 500 12.3px/1.3 var(--np-t); color: var(--np-muted); }
#app .np-clubs .nc-club > .nc-points { flex: none; font: italic 800 18.4px/1.1 var(--np-d); font-variant-numeric: tabular-nums; }
#app .np-clubs .nc-club > .nc-full { flex: none; font: 600 13px/1.3 var(--np-t); color: var(--np-muted); }
#app .np-clubs .nc-join { flex: none; min-height: 44px; padding: 0 18px; border: 0; border-radius: 11px; background: var(--np-lime); color: var(--np-ink); cursor: pointer; font: italic 800 16.3px/1.1 var(--np-d); }
#app .np-clubs .nc-join[disabled] { opacity: .5; }
#app .np-clubs .nc-search { position: relative; display: block; }
#app .np-clubs .nc-search > .np-i { position: absolute; left: 13px; top: 12px; color: var(--np-muted); pointer-events: none; }
#app .np-clubs .nc-search > .nc-in { padding-left: 42px; }
#app .np-clubs .nc-side { display: flex; flex-direction: column; gap: 9px; }

/* ---------------------------------------------- sheets and the short message */
#app .np-clubs .p3d-clubs__pop--hide { display: none; }
#app .np-clubs .nc-field { display: grid; gap: 6px; font: 600 13px/1.3 var(--np-t); color: var(--np-muted); }
#app .np-clubs .nc-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
#app .np-clubs .nc-call { display: grid; gap: 9px; padding: 12px 14px; border: 1px solid var(--np-line); border-radius: 12px; background: #0E140E; }
#app .np-clubs .nc-call > span { font: 500 14px/1.4 var(--np-t); }
#app .np-clubs .nc-call > span:first-child { font-weight: 600; font-size: 13px; color: var(--np-gold); }
#app .np-clubs .nc-call > span:nth-child(2) { margin: -5px 0; font-weight: 600; font-size: 15px; }
#app .np-clubs .nc-call > span:nth-child(3) { font-size: 13px; color: var(--np-muted); }
#app .np-clubs .np-sheet__foot > .np-cta { padding: 0 8px; white-space: nowrap; font-size: 17.3px !important; }
#app .np-clubs .nc-call .np-row { flex-wrap: wrap; }
#app .np-clubs .nc-role { display: grid; grid-template-columns: 92px minmax(0, 1fr); gap: 10px; font: 500 14px/1.45 var(--np-t); color: #D5DBCF; }
#app .np-clubs .nc-role > span:first-child { font-weight: 600; color: var(--np-text); }
#app .np-clubs .np-sheet .np-cta.is-stop { background: #3A1512; color: #FFB3A6; box-shadow: inset 0 0 0 1px #7A3A34; }
#app .np-clubs .p3d-clubs__status {
    position: fixed; left: 50%; bottom: calc(var(--p3d-pagenav-clear, 90px) + 14px + env(safe-area-inset-bottom, 0px)); z-index: 240; max-width: min(440px, calc(100vw - 28px)); box-sizing: border-box; padding: 11px 16px;
    border: 1px solid #4C6B22; border-radius: 12px; background: #16210F; box-shadow: 0 12px 30px rgba(0, 0, 0, .6); color: var(--np-text); text-align: center; font: 600 14px/1.35 var(--np-t);
    opacity: 0; visibility: hidden; transform: translate(-50%, 8px); transition: opacity .18s, transform .18s, visibility 0s .18s; pointer-events: none;
}
#app .np-clubs .p3d-clubs__status.is-on { opacity: 1; visibility: visible; transform: translate(-50%, 0); transition-delay: 0s; }
#app .np-clubs .p3d-clubs__status--bad { border-color: #7A3A34; background: #2A1210; }

/* ---------------------------------------------- one bar: phone on its side, tablet, computer */
#app .px.np-clubs:not(.P) .nc-crest--page { order: 2; width: 34px; height: 34px; margin-left: 0; }
#app .px.np-clubs:not(.P) .nc-words { order: 2; flex: 0 1 auto; }
#app .px.np-clubs:not(.P) .nc-words > h1 { font-size: 25px !important; }
#app .px.np-clubs:not(.P) .nc-words > .nc-sub { display: none; }
#app .px.np-clubs:not(.P) .nc-menu { order: 3; margin: 0; }
#app .px.np-clubs:not(.P) .nc-wall { order: 2; flex: none; width: 1px; height: 26px; background: var(--np-line); }
#app .px.np-clubs.P .nc-wall { display: none; }
/* the name is as long as its players made it: it takes all the room that is left */
#app .px.np-clubs:not(.P) .ptop > .f1 { display: none; }
#app .px.np-clubs:not(.P) .pt .wm { margin-left: auto; }
#app .px.np-clubs:not(.P) .pbd { gap: 12px; }
#app .np-clubs:not(.P) .nc-home { display: grid; flex: 1 1 0; grid-template-columns: minmax(0, 1fr) minmax(0, 1.12fr) 214px; gap: 11px; }
#app .np-clubs:not(.P) .nc-home > .np-card { min-height: 0; box-sizing: border-box; }
#app .np-clubs:not(.P) .nc-short { display: none; }
#app .np-clubs:not(.P) .nc-long { display: flex; flex-direction: column; gap: 6px; overflow: hidden; }
#app .np-clubs:not(.P) .nc-long .nc-rows { flex: 1 1 0; min-height: 0; margin: 0 -14px; padding: 0 14px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; -webkit-mask-image: linear-gradient(180deg, #000 calc(100% - 12px), transparent); mask-image: linear-gradient(180deg, #000 calc(100% - 12px), transparent); }
#app .np-clubs:not(.P) .nc-long .nc-person { min-height: 42px; gap: 10px; }
#app .np-clubs:not(.P) .nc-long .nc-who > .np-face { width: 30px; height: 30px; }
#app .np-clubs:not(.P) .nc-long .nc-person > .np-fill > span:first-child { font-size: 14px; }
#app .np-clubs .nc-count { margin-left: auto; font: 600 13px/1.3 var(--np-t); color: var(--np-lime); white-space: nowrap; }
#app .np-clubs:not(.P) .nc-two { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
#app .np-clubs:not(.P) .nc-two--find { grid-template-columns: 280px minmax(0, 1fr); }
#app .np-clubs:not(.P) .nc-people { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: 28px; }
#app .np-clubs:not(.P) .nc-people > .nc-member:nth-child(2) { border-top: 0; }
#app .np-clubs:not(.P) .nc-foot > * { flex: 0 0 auto; }

@media ${SIDEWAYS} {
    #app .px.np-clubs:not(.P) .pt { gap: 9px; }
    #app .px.np-clubs:not(.P) .nc-crest--page { width: 30px; height: 30px; }
    #app .px.np-clubs:not(.P) .nc-words > h1 { font-size: 21.5px !important; }
    #app .px.np-clubs:not(.P) .nc-menu { width: 30px; margin: 0 -6px 0 -8px; border: 0; color: var(--np-muted); }
    #app .px.np-clubs:not(.P) .ptitle .tb button { padding: 0 9px; }
    #app .px.np-clubs:not(.P) .pbd { gap: 8px; padding-bottom: 7px; }
    #app .px.np-clubs:not(.P) .pbd.p3d-clubs__body--home { overflow: hidden; }
    #app .np-clubs:not(.P) .np-card { padding: 11px 14px; }
    #app .np-clubs:not(.P) .nc-people { padding: 0 14px; }
    #app .np-clubs:not(.P) .nc-clash { gap: 7px; }
    #app .np-clubs:not(.P) .nc-clash > .nc-rows { flex: 1 1 auto; min-height: 0; margin: 0 -9px; padding: 0 9px; overflow: hidden; display: flex; flex-direction: column; justify-content: center; }
    #app .np-clubs:not(.P) .nc-race { flex: none; height: 38px; }
    #app .np-clubs:not(.P) .nc-clash > .nc-hint { display: none; }
    #app .np-clubs:not(.P) .nc-clash.has-calls > .nc-say { display: none; }
    #app .np-clubs:not(.P) .nc-calls { min-height: 36px; font-size: 13px; }
    #app .np-clubs:not(.P) .nc-chat { min-height: 0; gap: 8px; }
    #app .np-clubs:not(.P) .nc-person, #app .np-clubs:not(.P) .nc-club { min-height: 48px; }
    #app .np-clubs:not(.P) .nc-two--find { grid-template-columns: 250px minmax(0, 1fr); }
}
/* low phones on their side: two clubs of the race instead of three, one line instead of two */
@media ${SIDEWAYS} and (max-height: 384px) {
    #app .np-clubs:not(.P) .nc-clash .nc-race.is-far { display: none; }
    #app .np-clubs:not(.P) .nc-say { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
}
@media ${SIDEWAYS} and (max-height: 359px) {
    #app .np-clubs:not(.P) .nc-race { height: 30px; }
    #app .np-clubs:not(.P) .nc-race .np-track { display: none; }
}
/* narrow phones on their side: two columns, the members stay in their own tab */
@media ${SIDEWAYS} and (max-width: 779px) {
    #app .np-clubs:not(.P) .nc-home { grid-template-columns: minmax(0, 1fr) minmax(0, 1.12fr); }
    #app .np-clubs:not(.P) .nc-long { display: none; }
    #app .px.np-clubs:not(.P) .nc-wall, #app .px.np-clubs:not(.P) .pbrand { display: none; }
    #app .px.np-clubs:not(.P) .ptitle .tb button { padding: 0 6px; }
}
/* and there the crest alone says which club it is */
@media ${SIDEWAYS} and (max-width: 719px) {
    #app .px.np-clubs:not(.P) .nc-words { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    #app .px.np-clubs:not(.P) .ptitle .tb button { padding: 0 9px; }
}

/* tablet and computer: bigger type in the cards, and words beside the signs */
@media (min-height: 561px) and (min-width: 1000px) {
    #app .np-clubs:not(.P) .np-card { padding: 16px 18px; }
    #app .np-clubs:not(.P) .nc-people { padding: 2px 18px; }
    #app .np-clubs:not(.P) .nc-home { grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr) 320px; gap: 14px; max-height: 640px; }
    #app .np-clubs:not(.P) .nc-clash { gap: 12px; align-self: start; }
    #app .np-clubs:not(.P) .nc-race { height: 50px; }
    #app .np-clubs:not(.P) .nc-race > .nc-crest { width: 32px; height: 32px; }
    #app .np-clubs:not(.P) .nc-long .nc-rows { margin: 0 -18px; padding: 0 18px; }
    #app .np-clubs:not(.P) .nc-long .nc-person { min-height: 50px; }
    #app .np-clubs:not(.P) .nc-room { width: 100%; max-width: 860px; margin: 0 auto; }
    #app .np-clubs:not(.P) .nc-people .nc-do { padding: 0 12px; margin: 0; }
    #app .np-clubs:not(.P) .nc-people .nc-do > span:last-child:not(.np-i) { position: static; width: auto; height: auto; clip-path: none; }
    #app .np-clubs:not(.P) .nc-two--find { grid-template-columns: 340px minmax(0, 1fr); }
}
/* an upright tablet: the race and the members side by side, the chat under them */
@media (min-height: 561px) and (min-width: 601px) and (max-width: 999px) {
    #app .px.np-clubs:not(.P) .pbrand, #app .px.np-clubs:not(.P) .nc-wall { display: none; }
    #app .np-clubs:not(.P) .nc-home { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: auto minmax(260px, 1fr); }
    #app .np-clubs:not(.P) .nc-home > .nc-chat { grid-column: 1 / 3; grid-row: 2; }
    #app .np-clubs:not(.P) .nc-long { max-height: 330px; }
    #app .px.np-clubs:not(.P) .ptitle .tb button { padding: 0 9px; }
}
@media (prefers-reduced-motion: reduce) {
    #app .np-clubs .p3d-clubs__status { transition: none; }
}
`;

function ensureStyle(doc) {
    ensurePageKit(doc);
    if (!doc || !doc.head || doc.getElementById(STYLE_ID)) {
        return;
    }
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

/** The server's club-challenge refusal codes, in plain words. */
export const CLUB_MESSAGES = Object.freeze({
    INVALID_NAME: "Give the club a name first.",
    ALREADY_IN_CLUB: "You are already in a club — leave it first.",
    CLUB_FULL: "That club is full.",
    CLUB_NOT_FOUND: "That club could not be found.",
    NOT_A_MEMBER: "You are not a member of that club.",
    OWNER_CANNOT_LEAVE: "The owner cannot leave — hand the club over first.",
    SAME_CLUB: "A club cannot challenge itself.",
    INVALID_FORMAT: "Pick a challenge format first.",
    CHALLENGE_ALREADY_OPEN: "There is already an open challenge between these clubs.",
    CHALLENGE_NOT_FOUND: "That challenge could not be found.",
    CHALLENGE_NOT_OPEN: "That challenge is no longer open.",
    CHALLENGE_NOT_ACCEPTED: "That challenge has not been accepted yet.",
    INVALID_WINNER: "Pick one of the two clubs as the winner.",
    EMPTY_MESSAGE: "Type a message first.",
    MESSAGE_TOO_LONG: "Keep it to 200 characters.",
    LINKS_NOT_ALLOWED: "Links aren't allowed in club chat.",
    WALLET_ADDRESS_NOT_ALLOWED: "Wallet addresses aren't allowed in chat.",
    PAYMENT_OFFER_NOT_ALLOWED: "Payment offers aren't allowed in chat.",
    PROFANITY: "That message isn't allowed.",
    DUPLICATE: "You already sent that.",
    RATE_LIMITED: "Slow down — wait a few seconds.",
    MUTED: "You're muted for a while. Wait before sending again.",
    NEW_ACCOUNT: "Play a few matches first.",
    INVALID_MESSAGE: "That message isn't allowed.",
    CANNOT_BLOCK_SELF: "You can't block yourself.",
    PLAYER_NOT_FOUND: "Couldn't find that player.",
    // Report refusals (Step 187) - Global Chat's words,
    // verbatim, so both chats answer a report the same way.
    MESSAGE_NOT_FOUND: "That message is gone.",
    CANNOT_REPORT_OWN: "You can't report your own message.",
    CANNOT_REPORT: "That message can't be reported.",
    ALREADY_REPORTED: "You already reported that message.",
    INVALID_REASON: "Keep the report reason to 200 characters."
});

const say = (reason) =>
    CLUB_MESSAGES[reason] || "Couldn't reach the server. Try again.";

/** "open" -> "Open — waiting for the other club". Pure. */
export function challengeStatusLabel(status) {
    switch (status) {
        case "open":
            return "Open — waiting for the other club";
        case "accepted":
            return "Accepted — play it, then record the result";
        case "played":
            return "Played";
        default:
            return typeof status === "string" && status
                ? status
                : "Unknown";
    }
}

/**
 * One line for a club challenge. Pure.
 *
 * @param {object} challenge - { fromClubId, toClubId, format, status, winnerClubId }
 * @param {Function} nameOf - (clubId) => the club's name
 */
export function challengeText(challenge, nameOf) {
    const from = nameOf(challenge.fromClubId);
    const to = nameOf(challenge.toClubId);
    const winner = challenge.winnerClubId
        ? ` · winner ${nameOf(challenge.winnerClubId)}`
        : "";
    return `${from} vs ${to} · ${challenge.format || "duel"} · ` +
        `${challengeStatusLabel(challenge.status)}${winner}`;
}

/** Club challenge formats the server accepts. */
export const CLUB_CHALLENGE_FORMATS = Object.freeze(["duel", "bracket"]);

/** "Ends in 2d 10h" from the server weekEnd date (UTC
 *  midnight boundary). Past/invalid -> honest fallback. */
export function clashCountdown(weekEnd, nowMs = Date.now()) {
    const end = Date.parse(
        typeof weekEnd === "string" && weekEnd.length === 10
            ? `${weekEnd}T00:00:00Z` : weekEnd);
    if (!Number.isFinite(end)) return "";
    const ms = end - nowMs;
    if (ms <= 0) return "Ends soon";
    const hours = Math.floor(ms / 3_600_000);
    const days = Math.floor(hours / 24);
    if (days >= 1) return `Ends in ${days}d ${hours % 24}h`;
    if (hours >= 1) {
        return `Ends in ${hours}h ` +
            `${Math.floor((ms % 3_600_000) / 60_000)}m`;
    }
    return `Ends in ${Math.max(1, Math.ceil(ms / 60_000))}m`;
}

export default class ClubsView {

    /**
     * @param {object} options
     * @param {object} options.ws5Client - the /api/clubs calls
     * @param {object} [options.chatClient] - ChatClient, for
     *        blocking a club-chat author by username (Step
     *        186; the one game-wide block list) and
     *        reporting a club-chat message (Step 187)
     * @param {Function} [options.getCurrentUsername] - () =>
     *        the signed-in player's username, or null when
     *        unknown. A getter read at render time, like
     *        GlobalChatView (Step 184): own club messages
     *        then carry no Block button.
     * @param {Function} [options.getSocket] - () => the live
     *        socket, or null when there is none. Rides the
     *        club room for the live message + auto-hide
     *        announces (Steps 191, 195); without it, both
     *        land on the next history fetch, as before.
     * @param {Function} [options.onChallengeMember] -
     *        (member) => void. Opens the private-challenge
     *        compose naming this member; sends nothing by
     *        itself (the FriendsView onChallenge contract).
     *        Without it, no CHALLENGE button is rendered.
     * @param {Function} [options.onWatchMember] -
     *        (member) => void. Asks the server to watch this
     *        member's match; the server decides at the tap
     *        (the FriendsView onWatch contract). Without
     *        it, no WATCH button is rendered.
     * @param {Function} [options.onBack]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            ws5Client = null,
            chatClient = null,
            getCurrentUsername = null,
            getSocket = null,
            onChallengeMember = null,
            onWatchMember = null,
            onMessageMember = null,
            onWallet = null,
            onNotifications = null,
            onBack = null,
            myUserId = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.ws5Client = ws5Client;
        this.chatClient = chatClient;
        this.getCurrentUsername = getCurrentUsername;
        this.getSocket = getSocket;
        // Live message + hide announces (Steps 191, 195):
        // the socket the handlers are bound to, the
        // handlers themselves (so close can remove exactly
        // them), and the club room this client asked to
        // join. One binding per socket, one room at a
        // time - refresh re-syncs both.
        this._boundSocket = null;
        this._hideHandler = null;
        this._messageHandler = null;
        this._joinedClubId = null;
        // message id -> rendered row, so a live-hidden
        // message is removed without re-rendering (and
        // re-scrolling / wiping the compose box) - the
        // GlobalChatView _nodes pattern.
        this._chatNodes = new Map();
        this._chatListEl = null;
        this.myUserId = myUserId;
        // Wave 24-B hub: chat first when in a club, Find
        // Clubs first when not. Set on refresh.
        this.tab = "find";
        this.league = null;
        this.giftRequests = [];
        this.searchResults = null;
        this.searchQuery = "";
        this.onChallengeMember = onChallengeMember;
        this.onWatchMember = onWatchMember;
        this.onMessageMember = onMessageMember;
        this.onWallet = onWallet;
        this.onNotifications = onNotifications;
        this.onBack = onBack;
        this.doc = doc;

        this.myClub = null;
        this.leaderboard = [];
        this.chatMessages = [];
        /** Open challenges from the server list, plus any
         *  accepted in this session (see the header). */
        this.challenges = [];
        this.state = "idle";
        this.error = null;
        this._pending = null;
        this._acting = new Set();

        this.element = null;
        this.targetSelect = null;
        this._emptyChat = null;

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

    // ------------------------------------------------------------
    // The page
    // ------------------------------------------------------------

    _build() {

        ensureStyle(this.doc);

        const el = (t, c, x) => this._el(t, c, x);

        this._page = protoPage(this.doc, {
            title: "CLUBS",
            tabs: TABS.map(([, label]) => label),
            activeTab: TABS.findIndex(([id]) => id === this.tab),
            singlePanel: true,
            onTab: (i) => this.setTab(TABS[i][0]),
            onBack: () => {
                // Leaving the screen drops the live listeners
                // and the club room (Steps 191, 195);
                // refresh() on re-entry binds and joins again.
                this.close();
                if (typeof this.onBack === "function") {
                    this.onBack();
                }
            },
            onWallet: this.onWallet,
            onNotifications: this.onNotifications
        });
        this.element = this._page.root;
        this.element.className += " p3d-clubs";
        usePageKit(this.doc, this.element, "clubs");

        this.backButton = this._page.backButton;
        this.topBar = this._page;
        this.tabButtons = {};
        TABS.forEach(([id], i) => {
            this.tabButtons[id] = this._page.tabEls[i];
        });

        // Crest, name and menu: whose page this is stays in
        // sight on every tab.
        const row = this._page.titleRow;
        this.titleEl = [...(row.children || [])]
            .find((n) => String(n.tagName).toUpperCase() === "H1");
        this.crestEl = el("span", "nc-crest nc-crest--page");
        this.subEl = el("span", "nc-sub");
        const words = el("div", "nc-words");
        row.insertBefore?.(words, this.titleEl);
        words.append(this.titleEl, this.subEl);
        row.insertBefore?.(this.crestEl, words);
        const wall = el("span", "nc-wall");
        wall.setAttribute?.("aria-hidden", "true");
        row.insertBefore?.(wall, this.crestEl);
        this.menuButton = el("button", "np-square nc-menu");
        this.menuButton.type = "button";
        this.menuButton.setAttribute?.("aria-label",
            "Club menu: invite, leave club");
        this.menuButton.appendChild(
            pageIcon(this.doc, "ellipsis", 20));
        this.menuButton.addEventListener("click",
            () => this.openMenu());
        row.appendChild(this.menuButton);

        this.bodyEl = this._page.body;
        wireTabPanel(this.bodyEl, this.tabButtons[this.tab],
            this._page.tabPanelId(0));
        this.statusEl = el("div", "p3d-clubs__status");
        this.statusEl.setAttribute?.("role", "status");
        this.statusEl.setAttribute?.("aria-live", "polite");

        // Join: the club's own row once more, then one tap.
        this.applyPop = this._popup("Join club");
        this.applyBody = this.applyPop.body;
        this.applyJoinButton = this._cta("JOIN CLUB", () => {
            const id = this._applyClubId;
            this._hidePopup(this.applyPop);
            if (id) this._joinClub(id);
        });
        this.applyPop.foot.append(
            this._quiet("Cancel",
                () => this._hidePopup(this.applyPop)),
            this.applyJoinButton);

        // Create: the real API takes a name only, so
        // tag/crest/level fields with no backing are not drawn.
        this.createPop = this._popup("Create club");
        this.createNote = el("p", "nc-note",
            "One club per player. You become its Leader.");
        this.createInput = this._input("Club name", "New club name", 50);
        const nameLabel = el("label", "nc-field");
        nameLabel.append(el("span", null, "Club name"),
            this.createInput);
        this.createPop.body.append(this.createNote, nameLabel);
        this.createButton = this._cta("CREATE CLUB", () => {
            // Step435C cycle9: validate BEFORE closing -
            // an empty name used to hide the popup and
            // leave the refusal behind it; already in a
            // club the create can only be refused
            // (ALREADY_IN_CLUB), so it stays open with
            // the leave-first note instead of firing.
            if (this.myClub) {
                this.createNote.textContent =
                    "One club per player - leave " +
                    `${this.myClub.name || "your club"} ` +
                    "first, then start your own.";
                return;
            }
            if (!(this.createInput.value || "").trim()) {
                this.createNote.textContent =
                    "Give the club a name first.";
                this.createInput.focus?.();
                return;
            }
            this._hidePopup(this.createPop);
            this._createClub();
        });
        this.createPop.foot.append(
            this._quiet("Cancel",
                () => this._hidePopup(this.createPop)),
            this.createButton);

        // Club against club: who challenged us, and the form.
        this.challengePop = this._popup("Club challenges");
        this.challengePop.foot.append(
            this._quiet("Close",
                () => this._hidePopup(this.challengePop)),
            this._cta("THROW CHALLENGE", () => {
                this._hidePopup(this.challengePop);
                this._throwChallenge();
            }));

        this.element.append(this.statusEl, this.applyPop.wrap,
            this.createPop.wrap, this.challengePop.wrap);
        this._paintTabs();
        this._render();

    }

    /** Opens a tab; the page comes in from the side it lies on. */
    setTab(id) {

        const place = (one) => TABS.findIndex(([t]) => t === one);
        const from = place(this.tab);
        const to = place(id);

        if (to < 0) {
            return;
        }

        this.tab = id;
        this._tabChosen = true;
        this._render();

        if (this.bodyEl && from !== to) {
            swapIn(this.bodyEl, to > from ? "forward" : "back");
        }

    }

    _paintTabs() {

        const at = TABS.findIndex(([id]) => id === this.tab);

        this._page?.setTab(at);
        labelTabPanel(this.bodyEl, this.tabButtons?.[this.tab]);

        const club = this.myClub;

        if (this.titleEl) {
            this.titleEl.textContent = club
                ? String(club.name || "My club").toUpperCase()
                : "CLUBS";
            this.titleEl.setAttribute?.("title", club ? club.name || "" : "");
        }
        if (this.subEl) {
            this.subEl.textContent = club ? this._memberLine() : "";
        }
        if (this.crestEl) {
            this.crestEl.hidden = !club;
            if (club) {
                paintClubEmblem(this.crestEl, club.id || club.name);
            }
        }
        if (this.menuButton) {
            this.menuButton.hidden = !club;
        }

    }

    /** "14 of 50 members": the server's own count. */
    _memberLine(club = this.myClub) {

        const count = Number.isInteger(club.memberCount)
            ? club.memberCount
            : (Array.isArray(club.members) ? club.members.length : "?");

        return `${count} of ${club.capacity ?? 50} members`;

    }

    // ------------------------------------------------------------
    // Small parts
    // ------------------------------------------------------------

    _cta(text, onTap) {
        const button = this._el("button", "np-cta", text);
        button.type = "button";
        button.addEventListener("click", onTap);
        return button;
    }

    _quiet(text, onTap, className = "") {
        const button = this._el("button",
            `np-quiet${className ? ` ${className}` : ""}`, text);
        button.type = "button";
        button.addEventListener("click", onTap);
        return button;
    }

    _input(placeholder, label, maxLength) {
        const input = this._el("input", "nc-in");
        input.type = "text";
        input.placeholder = placeholder;
        input.setAttribute?.("aria-label", label);
        input.setAttribute?.("maxlength", String(maxLength));
        return input;
    }

    _crest(seed) {
        const crest = this._el("span", "nc-crest p3d-clubs__crest");
        paintClubEmblem(crest, seed);
        return crest;
    }

    _face(avatar, name) {
        const letter = (name || "P").slice(0, 1).toUpperCase();
        const face = this._el("span", "np-face", letter);
        face.setAttribute?.("aria-hidden", "true");
        paintAvatar(face, avatar, letter);
        return face;
    }

    /** A card's heading with something on its right. */
    _head(text, side = null) {
        const head = this._el("div", "np-row");
        head.appendChild(this._el("h2", "np-head", text));
        if (side) head.appendChild(side);
        return head;
    }

    _timeLeft() {
        const left = this.league && this.league.weekEnd
            ? clashCountdown(this.league.weekEnd)
                .replace(/^Ends in (.+)$/, "$1 left")
            : "";
        if (!left) return null;
        const time = this._el("span", "nc-time");
        time.append(pageIcon(this.doc, "clock", 14),
            this._el("span", null, left));
        return time;
    }

    _empty(head, line, button = null, kind = "club") {
        const box = this._el("div", "emp");
        const art = emptyArtEl(this.doc, kind, 64);
        if (art) box.appendChild(art);
        box.append(this._el("div", "h", head),
            this._el("p", null, line));
        if (button) box.appendChild(button);
        return box;
    }

    // ------------------------------------------------------------
    // Sheets
    // ------------------------------------------------------------

    _popup(title) {
        const el = (t, c, x) => this._el(t, c, x);
        const wrap = el("div",
            "np-scrim p3d-clubs__pop p3d-clubs__pop--hide");
        const dlg = el("section", "np-sheet");
        dlg.setAttribute?.("role", "dialog");
        dlg.setAttribute?.("aria-modal", "true");
        dlg.setAttribute?.("aria-label", title);
        const head = el("header", "np-sheet__top");
        const titleEl = el("h2", null, title);
        const close = el("button", "np-square");
        close.type = "button";
        close.setAttribute?.("aria-label", "Close");
        close.appendChild(pageIcon(this.doc, "x", 20));
        close.addEventListener("click", () =>
            this._hidePopup(pop));
        head.append(titleEl, close);
        const body = el("div", "np-sheet__in");
        const foot = el("div", "np-sheet__foot");
        dlg.append(head, body, foot);
        wrap.appendChild(dlg);
        wrap.addEventListener("click", (event) => {
            if (event && event.target === wrap) {
                this._hidePopup(pop);
            }
        });
        const pop = { wrap, titleEl, body, foot, close };
        return pop;
    }
    // Step444C cycle15: apply/create claim aria-modal but
    // had no initial focus, Tab escaped to the obscured
    // page/dock and Escape did nothing (probe P+L).
    _popupFocusables(pop) {
        if (!pop?.wrap?.querySelectorAll) return [];
        return [...pop.wrap.querySelectorAll(
            "button,input,select,textarea,a[href]," +
            "[tabindex]")].filter((n) => !n.disabled &&
            n.getAttribute?.("tabindex") !== "-1" &&
            (!n.getClientRects || n.getClientRects().length));
    }

    _showPopup(pop) {
        pop.wrap.className = "np-scrim p3d-clubs__pop";
        this._openPop = pop;
        // Step452C: remember the opener - Escape/Cancel
        // blurred to BODY (probe P+L), losing the place.
        const opener = this.doc?.activeElement;
        pop._opener = opener && opener !== this.doc.body &&
            !pop.wrap.contains?.(opener) ? opener : null;
        if (!this._popKeysBound &&
                typeof this.doc?.addEventListener ===
                    "function") {
            this._popKeysBound = true;
            this.doc.addEventListener("keydown", (event) => {
                const open = this._openPop;
                if (!open) return;
                if (event?.key === "Escape" ||
                        event?.key === "Esc") {
                    event.preventDefault?.();
                    event.stopPropagation?.();
                    this._hidePopup(open);
                } else if (event?.key === "Tab") {
                    const items =
                        this._popupFocusables(open);
                    if (!items.length) return;
                    const at = items.indexOf(
                        this.doc.activeElement);
                    let target = null;
                    if (at === -1) {
                        target = event.shiftKey
                            ? items[items.length - 1]
                            : items[0];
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
        }
        const items = this._popupFocusables(pop);
        (items.find((n) => n.tagName === "INPUT") ||
            items[0])?.focus?.();
    }

    _hidePopup(pop) {
        pop.wrap.className =
            "np-scrim p3d-clubs__pop p3d-clubs__pop--hide";
        if (this._openPop === pop) this._openPop = null;
        const active = this.doc?.activeElement;
        if (active && pop.wrap.contains?.(active)) {
            const opener = pop._opener;
            pop._opener = null;
            if (opener && opener.isConnected !== false &&
                    typeof opener.focus === "function") {
                try { opener.focus({ preventScroll: true }); }
                catch { opener.focus(); }
            } else {
                active.blur?.();
            }
        }
    }
    _openApply(entry) {
        const el = (t, c, x) => this._el(t, c, x);
        const points = Number.isFinite(entry.weeklyPoints)
            ? entry.weeklyPoints : 0;
        this._applyClubId = entry.clubId || entry.id;
        this.applyBody.replaceChildren();
        const card = el("div", "nc-club");
        const words = el("span", "np-fill");
        words.append(
            el("span", null, entry.name || "Club"),
            el("span", null,
                `${entry.members ?? "?"} of ` +
                `${entry.capacity ?? 50} members \u00b7 ` +
                `${points} points this week`));
        card.append(this._crest(entry.clubId || entry.id || entry.name),
            words);
        this.applyBody.append(card,
            el("p", "nc-note",
                this.myClub
                    ? `You're in ${this.myClub.name}. ` +
                      "Joining another club leaves this one."
                    : "Joining is instant. One club per player."));
        this.applyJoinButton.disabled = false;
        this._showPopup(this.applyPop);
    }

    _openCreate() {
        this.createNote.textContent = this.myClub
            ? "One club per player - leave " +
                `${this.myClub.name || "your club"} first, ` +
                "then start your own."
            : "One club per player. You become its Leader.";
        // Step435C cycle9: already in a club, CREATE CLUB is
        // honestly disabled (leave first), not a bright button
        // the server refuses.
        this.createButton.disabled = Boolean(this.myClub);
        this._showPopup(this.createPop);
    }

    /** What belongs to the club as a whole, behind one button. */
    openMenu() {

        if (!this.myClub) {
            return null;
        }

        const list = this._el("div", "np-acts");
        let sheet = null;
        const act = (icon, text, onTap, stop = false) => {
            const button = this._el("button",
                `np-act${stop ? " np-act--stop" : ""}`);
            button.type = "button";
            button.append(pageIcon(this.doc, icon, 20),
                this._el("span", null, text));
            button.addEventListener("click", () => {
                sheet?.close();
                onTap();
            });
            list.appendChild(button);
        };

        act("user-plus", "Invite a friend", () => this._invite());
        act("users", "What each role can do", () => this._openRoles());
        act("search", "Find another club", () => this.setTab("find"));
        act("log-out", "Leave club", () => this._askLeave(), true);

        sheet = openPageSheet(this.doc, this.element, {
            title: this.myClub.name || "My club", body: [list]
        });

        return sheet;

    }

    _openRoles() {

        const rows = [
            ["Leader", "Gives every role and removes members"],
            ["Co-leader", "Gives the roles below their own and removes members"],
            ["Officer", "Removes members below their own role"],
            ["Member", "Chats, scores points and challenges other clubs"]
        ].map(([role, can]) => {
            const row = this._el("div", "nc-role");
            row.append(this._el("span", null, role),
                this._el("span", null, can));
            return row;
        });

        return openPageSheet(this.doc, this.element, {
            title: "What each role can do", body: rows
        });

    }

    /** Leaving has no way back but joining again: ask once. */
    _askLeave() {

        if (!this.myClub) {
            return null;
        }

        const name = this.myClub.name || "your club";
        const leave = this._cta("LEAVE CLUB", () => {
            sheet.close();
            this._leaveClub();
        });
        leave.className += " is-stop";
        const sheet = openPageSheet(this.doc, this.element, {
            title: `Leave ${name}?`,
            body: [this._el("p", null,
                "You lose your role and its chat. You can join again " +
                "while there is a free place.")],
            foot: [this._quiet("Stay", () => sheet.close()), leave]
        });

        return sheet;

    }

    /**
     * There is no invitation on the server: this hands the
     * player a few words to send to a friend, by the phone's
     * own share sheet or by copying them.
     */
    async _invite() {

        const name = this.myClub ? this.myClub.name : "";
        const view = this.doc.defaultView || {};
        const where = view.location ? view.location.origin : "";
        const text = `Join my club ${name} on 8BallX. ` +
            `Open Clubs, tap Find and search for "${name}".`;
        const nav = view.navigator || {};

        try {
            if (typeof nav.share === "function") {
                await nav.share({ text, url: where });
                return;
            }
            await nav.clipboard.writeText(`${text} ${where}`.trim());
            this._status("Invitation copied. Paste it to your friend.",
                "good");
        } catch (error) {
            if (!error || error.name !== "AbortError") {
                this._status("Couldn't copy the invitation.", "bad");
            }
        }

    }
    // Step452C: _render() rebuilds bodyEl on every tab /
    // search / refresh - the focused search input dropped
    // to BODY while typing (probe P+L) and a club-chat
    // draft vanished on refresh. Capture the focused
    // control (input draft + selection, or button label)
    // and restore its rebuilt equivalent.
    _captureRenderFocus() {
        if (this.chatInput &&
                typeof this.chatInput.value === "string" &&
                this.chatInput.value) {
            this._chatDraft = this.chatInput.value;
        }
        const a = this.doc?.activeElement;
        if (!a || a === this.doc.body || !this.bodyEl ||
                !this.bodyEl.contains?.(a)) {
            return this._pendingRenderFocus || null;
        }
        const tag = String(a.tagName || "").toUpperCase();
        if (tag === "INPUT" || tag === "TEXTAREA" ||
                tag === "SELECT") {
            return { kind: "input",
                label: a.getAttribute?.("aria-label") ||
                    a.placeholder || "",
                value: a.value || "",
                start: a.selectionStart ?? null };
        }
        return { kind: "button",
            label: a.getAttribute?.("aria-label") ||
                (a.textContent || "").trim() };
    }

    _restoreRenderFocus(cap) {
        if (!cap || !this.bodyEl?.querySelectorAll) return;
        const active = this.doc?.activeElement;
        if (active && active !== this.doc.body &&
                this.bodyEl.contains?.(active)) {
            this._pendingRenderFocus = null;
            return;
        }
        let target = null;
        if (cap.kind === "input") {
            target = [...this.bodyEl.querySelectorAll(
                "input,textarea,select")].find((n) =>
                (n.getAttribute?.("aria-label") ||
                    n.placeholder || "") === cap.label) || null;
            if (target && cap.value &&
                    !target.value) {
                target.value = cap.value;
            }
        } else if (cap.label) {
            target = [...this.bodyEl.querySelectorAll(
                "button")].find((n) => !n.disabled &&
                (n.getAttribute?.("aria-label") ||
                    (n.textContent || "").trim()) ===
                    cap.label) || null;
        }
        if (target && typeof target.focus === "function") {
            this._pendingRenderFocus = null;
            try { target.focus({ preventScroll: true }); }
            catch { target.focus(); }
            if (cap.kind === "input" &&
                    Number.isInteger(cap.start) &&
                    typeof target.setSelectionRange ===
                        "function") {
                try {
                    target.setSelectionRange(
                        cap.start, cap.start);
                } catch { /* noop */ }
            }
        } else {
            this._pendingRenderFocus = cap;
        }
    }

    /** Step355B topbar balance: server figure text only. */
    setBalances(balances = {}) {
        this.topBar?.setBalances(balances);
    }

    mount(parent) {
        if (parent && this.element) {
            parent.appendChild(this.element);
        }
        return this.element;
    }

    /**
     * Live message + auto-hide announces (Steps 191, 195).
     * Binds the clubChat:message and
     * clubChat:messageHidden handlers once per socket and
     * holds exactly my club's room (Step 199 refcount,
     * shared with the chat drawer's club tab on this
     * socket): acquire on entry / club change, release the
     * old room first, release outright when no longer in a
     * club - the socket leaves a room only when its last
     * holder releases. The join is only a
     * request - the server membership-gates it on the
     * verified handshake, so naming a club here grants
     * nothing. No socket (or a throwing getter) simply
     * keeps the pre-live behaviour: the next history fetch
     * delivers new lines and excludes hidden ones.
     */
    _syncClubRoom() {
        let socket = null;
        try {
            socket = typeof this.getSocket === "function"
                ? this.getSocket()
                : null;
        } catch {
            socket = null;
        }
        if (!socket || typeof socket.on !== "function" ||
            typeof socket.emit !== "function") {
            return;
        }
        if (socket !== this._boundSocket) {
            // A new socket (reconnect): drop the old
            // binding so handlers never stack, then bind
            // fresh and re-join below.
            this._unbindSocket();
            this._boundSocket = socket;
            this._hideHandler = (payload = {}) => {
                this._onMessageHidden(payload);
            };
            socket.on("clubChat:messageHidden",
                this._hideHandler);
            this._messageHandler = (payload = {}) => {
                this._onClubMessage(payload);
            };
            socket.on("clubChat:message",
                this._messageHandler);
        }
        const clubId = this.myClub && this.myClub.id
            ? this.myClub.id
            : null;
        // Step 199: move this view's hold to my club's
        // room through the shared refcount. A same-club
        // sync only re-emits the idempotent join (Step 193
        // reconnect recovery) and changes no count; a club
        // change releases the old room before acquiring the
        // new one, and that release leaves the socket's
        // room only if no other surface still holds it.
        this._joinedClubId = holdClubRoom(socket,
            this._joinedClubId, clubId);
    }

    /**
     * Remove the live handlers and release this view's
     * hold on the room (Step 199: the socket leaves only
     * when the last holding surface releases).
     */
    _unbindSocket() {
        const socket = this._boundSocket;
        if (socket && this._hideHandler &&
            typeof socket.off === "function") {
            socket.off("clubChat:messageHidden",
                this._hideHandler);
        }
        if (socket && this._messageHandler &&
            typeof socket.off === "function") {
            socket.off("clubChat:message",
                this._messageHandler);
        }
        if (socket && this._joinedClubId) {
            releaseClubRoom(socket, this._joinedClubId);
        }
        this._boundSocket = null;
        this._hideHandler = null;
        this._messageHandler = null;
        this._joinedClubId = null;
    }

    /**
     * Leave the screen: drop the live listeners and this
     * view's hold on the club room so nothing leaks or
     * duplicates across visits (the socket itself leaves
     * only if no other surface still holds the room -
     * Step 199). refresh() on re-entry binds and joins
     * again.
     */
    close() {
        this._unbindSocket();
    }

    /**
     * A club message was auto-hidden (Step 191): remove it
     * live, no refetch. Only my club's events count - the
     * payload is {clubId, id} and nothing else is read.
     */
    _onMessageHidden(payload = {}) {
        const { clubId, id } = payload || {};
        if (!id || !this.myClub || clubId !== this.myClub.id) {
            return;
        }
        this._removeChatMessage(id);
    }

    /**
     * A new club message arrived live (Step 195): append it
     * node-level, no refetch, no re-render - the scroll
     * position (unless already at the bottom, the Global
     * Chat rule) and anything typed in the compose box
     * survive. Only my club's events count, and only the
     * public history fields are read - anything else in
     * the payload is dropped, never rendered or stored.
     * Deduped by public id: the author's own line also
     * lands via the post-response refetch, and a line a
     * history fetch already delivered must not double,
     * whichever arrives second.
     */
    _onClubMessage(payload = {}) {
        const { clubId, message } = payload || {};
        if (!this.myClub || clubId !== this.myClub.id ||
            !message || typeof message !== "object" ||
            typeof message.id !== "string" ||
            message.id === "" ||
            typeof message.body !== "string") {
            return;
        }
        if (this.chatMessages.some(
                (m) => m.id === message.id)) {
            return;
        }
        const clean = {
            id: message.id,
            username: typeof message.username === "string"
                ? message.username : null,
            body: message.body,
            kind: typeof message.kind === "string" &&
                    message.kind !== ""
                ? message.kind : "message",
            createdAt: message.createdAt ?? null,
            featuredBadge:
                typeof message.featuredBadge === "string"
                    ? message.featuredBadge : null,
            // Step455D: author UID rides the live shape too.
            publicUid: displayUid(message.publicUid)
        };
        const wasEmpty = this.chatMessages.length === 0;
        this.chatMessages.push(clean);
        // History shows the last 50; the live list keeps
        // the same bound, evicting the oldest row.
        while (this.chatMessages.length > 50) {
            const evicted = this.chatMessages.shift();
            const stale = this._chatNodes.get(evicted.id);
            if (stale) {
                this._chatNodes.delete(evicted.id);
                if (stale.parentNode &&
                    typeof stale.parentNode.removeChild ===
                        "function") {
                    stale.parentNode.removeChild(stale);
                } else if (typeof stale.remove === "function") {
                    stale.remove();
                }
            }
        }
        if (!this._chatListEl || !this.doc) {
            return;
        }
        const nearBottom = shouldAutoScroll({
            scrollTop: this._chatListEl.scrollTop,
            clientHeight: this._chatListEl.clientHeight,
            scrollHeight: this._chatListEl.scrollHeight
        });
        if (wasEmpty && this._emptyChat) {
            // Drop the "No messages yet" placeholder.
            this._chatListEl.removeChild(this._emptyChat);
            this._emptyChat = null;
        }
        const row = this._chatRow(clean);
        this._chatNodes.set(clean.id, row);
        this._chatListEl.appendChild(row);
        if (nearBottom) {
            this._chatListEl.scrollTop =
                this._chatListEl.scrollHeight;
        }
    }

    /**
     * Drop one chat line by public id: out of the list and
     * out of the rendered rows, without re-rendering - the
     * scroll position and anything typed in the compose
     * box survive. Returns whether anything was removed.
     */
    _removeChatMessage(messageId) {
        const before = this.chatMessages.length;
        this.chatMessages = this.chatMessages.filter(
            (m) => m.id !== messageId);
        const node = this._chatNodes.get(messageId);
        if (node) {
            this._chatNodes.delete(messageId);
            if (node.parentNode &&
                typeof node.parentNode.removeChild ===
                    "function") {
                node.parentNode.removeChild(node);
            } else if (typeof node.remove === "function") {
                node.remove();
            }
        }
        const removed = this.chatMessages.length !== before;
        if (removed && this.chatMessages.length === 0 &&
            this._chatListEl && this._chatListEl.parentNode) {
            this._chatListEl.appendChild(this._noMessages());
        }
        return removed;
    }

    _status(text, tone = "") {
        if (!this.statusEl) {
            return;
        }
        const words = "p3d-clubs__status" +
            (tone ? ` p3d-clubs__status--${tone}` : "");
        this.statusEl.textContent = text || "";
        this.statusEl.className = words + (text ? " is-on" : "");
        clearTimeout(this._statusTimer);
        if (text) {
            // It lies over the page, so it goes by itself.
            this._statusTimer = setTimeout(() => {
                this.statusEl.className = words;
            }, STATUS_MS);
            this._statusTimer?.unref?.();
        }
    }

    _nameOf(clubId) {
        if (this.myClub && this.myClub.id === clubId) {
            return this.myClub.name;
        }
        const found = this.leaderboard.find(
            (c) => c.clubId === clubId || c.id === clubId);
        if (found) {
            return found.name;
        }
        return typeof clubId === "string" ? clubId.slice(0, 8) : "A club";
    }

    /**
     * Refetches my club, the leaderboard and (when in a club)
     * its chat. Never throws.
     */
    refresh() {
        if (this._pending) {
            return this._pending;
        }
        if (!this.ws5Client ||
            typeof this.ws5Client.getMyClub !== "function" ||
            typeof this.ws5Client.getClubLeaderboard !== "function") {
            this.state = "error";
            this.error = "NO_CLIENT";
            this._render();
            return Promise.resolve({ ok: false, reason: "NO_CLIENT" });
        }
        // Step453C: re-entry with clubs already shown
        // keeps nodes/scroll/focus/draft during the fresh
        // read (no "Loading clubs" flash, scroll 180->0).
        const stale = this.state === "idle" &&
            (this.myClub || (this.leaderboard &&
                this.leaderboard.length));
        if (!stale) {
            this.state = "loading";
            this._render();
        }
        this._pending = (async () => {
            let mine = null;
            let board = null;
            try {
                mine = await this.ws5Client.getMyClub();
            } catch {
                mine = null;
            }
            try {
                board = await this.ws5Client.getClubLeaderboard();
            } catch {
                board = null;
            }
            if (!mine || !mine.ok) {
                if (stale) {
                    this._status(
                        "Couldn't refresh clubs. " +
                        "Showing the last list.", "bad");
                    return { ok: false,
                        reason: (mine && mine.reason) ||
                            "REQUEST_FAILED" };
                }
                this.state = "error";
                this.error = (mine && mine.reason) || "REQUEST_FAILED";
                this._status(
                    `Could not load clubs: ${this.error}`, "bad");
                this._render();
                return { ok: false, reason: this.error };
            }
            this.myClub = mine.club || null;
            this.leaderboard = board && board.ok
                ? (board.leaderboard || [])
                : [];
            this.state = "idle";
            this.error = null;
            if (!this._tabChosen) {
                this.tab = this.myClub ? "home" : "find";
            }
            await this._refreshChat();
            await this._refreshChallenges();
            await this._refreshHub();
            // Live announces (Steps 191, 195): bind the
            // handlers and sit in my club's room. Entry is
            // refresh(), so re-opening after close() lands
            // here and re-joins; a club change leaves the
            // old room first.
            this._syncClubRoom();
            this._render();
            return { ok: true };
        })().finally(() => {
            this._pending = null;
        });
        return this._pending;
    }

    async _refreshChat() {
        this.chatMessages = [];
        if (!this.myClub ||
            typeof this.ws5Client.getClubChat !== "function") {
            return;
        }
        let result = null;
        try {
            result = await this.ws5Client.getClubChat(this.myClub.id);
        } catch {
            result = null;
        }
        if (result && result.ok) {
            this.chatMessages = Array.isArray(result.messages)
                ? result.messages.slice(-50)
                : [];
        }
    }

    /**
     * Loads the open club challenges for my club from the
     * server list. Never throws: a missing client method
     * (older fake) or a failed call keeps what this session
     * already knows instead of blanking the section.
     */
    async _refreshChallenges() {
        if (!this.myClub ||
            typeof this.ws5Client.getClubChallenges !== "function") {
            if (!this.myClub) {
                this.challenges = [];
            }
            return;
        }
        let result = null;
        try {
            result = await this.ws5Client.getClubChallenges();
        } catch {
            result = null;
        }
        if (!result || !result.ok ||
            !Array.isArray(result.challenges)) {
            return;
        }
        const listed = result.challenges.filter(
            (c) => c && c.id && c.status === "open");
        const listedIds = new Set(listed.map((c) => c.id));
        // Accepted here but no longer open on the server:
        // keep it so the result can still be recorded.
        const kept = this.challenges.filter((c) =>
            c.status === "accepted" && !listedIds.has(c.id));
        this.challenges = [...listed, ...kept];
    }

    async _refreshHub() {
        this.league = null;
        this.giftRequests = [];
        if (typeof this.ws5Client.getClubLeague === "function") {
            const league = await this._call(
                () => this.ws5Client.getClubLeague());
            if (league && league.ok) this.league = league;
        }
        if (this.myClub &&
            typeof this.ws5Client.getClubGiftRequests === "function") {
            const gifts = await this._call(() =>
                this.ws5Client.getClubGiftRequests(this.myClub.id));
            if (gifts && gifts.ok &&
                Array.isArray(gifts.requests)) {
                this.giftRequests = gifts.requests;
            }
        }
    }

    _myRole() {
        if (!this.myClub || !Array.isArray(this.myClub.members)) {
            return null;
        }
        const me = this.myClub.members.find(
            (m) => m.userId === this.myUserId);
        return me ? me.role : null;
    }

    async _setRole(userId, role) {
        const result = await this._call(() =>
            this.ws5Client.setClubMemberRole(
                this.myClub.id, userId, role));
        this._status(result && result.ok
            ? "Role updated." : `Could not change role: ${
                (result && result.reason) || "FORBIDDEN_ROLE"}`,
            result && result.ok ? "good" : "bad");
        await this.refresh();
    }

    async _kick(userId) {
        const result = await this._call(() =>
            this.ws5Client.kickClubMember(this.myClub.id, userId));
        this._status(result && result.ok
            ? "Member removed." : `Could not remove: ${
                (result && result.reason) || "FORBIDDEN_ROLE"}`,
            result && result.ok ? "good" : "bad");
        await this.refresh();
    }

    async _requestGift() {
        const result = await this._call(() =>
            this.ws5Client.requestClubGift(this.myClub.id));
        this._status(result && result.ok
            ? "Gift request posted to your club."
            : "Gift request refused - one open ask, every 4 hours.",
            result && result.ok ? "good" : "bad");
        await this.refresh();
    }

    async _donateGift(requestId) {
        const result = await this._call(() =>
            this.ws5Client.donateClubGift(requestId));
        this._status(result && result.ok
            ? `Donated ${result.coins} Coins.`
            : `Could not donate: ${
                (result && result.reason) || "INSUFFICIENT_COINS"}`,
            result && result.ok ? "good" : "bad");
        await this.refresh();
    }

    async _claimLeague() {
        const result = await this._call(() =>
            this.ws5Client.claimClubLeaguePrize());
        this._status(result && result.ok
            ? `Claimed ${result.coins} Coins - your club ` +
              `finished #${result.place} last week.`
            : "No league prize to claim for last week.",
            result && result.ok ? "good" : "bad");
        await this.refresh();
    }

    async _search() {
        const q = this.searchInput
            ? (this.searchInput.value || "") : "";
        this.searchQuery = q;
        const result = await this._call(() =>
            this.ws5Client.searchClubs(q));
        this.searchResults = result && result.ok &&
            Array.isArray(result.clubs) ? result.clubs : [];
        this._render();
    }

    async _createClub() {
        const name = (this.createInput.value || "").trim();
        if (name.length === 0) {
            this._status(say("INVALID_NAME"), "bad");
            return;
        }
        const result = await this._call(
            () => this.ws5Client.createClub(name));
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return;
        }
        this._status(`Club ${result.club.name} created — welcome in.`, "good");
        await this.refresh();
    }

    async _joinClub(clubId) {
        if (this._acting.has(`join:${clubId}`)) {
            return;
        }
        this._acting.add(`join:${clubId}`);
        const result = await this._call(
            () => this.ws5Client.joinClub(clubId));
        this._acting.delete(`join:${clubId}`);
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return;
        }
        this._status(`Joined ${result.club.name}.`, "good");
        await this.refresh();
    }

    async _leaveClub() {
        if (!this.myClub || this._acting.has("leave")) {
            return;
        }
        this._acting.add("leave");
        const result = await this._call(
            () => this.ws5Client.leaveClub(this.myClub.id));
        this._acting.delete("leave");
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return;
        }
        this._status("You left the club.", "good");
        await this.refresh();
    }

    async _sendChat() {
        if (!this.myClub) {
            return;
        }
        const value = this.chatInput.value || "";
        if (value.trim().length === 0) {
            this._status(say("EMPTY_MESSAGE"), "bad");
            return;
        }
        const result = await this._call(
            () => this.ws5Client.postClubChat(this.myClub.id, value));
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return;
        }
        this.chatInput.value = "";
        this._chatDraft = "";
        await this._refreshChat();
        this._render();
    }

    /** The signed-in username right now, or null when the
     *  getter is unwired, throws, or identity is unknown -
     *  the GlobalChatView rule (Step 184), read at render
     *  time so a login after boot counts. */
    _currentUsername() {
        if (typeof this.getCurrentUsername !== "function") {
            return null;
        }
        try {
            const name = this.getCurrentUsername();
            return typeof name === "string" && name.trim() !== ""
                ? name.trim()
                : null;
        } catch {
            return null;
        }
    }

    /** Block a club-chat author, by the username the chat
     *  shows (Step 186). One block list for the whole game:
     *  the server filters club history by it per viewer, so
     *  on success the author's lines are dropped here at
     *  once too (a refetch would do the same). The server
     *  is the authority - blocking yourself is refused
     *  (CANNOT_BLOCK_SELF) and that refusal is shown. */
    async _blockAuthor(username) {
        const key = `block:${String(username).toLowerCase()}`;
        if (this._acting.has(key)) {
            return { ok: false, reason: "ALREADY_ACTING" };
        }
        if (!this.chatClient ||
            typeof this.chatClient.blockUser !== "function") {
            this._status("Couldn't reach the server. Try again.", "bad");
            return { ok: false, reason: "NETWORK" };
        }
        this._acting.add(key);
        const result = await this._call(
            () => this.chatClient.blockUser(username));
        this._acting.delete(key);
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return result || { ok: false, reason: "NETWORK" };
        }
        const name = result.username || username;
        const lower = String(name).trim().toLowerCase();
        this.chatMessages = this.chatMessages.filter((m) =>
            !(typeof m.username === "string" &&
                m.username.trim().toLowerCase() === lower));
        this._render();
        this._status(
            `Blocked ${name}. Their messages are hidden from you.`,
            "good");
        return result;
    }

    /** Report a club-chat message (Step 187), by the public
     *  id the history carried. The server decides: your own
     *  message and system lines are refused, a repeat is
     *  refused, and the third distinct report hides the
     *  message for everyone. A hidden message is removed
     *  here at once, not on the next refresh - the Global
     *  Chat behaviour, and its exact status words. */
    async _reportMessage(messageId) {
        const key = `report:${String(messageId)}`;
        if (this._acting.has(key)) {
            return { ok: false, reason: "ALREADY_ACTING" };
        }
        if (!this.myClub || !this.myClub.id ||
            !this.chatClient ||
            typeof this.chatClient.reportClubMessage !== "function") {
            this._status("Couldn't reach the server. Try again.", "bad");
            return { ok: false, reason: "NETWORK" };
        }
        this._acting.add(key);
        const result = await this._call(
            () => this.chatClient.reportClubMessage(
                this.myClub.id, messageId));
        this._acting.delete(key);
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return result || { ok: false, reason: "NETWORK" };
        }
        if (result.hidden) {
            // Node-level removal, no re-render (Step 191):
            // scroll and compose text survive, exactly as
            // when another member's report hides it live.
            this._removeChatMessage(messageId);
            this._status("Reported — that message is now hidden.",
                "good");
        } else {
            this._status(
                `Reported (${result.reportCount || 1} of 3).`, "good");
        }
        return result;
    }

    async _throwChallenge() {
        if (!this.myClub) {
            return;
        }
        const toClubId = this.targetSelect.value;
        const format = this.formatSelect.value;
        if (!toClubId) {
            this._status(say("CLUB_NOT_FOUND"), "bad");
            return;
        }
        const result = await this._call(
            () => this.ws5Client.throwClubChallenge(
                this.myClub.id, toClubId, format));
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return;
        }
        this.challenges.push(result.challenge);
        this._status(
            `Challenge thrown at ${this._nameOf(toClubId)} — ` +
            `it now shows in their club challenges.`, "good");
        await this.refresh();
    }

    async _acceptChallenge(challengeId) {
        const id = (challengeId || "").trim();
        if (id.length === 0) {
            this._status(say("CHALLENGE_NOT_FOUND"), "bad");
            return;
        }
        const result = await this._call(
            () => this.ws5Client.acceptClubChallenge(id));
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return;
        }
        this._rememberChallenge(result.challenge);
        this._status("Challenge accepted — play it, then record the result.", "good");
        this._render();
    }

    async _recordResult(challenge, winnerClubId) {
        if (this._acting.has(`result:${challenge.id}`)) {
            return;
        }
        this._acting.add(`result:${challenge.id}`);
        const result = await this._call(
            () => this.ws5Client.recordClubChallengeResult(
                challenge.id, winnerClubId));
        this._acting.delete(`result:${challenge.id}`);
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return;
        }
        this._rememberChallenge(result.challenge);
        this._status(
            `${this._nameOf(winnerClubId)} won the club challenge.`, "good");
        await this.refresh();
    }

    _rememberChallenge(challenge) {
        if (!challenge || !challenge.id) {
            return;
        }
        const at = this.challenges.findIndex((c) => c.id === challenge.id);
        if (at >= 0) {
            this.challenges[at] = challenge;
        } else {
            this.challenges.push(challenge);
        }
    }

    /** One guarded client call: a throwing client becomes a failed result. */
    async _call(fn) {
        if (!this.ws5Client || typeof fn !== "function") {
            return { ok: false, reason: "NO_CLIENT" };
        }
        try {
            return await fn();
        } catch {
            return { ok: false, reason: "REQUEST_FAILED" };
        }
    }

    _render() {
        if (!this.bodyEl) {
            return;
        }
        const cap = this._captureRenderFocus();
        // Step453C: rebuilding bodyEl clamped the page
        // scroll to 0 (probe 180->0 P+L); keep the place.
        const scrollTop = this.bodyEl.scrollTop || 0;
        const restoreScroll = () => {
            if (scrollTop > 0 &&
                    this.bodyEl.scrollTop !== scrollTop) {
                this.bodyEl.scrollTop = scrollTop;
            }
        };
        this._paintTabs();
        this.bodyEl.className =
            `pbd p3d-clubs__body p3d-clubs__body--${this.tab}`;
        this.bodyEl.replaceChildren();

        if (this.state === "loading") {
            this.bodyEl.appendChild(this._el("p", "nc-wait",
                "Loading clubs\u2026"));
            this._pendingRenderFocus = cap;
            restoreScroll();
            return;
        }

        if (this.state === "error" || !this.ws5Client) {
            this.retryButton = this._cta("TRY AGAIN", () => {
                this._retryFocus = true;
                this.refresh();
            });
            this.retryButton.className += " p3d-clubs__retry";
            this.bodyEl.appendChild(this._empty("Clubs unavailable",
                "Clubs could not be loaded. Check your connection " +
                "and try again.", this.retryButton));
            if (this._retryFocus) {
                this._retryFocus = false;
                this.retryButton.focus?.();
            }
            this._restoreRenderFocus(cap);
            restoreScroll();
            return;
        }

        if (this.tab === "home") this._renderHomeTab();
        else if (this.tab === "chat") this._renderChatTab();
        else if (this.tab === "members") this._renderMembersTab();
        else if (this.tab === "leaderboard") {
            this._renderLeaderboardTab();
        } else this._renderFindTab();
        if (this.myClub) this._renderChallenges();
        this._restoreRenderFocus(cap);
        restoreScroll();
    }

    _noClub(line) {
        return this._empty("No club yet", line,
            this._cta("FIND CLUBS", () => this.setTab("find")));
    }

    // ------------------------------------------------------------
    // Club: the race, the talk, the people
    // ------------------------------------------------------------

    _renderHomeTab() {

        if (!this.myClub) {
            this.bodyEl.appendChild(this._noClub(
                "Find a club to join, or start your own."));
            return;
        }

        const home = this._el("div", "nc-home");

        home.append(this._clashCard(), this._chatCard(),
            ...this._memberCards());
        this.bodyEl.appendChild(home);

    }

    /** This week's order: the league's own places, else the board's points. */
    _race() {

        const entries = this.league && Array.isArray(this.league.entries)
            && this.league.entries.length
            ? this.league.entries
            : [...(this.leaderboard || [])]
                .sort((a, b) =>
                    (b.weeklyPoints || 0) - (a.weeklyPoints || 0))
                .map((entry, i) => ({ ...entry, place: i + 1,
                    points: entry.weeklyPoints || 0 }));

        return entries.map((entry) => ({
            id: entry.clubId || entry.id,
            name: entry.name || "Club",
            place: entry.place,
            points: Number(entry.points) || 0,
            wins: entry.wins,
            members: entry.members,
            ours: Boolean(this.myClub) &&
                (entry.clubId || entry.id) === this.myClub.id
        }));

    }

    /** "You are 4th, 14 points behind Midnight Rackers". */
    _raceLine(race, at) {

        const line = this._el("p", "nc-say");
        const say = (...parts) => {
            for (const piece of parts) line.appendChild(piece);
            return line;
        };
        const text = (words) => this._el("span", null, words);
        const strong = (n) => this._el("b", null,
            `${n.toLocaleString("en-US")} point${n === 1 ? "" : "s"}`);

        if (at < 0) {
            return say(text("Your club has no points yet this week."));
        }

        const own = race[at];

        if (at === 0) {
            const next = race[1];
            return next && own.points > next.points
                ? say(text("You lead, "), strong(own.points - next.points),
                    text(` ahead of ${next.name}`))
                : say(text(next ? `You lead, level with ${next.name}`
                    : "You lead this week"));
        }

        const above = race[at - 1];
        const gap = above.points - own.points;

        return gap > 0
            ? say(text(`You are ${ordinal(own.place)}, `), strong(gap),
                text(` behind ${above.name}`))
            : say(text(`You are ${ordinal(own.place)}, level with ${above.name}`));

    }

    _clashCard() {

        const el = (t, c, x) => this._el(t, c, x);
        const race = this._race();
        const at = race.findIndex((club) => club.ours);
        const from = Math.max(0, Math.min((at < 0 ? 1 : at) - 1,
            race.length - 3));
        const top = Math.max(1, ...race.map((club) => club.points));
        const calls = this._incoming();
        const open = this.challenges.filter(
            (c) => c.status === "accepted").length;
        const card = el("section", "np-card nc-clash" +
            (calls.length || open ? " has-calls" : ""));
        const rows = el("div", "nc-rows");

        card.append(this._head("CLUB CLASH", this._timeLeft()),
            this._raceLine(race, at));

        race.slice(from, from + 3).forEach((club, i) => {
            // the lowest phones show two: ours and the one before it
            const first = Math.max(from, at - 1);
            const far = from + i < first || from + i > first + 1;
            const row = el("div",
                "nc-race" + (club.ours ? " is-ours" : "") +
                (far ? " is-far" : ""));
            const words = el("span", "np-fill");
            words.append(el("span", null, club.name),
                track(this.doc, club.points / top));
            row.append(el("span", "nc-at", String(club.place)),
                this._crest(club.id || club.name), words,
                el("span", "nc-points",
                    club.points.toLocaleString("en-US")));
            rows.appendChild(row);
        });

        if (!race.length) {
            rows.appendChild(el("p", "nc-note",
                "No club race standings yet."));
        }

        card.appendChild(rows);

        // A member must not miss a challenge behind a tab.
        if (calls.length || open) {
            const row = el("button", "nc-calls");
            row.type = "button";
            row.append(pageIcon(this.doc, "swords", 18),
                el("span", null, calls.length
                    ? `${calls.length} club${calls.length === 1
                        ? " challenges" : "s challenge"} you`
                    : "Played it? Record who won"),
                pageIcon(this.doc, "chevron-right", 18));
            row.addEventListener("click",
                () => this._showPopup(this.challengePop));
            card.appendChild(row);
        }

        const rule = this.league && this.league.pointsRule;
        const win = rule && Number.isFinite(rule.win) ? rule.win : 100;
        const played = rule && Number.isFinite(rule.played)
            ? rule.played : 25;

        card.append(
            this._cta("CHALLENGE A CLUB",
                () => this._showPopup(this.challengePop)),
            el("span", "nc-hint",
                `A win gives ${win} points, playing gives ${played}`));

        return card;

    }

    _chatCard() {

        const card = this._el("section", "np-card nc-chat");
        const last = this._el("div", "nc-last");

        card.appendChild(this._head("CHAT",
            moreLink(this.doc, "Open", () => this.setTab("chat"),
                "Open club chat")));
        this._fillMessages(last, this.chatMessages.slice(-20));
        card.append(last, this._composer());

        return card;

    }

    /** One button with the first faces upright, a list elsewhere. */
    _memberCards() {

        const el = (t, c, x) => this._el(t, c, x);
        const club = this.myClub;
        const members = this._membersOnlineFirst();
        const online = Number.isInteger(club.onlineCount)
            ? club.onlineCount
            : members.filter((m) => m.online || m.playing).length;
        const all = Number.isInteger(club.memberCount)
            ? club.memberCount : members.length;

        const short = el("button", "np-card nc-short");
        const words = el("span");
        const faces = el("span", "nc-faces");
        short.type = "button";
        short.setAttribute?.("aria-label",
            `Members: ${online} online, ${all} in all`);
        words.append(el("span", "nc-title", "MEMBERS"),
            el("span", "nc-sub", `${online} online, ${all} in all`));
        for (const member of members.slice(0, 4)) {
            faces.appendChild(this._who(member));
        }
        short.append(words, faces,
            pageIcon(this.doc, "chevron-right", 18));
        short.addEventListener("click", () => this.setTab("members"));

        const long = el("section", "np-card nc-long");
        const rows = el("div", "nc-rows");
        long.appendChild(this._head("MEMBERS",
            el("span", "nc-count", `${online} online`)));
        for (const member of members.slice(0, 14)) {
            rows.appendChild(this._person(member, { small: true }));
        }
        if (!members.length) {
            rows.appendChild(el("p", "nc-note",
                "Member list is still loading."));
        }
        if (all > 14) {
            rows.appendChild(this._quiet(`All ${all} members`,
                () => this.setTab("members")));
        }
        long.appendChild(rows);

        return [short, long];

    }

    // ------------------------------------------------------------
    // Members
    // ------------------------------------------------------------

    /** Who is here now comes first, then by role, then by points. */
    _membersOnlineFirst() {

        const order = { owner: 0, co_leader: 1, officer: 2, member: 3 };
        const here = (m) => (m.playing ? 2 : m.online ? 1 : 0);

        return (this.myClub && Array.isArray(this.myClub.members)
            ? [...this.myClub.members] : [])
            .sort((a, b) => here(b) - here(a) ||
                (order[a.role] ?? 3) - (order[b.role] ?? 3) ||
                (b.weeklyPoints || 0) - (a.weeklyPoints || 0));

    }

    _isMe(member) {
        return member.userId != null && this.myUserId != null &&
            String(member.userId) === String(this.myUserId);
    }

    /** The face with its ring: lime is online, gold is playing. */
    _who(member) {
        const here = member.playing || member.presence === "in a match"
            ? " is-on is-playing"
            : member.online || member.presence === "available"
                ? " is-on" : " is-off";
        const who = this._el("span", `nc-who${here}`);
        who.appendChild(this._face(member.avatar, member.username));
        return who;
    }

    /** Role and where the member is; "offline" only where it says something. */
    _person(member, { small = false } = {}) {

        const el = (t, c, x) => this._el(t, c, x);
        const mine = this._isMe(member);
        const uid = displayUid(member.publicUid, member.userId);
        const name = member.username || (uid ? `UID ${uid}` : "Player");
        const role = member.roleLabel || ({ owner: "Leader",
            co_leader: "Co-leader", officer: "Officer",
            member: "Member" })[member.role] || "Member";
        const playing = Boolean(member.playing) ||
            member.presence === "in a match";
        const online = playing || Boolean(member.online) ||
            member.presence === "available";
        const where = playing ? "In a match" : online ? "Online" : "";
        const row = el("div", "nc-person p3d-clubs__member-row");
        const words = el("span", "np-fill");

        const about = el("span");
        if (small) {
            about.appendChild(el("span", where ? "is-on" : null,
                where || role));
        } else {
            about.append(el("span", null, `${role} \u00b7 `),
                el("span", where ? "is-on" : null, where || "Offline"),
                el("span", null, uid && member.username
                    ? ` \u00b7 UID ${uid}` : ""));
        }
        words.append(el("span", null, mine ? `${name} (you)` : name),
            about);
        row.append(this._who(member), words);

        if (!small && Number.isFinite(member.weeklyPoints)) {
            const points = el("span", "nc-points",
                `+${member.weeklyPoints}`);
            points.setAttribute?.("title", "Points this week, 10 per win");
            row.appendChild(points);
        }

        if (mine || !member.username) {
            return row;
        }

        const act = (icon, word, label, onTap, main = false) => {
            const button = el("button",
                `nc-do p3d-clubs__member-act${main ? " is-main" : ""}`);
            button.type = "button";
            button.setAttribute?.("aria-label", label);
            button.append(pageIcon(this.doc, icon, small ? 19 : 20),
                el("span", null, word));
            button.addEventListener("click", onTap);
            row.appendChild(button);
        };

        if (!small && playing &&
                typeof this.onWatchMember === "function") {
            act("eye", "WATCH", `Watch ${name}'s match`,
                () => this.onWatchMember(member), true);
        } else if (!small && online &&
                typeof this.onChallengeMember === "function") {
            act("swords", "CHALLENGE", `Challenge ${name}`,
                () => this.onChallengeMember(member), true);
        }
        if (typeof this.onMessageMember === "function") {
            act("message-circle", "Message", `Message ${name}`,
                () => this.onMessageMember(member));
        }

        return row;

    }

    _renderMembersTab() {

        const el = (t, c, x) => this._el(t, c, x);

        if (!this.myClub) {
            this.bodyEl.appendChild(this._noClub(
                "You are not in a club yet. Its members will be here."));
            return;
        }

        const members = this._membersOnlineFirst();
        // The server decides; these only hide what it would refuse.
        const rank = { member: 0, officer: 1, co_leader: 2, owner: 3 };
        const mine = rank[this._myRole()] ?? 0;
        const list = el("div", "np-card nc-people");

        for (const member of members) {
            const box = el("div", "nc-member p3d-clubs__member-card");
            const row = this._person(member);
            box.appendChild(row);

            if (mine > 0 && !this._isMe(member) &&
                    mine > (rank[member.role] ?? 0)) {
                const more = el("div",
                    "nc-more p3d-clubs__member-manage");
                for (const [role, label] of [
                    ["co_leader", "CO-LEADER"],
                    ["officer", "OFFICER"],
                    ["member", "MEMBER"]
                ]) {
                    if (member.role === role || mine < 2 ||
                        mine <= rank[role]) continue;
                    more.appendChild(this._quiet(label, () =>
                        this._setRole(member.userId, role),
                    "p3d-clubs__manage-btn"));
                }
                more.appendChild(this._quiet("KICK", () =>
                    this._kick(member.userId),
                "is-stop p3d-clubs__manage-btn"));
                row.appendChild(this._dots(box,
                    `Role of ${member.username || "this member"}`));
                box.appendChild(more);
            }

            list.appendChild(box);
        }

        this.bodyEl.appendChild(list);

        const all = Number.isInteger(this.myClub.memberCount)
            ? this.myClub.memberCount : members.length;
        const missing = all - members.length;

        if (missing > 0) {
            this.bodyEl.appendChild(el("p", "nc-note",
                `${missing} more member${missing === 1 ? "" : "s"}`));
        }

        this.bodyEl.appendChild(el("p", "nc-note",
            "The green number is what a member won for the club this " +
            "week: 10 points a win."));

        const foot = el("div", "nc-foot");
        foot.append(
            this._quiet("Invite a friend", () => this._invite()),
            this._quiet("Leave club", () => this._askLeave(),
                "is-stop p3d-btn--leave"));
        this.bodyEl.appendChild(foot);

    }

    /** Three dots that open the buttons under a row. */
    _dots(box, label) {
        const dots = this._el("button", "nc-dots");
        dots.type = "button";
        dots.setAttribute?.("aria-label", label);
        dots.setAttribute?.("aria-expanded", "false");
        dots.appendChild(pageIcon(this.doc, "ellipsis", 18));
        dots.addEventListener("click", () => {
            const open = !/\bis-open\b/.test(box.className);
            box.className = box.className
                .replace(/\s*\bis-open\b/, "") +
                (open ? " is-open" : "");
            dots.setAttribute?.("aria-expanded", String(open));
        });
        return dots;
    }

    // ------------------------------------------------------------
    // Chat
    // ------------------------------------------------------------

    /**
     * Fills a chat list and remembers its rows, so a live
     * message is added and a hidden one removed without
     * drawing the page again (Steps 191, 195).
     */
    _fillMessages(list, messages) {
        this._chatListEl = list;
        this._chatNodes = new Map();
        if (!messages.length) {
            list.appendChild(this._noMessages());
            return;
        }
        for (const message of messages) {
            const row = this._chatRow(message);
            if (typeof message.id === "string" &&
                message.id !== "") {
                this._chatNodes.set(message.id, row);
            }
            list.appendChild(row);
        }
    }

    _noMessages() {
        this._emptyChat = this.tab === "home"
            ? this._el("p", "nc-system",
                "No messages yet. Say hello to your club.")
            : this._empty("No messages yet",
                "Say hello to your club.", null, "messages");
        return this._emptyChat;
    }

    /**
     * One club-chat row, shared by the history render and
     * the live append (Step 195) so both draw identically.
     * Text only, never markup.
     */
    _chatRow(message) {

        const el = (t, c, x) => this._el(t, c, x);

        if (message.kind === "system") {
            return el("div",
                "nc-system p3d-clubs__msg p3d-clubs__msg--system",
                message.body);
        }

        const mine = Boolean(this.myUserId &&
            message.userId === this.myUserId) ||
            isOwnChatMessage(message, this._currentUsername());
        const row = el("div",
            "nc-msg p3d-clubs__msg" + (mine ? " me" : ""));
        const words = el("div", "np-fill");
        const by = el("span", "nc-by");
        const said = el("span", "nc-said");

        // Text only, never markup (S7 pin).
        said.textContent = message.body;
        by.appendChild(el("span", "who",
            message.username || "Player"));

        // Step455D: the UID beside the name, in the room itself.
        const uid = displayUid(message.publicUid, message.userId);
        if (uid && this.tab !== "home") {
            by.appendChild(el("span", "p3d-clubs__uid", `UID ${uid}`));
        }

        words.append(by, said);
        row.append(this._face(this._avatarOf(message),
            message.username), words);

        // Report / Block another member (Steps 186-187,
        // Global parity): player speech only, never your own -
        // the username match is case-insensitive and read at
        // render time (Step 184), and a userId match counts too
        // when a payload carries one. Unknown identity keeps the
        // buttons; the server refuses your own
        // (CANNOT_REPORT_OWN / CANNOT_BLOCK_SELF). Report
        // additionally needs the public message id the history
        // carries - without one there is no real route to hit,
        // so no button is drawn. They wait behind three dots; the
        // card on the Club tab only shows the talk.
        if (this.tab !== "home" && message.kind === "message" &&
            typeof message.username === "string" &&
            message.username.trim() !== "" && !mine) {
            const more = el("div", "nc-more p3d-clubs__actions");
            if (typeof message.id === "string" &&
                message.id !== "") {
                const report = this._quiet("Report", () =>
                    this._reportMessage(message.id),
                "p3d-clubs__mini");
                report.setAttribute?.("aria-label",
                    `Report message by ${message.username}`);
                more.appendChild(report);
            }
            const block = this._quiet("Block", () =>
                this._blockAuthor(message.username),
            "p3d-clubs__mini");
            block.setAttribute?.("aria-label",
                `Block ${message.username}`);
            more.appendChild(block);
            words.appendChild(more);
            row.appendChild(this._dots(row,
                `Report or block ${message.username}`));
        }

        return row;

    }

    /** A message carries no picture: the member list knows it. */
    _avatarOf(message) {
        if (message.avatar) {
            return message.avatar;
        }
        const name = String(message.username || "").trim().toLowerCase();
        const member = (this.myClub && Array.isArray(this.myClub.members)
            ? this.myClub.members : []).find((m) =>
            String(m.username || "").trim().toLowerCase() === name);
        return member ? member.avatar || null : null;
    }

    /** The field and its button: on the Club tab and in the room. */
    _composer() {

        const row = this._el("div", "nc-write p3d-clubs__compose");

        this.chatInput = this._input("Message your club",
            "Message club chat", 200);
        this.chatInput.setAttribute?.("enterkeyhint", "send");
        this.chatInput.setAttribute?.("autocomplete", "off");
        // Step452C: draft survives a refresh rebuild.
        if (this._chatDraft) {
            this.chatInput.value = this._chatDraft;
        }
        this.chatInput.addEventListener?.("input", () => {
            this._chatDraft = this.chatInput.value || "";
        });
        this.chatInput.addEventListener("keydown", (event) => {
            if (event && event.key === "Enter") {
                this._sendChat();
            }
        });
        const send = this._el("button", "nc-send");
        send.type = "button";
        send.setAttribute?.("aria-label", "Send");
        send.appendChild(pageIcon(this.doc, "send", 19, 2.3));
        send.addEventListener("click", () => this._sendChat());
        this.sendButton = send;
        row.append(this.chatInput, send);

        return row;

    }

    _renderChatTab() {

        if (!this.myClub) {
            this.bodyEl.appendChild(this._noClub(
                "Join a club first. Its chat lives here."));
            return;
        }

        const room = this._el("div", "nc-room p3d-clubs__chat-panel");
        const all = this._el("div", "nc-all msgs");

        this._fillMessages(all, this.chatMessages);
        all.insertBefore?.(this._el("div", "nc-system",
            "Same rules as Global Chat: text only, max 200 " +
            "characters, no links, no wallet addresses."),
        all.firstChild);
        room.append(all, this._composer());
        this.bodyEl.appendChild(room);

        // Latest message in view inside the panel list.
        const toBottom = () => {
            all.scrollTop = all.scrollHeight;
        };
        if (typeof requestAnimationFrame === "function") {
            requestAnimationFrame(toBottom);
        } else {
            toBottom();
        }

    }

    // ------------------------------------------------------------
    // Ranking and Find
    // ------------------------------------------------------------

    _clubRow({ id, name, place = null, line, points = null, ours = false },
        side = null) {

        const el = (t, c, x) => this._el(t, c, x);
        const row = el("div", "nc-club" + (ours ? " is-ours" : ""));
        const words = el("span", "np-fill");

        words.append(el("span", null, name), el("span", null, line));
        if (place !== null) {
            row.appendChild(el("span", "nc-at", String(place)));
        }
        row.append(this._crest(id || name), words);
        if (points !== null) {
            row.appendChild(el("span", "nc-points",
                Number(points).toLocaleString("en-US")));
        }
        if (side) row.appendChild(side);

        return row;

    }

    _renderLeaderboardTab() {

        const el = (t, c, x) => this._el(t, c, x);
        const two = el("div", "nc-two");
        const count = (n) =>
            `${n ?? "?"} member${n === 1 ? "" : "s"}`;

        const week = el("section", "np-card nc-list");
        const league = this.league;
        const race = league && Array.isArray(league.entries)
            && league.entries.length ? this._race() : [];
        week.appendChild(this._head("THIS WEEK", this._timeLeft()));
        for (const club of race) {
            week.appendChild(this._clubRow({ ...club,
                line: `${count(club.members)} \u00b7 ` +
                    `${club.wins ?? 0} wins` }));
        }
        if (!race.length) {
            week.appendChild(el("p", "nc-note", league
                ? "No club points yet this week. Challenge a club " +
                    "to score the first."
                : "The week's race is loading or unavailable."));
        }
        two.appendChild(week);

        const ever = el("section", "np-card nc-list");
        ever.appendChild(this._head("ALL TIME",
            el("span", "nc-time", "Wins")));
        this.leaderboard.forEach((entry, i) => {
            const id = entry.clubId || entry.id;
            ever.appendChild(this._clubRow({ id, name: entry.name,
                place: i + 1, points: entry.wins ?? 0,
                ours: Boolean(this.myClub) && this.myClub.id === id,
                line: `${count(entry.members)} \u00b7 ` +
                    `${entry.matches ?? 0} matches` }));
        });
        if (!this.leaderboard.length) {
            ever.appendChild(el("p", "nc-note",
                "No clubs yet. Create the first one in Find."));
        }
        two.appendChild(ever);

        this.bodyEl.appendChild(two);

    }

    _renderFindTab() {

        const el = (t, c, x) => this._el(t, c, x);
        const two = el("div", "nc-two nc-two--find");
        const side = el("div", "nc-side");
        const field = el("label", "nc-search");

        this.searchInput = this._input("Search clubs by name",
            "Search clubs by name", 50);
        this.searchInput.type = "search";
        this.searchInput.value = this.searchQuery || "";
        this.searchInput.addEventListener("keydown", (e) => {
            if (e && e.key === "Enter") this._search();
        });
        // Live search (design has no SEARCH button).
        this.searchInput.addEventListener("input", () => {
            clearTimeout(this._searchTimer);
            this._searchTimer = setTimeout(
                () => this._search(), 300);
        });
        field.append(pageIcon(this.doc, "search", 20), this.searchInput);
        side.appendChild(field);

        if (this.myClub) {
            side.appendChild(el("p", "nc-note",
                `You\u2019re in ${this.myClub.name || "a club"}. ` +
                "Joining another club leaves this one."));
        }

        const own = this._quiet("START YOUR OWN CLUB",
            () => this._openCreate());
        side.appendChild(own);

        // Own club never listed in results (design).
        const list = (this.searchResults || this.leaderboard)
            .filter((entry) => !this.myClub ||
                (entry.clubId || entry.id) !== this.myClub.id);
        const main = el("section", "np-card nc-list");

        main.appendChild(this._head(this.searchResults && this.searchQuery
            ? "FOUND" : "CLUBS", el("span", "nc-time",
            `${list.length} club${list.length === 1 ? "" : "s"}`)));

        for (const entry of list) {
            const id = entry.clubId || entry.id;
            const members = entry.members ?? entry.memberCount;
            const room = [entry.capacity, entry.maxMembers]
                .find(Number.isInteger) ?? 50;
            const full = Number.isInteger(members) && members >= room;
            let end;

            if (full) {
                end = el("span", "nc-full", "FULL");
            } else {
                end = el("button", "nc-join", "JOIN");
                end.type = "button";
                end.setAttribute?.("aria-label", `Join ${entry.name}`);
                end.disabled = this._acting.has(`join:${id}`);
                end.addEventListener("click", () =>
                    this._openApply(entry));
            }

            main.appendChild(this._clubRow({ id, name: entry.name,
                line: `${members ?? "?"} of ${room} members` +
                    (Number.isFinite(entry.weeklyPoints)
                        ? ` \u00b7 ${entry.weeklyPoints} points this week`
                        : ` \u00b7 ${entry.wins ?? 0} wins`) }, end));
        }

        if (!list.length) {
            main.appendChild(el("p", "nc-note",
                this.searchQuery
                    ? "No clubs found with that name."
                    : "No other clubs yet. Create the first one."));
        }

        two.append(side, main);
        this.bodyEl.appendChild(two);

    }

    // ------------------------------------------------------------
    // Club against club
    // ------------------------------------------------------------

    /** Open challenges thrown at this club. */
    _incoming() {
        return this.challenges.filter((c) => c.status === "open" &&
            this.myClub && c.toClubId === this.myClub.id);
    }

    /** Fills the challenge sheet: what waits for an answer, then the form. */
    _renderChallenges() {

        const el = (t, c, x) => this._el(t, c, x);
        const body = this.challengePop.body;
        const chosen = this.targetSelect ? this.targetSelect.value : "";

        body.replaceChildren();

        const order = { accepted: 0, open: 1 };
        const ours = this.myClub.id;
        const list = [...this.challenges].sort((a, b) =>
            (order[a.status] ?? 2) - (order[b.status] ?? 2) ||
            (a.toClubId === ours ? 0 : 1) - (b.toClubId === ours ? 0 : 1));

        for (const challenge of list) {
            const nameOf = (id) => {
                if (id === challenge.fromClubId &&
                    challenge.fromClubName) {
                    return challenge.fromClubName;
                }
                if (id === challenge.toClubId &&
                    challenge.toClubName) {
                    return challenge.toClubName;
                }
                return this._nameOf(id);
            };
            const card = el("div", "nc-call");
            const incoming = challenge.toClubId === ours;

            const format = challenge.format || "duel";

            card.append(el("span", null,
                challenge.status === "open"
                    ? incoming ? "Incoming challenge" : "Outgoing challenge"
                    : "Club challenge"),
            el("span", null, `${nameOf(challenge.fromClubId)} vs ` +
                nameOf(challenge.toClubId)),
            el("span", null, `${format[0].toUpperCase()}${format.slice(1)}` +
                ` \u00b7 ${challenge.status === "open"
                    ? incoming ? "waiting for your answer"
                        : "waiting for their answer"
                    : challengeStatusLabel(challenge.status)}`));

            if (challenge.status === "open" && incoming) {
                const row = el("div", "np-row");
                row.appendChild(this._quiet("ACCEPT", () =>
                    this._acceptChallenge(challenge.id)));
                card.appendChild(row);
            }
            if (challenge.status === "accepted") {
                const row = el("div", "np-row");
                for (const winnerId of [
                    challenge.fromClubId, challenge.toClubId
                ]) {
                    const won = this._quiet(
                        `${nameOf(winnerId)} WON`, () =>
                            this._recordResult(challenge, winnerId));
                    won.disabled = this._acting.has(
                        `result:${challenge.id}`);
                    row.appendChild(won);
                }
                card.appendChild(row);
            }
            body.appendChild(card);
        }

        const form = el("div", "nc-pair");
        const field = (label, select) => {
            const box = el("label", "nc-field");
            select.setAttribute?.("aria-label", label);
            box.append(el("span", null, label), select);
            form.appendChild(box);
        };

        this.targetSelect = el("select", "nc-in");
        const others = this.leaderboard.filter(
            (c) => (c.clubId || c.id) !== ours);
        if (others.length === 0) {
            const option = el("option", null, "No other club yet");
            option.value = "";
            this.targetSelect.appendChild(option);
        }
        for (const other of others) {
            const option = el("option", null, other.name);
            option.value = other.clubId || other.id;
            this.targetSelect.appendChild(option);
        }
        if (chosen && others.some((c) =>
            (c.clubId || c.id) === chosen)) {
            this.targetSelect.value = chosen;
        }
        this.formatSelect = el("select", "nc-in");
        for (const format of CLUB_CHALLENGE_FORMATS) {
            const option = el("option", null,
                format[0].toUpperCase() + format.slice(1));
            option.value = format;
            this.formatSelect.appendChild(option);
        }
        field("Club", this.targetSelect);
        field("Format", this.formatSelect);

        body.append(el("h3", null, "Challenge a club"),
            el("p", "nc-note",
                "A friendly club match with no entry fee. A win gives " +
                "the club 100 points, playing gives 25."),
            form);

    }

}
