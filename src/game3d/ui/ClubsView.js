import { ensureOverlayStyles } from "./overlayPrimitive.js";
import { displayUid } from "../../../shared/identity/publicUid.js";
import { ensureProtoTheme, watchProtoFit } from "./protoTheme.js";
import { protoIcon, protoTopBar } from "./protoPage.js";
import { paintAvatar } from "./avatars.js";
import { paintClubEmblem, emptyArtEl } from "./resourceArt.js";
import { tabUid, paintTab, wireTabKeys, wireTabPanel, labelTabPanel, addTabIndicator } from "./tablist.js";
import { swapIn } from "./motion.js";
import {
    isOwnChatMessage,
    shouldAutoScroll
} from "./GlobalChatView.js";
import {
    holdClubRoom,
    releaseClubRoom
} from "./clubRoomMembership.js";
// Step460L: the one disclosed AI host identity (shared
// with Global Chat) + shipped design art slots.
import {
    AI_HOST_NAME, AI_HOST_BADGE, isAiHostMessage
} from "../../../shared/chat/aiHost.js";
import { slotUrl, guardBrandImage } from "./branding.js";

// ============================================================
// CLUBS VIEW (2026-12-13, WS5 UI)
// ============================================================
//
// The club screen (plan §9, WS5 ClubService): create or join
// a club, leave it, the club leaderboard, club chat under the
// Global Chat rules, and club vs club challenges
// (create / accept / result).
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
// buttons, the Global Chat parity Step 184 left open. A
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

const CSS = `
/* Step 291 (2026-12-22): dead head/eyebrow/gold/gift removed (status--bad/good kept: dynamic); provably selector-only in production, no dynamic construction. */
.p3d-clubs {
    --cl-lime: var(--arena-lime, #C6FF5A);
    --cl-gold: var(--arena-gold, #F7D250);
    --cl-text: var(--arena-text, #eef1e8);
    --cl-dim: rgba(237, 239, 232, 0.52);
    --cl-line: rgba(237, 239, 232, 0.08);
    --cl-display: var(--arena-font-display, system-ui, sans-serif);
    --cl-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.55);
}
.p3d-clubs__card {
    width: min(640px, 96vw);
    max-width: calc(100vw - 24px);
    height: min(680px, 92vh);
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    text-align: left;
    padding: clamp(14px, 2vw, 24px);
    border-radius: 14px;
    background: rgba(20, 15, 12, 0.94);
    color: var(--cl-text);
}

.p3d-clubs__title {
    font-family: var(--cl-display);
    font-size: 32px;
    line-height: 1;
    letter-spacing: 0.02em;
}
.p3d-clubs__body {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    min-height: 0;
    padding-right: 4px;
}
.p3d-clubs__section {
    font-family: var(--cl-body);
    font-weight: 700;
    font-size: 13px;
    letter-spacing: 0.08em;
    margin: 16px 0 8px;
}
.p3d-clubs__section:first-child { margin-top: 0; }
.p3d-clubs__line {
    font-family: var(--cl-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-clubs__dim { color: var(--cl-dim); }

.p3d-clubs__row {
    display: flex;
    gap: 8px;
    margin-top: 10px;
    flex-wrap: wrap;
    align-items: center;
}
.p3d-clubs__input, .p3d-clubs__select {
    min-height: 44px;
    border-radius: 10px;
    border: 1px solid var(--cl-line);
    background: rgba(237, 239, 232, 0.06);
    color: var(--cl-text);
    font-family: var(--cl-body);
    font-size: 15px;
    padding: 0 12px;
}
.p3d-clubs__input { flex: 1; min-width: 0; }
.p3d-clubs__item {
    border: 1px solid var(--cl-line);
    border-radius: 10px;
    padding: 10px 12px;
    margin-top: 8px;
    font-family: var(--cl-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-clubs__item--mine { border-color: rgba(198, 255, 90, 0.4); }
.p3d-clubs__msg {
    font-family: var(--cl-body);
    font-size: 14px;
    line-height: 1.45;
    overflow-wrap: anywhere;
}
.p3d-clubs__msg--system { color: var(--cl-dim); font-style: italic; }
.p3d-clubs__name { color: var(--cl-lime); font-weight: 700; }
.p3d-clubs__actions { display: inline; margin-left: 8px; }
.p3d-clubs__mini {
    background: none;
    border: none;
    padding: 0 4px;
    font-family: var(--cl-body);
    font-size: 11px;
    color: var(--cl-dim);
    cursor: pointer;
    text-decoration: underline;
}
.p3d-clubs__status {
    min-height: 18px;
    font-family: var(--cl-body);
    font-size: 13px;
    color: var(--cl-dim);
    margin: 8px 0;
}
.p3d-clubs__status--bad { color: #ff7a7a; }
.p3d-clubs__status--good { color: var(--cl-lime); }
.p3d-clubs__tabs { display: grid; grid-template-columns: repeat(5, minmax(0,1fr)); gap: 6px; margin-bottom: 12px; }
.p3d-clubs__tab { min-height: 44px; padding: 6px 1px; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; border-radius: 10px; border: 1px solid var(--cl-line); background: rgba(237,239,232,0.05); color: var(--cl-dim); font: 800 11px/1.15 system-ui, sans-serif; letter-spacing: 0.05em; cursor: pointer; }
.p3d-clubs__tab--on { color: #101408; background: var(--cl-lime); border-color: var(--cl-lime); }
.p3d-clubs__role { padding: 1px 7px; border-radius: 999px; border: 1px solid rgba(247,210,80,0.5); color: var(--cl-gold); font-size: 11px; font-weight: 700; }

@media (max-width: 560px) {
    .p3d-clubs__card {
        height: 100vh;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(16px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-clubs__card { height: 100dvh; max-height: 100dvh; }
    }
    .p3d-clubs__title { font-size: 28px; }
    .p3d-clubs .p3d-btn { min-height: 44px; }
}

/* Wave 26 B11: prototype clubs hub. No money chrome here. */
.px.p3d-clubs { display:flex; flex-direction:column; }
.px:not(.P) .pst { display:none; }
.px .p3d-clubs__card { width:100%; max-width:none; height:100%; max-height:none; padding:0; border:0; border-radius:0; background:transparent; display:flex; flex-direction:column; overflow:hidden; }
.px .p3d-clubs__body { flex:1; overflow-y:auto; min-height:0; padding:1.2em; display:flex; flex-direction:column; gap:1.2em; }
.px .p3d-clubs__section { font:700 max(11px,1.15em)/1 var(--fc); letter-spacing:.08em; text-transform:uppercase; color:var(--mu); margin:0; }
.px .p3d-clubs__line { font:600 1.3em/1.35 var(--fb); }
.px .p3d-clubs__dim { color:var(--mu); }

.px .p3d-clubs__row { display:flex; gap:.6em; margin:0; flex-wrap:wrap; align-items:center; }
.px .p3d-clubs__input, .px .p3d-clubs__select { height:4em; min-height:4em; border-radius:2px; border:1px solid var(--ln); background:#070a07; color:var(--tx); font:600 1.4em var(--fb); padding:0 1.1em; }
.px .p3d-clubs__item { border:0; border-radius:0; padding:.7em 1em; margin:0; background:rgba(237,239,232,.05); font:600 1.3em/1.35 var(--fb); }
.px .p3d-clubs__item--mine { background:linear-gradient(90deg,rgba(198,255,90,.24),rgba(198,255,90,.04)); box-shadow:inset 2px 0 0 var(--li); }
.px .p3d-clubs__msg { font:600 1.3em/1.35 var(--fb); }
.px .p3d-clubs__name { color:var(--mu); font:700 max(11px,1.15em)/1 var(--fb); }
.px .p3d-clubs__status { font:600 max(11px,1.2em)/1.4 var(--fb); color:var(--mu); margin:0; padding:0 1.2em .8em; min-height:0; }
.px .p3d-clubs__status--bad { color:var(--rd); }
.px .p3d-clubs__status--good { color:var(--li); }
.px .p3d-clubs__role { border-radius:2px; font:700 max(11px,1.05em)/1 var(--fb); letter-spacing:.06em; text-transform:uppercase; padding:.35em .5em; }
/* Step 249 (223a #2): Final design buttons are rounded
   (radius 1.2em, italic), not prototype-chamfered. This
   rule tied the protoPage supplement's .px .b on
   specificity and won on injection order, so CLUB CHAT /
   MEMBERS stayed chamfered; pin the design shape here. */
.px .p3d-btn { min-height:max(41px,3.2em); padding:0 1em; font:800 1.35em/1 var(--fc); font-style:italic; letter-spacing:.05em; text-transform:uppercase; border-radius:1.2em; clip-path:none; }
.px .p3d-clubs__pop { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; background:rgba(2,3,2,.74); z-index:5; }
.px .ly.p3d-clubs__pop--hide { display:none; }
/* Wave 26 round 2 Group A: the chat compose box sat at
   the viewport edge clipped (input height:4em scaled by
   its 1.4em type = 5.6 root-em tall, pushed past the
   body fold by the 14em-min message list). Root-em
   input height, a shorter list floor, and the compose
   row sticks to the body bottom with safe-area padding
   so it is always fully visible. Step 223E: the 2.86em
   height sits inside max(41px, ...) so the shrunken
   phone em-scale still clears the 40px tap-target
   floor; at PC scale 2.86em wins and pixels are
   unchanged. */
.px .p3d-clubs__body { padding-bottom:calc(1.2em + env(safe-area-inset-bottom, 0px)); }
.px .p3d-clubs__body .msgs { flex:none; min-height:0; max-height:38dvh; }
.px .p3d-clubs__body .p3d-clubs__input, .px .p3d-clubs__body .p3d-clubs__select, .px .p3d-clubs__pop .p3d-clubs__input { height:max(41px,2.86em); min-height:max(41px,2.86em); padding:0 .79em; }
.px .p3d-clubs__home-grid { display:flex; flex-direction:column; gap:1.2em; }
@media (orientation:landscape) {
    .px .p3d-clubs__home-grid { display:grid; grid-template-columns:1fr 1.25fr 1fr; align-items:start; }
}
.px .p3d-clubs__compose { position:sticky; bottom:0; z-index:2; flex:none; flex-wrap:nowrap; background:#070a07; border-top:1px solid var(--ln); padding:.6em 0 calc(.6em + env(safe-area-inset-bottom, 0px)); }
.px .p3d-clubs__compose .p3d-clubs__input { flex:1 1 auto; min-width:0; }
.px .p3d-clubs__compose .p3d-btn { flex:none; }

/* Wave 26 round 3 Group B (2026-12-17 live QA): same
   full-page defect as FriendsView, confirmed in the QA
   harness — the fixed CurrencyHud (z-index 45, kept shown
   on this view by main3d) covered the .pt header/tab bar
   and swallowed tab clicks, this root had no z-index,
   and .px .bgx never matches the root itself (px+ly+bgx
   on one element), so the translucent scrim background
   rgba(6,8,10,.55) showed through. The card already
   filled the page here (no arenaTheme width tie), but
   the three-class rules below pin the whole treatment
   regardless of stylesheet injection order: opaque page
   background, z-index above HUD (45) / bottom nav (40;
   main3d cuts this element's bottom by the nav height)
   and below the nav drawer (90), card full width/height. */
.px.p3d-clubs.p3d-scrim {
    position: absolute;
    inset: 0;
    z-index: 50;
    display: flex;
    flex-direction: column;
    background:
        radial-gradient(70% 90% at 50% -30%,
            rgba(198, 255, 90, .15), rgba(5, 6, 5, 0) 62%),
        radial-gradient(50% 50% at 50% 118%,
            rgba(198, 255, 90, .12), rgba(5, 6, 5, 0) 70%),
        var(--bg, #070a07);
}
.px.p3d-clubs .p3d-clubs__card {
    width: 100%;
    max-width: none;
    height: 100%;
    max-height: none;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    background: transparent;
    display: flex;
    flex-direction: column;
    overflow: hidden;
}
.px.p3d-clubs .pt,
.px.p3d-clubs .pst { position: relative; z-index: 1; flex: none; }
/* Step 328 batch D: wide/landscape centred column (tab row
   kept - Sir's call), rounded green cards instead of
   chamfers, px-floored buttons. */
@media (orientation:landscape) and (max-height:560px),
       (min-width:1000px){
 .px.p3d-clubs .p3d-clubs__body{width:100%;
  margin:0 auto;padding:16px clamp(18px,3vw,48px) 84px}
 .px.p3d-clubs .pt,.px.p3d-clubs .pst{
  width:100%;margin:0 auto;
  padding-left:clamp(18px,3vw,48px);
  padding-right:clamp(18px,3vw,48px)}
 .px .p3d-clubs__item{border-radius:14px;
  background:linear-gradient(180deg,#20291a,#0d120d);
  border:1px solid rgba(198,255,90,.16)}
 .px.p3d-clubs .cut{clip-path:none;border-radius:16px}
 .px.p3d-clubs .p3d-btn{min-height:44px;
  font-size:max(14px,1.35em);border-radius:12px}
 .px .p3d-clubs__line,.px .p3d-clubs__msg{
  font-size:max(13px,1.3em)}
 .px .p3d-clubs__input,.px .p3d-clubs__select{
  border-radius:14px;font-size:max(14px,1.4em)}
 .px.p3d-clubs .tb button{font-size:max(14px,1.5em);
  height:44px}
 .px.p3d-clubs .bk{font-size:max(13px,1.4em);height:42px}
 .px .p3d-clubs__home-grid{gap:16px}
}


/* Step 339 Social (FinalClubsP/L): portrait rounded cards,
   round member discs, CLUB CHAT/MEMBERS equal halves,
   tab row scrolls instead of clipping (FI cut at 390). */
.px.p3d-clubs .tb{overflow-x:auto;scrollbar-width:none;flex-wrap:nowrap}
.px.p3d-clubs .pt{flex-wrap:wrap;row-gap:6px}
.px.p3d-clubs .pt .tb{flex:1 1 340px;min-width:0}
.px.p3d-clubs .tb::-webkit-scrollbar{display:none}
/* Step 353 batch 1: tabs sized by their label, never
   squeezed into collision (LEADERBOARD/FIND CLUBS);
   the strip scrolls on portrait instead. */
.px.p3d-clubs .tb button{flex:1 0 auto;min-width:max-content;
 padding:0 14px;font-size:13px;white-space:nowrap}
.px.p3d-clubs .p3d-clubs__home-grid .f1{flex:1 1 0}
.px.p3d-clubs .cut{border-radius:16px;clip-path:none}
.px.p3d-clubs .avw{border-radius:50%;clip-path:none;overflow:visible}
.px.p3d-clubs .p3d-btn{border-radius:12px;clip-path:none}
.px.p3d-clubs .p3d-clubs__actions{display:flex;gap:10px}
.px.p3d-clubs .p3d-clubs__actions .p3d-btn{flex:1 1 0}
.px.p3d-clubs .p3d-clubs__input{border-radius:14px}
/* Step353 batch4 (FinalClubsP/L): member rows pitch ~53,
   40px disc, CHALLENGE 104x40 / WATCH compact; clash
   countdown text. Tab collision already fixed batch1
   (label-sized tabs, strip scrolls) - verified. */
.px.p3d-clubs .p3d-clubs__member-row{min-height:53px;padding:6px 2px}
.px.p3d-clubs .p3d-clubs__member-row .avw{width:40px;height:40px}
.px.p3d-clubs .p3d-clubs__member-act{min-height:40px;padding:0 12px;
 font-size:13px;border-radius:12px}
.px.p3d-clubs .p3d-clubs__countdown{font-size:12.5px;color:var(--mu);
 white-space:nowrap}
/* Step353 batch7 (FinalClubMembers/Find): rows never
   squeeze the name; manage buttons own a full row. */
.px.p3d-clubs .p3d-clubs__members-head{gap:2px;padding:12px 14px}
.px.p3d-clubs .p3d-clubs__members-club{font-size:17px;letter-spacing:.06em}
.px.p3d-clubs .p3d-clubs__member-card{display:flex;flex-direction:column;gap:8px;padding:8px 10px;border-radius:14px}
.px.p3d-clubs .p3d-clubs__member-row{display:flex;align-items:center;gap:10px;min-height:40px;flex-wrap:nowrap}
.px.p3d-clubs .p3d-clubs__member-av{width:34px;height:34px;flex:none;display:grid;place-items:center;border-radius:50%;overflow:hidden;font:800 14px/1 var(--fb)}
.px.p3d-clubs .p3d-clubs__member-col{min-width:0;gap:1px}
.px.p3d-clubs .p3d-clubs__member-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.px.p3d-clubs .p3d-clubs__member-pts{flex:none;font:700 13px/1 var(--fb);color:var(--li)}
.px.p3d-clubs .p3d-clubs__member-manage{display:flex;gap:8px;flex-wrap:wrap}
.px.p3d-clubs .p3d-clubs__manage-btn{flex:1 1 0;min-width:76px;min-height:40px}
.px.p3d-clubs .p3d-clubs__members-foot{display:flex;gap:10px}
.px.p3d-clubs .p3d-clubs__members-foot .p3d-btn{flex:1 1 0;min-height:44px}
.px.p3d-clubs .p3d-clubs__members-more{text-align:center;padding:2px 0}
.px.p3d-clubs .p3d-clubs__find-note{padding:10px 14px;border-radius:14px}
.px.p3d-clubs .p3d-clubs__find-start{width:100%;min-height:46px}
.px.p3d-clubs .p3d-clubs__full{flex:none;font:800 12px/1 var(--fc);letter-spacing:.08em;color:var(--mu);padding:10px 14px}
@media (prefers-reduced-motion:reduce){.px.p3d-clubs *{animation:none!important;transition:none!important}}
/* Step355B (FinalClubsP/L): topbar+title rows, club/clash/
   members cards design pitch, member actions never squeeze
   the name (wrap to their own line in the narrow L column). */
.px.p3d-clubs .pt{flex-wrap:nowrap;row-gap:0}
.px.p3d-clubs .pt::before{content:none}
.px.p3d-clubs .pst .tb button{font-size:11.5px;padding:0 2px}
.px.p3d-clubs .p3d-clubs__body{padding:2px 16px 28px}
.px.p3d-clubs .p3d-clubs__home-grid{gap:12px}
.px.p3d-clubs .p3d-clubs__home-card,
.px.p3d-clubs .p3d-clubs__clash,
.px.p3d-clubs .p3d-clubs__members-card{
  padding:14px;border-radius:16px;
  background:linear-gradient(180deg,#161F16,#0D120D);
  border:1px solid var(--ln);gap:10px}
.px.p3d-clubs .p3d-clubs__home-card .h{font-size:23px!important;
  line-height:1.05}
.px.p3d-clubs .p3d-clubs__clash .h{font-size:20px!important}
.px.p3d-clubs .p3d-clubs__members-card .lb{
  font-size:11px;letter-spacing:.14em;color:var(--mu);
  text-transform:uppercase}
.px.p3d-clubs .p3d-clubs__member-row{flex-wrap:wrap;
  min-height:52px;padding:6px 0;gap:10px}
.px.p3d-clubs .p3d-clubs__member-row .c{min-width:90px}
.px.p3d-clubs .p3d-clubs__member-row .nm{font-size:14.5px;
  font-weight:700;white-space:nowrap;overflow:hidden;
  text-overflow:ellipsis}
.px.p3d-clubs .p3d-clubs__member-act{min-height:40px;
  border-radius:12px;padding:0 14px}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-clubs .p3d-clubs__body{padding:4px 14px 20px}
 .px.p3d-clubs .p3d-clubs__home-grid{
  grid-template-columns:236px minmax(0,1.15fr) minmax(0,1fr);
  gap:12px}
 .px.p3d-clubs .p3d-clubs__home-card .r{flex-wrap:wrap}
 .px.p3d-clubs .p3d-clubs__home-card .b{flex:1 1 100%}
}
@media (min-width:1000px){
 .px.p3d-clubs .p3d-clubs__home-grid{
  grid-template-columns:minmax(260px,1fr) minmax(0,1.2fr) minmax(0,1fr)}
}
/* Step353 batch7: five tabs fit portrait width (proto
   .tb scroll row clipped FIND CLUB). */
.px .tb.p3d-clubs__tabs{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:2px;overflow:visible}
.px .tb.p3d-clubs__tabs button{min-width:0;padding:0 2px;font-size:13px;justify-content:center;letter-spacing:.02em}
/* Lane4: Leaderboard (sw72>cw66 at 390px) clipped under Find clubs; 11px fits. */
@media (max-width:700px){.px .tb.p3d-clubs__tabs button{font-size:11px!important;letter-spacing:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}}

/* Step385C (FinalClubMembers/Find): em scale blew names
   to 20.6px and manage buttons to 107x47/19.8px; design
   name 14.5/700, sub 12, action 36px tall, row pitch 57. */
.px.p3d-clubs .p3d-clubs__item{min-height:57px;padding:8px 12px;
 gap:10px;border-radius:14px;
 box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 10px 22px rgba(0,0,0,.42)}
.px.p3d-clubs .p3d-clubs__item .nm{font-size:14.5px;font-weight:700}
.px.p3d-clubs .p3d-clubs__item .t{font-size:12px}
.px.p3d-clubs .p3d-clubs__item .h.go{font-size:17px}
.px.p3d-clubs .p3d-clubs__manage-btn{min-height:36px;height:36px;
 font-size:13px;border-radius:10px;padding:0 8px}
.px.p3d-clubs .p3d-clubs__member-card{padding:8px 12px;gap:6px}
.px.p3d-clubs .ptitle .bk::before{content:"";
  width:11px;height:11px;flex:none;
  border-left:3px solid #EEF1E8;border-bottom:3px solid #EEF1E8;
  border-radius:1px;transform:rotate(45deg) translate(1px,-1px);
  justify-self:center;align-self:center}
/* Step421C1 (Batch C): presence dot, message icon button,
   members/find two-column landscape with right card/search
   column, sticky FIND ANOTHER/LEAVE footer, compact rows
   so landscape shows more than 2 members. */
.px.p3d-clubs .p3d-clubs__dot{flex:none;width:9px;height:9px;
 border-radius:50%;background:#5A6B52}
.px.p3d-clubs .p3d-clubs__dot--on{background:#C6FF5A;
 box-shadow:0 0 6px rgba(198,255,90,.8)}
.px.p3d-clubs .p3d-clubs__dot--match{background:#F7D250}
.px.p3d-clubs .p3d-clubs__msg-btn{flex:none;width:40px;height:40px;
 border-radius:12px;border:1px solid var(--ln);
 background:rgba(237,239,232,.05);color:var(--tx);
 font-size:16px;cursor:pointer}
.px.p3d-clubs .p3d-clubs__members-foot{position:sticky;
 bottom:8px;z-index:3;padding:8px;border-radius:16px;
 background:rgba(10,14,10,.94);border:1px solid var(--ln)}
.px.p3d-clubs .p3d-clubs__members-foot .p3d-btn--leave{
 color:#FF9B8A;border-color:rgba(255,120,100,.4)}
.px.p3d-clubs .p3d-clubs__cols{display:flex;
 flex-direction:column;gap:12px;min-width:0}
.px.p3d-clubs .p3d-clubs__side{display:flex;
 flex-direction:column;gap:10px;min-width:0}
.px.p3d-clubs .p3d-clubs__main{display:flex;
 flex-direction:column;gap:10px;min-width:0}
/* Portrait: club card / search first, list, sticky foot. */
.px.p3d-clubs .p3d-clubs__side{order:-1}
.px.p3d-clubs .p3d-clubs__cols>.p3d-clubs__members-foot{
 order:1}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-clubs .p3d-clubs__cols{display:grid;
  grid-template-columns:minmax(0,1.5fr) minmax(240px,1fr);
  align-items:start;gap:14px}
 .px.p3d-clubs .p3d-clubs__member-card{padding:5px 10px}
 .px.p3d-clubs .p3d-clubs__member-row{min-height:44px;
  padding:3px 0;flex-wrap:nowrap}
 .px.p3d-clubs .p3d-clubs__item{min-height:48px;padding:6px 10px}
 .px.p3d-clubs .p3d-clubs__members-head{padding:8px 12px}
 .px.p3d-clubs .p3d-clubs__side{order:0}
 .px.p3d-clubs .p3d-clubs__main{grid-row:span 2}
 .px.p3d-clubs .p3d-clubs__cols>.p3d-clubs__members-foot{
  grid-column:2}
 .px.p3d-clubs .p3d-clubs__member-row .nm,
 .px.p3d-clubs .p3d-clubs__member-row>*{min-width:0}
 .px.p3d-clubs .p3d-clubs__msg-btn{width:32px;height:32px}
 .px.p3d-clubs .p3d-clubs__member-act{padding:0 9px;
  font-size:11px;min-height:34px}
 .px.p3d-clubs .p3d-clubs__member-row .avw{width:32px;
  height:32px}
 .px.p3d-clubs .p3d-clubs__member-row .c{min-width:64px}
}
/* Step432C cycle6 (FinalClubsL): home cards compact in
   landscape - MEMBERS was clipped at the card bottom,
   member rows taller than design pitch. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-clubs .p3d-clubs__home-card,
 .px.p3d-clubs .p3d-clubs__clash,
 .px.p3d-clubs .p3d-clubs__members-card{padding:10px 12px;gap:7px}
 .px.p3d-clubs .p3d-clubs__home-card .b{min-height:40px!important}
 .px.p3d-clubs .p3d-clubs__members-card .p3d-clubs__member-row{min-height:46px;padding:4px 0}
 .px.p3d-clubs .p3d-clubs__member-act{min-height:36px}
}
/* Step433C cycle7 (FinalClubsL): member pitch
   compact so the 3rd MEMBERS ONLINE row is whole
   inside the card (was cut at the card bottom). */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-clubs .p3d-clubs__members-card{padding:9px 12px;gap:6px}
 .px.p3d-clubs .p3d-clubs__members-card .p3d-clubs__member-row{min-height:42px;padding:3px 0}
 .px.p3d-clubs .p3d-clubs__member-act{min-height:34px}
 .px.p3d-clubs .p3d-clubs__member-row .nm{font-size:13.5px;line-height:1.15}
 .px.p3d-clubs .p3d-clubs__member-row .c{gap:0;line-height:1.2}
 .px.p3d-clubs .p3d-clubs__members-card{gap:4px}
}

/* Step441C cycle12 (FinalClubMembersL): only 2.5
   members showed in L (design 6 plain rows; ours carry
   functional officer/kick rows). Compact L member +
   manage pitch so 3 full members incl. admin rows sit
   whole; tap heights stay >=30px in L density. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-clubs .p3d-clubs__member-card{padding:4px 9px;
  gap:4px}
 .px.p3d-clubs .p3d-clubs__members-list{gap:5px}
 .px.p3d-clubs .p3d-clubs__member-row{min-height:36px;
  padding:2px 0}
 .px.p3d-clubs .p3d-clubs__member-row .avw{width:28px;
  height:28px}
 .px.p3d-clubs .p3d-clubs__member-manage{gap:6px}
 .px.p3d-clubs .p3d-clubs__member-manage .b,
 .px.p3d-clubs .p3d-clubs__member-act{min-height:30px;
  font-size:11px;padding:0 8px}
 .px.p3d-clubs .p3d-clubs__msg-btn{width:30px;height:30px}
}


/* Step443C cycle14 (FinalClubsP): 3rd MEMBERS ONLINE
   row (CueQueen) sat half under the PLAY dock, mail
   button bottom 926 (design: 3 members whole).
   Compact portrait home/clash/members pitch. */
@media (orientation:portrait){
 .px.p3d-clubs .pbd{gap:7px}
 .px.p3d-clubs .p3d-clubs__home-card,
 .px.p3d-clubs .p3d-clubs__clash,
 .px.p3d-clubs .p3d-clubs__members-card{padding:10px 12px;gap:6px}
 .px.p3d-clubs .p3d-clubs__members-card .p3d-clubs__member-row{min-height:44px;padding:3px 0}
 .px.p3d-clubs .p3d-clubs__member-row .avw{width:34px;height:34px}
 .px.p3d-clubs .p3d-clubs__member-act{min-height:36px}
 .px.p3d-clubs .p3d-clubs__msg-btn{width:36px;height:36px}
}
/* Step458C native depth: club/clash/members cards and
   member rows lift (inset highlight + drop shadow),
   member discs ringed, press spring on actions. */
.px.p3d-clubs .p3d-clubs__home-card,
.px.p3d-clubs .p3d-clubs__clash,
.px.p3d-clubs .p3d-clubs__members-card,
.px.p3d-clubs .p3d-clubs__member-card,
.px.p3d-clubs .p3d-clubs__item{
 box-shadow:inset 0 1px 0 rgba(255,255,255,.07),
  0 10px 24px rgba(0,0,0,.45)}
.px.p3d-clubs .p3d-clubs__member-row .avw{
 box-shadow:0 0 0 2px rgba(198,255,90,.45),
  0 6px 16px rgba(0,0,0,.5)}
.px.p3d-clubs button{
 transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.px.p3d-clubs button:active{
 transform:scale(.96);transition-duration:.06s}
@media (prefers-reduced-motion:reduce){
 .px.p3d-clubs button{transition:none!important}}
/* =====================================================
   Step460L cycle28 batch L: Chat/Clubs page game-like
   redesign BELOW the top options (Sir: Club Chat /
   Members / Leaderboard / Find Club tabs are OK, keep
   them; below element/font/heading sizes were wrong).
   Top bar, title row and tab strip are NOT touched by
   this layer - every rule is scoped to the body (or a
   popup body), so the kept top keeps its exact boxes.

   Root cause of "boring / wrong sizes": the proto em
   scale is 7.2px in phone landscape, 11.3px portrait,
   19.1px on PC, while older rules mixed em type with
   px floors. The hierarchy inverted per ratio (PC
   bubble 32px vs sub-line 14px; landscape section
   8.3px; portrait REPORT/BLOCK giant underlined .b
   buttons squeezing the bubble to one word per line;
   landscape chat showed zero messages). Fix: ONE
   fixed-px hierarchy below the top, same order at
   every ratio (final ratio rule: PC landscape full
   width, phone portrait, rotate = landscape with a
   compact density of the SAME hierarchy):
     card title 24 > section 19 > name 15 >
     body/bubble 14 > sub 12.5 > label/chip 11
   Display = italic Barlow Condensed 800, body/names/
   numbers = straight Barlow, no weight 900. Claude
   tokens: ground #070A07, card #161F16 -> #0D120D,
   line #283528, lime #C6FF5A, gold #F7D250, r18.
   Old CSS above stays (source pins); this layer wins
   on specificity/order inside the body only.
   ===================================================== */
.px.p3d-clubs .p3d-clubs__body{
 --cl-title:24px;--cl-sec:19px;--cl-name:15px;
 --cl-body:14px;--cl-sub:12.5px;--cl-label:11px;
 --cl-btn:15px;--cl-pad:16px;
 gap:14px;padding:14px 16px 30px}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-clubs .p3d-clubs__body{
  --cl-title:20px;--cl-sec:16px;--cl-name:14px;
  --cl-body:14px;--cl-sub:12px;--cl-btn:13.5px;
  --cl-pad:12px;gap:10px;padding:10px 14px 22px}}
@media (min-width:1000px){
 .px.p3d-clubs .p3d-clubs__body{
  padding:18px clamp(24px,3vw,48px) 44px}}
/* ---- type hierarchy (below top only) ---- */
.px.p3d-clubs .p3d-clubs__body .h{
 font:italic 800 var(--cl-title)/1.05 var(--fc);
 font-size:var(--cl-title)!important;
 letter-spacing:.03em}
.px.p3d-clubs .p3d-clubs__body .sec,
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__section{
 display:flex;align-items:center;gap:10px;
 font:italic 800 var(--cl-sec)/1.1 var(--fc);
 letter-spacing:.05em;text-transform:uppercase;
 color:var(--tx);margin:4px 0 0}
.px.p3d-clubs .p3d-clubs__body .sec .h{
 font-size:var(--cl-sec)!important}
.px.p3d-clubs .p3d-clubs__body .sec::before,
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__section::before{
 content:"";flex:none;width:4px;height:18px;
 border-radius:2px;background:var(--li);
 box-shadow:0 0 10px rgba(198,255,90,.55)}
.px.p3d-clubs .p3d-clubs__body .lb{
 font:800 var(--cl-label)/1.25 var(--fb);
 letter-spacing:.14em;text-transform:uppercase;
 color:var(--mu)}
.px.p3d-clubs .p3d-clubs__body .nm{
 font:700 var(--cl-name)/1.2 var(--fb);color:var(--tx)}
.px.p3d-clubs .p3d-clubs__body .t,
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__line{
 font:600 var(--cl-body)/1.45 var(--fb)}
.px.p3d-clubs .p3d-clubs__body .t.sm,
#app .px.p3d-clubs .p3d-clubs__body .t.sm{
 font-size:var(--cl-sub)!important;
 font-weight:600!important;line-height:1.4!important}
.px.p3d-clubs .p3d-clubs__body .tg{
 height:24px;padding:0 9px;
 font:700 11px/1 var(--fb);letter-spacing:.05em}
.px.p3d-clubs .p3d-clubs__status{
 font:600 13px/1.4 var(--fb);padding:0 16px 8px}
/* ---- cards / rows ---- */
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__clubbar,
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__home-card,
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__clash,
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__members-card,
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__members-head,
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__league-card,
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__find-note{
 position:relative;overflow:hidden;border-radius:18px;
 border:1px solid var(--ln);
 background:linear-gradient(180deg,#161F16,#0D120D);
 box-shadow:inset 0 1px 0 rgba(255,255,255,.07),
  0 12px 26px rgba(0,0,0,.45);
 padding:var(--cl-pad);gap:10px}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__hero-art{
 position:absolute;inset:0;width:100%;height:100%;
 object-fit:cover;object-position:78% 42%;
 opacity:.34;pointer-events:none;
 -webkit-mask-image:linear-gradient(90deg,
  transparent 30%,#000 88%);
 mask-image:linear-gradient(90deg,transparent 30%,#000 88%)}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__clubbar>*:not(.p3d-clubs__hero-art),
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__home-card>*:not(.p3d-clubs__hero-art){
 position:relative;z-index:1}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__medallion{
 width:46px;height:46px;flex:none;border-radius:14px;
 object-fit:cover;border:1px solid var(--ll);
 box-shadow:0 8px 18px rgba(0,0,0,.5)}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__crest{
 width:52px;height:52px;flex:none}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__item{
 min-height:64px;padding:12px 14px;gap:12px;
 border-radius:16px;border:1px solid var(--ln);
 background:linear-gradient(180deg,#161F16,#0D120D);
 box-shadow:inset 0 1px 0 rgba(255,255,255,.06),
  0 10px 22px rgba(0,0,0,.42)}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__item--mine{
 border-color:rgba(198,255,90,.5);
 background:linear-gradient(90deg,
  rgba(198,255,90,.16),rgba(198,255,90,.03) 55%),
  linear-gradient(180deg,#161F16,#0D120D);
 box-shadow:inset 3px 0 0 var(--li),
  0 10px 22px rgba(0,0,0,.42)}
.px.p3d-clubs .p3d-clubs__body .rk{
 width:40px;height:40px;flex:none;border-radius:50%;
 display:grid;place-items:center;
 background:rgba(237,239,232,.06);
 border:1px solid var(--ln);
 font:800 17px/1 var(--fb);color:var(--mu)}
.px.p3d-clubs .p3d-clubs__body .rk.t1{
 color:var(--go);border-color:var(--gl);
 background:rgba(247,210,80,.12);
 box-shadow:0 0 14px rgba(247,210,80,.25)}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__points{
 font:800 19px/1 var(--fb);font-style:normal;
 color:var(--li);white-space:nowrap}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__glyph{
 font-size:20px;color:var(--go);flex:none}
.px.p3d-clubs .p3d-clubs__body .lst{gap:8px}
.px.p3d-clubs .p3d-clubs__body .two{gap:14px}
.px.p3d-clubs .p3d-clubs__body .kv{
 padding:10px 2px;gap:12px}
.px.p3d-clubs .p3d-clubs__body .emp{
 gap:8px;padding:26px 18px;border-radius:18px;
 border:1px dashed rgba(198,255,90,.3);
 background:linear-gradient(180deg,#121A11,#0B0F0A)}
.px.p3d-clubs .p3d-clubs__body .emp .h{font-size:22px}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__empty-art{
 width:64px;height:64px;border-radius:18px;
 object-fit:cover;border:1px solid var(--ll)}
/* ---- buttons / inputs below top ---- */
.px.p3d-clubs .p3d-clubs__body .p3d-btn{
 font:italic 800 var(--cl-btn)/1 var(--fc);
 letter-spacing:.05em;min-height:46px;
 padding:0 18px;border-radius:14px;clip-path:none}
.px.p3d-clubs .p3d-clubs__body .b.s.p3d-btn{
 min-height:40px;font-size:13.5px;padding:0 14px}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-clubs .p3d-clubs__body .p3d-btn{min-height:40px}
 .px.p3d-clubs .p3d-clubs__body .b.s.p3d-btn{
  min-height:36px;font-size:12.5px}}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__input,
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__select{
 height:50px;min-height:50px;border-radius:14px;
 border:1px solid var(--ln);background:#0A0E09;
 font:600 16px var(--fb);padding:0 14px;color:var(--tx)}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__select{
 font-size:15px}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__input,
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__select{
  height:44px;min-height:44px}}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__input:focus,
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__select:focus{
 border-color:var(--li);outline:none;
 box-shadow:0 0 0 2px rgba(198,255,90,.25)}
/* ---- chat: panel, bubbles, host, compose ---- */
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__chat-head{
 display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__rules{
 flex:1 1 100%;font:600 var(--cl-sub)/1.45 var(--fb);
 color:var(--mu)}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__host{
 display:flex;align-items:center;gap:12px;
 padding:12px 14px;border-radius:16px;
 border:1px solid rgba(198,255,90,.38);
 border-left:3px solid var(--li);
 background:linear-gradient(90deg,
  rgba(198,255,90,.1),rgba(198,255,90,.02) 60%),
  #0D120D}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__host-disc{
 width:40px;height:40px;min-width:40px;flex:none;
 border-radius:50%;display:grid;place-items:center;
 background:rgba(198,255,90,.16);
 border:1px solid rgba(198,255,90,.55);color:var(--li);
 font:800 12px/1 var(--fb);letter-spacing:.05em}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__host-name{
 display:flex;align-items:center;gap:8px;flex-wrap:wrap;
 font:800 var(--cl-name)/1.2 var(--fb);color:var(--li)}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__host-badge{
 display:inline-flex;align-items:center;height:19px;
 padding:0 8px;border-radius:999px;background:var(--li);
 color:#101408;font:800 11px/1 var(--fb);
 letter-spacing:.07em;white-space:nowrap}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__host-sub{
 font:600 var(--cl-sub)/1.4 var(--fb);color:var(--mu)}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__chat-panel{
 display:flex;flex-direction:column;gap:12px;
 padding:var(--cl-pad);border-radius:18px;
 border:1px solid var(--ln);
 background:radial-gradient(90% 60% at 50% -10%,
  rgba(198,255,90,.07),rgba(0,0,0,0) 60%),
  linear-gradient(180deg,#161f16,#090C08);
 box-shadow:inset 0 1px 0 rgba(255,255,255,.06),
  0 12px 26px rgba(0,0,0,.45)}
@media (min-width:1000px){
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__chat-panel,
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__host,
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__chat-head{
  width:min(980px,100%);margin-inline:auto}}
.px.p3d-clubs .p3d-clubs__body .msgs{
 flex:none;min-height:0;overflow-y:auto;
 max-height:min(184px,24dvh);
 display:flex;flex-direction:column;gap:14px;padding:2px}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-clubs .p3d-clubs__body .msgs{max-height:64px}}
@media (min-width:1000px){
 .px.p3d-clubs .p3d-clubs__body .msgs{max-height:360px}}
.px.p3d-clubs .p3d-clubs__body .msg{
 display:flex;gap:10px;align-items:flex-start}
.px.p3d-clubs .p3d-clubs__body .msg .avw{
 width:38px;height:38px;flex:none;border-radius:50%;
 clip-path:none;display:grid;place-items:center;
 font:800 15px/1 var(--fb);color:var(--tx);
 box-shadow:0 0 0 2px rgba(198,255,90,.4),
  0 6px 14px rgba(0,0,0,.5)}
.px.p3d-clubs .p3d-clubs__body .msg .c{
 flex:1;min-width:0;gap:4px}
.px.p3d-clubs .p3d-clubs__body .msg.me .c{
 align-items:flex-end}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__msg-head{
 display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.px.p3d-clubs .p3d-clubs__body .msg .who{
 font:800 13px/1.25 var(--fb);color:var(--li);
 margin:0;overflow-wrap:anywhere}
.px.p3d-clubs .p3d-clubs__body .msg.me .who{color:var(--go)}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__uid{
 font:600 11.5px/1.25 var(--fb);color:var(--mu)}
.px.p3d-clubs .p3d-clubs__body .msg .bub{
 font:600 var(--cl-body)/1.45 var(--fb);color:var(--tx);
 padding:10px 13px;clip-path:none;overflow-wrap:anywhere;
 border-radius:4px 16px 16px 16px;
 border:1px solid var(--ln);
 background:linear-gradient(180deg,#1B2518,#10160E);
 max-width:min(640px,100%);align-self:flex-start}
.px.p3d-clubs .p3d-clubs__body .msg.me .bub{
 align-self:flex-end;border-radius:16px 4px 16px 16px;
 border-color:rgba(198,255,90,.45);
 background:linear-gradient(180deg,
  rgba(198,255,90,.3),rgba(198,255,90,.13))}
.px.p3d-clubs .p3d-clubs__body .sys{
 align-self:center;font:600 12px/1.35 var(--fb);
 color:var(--mu);padding:5px 12px;
 border:1px solid var(--ln);border-radius:999px;
 background:rgba(237,239,232,.04);text-align:center}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__actions{
 display:inline-flex;gap:6px;margin:0}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__mini{
 min-height:28px;padding:0 11px;border-radius:999px;
 border:1px solid var(--ln);
 background:rgba(237,239,232,.05);color:var(--mu);
 font:700 11px/1 var(--fb);letter-spacing:.06em;
 text-transform:uppercase;text-decoration:none;
 clip-path:none}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__compose{
 position:static;display:flex;gap:8px;
 align-items:center;padding:8px;border-radius:16px;
 border:1px solid var(--ln);
 background:rgba(9,12,8,.96);
 box-shadow:0 -8px 22px rgba(0,0,0,.4)}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__compose .p3d-btn{
 flex:none;min-width:88px;min-height:50px}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__clubbar{
  flex-wrap:nowrap;padding:8px 12px;gap:10px;
  align-items:center}
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__clubbar .p3d-clubs__medallion,
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__chat-head .p3d-clubs__medallion{
  width:34px;height:34px;border-radius:10px}
 .px.p3d-clubs .p3d-clubs__body--chat .p3d-clubs__clubbar{
  display:none}
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__chat-head{
  flex-wrap:nowrap;gap:10px}
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__rules{
  flex:1 1 auto;min-width:0;font-size:11.5px;
  white-space:nowrap;overflow:hidden;
  text-overflow:ellipsis}
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__compose .p3d-btn{
  min-height:44px;min-width:78px}
 .px.p3d-clubs .p3d-clubs__body .msgs{gap:10px}
 .px.p3d-clubs .p3d-clubs__body .msg .avw{
  width:34px;height:34px}
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__host{
  padding:9px 12px}
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__host-disc{
  width:34px;height:34px;min-width:34px}}
/* ---- home clash race / members ---- */
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__race-row{
 display:flex;align-items:center;gap:10px;
 font:700 var(--cl-name)/1.25 var(--fb)}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__race-pts{
 margin-left:auto;font:800 15px/1 var(--fb);
 color:var(--tx);white-space:nowrap}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__race-bar{
 height:8px;border-radius:999px;overflow:hidden;
 background:#283528}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__race-fill{
 height:100%;border-radius:999px;
 background:linear-gradient(90deg,#78B81C,#C6FF5A)}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__race-fill--other{
 background:#5A6B52}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__member-row{
 min-height:56px;padding:6px 2px;gap:10px;
 flex-wrap:wrap}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__member-row .c{
 flex:1 1 118px;min-width:104px}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__member-row .avw{
 width:42px;height:42px;flex:none;border-radius:50%;
 clip-path:none}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__member-pts{
 font:800 14px/1 var(--fb);color:var(--li);
 padding:6px 9px;border-radius:999px;
 border:1px solid rgba(198,255,90,.35);
 background:rgba(198,255,90,.08);white-space:nowrap}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__msg-btn{
 width:40px;height:40px;border-radius:12px;font-size:16px}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__member-row{
  min-height:46px;padding:4px 2px}
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__member-row .avw{
  width:36px;height:36px}
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__item{
  min-height:56px;padding:9px 12px}
 .px.p3d-clubs .p3d-clubs__body .p3d-clubs__msg-btn{
  width:34px;height:34px}}
/* ---- challenges / find ---- */
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__challenge-form{
 display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__challenge-form .p3d-clubs__select{
 flex:1 1 150px;min-width:0}
.px.p3d-clubs .p3d-clubs__body .cin{
 flex:1 1 auto;min-width:0}
.px.p3d-clubs .p3d-clubs__body .p3d-clubs__full{
 font:800 12px/1 var(--fb);letter-spacing:.08em;
 color:var(--mu);padding:8px 10px}
/* ---- popups (below-top surfaces too) ---- */
.px.p3d-clubs .p3d-clubs__pop .dh .h{
 font:italic 800 22px/1.05 var(--fc)}
.px.p3d-clubs .p3d-clubs__pop .db{gap:12px}
.px.p3d-clubs .p3d-clubs__pop .note,
.px.p3d-clubs .p3d-clubs__pop .t{
 font:600 14px/1.45 var(--fb)}
.px.p3d-clubs .p3d-clubs__pop .lb{
 font:800 11px/1.25 var(--fb);letter-spacing:.14em}
.px.p3d-clubs .p3d-clubs__pop .p3d-clubs__input{
 height:50px;min-height:50px;border-radius:14px;
 font:600 16px var(--fb);padding:0 14px}
.px.p3d-clubs .p3d-clubs__pop .p3d-btn{
 font:italic 800 15px/1 var(--fc);min-height:46px;
 padding:0 18px;border-radius:14px;clip-path:none}
@media (prefers-reduced-motion:reduce){
 .px.p3d-clubs .p3d-clubs__body *{
  animation:none!important;transition:none!important}}
`;

function ensureStyle(doc) {
    ensureOverlayStyles(doc);
    if (doc.getElementById(STYLE_ID)) {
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

    /** Step460L: shipped design art (existing slots only,
     *  decorative). Null when the slot has no art, so the
     *  caller keeps its glyph/text fallback. */
    _art(slot, className) {
        const url = slotUrl(slot);
        if (!url) return null;
        const img = this._el("img", className);
        img.setAttribute?.("src", url);
        img.setAttribute?.("alt", "");
        img.setAttribute?.("aria-hidden", "true");
        img.setAttribute?.("loading", "lazy");
        img.setAttribute?.("decoding", "async");
        img.setAttribute?.("data-brand-slot", slot);
        guardBrandImage(img, slot, this.doc);
        return img;
    }

    /** Step460L: exactly ONE disclosed AI host strip on
     *  the chat tab. The host is the single automated
     *  "8Ball Host" from World/Global chat (shared
     *  identity, AI HOST badge) - not a player, never a
     *  match opponent, and no other AI persona is drawn
     *  anywhere on this page. Club chat itself is the
     *  members' own lines; the strip says so plainly. */
    _hostStrip(el) {
        const strip = el("div", "p3d-clubs__host");
        strip.setAttribute?.("role", "note");
        strip.setAttribute?.("aria-label",
            `${AI_HOST_NAME}, ${AI_HOST_BADGE}: automated ` +
            "host in World chat, not a player");
        const disc = el("span", "p3d-clubs__host-disc", "AI");
        disc.setAttribute?.("aria-hidden", "true");
        const words = el("span", "c f1");
        words.style.gap = "2px";
        const nameRow = el("span", "p3d-clubs__host-name");
        nameRow.append(
            el("span", null, AI_HOST_NAME),
            el("span", "p3d-clubs__host-badge",
                AI_HOST_BADGE));
        words.append(nameRow, el("span",
            "p3d-clubs__host-sub",
            "Automated World-chat host - not a player, " +
            "never plays matches."));
        strip.append(disc, words);
        return strip;
    }

    _tabs() {
        const el = (t, c, x) => this._el(t, c, x);
        const tabs = el("div", "tb p3d-clubs__tabs");
        tabs.setAttribute?.("role", "tablist");
        // Step 241 (A9): roving tabindex + arrow keys; one
        // shared panel (bodyEl, wired in _build).
        this._tabUid ||= tabUid("p3d-clubs");
        const ids = ["home", "chat", "members",
            "leaderboard", "find"];
        const buttons = [];
        for (const [id, label] of [["home", "Club"],
                ["chat", "Chat"],
                ["members", "Members"],
                ["leaderboard", "Leaderboard"],
                ["find", "Find clubs"]]) {
            const b = el("button",
                "p3d-clubs__tab" +
                (this.tab === id ? " on p3d-clubs__tab--on" : ""),
                label);
            b.type = "button";
            b.id = `${this._tabUid}-tab-` +
                `${(this._tabButtonSets?.[id] || []).length}-${id}`;
            b.setAttribute?.("role", "tab");
            b.setAttribute?.("aria-controls",
                `${this._tabUid}-panel`);
            paintTab(b, this.tab === id);
            b.addEventListener("click", () => {
                const from = ids.indexOf(this.tab);
                this.tab = id;
                this._tabChosen = true;
                this._render();
                // Step455F: body swaps in from tab direction.
                if (this.bodyEl && from !== ids.indexOf(id)) {
                    swapIn(this.bodyEl,
                        ids.indexOf(id) > from
                            ? "forward" : "back");
                }
            });
            (this._tabButtonSets ||= {})[id] ||= [];
            this._tabButtonSets[id].push(b);
            (this.tabButtons ||= {})[id] =
                this.tabButtons[id] || b;
            buttons.push(b);
            tabs.appendChild(b);
        }
        wireTabKeys(buttons, (i) => {
            this.tab = ids[i];
            this._tabChosen = true;
            this._render();
        });
        const byId = {};
        ids.forEach((id, i) => { byId[id] = buttons[i]; });
        this._tabIndicator =
            addTabIndicator(this.doc, tabs, byId);
        return tabs;
    }

    _paintTabs() {
        this._tabIndicator?.slide(this.tab);
        for (const id of ["home", "chat", "members", "leaderboard",
                "find"]) {
            for (const b of this._tabButtonSets?.[id] || []) {
                b.className = "p3d-clubs__tab" +
                    (this.tab === id
                        ? " on p3d-clubs__tab--on" : "");
                paintTab(b, this.tab === id);
            }
        }
        labelTabPanel(this.bodyEl,
            this.tabButtons?.[this.tab]);
        // Step421C1: design page titles per tab
        // (FinalClubMembers / FinalClubFind), not CLUBS
        // for every tab.
        if (this.titleEl) {
            this.titleEl.textContent = {
                home: "CLUBS", chat: "CLUB CHAT",
                members: "CLUB MEMBERS",
                leaderboard: "CLUB LEADERBOARD",
                find: "FIND A CLUB"
            }[this.tab] || "CLUBS";
        }
    }

    _popup(title) {
        const el = (t, c, x) => this._el(t, c, x);
        const wrap = el("div",
            "ly ov p3d-clubs__pop p3d-clubs__pop--hide");
        const dlg = el("section", "dlg cut");
        dlg.setAttribute?.("role", "dialog");
        dlg.setAttribute?.("aria-modal", "true");
        dlg.setAttribute?.("aria-label", title);
        const head = el("header", "dh");
        const titleEl = el("h2", "h", title);
        const close = el("button", "x", "\u2715");
        close.type = "button";
        close.setAttribute?.("aria-label", "Close");
        close.addEventListener("click", () =>
            this._hidePopup(pop));
        head.append(titleEl, close);
        const body = el("div", "db");
        const foot = el("div", "df");
        dlg.append(head, body, foot);
        wrap.appendChild(dlg);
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
        pop.wrap.className = "ly ov p3d-clubs__pop";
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
            "ly ov p3d-clubs__pop p3d-clubs__pop--hide";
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

    _build() {
        ensureStyle(this.doc);
        ensureProtoTheme();

        const el = (t, c, x) => this._el(t, c, x);

        this.element = el("div",
            "px ly pg bgx p3d-scrim p3d-scrim--show p3d-clubs");
        if (typeof window !== "undefined") {
            this._unwatchProtoFit = watchProtoFit(this.element);
        }
        this.card = el("div", "p3d-panel p3d-clubs__card");

        const head = el("header", "pt pt--social");
        this.topBar = protoTopBar(this.doc, {
            onWallet: this.onWallet,
            onNotifications: this.onNotifications
        });
        const titleRow = el("div", "ptitle");
        this.backButton = el("button", "bk cut");
        this.backButton.setAttribute("aria-label", "Back");
        this.backButton.appendChild(
            el("span", "bk-label", "Back"));
        this.backButton.type = "button";
        this.backButton.addEventListener("click", () => {
            // Leaving the screen drops the live listeners
            // and the club room (Steps 191, 195);
            // refresh() on re-entry binds and joins again.
            this.close();
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });
        this.tabButtons = {};
        this._tabButtonSets = {};
        this.titleEl = el("h1",
            "h p3d-clubs__title", "CLUBS");
        titleRow.append(this.backButton, this.titleEl,
            this._tabs());
        head.append(this.topBar.element, titleRow);
        const pst = el("div", "pst");
        pst.appendChild(this._tabs());

        this.bodyEl = el("div", "pbd p3d-clubs__body");
        wireTabPanel(this.bodyEl, this.tabButtons?.[this.tab],
            `${this._tabUid}-panel`);
        this.statusEl = el("div", "p3d-clubs__status");
        this.statusEl.setAttribute?.("aria-live", "polite");

        // Apply popup (prototype club-apply): real club row,
        // Join club is the existing join call.
        this.applyPop = this._popup("Join club");
        this.applyBody = this.applyPop.body;
        this.applyJoinButton = el("button",
            "b l w p3d-btn", "Join club");
        this.applyJoinButton.type = "button";
        this.applyJoinButton.addEventListener("click", () => {
            const id = this._applyClubId;
            this._hidePopup(this.applyPop);
            if (id) this._joinClub(id);
        });
        const applyCancel = el("button", "b q p3d-btn", "Cancel");
        applyCancel.type = "button";
        applyCancel.addEventListener("click",
            () => this._hidePopup(this.applyPop));
        this.applyPop.foot.append(
            this.applyJoinButton, applyCancel);

        // Create popup (prototype club-create): the real API
        // takes a name only, so tag/crest/level fields with
        // no backing are not rendered.
        this.createPop = this._popup("Create club");
        this.createNote = el("div", "note",
            "One club per player. You become its Leader.");
        this.createInput = el("input",
            "in p3d-clubs__input");
        this.createInput.type = "text";
        this.createInput.placeholder = "Club name";
        this.createInput.setAttribute?.(
            "aria-label", "New club name");
        this.createInput.setAttribute?.("maxlength", "50");
        const nameLabel = el("label", "c");
        nameLabel.append(el("span", "lb", "Club name"),
            this.createInput);
        this.createPop.body.append(this.createNote, nameLabel);
        const create = el("button",
            "b l p3d-btn", "CREATE CLUB");
        create.type = "button";
        create.addEventListener("click", () => {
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
        this.createButton = create;
        const createCancel = el("button", "b q p3d-btn", "Cancel");
        createCancel.type = "button";
        createCancel.addEventListener("click",
            () => this._hidePopup(this.createPop));
        this.createPop.foot.append(create, createCancel);

        this.card.append(head, pst, this.bodyEl, this.statusEl);
        this.element.append(this.card, this.applyPop.wrap,
            this.createPop.wrap);
        this._paintTabs();
        this._render();
    }

    _openApply(entry) {
        const el = (t, c, x) => this._el(t, c, x);
        this._applyClubId = entry.clubId || entry.id;
        this.applyBody.replaceChildren();
        const card = el("div", "cut on pad r wr");
        const words = el("div", "c f1");
        words.append(
            el("span", "h", entry.name || "Club"),
            el("span", "t sm m",
                `${entry.members ?? "?"} of ` +
                `${entry.capacity ?? 50} members \u00b7 ` +
                `${entry.weeklyPoints ?? 0} pts this week`));
        const emblem = el("span", "p3d-club-emblem");
        emblem.style.width = "48px"; emblem.style.height = "48px";
        emblem.style.display = "inline-flex"; emblem.style.flex = "none";
        paintClubEmblem(emblem, entry.clubId || entry.id || entry.name);
        card.append(emblem, words);
        this.applyBody.append(card,
            el("div", "note",
                this.myClub
                    ? `You're in ${this.myClub.name}. ` +
                      "Joining another club leaves this one."
                    : "Joining is instant. One club per player."));
        this.applyJoinButton.disabled = false;
        this._showPopup(this.applyPop);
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
        if (wasEmpty) {
            // Drop the "No messages yet" placeholder.
            while (this._chatListEl.firstChild) {
                this._chatListEl.removeChild(
                    this._chatListEl.firstChild);
            }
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
            const emp = this._el("div", "emp");
            const head = this._el("div", "h", "No messages yet");
            const sub = this._el("div",
                "t m p3d-clubs__line p3d-clubs__dim",
                "No messages yet \u2014 say hello to your club.");
            emp.append(head, sub);
            this._chatListEl.appendChild(emp);
        }
        return removed;
    }

    _status(text, tone = "") {
        if (!this.statusEl) {
            return;
        }
        this.statusEl.textContent = text || "";
        this.statusEl.className = "p3d-clubs__status" +
            (tone ? ` p3d-clubs__status--${tone}` : "");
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

    _clubBar(el) {
        if (!this.myClub) return null;
        const bar = el("div",
            "cut gd pad r wr p3d-clubs__clubbar");
        const hero = this._art("background-lounge-hall",
            "p3d-clubs__hero-art");
        if (hero) bar.appendChild(hero);
        const words = el("div", "c f1");
        const rankAt = this.leaderboard.findIndex(
            (c) => (c.clubId || c.id) === this.myClub.id);
        const titleRow = el("span", "r wr");
        titleRow.append(el("span", "h", this.myClub.name));
        if (rankAt >= 0) {
            titleRow.appendChild(
                el("span", "tg g", `Rank #${rankAt + 1}`));
        }
        words.append(titleRow, el("span", "t sm m",
            `${this.myClub.memberCount ?? "?"} of ` +
            `${this.myClub.capacity ?? 50} members` +
            (Number.isInteger(this.myClub.onlineCount)
                ? ` \u00b7 ${this.myClub.onlineCount} online`
                : "") +
            (Number.isFinite(this.myClub.weeklyPoints)
                ? ` \u00b7 ${this.myClub.weeklyPoints} pts this week`
                : ` \u00b7 ${this.myClub.wins ?? 0} wins`)));
        const medallion = el("span", "p3d-clubs__medallion p3d-club-emblem");
        medallion.style.width = "46px"; medallion.style.height = "46px";
        medallion.style.display = "inline-flex"; medallion.style.flex = "none";
        paintClubEmblem(medallion, this.myClub.id || this.myClub.name);
        bar.append(medallion, words);
        const role = this._myRole();
        if (role) {
            const me = (this.myClub.members || []).find(
                (m) => m.userId === this.myUserId);
            bar.appendChild(el("span", "tg l",
                `You: ${me?.roleLabel || role}`));
        }
        return bar;
    }

    _render() {
        if (!this.bodyEl) {
            return;
        }
        const el = (t, c, x) => this._el(t, c, x);
        const cap = this._captureRenderFocus();
        // Step453C: rebuilding bodyEl clamped the page
        // scroll to 0 (probe 180->0 P+L); keep the place.
        const scrollTop = this.bodyEl.scrollTop || 0;
        const cardScroll = this.card?.scrollTop || 0;
        const restoreScroll = () => {
            if (scrollTop > 0 &&
                    this.bodyEl.scrollTop !== scrollTop) {
                this.bodyEl.scrollTop = scrollTop;
            }
            if (cardScroll > 0 && this.card &&
                    this.card.scrollTop !== cardScroll) {
                this.card.scrollTop = cardScroll;
            }
        };
        this._paintTabs();
        // Step460L: tab class for below-top density
        // (landscape chat hides the club bar row).
        this.bodyEl.className =
            `pbd p3d-clubs__body p3d-clubs__body--${this.tab}`;
        this.bodyEl.replaceChildren();

        if (this.state === "loading") {
            this.bodyEl.appendChild(el("div",
                "t m p3d-clubs__line p3d-clubs__dim",
                "Loading clubs\u2026"));
            this._pendingRenderFocus = cap;
            restoreScroll();
            return;
        }

        if (this.state === "error" || !this.ws5Client) {
            // Step449C cycle17: retry in place, like every
            // sibling scope page (Seasons Step447C) - "try
            // again from the lobby" was a dead end here.
            const emp = el("div", "emp");
            emp.append(el("div", "h", "Clubs unavailable"),
                el("div", "t m p3d-clubs__line",
                    "Clubs could not be loaded. " +
                    "Check your connection and try again."));
            this.retryButton = el("button",
                "b s l p3d-btn p3d-clubs__retry", "RETRY");
            this.retryButton.type = "button";
            this.retryButton.addEventListener("click", () => {
                this._retryFocus = true;
                this.refresh();
            });
            emp.appendChild(this.retryButton);
            this.bodyEl.appendChild(emp);
            if (this._retryFocus) {
                this._retryFocus = false;
                this.retryButton.focus?.();
            }
            this._restoreRenderFocus(cap);
            restoreScroll();
            return;
        }

        const bar = this._clubBar(el);
        if (bar && this.tab !== "leaderboard" &&
                this.tab !== "home" &&
                this.tab !== "members" &&
                this.tab !== "find") {
            this.bodyEl.appendChild(bar);
        }

        if (this.tab === "home") this._renderHomeTab(el);
        else if (this.tab === "chat") this._renderChatTab(el);
        else if (this.tab === "members") this._renderMembersTab(el);
        else if (this.tab === "leaderboard") {
            this._renderLeaderboardTab(el);
        } else this._renderFindTab(el);
        this._restoreRenderFocus(cap);
        restoreScroll();
    }

    /**
     * One club-chat row, shared by the history render and
     * the live append (Step 195) so both draw identically -
     * including Report/Block on another member's line.
     * Text only, never markup.
     */
    _chatRow(message) {
        const el = (t, c, x) => this._el(t, c, x);
        // Step460L: a server host line (kind system + the
        // one shared host name, isAiHostMessage) renders
        // as the disclosed AI HOST card, Global parity -
        // never as a player row, no Report/Block, no UID.
        if (isAiHostMessage(message)) {
            const row = el("div",
                "msg p3d-clubs__msg p3d-clubs__msg--ai-host");
            row.setAttribute?.("aria-label",
                `${AI_HOST_NAME}, AI host message`);
            const disc = el("span",
                "p3d-clubs__host-disc", "AI");
            disc.setAttribute?.("aria-hidden", "true");
            const col = el("div", "c");
            const head = el("span", "p3d-clubs__msg-head");
            head.append(
                el("span", "who p3d-clubs__name",
                    AI_HOST_NAME),
                el("span", "p3d-clubs__host-badge",
                    AI_HOST_BADGE));
            const node = el("span", "bub");
            node.textContent = message.body;
            col.append(head, node);
            row.append(disc, col);
            return row;
        }
        if (message.kind === "system") {
            return el("div",
                "sys p3d-clubs__msg " +
                "p3d-clubs__msg--system",
                message.body);
        } else {
            const mine = this.myUserId &&
                message.userId === this.myUserId;
            const row = el("div",
                "msg p3d-clubs__msg" +
                (mine ? " me" : ""));
            const av = el("span", "cut avw",
                (message.username || "P")
                    .slice(0, 1).toUpperCase());
            paintAvatar(av, message.avatar,
                (message.username || "P")
                    .slice(0, 1).toUpperCase());
            av.style = av.style || {};
            av.style.setProperty?.("--s", "3.2em");
            av.style.textAlign = "center";
            const col = el("div", "c");
            const node = el("span", "bub");
            // Text only, never markup (S7 pin).
            node.textContent = message.body;
            // Step455D: UID beside the name in club chat
            // (no player card here; member list parity).
            // Step460L: name and UID are separate spans
            // (name 13/800 lime, UID 11.5 muted) so the
            // head never wraps into a squeezed column.
            const chatUid = displayUid(message.publicUid,
                message.userId);
            const head = el("span", "p3d-clubs__msg-head");
            head.appendChild(el("span",
                "who p3d-clubs__name",
                message.username || "Player"));
            if (chatUid) {
                head.appendChild(el("span",
                    "p3d-clubs__uid", `UID ${chatUid}`));
            }
            col.append(head, node);
            row.append(av, col);
            // Report / Block another member (Steps
            // 186-187, Global parity): player speech
            // only, never your own - username match
            // is case-insensitive and read at render
            // time (Step 184), and a userId match
            // counts too when a payload carries one.
            // Unknown identity keeps the buttons; the
            // server refuses your own
            // (CANNOT_REPORT_OWN / CANNOT_BLOCK_SELF).
            // Report additionally needs the public
            // message id the history carries - without
            // one there is no real route to hit, so no
            // button is drawn.
            if (message.kind === "message" &&
                typeof message.username === "string" &&
                message.username.trim() !== "" &&
                !mine &&
                !isOwnChatMessage(message,
                    this._currentUsername())) {
                const actions = el("span",
                    "p3d-clubs__actions");
                if (typeof message.id === "string" &&
                    message.id !== "") {
                    const report = el("button",
                        "b q s p3d-clubs__mini", "Report");
                    report.type = "button";
                    report.setAttribute?.("aria-label",
                        `Report message by ${message.username}`);
                    report.addEventListener("click", () => {
                        this._reportMessage(message.id);
                    });
                    actions.appendChild(report);
                }
                const block = el("button",
                    "b q s p3d-clubs__mini", "Block");
                block.type = "button";
                block.setAttribute?.("aria-label",
                    `Block ${message.username}`);
                block.addEventListener("click", () => {
                    this._blockAuthor(message.username);
                });
                actions.appendChild(block);
                // Step460L: chips sit in the name head,
                // not as giant side buttons squeezing
                // the bubble (portrait word-per-line).
                head.appendChild(actions);
            }
            return row;
        }
    }

    /**
     * Final Clubs landing: my-club card, Club Clash race,
     * members. Real server figures only - no invented
     * online counts, points or presence (the payload has
     * none); wins are the race score the server sends.
     */
    _renderHomeTab(el) {
        if (!this.myClub) {
            const emp = el("div", "emp");
            const empArt = emptyArtEl(this.doc, "club", 64);
            empArt.className += " p3d-clubs__empty-art";
            if (empArt) emp.appendChild(empArt);
            emp.append(el("div", "h", "No club yet"),
                el("div", "t m p3d-clubs__line",
                    "Find a club to join, or start your own."));
            const find = el("button", "b l p3d-btn",
                "FIND CLUBS");
            find.type = "button";
            find.addEventListener("click", () => {
                this.tab = "find";
                this._tabChosen = true;
                this._render();
            });
            emp.appendChild(find);
            this.bodyEl.appendChild(emp);
            return;
        }
        const club = this.myClub;
        const go = (tab) => () => {
            this.tab = tab;
            this._tabChosen = true;
            this._render();
        };
        const card = el("div",
            "cut on pad c p3d-clubs__home-card");
        const hero = this._art("background-lounge-hall",
            "p3d-clubs__hero-art");
        if (hero) card.appendChild(hero);
        const head = el("div", "r");
        head.style.gap = "1em";
        // Step 249 (223a #2): the drawn crest icon, not the
        // star-glyph placeholder. Decorative (aria-hidden
        // inside protoIcon); the club name beside it is the
        // label. No club-uploaded emblem exists in the
        // payload, so none is claimed.
        const crest = el("span", "p3d-clubs__crest p3d-club-emblem");
        crest.style.width = "64px"; crest.style.height = "64px";
        crest.style.display = "inline-flex"; crest.style.flex = "none";
        paintClubEmblem(crest, club.id || club.name);
        const nameCol = el("span", "c f1");
        const name = el("span", "h",
            String(club.name || "My club").toUpperCase());
        name.style.setProperty?.("--z", "2.6em");
        const count = Number.isFinite(club.memberCount)
            ? club.memberCount
            : (Array.isArray(club.members)
                ? club.members.length : 0);
        nameCol.append(name, el("span", "t sm m",
            `My club · ${count} of ` +
            `${club.capacity ?? 50} members` +
            (Number.isInteger(club.onlineCount)
                ? ` · ${club.onlineCount} online` : "") +
            (Number.isFinite(club.weeklyPoints)
                ? ` · ${club.weeklyPoints} pts this week`
                : "")));
        head.append(crest, nameCol);
        const actions = el("div", "r");
        actions.style.gap = ".6em";
        const chatBtn = el("button", "b l f1 p3d-btn",
            "CLUB CHAT");
        chatBtn.type = "button";
        chatBtn.style.minHeight = "44px";
        chatBtn.addEventListener("click", go("chat"));
        const membersBtn = el("button", "b q f1 p3d-btn",
            "MEMBERS");
        membersBtn.type = "button";
        membersBtn.style.minHeight = "44px";
        membersBtn.addEventListener("click", go("members"));
        actions.append(chatBtn, membersBtn);
        card.append(head, actions);
        const grid = el("div", "p3d-clubs__home-grid");
        grid.appendChild(card);

        // Club Clash: weekly race from the leaderboard.
        const clash = el("div",
            "cut pad c p3d-clubs__clash");
        const clashHead = el("div", "r sb");
        const clashTitle = el("span", "h", "CLUB CLASH");
        clashTitle.style.setProperty?.("--z", "2.2em");
        clashHead.appendChild(clashTitle);
        if (this.league && this.league.weekEnd) {
            clashHead.appendChild(el("span",
                "t sm p3d-clubs__countdown",
                clashCountdown(this.league.weekEnd)));
        }
        clash.append(clashHead, el("span", "t sm m",
            "Weekly club race. Club challenge win = " +
            "100 points, playing = 25."));
        const rows = (Array.isArray(this.leaderboard)
            ? [...this.leaderboard].sort((a, b) =>
                (b.weeklyPoints || 0) -
                (a.weeklyPoints || 0)) : []).slice(0, 3);
        const maxWins = Math.max(1,
            ...rows.map((r) => r.weeklyPoints || 0));
        if (!rows.length) {
            clash.appendChild(el("span", "t sm m",
                "No club race standings yet."));
        }
        for (const row of rows) {
            const mine = row.clubId === club.id;
            const line = el("div",
                "r sb p3d-clubs__race-row");
            line.append(
                el("span", mine ? "lm" : null,
                    `${row.name || "Club"}` +
                    (mine ? " · your club" : "")),
                el("span", "p3d-clubs__race-pts",
                    `${(row.weeklyPoints ?? 0)
                        .toLocaleString("en-US")} pts`));
            const bar = el("div", "p3d-clubs__race-bar");
            const fill = el("div",
                "p3d-clubs__race-fill" +
                (mine ? "" : " p3d-clubs__race-fill--other"));
            fill.style.width =
                `${Math.round(((row.weeklyPoints || 0) /
                    maxWins) * 100)}%`;
            bar.appendChild(fill);
            clash.append(line, bar);
        }
        grid.appendChild(clash);

        // Members (presence is not in the payload, so no
        // online claim - role only, as the server sends).
        // Step 249 (223a #2): CHALLENGE / WATCH actions on
        // each member row of this landing card, like the
        // design's members block. CHALLENGE only opens the
        // private-duel compose (nothing sent); WATCH asks
        // the server, which refuses honestly when the
        // member is not in a watchable match. Neither
        // button claims the member is online. Own row gets
        // no actions; a button renders only when main3d
        // wired its callback.
        const membersCard = el("div",
            "cut pad c p3d-clubs__members-card");
        membersCard.appendChild(el("span", "lb",
            Number.isInteger(club.onlineCount)
                ? "Members online" : "Members"));
        const members = Array.isArray(club.members)
            ? club.members.slice(0, 5) : [];
        if (!members.length) {
            membersCard.appendChild(el("span", "t sm m",
                "Member list is still loading."));
        }
        for (const member of members) {
            const row = el("div", "r p3d-clubs__member-row");
            row.style.gap = "8px";
            row.style.alignItems = "center";
            const av = el("span", "cut avw",
                (member.username || "P")
                    .slice(0, 1).toUpperCase());
            paintAvatar(av, member.avatar,
                (member.username || "P")
                    .slice(0, 1).toUpperCase());
            av.style.setProperty?.("--s", "40px");
            av.style.display = "grid";
            av.style.placeItems = "center";
            const col = el("span", "c f1");
            const roleWord = member.roleLabel ||
                ({ owner: "Leader",
                    co_leader: "Co-Leader",
                    officer: "Officer",
                    member: "Member" })[member.role] ||
                "Member";
            col.append(
                el("span", "nm",
                    member.username ||
                    (displayUid(member.publicUid,
                        member.userId)
                        ? `UID ${displayUid(member.publicUid, member.userId)}`
                        : "Player")),
                el("span", "t sm m",
                    roleWord + (member.presence
                        ? ` · ${member.presence}` : "") +
                    (member.username &&
                        displayUid(member.publicUid,
                            member.userId)
                        ? ` · UID ${displayUid(member.publicUid, member.userId)}`
                        : "")));
            const dot = el("span",
                "p3d-clubs__dot" +
                (member.playing
                    ? " p3d-clubs__dot--match"
                    : member.online
                        ? " p3d-clubs__dot--on" : ""));
            dot.setAttribute?.("aria-hidden", "true");
            row.append(av, dot, col);
            const isSelf = member.userId != null &&
                this.myUserId != null &&
                String(member.userId) ===
                    String(this.myUserId);
            if (!isSelf && member.username) {
                if (typeof this.onChallengeMember ===
                        "function" &&
                        member.presence !== "offline" &&
                        !member.playing) {
                    const challenge = el("button",
                        "b s l p3d-btn p3d-clubs__member-act",
                        "CHALLENGE");
                    challenge.type = "button";
                    challenge.setAttribute?.("aria-label",
                        `Challenge ${member.username}`);
                    challenge.addEventListener("click",
                        () => this.onChallengeMember(member));
                    row.appendChild(challenge);
                }
                if (typeof this.onWatchMember ===
                        "function" && member.playing) {
                    const watch = el("button",
                        "b s q p3d-btn p3d-clubs__member-act",
                        "WATCH");
                    watch.type = "button";
                    watch.setAttribute?.("aria-label",
                        `Watch ${member.username}'s match`);
                    watch.addEventListener("click",
                        () => this.onWatchMember(member));
                    row.appendChild(watch);
                }
                if (typeof this.onMessageMember ===
                        "function") {
                    const msg = el("button",
                        "p3d-clubs__msg-btn", "\u2709");
                    msg.type = "button";
                    msg.setAttribute?.("aria-label",
                        `Message ${member.username}`);
                    msg.addEventListener("click",
                        () => this.onMessageMember(member));
                    row.appendChild(msg);
                }
            }
            membersCard.appendChild(row);
        }
        const allBtn = el("button", "b q w p3d-btn",
            "ALL MEMBERS");
        allBtn.type = "button";
        allBtn.style.minHeight = "44px";
        allBtn.addEventListener("click", go("members"));
        membersCard.appendChild(allBtn);
        grid.appendChild(membersCard);
        this.bodyEl.appendChild(grid);
        // Incoming club challenges surface on the landing
        // too - a member must not miss one behind a tab.
        this._renderChallenges(el);
    }

    _renderChatTab(el) {
        if (!this.myClub) {
            const emp = el("div", "emp");
            const empArt = emptyArtEl(this.doc, "club", 64);
            empArt.className += " p3d-clubs__empty-art";
            if (empArt) emp.appendChild(empArt);
            emp.append(el("div", "h", "Club chat"),
                el("div", "t m p3d-clubs__line",
                    "Join a club first - club chat lives " +
                    "here. See FIND CLUBS."));
            this.bodyEl.appendChild(emp);
            return;
        }
        // Step460L: game-like chat head (shipped
        // world-chat medallion + section title + the
        // real member count when the payload has it),
        // rules as one slim line, then exactly one
        // disclosed AI host strip.
        const chatHead = el("div", "p3d-clubs__chat-head");
        const medallion = el("span", "p3d-clubs__medallion p3d-club-emblem");
        medallion.style.width = "46px"; medallion.style.height = "46px";
        medallion.style.display = "inline-flex"; medallion.style.flex = "none";
        paintClubEmblem(medallion, this.myClub.id || this.myClub.name);
        chatHead.appendChild(medallion);
        chatHead.appendChild(el("div",
            "sec p3d-clubs__section", "CLUB CHAT"));
        const memberCount = Number.isInteger(
            this.myClub.memberCount)
            ? this.myClub.memberCount
            : (Array.isArray(this.myClub.members)
                ? this.myClub.members.length : null);
        if (memberCount !== null) {
            chatHead.appendChild(el("span", "tg l",
                `${memberCount} members`));
        }
        chatHead.appendChild(el("div", "p3d-clubs__rules",
            "Same rules as Global Chat: text only, max 200 " +
            "characters, no links, no wallet addresses."));
        this.bodyEl.appendChild(chatHead);
        // Standing rule: no coins UI. The coin gift
        // request/donate cards are not rendered (backend
        // ledger dormant, methods kept for a future
        // Sir decision).
        const panel = el("div", "p3d-clubs__chat-panel");
        const msgs = el("div", "msgs");
        // Live-hide removal targets (Step 191): rebuilt on
        // every chat render, id -> row.
        this._chatListEl = msgs;
        this._chatNodes = new Map();
        if (this.chatMessages.length === 0) {
            const emp = el("div", "emp");
            const empArt = emptyArtEl(this.doc, "club", 64);
            empArt.className += " p3d-clubs__empty-art";
            if (empArt) emp.appendChild(empArt);
            emp.append(el("div", "h", "No messages yet"),
                el("div", "t m p3d-clubs__line p3d-clubs__dim",
                    "No messages yet \u2014 say hello to your club."));
            msgs.appendChild(emp);
        } else {
            for (const message of this.chatMessages) {
                const row = this._chatRow(message);
                if (typeof message.id === "string" &&
                    message.id !== "") {
                    this._chatNodes.set(message.id, row);
                }
                msgs.appendChild(row);
            }
        }
        panel.appendChild(msgs);
        const compose = el("div",
            "cin p3d-clubs__row p3d-clubs__compose");
        this.chatInput = el("input", "in p3d-clubs__input");
        this.chatInput.type = "text";
        this.chatInput.placeholder = "Message your club… (max 200 characters)";
        this.chatInput.setAttribute?.("aria-label", "Message club chat");
        this.chatInput.setAttribute?.("maxlength", "200");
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
        const send = el("button", "b l p3d-btn", "SEND");
        send.type = "button";
        send.addEventListener("click", () => this._sendChat());
        compose.append(this.chatInput, send);
        panel.appendChild(compose);
        this.bodyEl.appendChild(panel);
        // Step460L: the one disclosed host strip sits
        // under the chat panel so messages + compose are
        // first on every ratio (landscape especially).
        this.bodyEl.appendChild(this._hostStrip(el));
        // Latest message in view inside the panel list.
        const toBottom = () => {
            if (msgs) msgs.scrollTop = msgs.scrollHeight;
        };
        if (typeof requestAnimationFrame === "function") {
            requestAnimationFrame(toBottom);
        } else {
            toBottom();
        }
        this._renderChallenges(el);
    }

    _renderMembersTab(el) {
        if (!this.myClub) {
            this.bodyEl.appendChild(el("div",
                "p3d-clubs__line p3d-clubs__dim",
                "You are not in a club yet - see FIND CLUBS."));
            return;
        }
        // Step353 batch7 (FinalClubMembersP/L): club header,
        // disc + name + role subline rows (53px pitch), manage
        // buttons on their OWN row below the name - the old
        // .li flex row squeezed name/avatar under OFFICER /
        // MEMBER / KICK. Presence, weekly points and the
        // online count render only when the payload carries
        // them; nothing is invented.
        const club = this.myClub;
        const head = el("div",
            "cut pad c p3d-clubs__members-head");
        const count = Number.isInteger(club.memberCount)
            ? club.memberCount
            : (Array.isArray(club.members)
                ? club.members.length : null);
        const sub = [count !== null
            ? `${count} of ${club.capacity ?? 50} members`
            : null,
            Number.isInteger(club.onlineCount)
                ? `${club.onlineCount} online` : null,
            Number.isFinite(club.weeklyPoints)
                ? `${club.weeklyPoints} pts this week` : null]
            .filter(Boolean).join(" \u00b7 ");
        head.append(
            el("span", "h p3d-clubs__members-club",
                (club.name || "Your club").toUpperCase()),
            el("span", "t sm m", sub),
            el("span", "t sm m",
                "Points are this week's: 10 per win."));
        // Step421C1: landscape list left, club card +
        // FIND ANOTHER/LEAVE right (FinalClubMembersL);
        // portrait stacks card, list, sticky footer.
        const cols = el("div", "p3d-clubs__cols");
        const main = el("div", "p3d-clubs__main");
        const side = el("div", "p3d-clubs__side");
        cols.append(main, side);
        side.appendChild(head);
        this.bodyEl.appendChild(cols);
        const myRole = this._myRole();
        const canManage = myRole === "owner" ||
            myRole === "co_leader";
        const roleOrder = { owner: 0, co_leader: 1,
            officer: 2, member: 3 };
        const roleNames = { owner: "Leader",
            co_leader: "Co-leader", officer: "Officer",
            member: "Member" };
        const members = (Array.isArray(club.members)
            ? [...club.members] : [])
            .sort((a, b) =>
                (roleOrder[a.role] ?? 3) -
                (roleOrder[b.role] ?? 3));
        const list = el("div", "lst p3d-clubs__members-list");
        for (const member of members) {
            const isSelf = member.userId != null &&
                this.myUserId != null &&
                String(member.userId) ===
                    String(this.myUserId);
            const memberUid = displayUid(
                member.publicUid, member.userId);
            const name = member.username ||
                (memberUid ? `UID ${memberUid}` : "Player");
            const card = el("div",
                "p3d-clubs__item p3d-clubs__member-card" +
                (isSelf ? " p3d-clubs__item--mine" : ""));
            const row = el("div",
                "r p3d-clubs__member-row");
            const av = el("span",
                "cut avw p3d-clubs__member-av",
                name.slice(0, 1).toUpperCase());
            paintAvatar(av, member.avatar,
                name.slice(0, 1).toUpperCase());
            const presence = isSelf ? "that\u2019s you"
                : (typeof member.presence === "string" &&
                        member.presence
                    ? member.presence
                    : member.playing ? "in a match"
                    : member.online ? "available"
                    : member.online === false
                        ? "offline" : null);
            const col = el("span", "c f1 p3d-clubs__member-col");
            col.append(
                el("span", "nm p3d-clubs__member-name", name),
                el("span", "t sm m",
                    (member.roleLabel ||
                        roleNames[member.role] || "Member") +
                    (presence ? ` \u00b7 ${presence}` : "") +
                    (memberUid && member.username
                        ? ` \u00b7 UID ${memberUid}` : "")));
            const dot = el("span",
                "p3d-clubs__dot" +
                (member.playing ||
                        presence === "in a match"
                    ? " p3d-clubs__dot--match"
                    : member.online ||
                            presence === "available"
                        ? " p3d-clubs__dot--on" : ""));
            dot.setAttribute?.("aria-hidden", "true");
            row.append(av, dot, col);
            if (Number.isFinite(member.weeklyPoints)) {
                row.appendChild(el("span",
                    "p3d-clubs__member-pts",
                    `+${member.weeklyPoints}`));
            }
            if (!isSelf && member.username &&
                    typeof this.onChallengeMember ===
                        "function" &&
                    presence !== "offline" &&
                    presence !== "in a match") {
                const challenge = el("button",
                    "b s l p3d-btn p3d-clubs__member-act",
                    "CHALLENGE");
                challenge.type = "button";
                challenge.setAttribute?.("aria-label",
                    `Challenge ${member.username}`);
                challenge.addEventListener("click",
                    () => this.onChallengeMember(member));
                row.appendChild(challenge);
            } else if (!isSelf && member.username &&
                    typeof this.onWatchMember === "function" &&
                    presence === "in a match") {
                const watch = el("button",
                    "b s q p3d-btn p3d-clubs__member-act",
                    "WATCH");
                watch.type = "button";
                watch.setAttribute?.("aria-label",
                    `Watch ${member.username}'s match`);
                watch.addEventListener("click",
                    () => this.onWatchMember(member));
                row.appendChild(watch);
            }
            if (!isSelf && member.username &&
                    typeof this.onMessageMember ===
                        "function") {
                const msg = el("button",
                    "p3d-clubs__msg-btn", "\u2709");
                msg.type = "button";
                msg.setAttribute?.("aria-label",
                    `Message ${member.username}`);
                msg.addEventListener("click",
                    () => this.onMessageMember(member));
                row.appendChild(msg);
            }
            card.appendChild(row);
            if (canManage && !isSelf &&
                member.role !== "owner") {
                const manage = el("div",
                    "p3d-clubs__row p3d-clubs__member-manage");
                for (const [role, label] of [
                    ["co_leader", "CO-LEADER"],
                    ["officer", "OFFICER"],
                    ["member", "MEMBER"]
                ]) {
                    if (member.role === role) continue;
                    if (myRole !== "owner" &&
                        role === "co_leader") continue;
                    const button = el("button",
                        "b s q p3d-btn p3d-clubs__manage-btn",
                        label);
                    button.type = "button";
                    button.addEventListener("click", () =>
                        this._setRole(member.userId, role));
                    manage.appendChild(button);
                }
                const kick = el("button",
                    "b s d p3d-btn p3d-clubs__manage-btn",
                    "KICK");
                kick.type = "button";
                kick.addEventListener("click", () =>
                    this._kick(member.userId));
                manage.appendChild(kick);
                card.appendChild(manage);
            }
            list.appendChild(card);
        }
        main.appendChild(list);
        if (count !== null && count > members.length) {
            main.appendChild(el("div",
                "t sm m p3d-clubs__members-more",
                `${count - members.length} more member` +
                `${count - members.length === 1 ? "" : "s"}`));
        }
        const foot = el("div",
            "p3d-clubs__row p3d-clubs__members-foot");
        const find = el("button", "b q p3d-btn",
            "FIND ANOTHER CLUB");
        find.type = "button";
        find.addEventListener("click", () => {
            this.tab = "find";
            this._tabChosen = true;
            this._render();
        });
        const leave = el("button",
            "b s d p3d-btn p3d-btn--leave",
            "LEAVE CLUB");
        leave.type = "button";
        leave.addEventListener("click", () => this._leaveClub());
        foot.append(find, leave);
        cols.appendChild(foot);
        const reqSec = el("div", "sec");
        reqSec.appendChild(el("span", "h", "Join requests"));
        this.bodyEl.appendChild(reqSec);
        const reqEmp = el("div", "emp");
        reqEmp.append(el("div", "h", "No requests"),
            el("div", "t m",
                "Joining is instant, so there are no join " +
                "requests to review."));
        this.bodyEl.appendChild(reqEmp);
        const roleSec = el("div", "sec");
        roleSec.appendChild(
            el("span", "h", "What each role can do"));
        this.bodyEl.appendChild(roleSec);
        const roles = el("div", "c");
        for (const [role, desc] of [
            ["Leader", "Everything, including handing over"],
            ["Co-Leader", "Promote, kick, edit club info"],
            ["Officer", "Kick members, start club duels"],
            ["Member", "Chat, score, join club duels"]
        ]) {
            const row = el("div", "kv");
            row.append(el("span", "tg g", role),
                el("span", "t sm m", desc));
            roles.appendChild(row);
        }
        this.bodyEl.appendChild(roles);
    }

    _renderLeaderboardTab(el) {
        const two = el("div", "two");
        two.style = two.style || {};
        two.style.setProperty?.("--cols", "1fr 1.2fr");
        const left = el("div", "c");
        const bar = this._clubBar(el);
        if (bar) left.appendChild(bar);
        const leagueCard = el("div",
            "cut gd pad c p3d-clubs__league-card");
        leagueCard.appendChild(el("span", "h",
            "WEEKLY CLUB LEAGUE"));
        const league = this.league;
        if (league) {
            // Standing rule: no coins UI - coin prizes and
            // the claim button are not rendered (backend
            // dormant). Points race only.
            leagueCard.appendChild(el("span", "t m",
                `Week ${league.weekStart} to ${league.weekEnd}. ` +
                "Club challenge win = 100 points, " +
                "playing = 25."));
        } else {
            leagueCard.appendChild(el("span", "t m",
                "Weekly league is loading or unavailable."));
        }
        left.appendChild(leagueCard);
        const entries = league && Array.isArray(league.entries)
            ? league.entries : [];
        if (league && !entries.length) {
            left.appendChild(el("div", "t m",
                "No club points yet this week - throw a " +
                "club challenge from the CHAT tab."));
        }
        for (const entry of entries) {
            const mine = this.myClub &&
                this.myClub.id === entry.clubId;
            const row = el("div", "li p3d-clubs__item" +
                (mine ? " me p3d-clubs__item--mine" : ""));
            const words = el("span", "f1 c");
            words.append(el("span", "nm",
                `#${entry.place} ${entry.name}` +
                (mine ? " \u00b7 your club" : "")),
                el("span", "t sm m",
                    `${entry.wins} wins \u00b7 ` +
                    `${entry.members} members`));
            row.append(el("span",
                "rk" + (entry.place === 1 ? " t1" : ""),
                String(entry.place)), words,
                el("span", "p3d-clubs__points",
                    String(entry.points)));
            left.appendChild(row);
        }

        const right = el("div", "c");
        const sec = el("div", "sec");
        sec.appendChild(el("span", "h",
            "CLUB LEADERBOARD \u00b7 ALL TIME"));
        right.appendChild(sec);
        if (this.leaderboard.length === 0) {
            const emp = el("div", "emp");
            const empArt = emptyArtEl(this.doc, "club", 64);
            empArt.className += " p3d-clubs__empty-art";
            if (empArt) emp.appendChild(empArt);
            emp.append(el("div", "h", "No clubs yet"),
                el("div", "t m",
                    "No clubs yet \u2014 create the first " +
                    "one in FIND CLUBS."));
            right.appendChild(emp);
        }
        this.leaderboard.forEach((entry, i) => {
            const id = entry.clubId || entry.id;
            const mine = this.myClub && this.myClub.id === id;
            const row = el("div", "li p3d-clubs__item" +
                (mine ? " me p3d-clubs__item--mine" : ""));
            const words = el("span", "f1 c");
            words.append(el("span", "nm",
                `${entry.name}${mine ? " \u00b7 your club" : ""}`),
                el("span", "t sm m",
                    `${entry.members ?? "?"} members \u00b7 ` +
                    `${entry.matches ?? 0} matches`));
            const emblem = el("span", "p3d-club-emblem");
            emblem.style.width = "36px"; emblem.style.height = "36px";
            emblem.style.display = "inline-flex"; emblem.style.flex = "none";
            paintClubEmblem(emblem, id || entry.name);
            row.append(el("span", "rk" + (i === 0 ? " t1" : ""),
                String(i + 1)), emblem, words,
                el("span", "p3d-clubs__points",
                    String(entry.wins ?? 0)));
            right.appendChild(row);
        });
        two.append(left, right);
        this.bodyEl.appendChild(two);
    }

    _renderFindTab(el) {
        // Step421C1: landscape list left, search column
        // right (FinalClubFindL); portrait search first.
        const cols = el("div", "p3d-clubs__cols");
        const main = el("div", "p3d-clubs__main");
        const side = el("div", "p3d-clubs__side");
        cols.append(main, side);
        this.bodyEl.appendChild(cols);
        const top = el("div", "r wr");
        const searchRow = el("div", "cin f1 p3d-clubs__row");
        this.searchInput = el("input", "in p3d-clubs__input");
        this.searchInput.type = "text";
        this.searchInput.placeholder =
            "Search clubs by name";
        this.searchInput.value = this.searchQuery || "";
        this.searchInput.setAttribute?.(
            "aria-label", "Search clubs by name");
        this.searchInput.addEventListener("keydown", (e) => {
            if (e && e.key === "Enter") this._search();
        });
        // Live search (design has no SEARCH button).
        this.searchInput.addEventListener("input", () => {
            clearTimeout(this._searchTimer);
            this._searchTimer = setTimeout(
                () => this._search(), 300);
        });
        searchRow.append(this.searchInput);
        top.appendChild(searchRow);
        if (!this.myClub) {
            const openCreate = el("button", "b y p3d-btn",
                "+ Create club");
            openCreate.type = "button";
            openCreate.addEventListener("click", () => {
                this.createNote.textContent =
                    "One club per player. You become its Leader.";
                if (this.createButton) {
                    this.createButton.disabled = false;
                }
                this._showPopup(this.createPop);
            });
            top.appendChild(openCreate);
        }
        side.appendChild(top);
        // Step353 batch7 (FinalClubFindP/L): the you're-in
        // line, FULL state and START YOUR OWN CLUB door.
        if (this.myClub) {
            side.appendChild(el("div",
                "cut pad p3d-clubs__find-note t sm",
                `You\u2019re in ${this.myClub.name || "a club"}. ` +
                "Joining another club leaves this one."));
        }
        // Own club never listed in results (design).
        const list = (this.searchResults ||
            this.leaderboard).filter((entry) =>
                !this.myClub ||
                (entry.clubId || entry.id) !==
                    this.myClub.id);
        const countRow = el("div", "r sb");
        countRow.appendChild(el("span", "lb",
            this.searchResults
                ? `${list.length} club(s) found.`
                : `${list.length} clubs \u00b7 recommended, ` +
                  "best first."));
        main.appendChild(countRow);
        if (!list.length) {
            const emp = el("div", "emp");
            const empArt = emptyArtEl(this.doc, "club", 64);
            empArt.className += " p3d-clubs__empty-art";
            if (empArt) emp.appendChild(empArt);
            emp.append(el("div", "h", "No clubs found"),
                el("div", "t m",
                    "No other clubs yet \u2014 create " +
                    "the first one below."));
            main.appendChild(emp);
        }
        const lst = el("div", "lst");
        for (const entry of list) {
            const id = entry.clubId || entry.id;
            const mine = this.myClub && this.myClub.id === id;
            const row = el("div", "li p3d-clubs__item" +
                (mine ? " me p3d-clubs__item--mine" : ""));
            const words = el("span", "f1 c");
            words.append(el("span", "nm",
                `${entry.name}${mine ? " \u00b7 your club" : ""}`),
                el("span", "t sm m",
                    `${entry.members ?? entry.memberCount ?? "?"} ` +
                    `of ${Number.isInteger(entry.capacity) ? entry.capacity : 50} members` +
                    (Number.isFinite(entry.weeklyPoints)
                        ? ` \u00b7 ${entry.weeklyPoints} pts this week`
                        : ` \u00b7 ${entry.wins ?? 0} wins`)));
            const findArt = el("span", "p3d-clubs__medallion p3d-club-emblem");
            findArt.style.width = "46px"; findArt.style.height = "46px";
            findArt.style.display = "inline-flex"; findArt.style.flex = "none";
            paintClubEmblem(findArt, id || entry.name);
            row.append(findArt, words);
            const capacity = Number.isInteger(entry.capacity)
                ? entry.capacity
                : (Number.isInteger(entry.maxMembers)
                    ? entry.maxMembers : 50);
            const full = Number.isInteger(entry.members)
                ? entry.members >= capacity
                : (Number.isInteger(entry.memberCount) &&
                    entry.memberCount >= capacity);
            if (full && !mine) {
                row.appendChild(el("span",
                    "p3d-clubs__full", "FULL"));
            } else if (!mine) {
                const join = el("button", "b s l p3d-btn",
                    "JOIN");
                join.type = "button";
                join.disabled = this._acting.has(`join:${id}`);
                join.addEventListener("click", () =>
                    this._openApply(entry));
                row.appendChild(join);
            }
            lst.appendChild(row);
        }
        main.appendChild(lst);
        const startOwn = el("button",
            "b q p3d-btn p3d-clubs__find-start",
            "START YOUR OWN CLUB");
        startOwn.type = "button";
        startOwn.addEventListener("click", () => {
            this.createNote.textContent = this.myClub
                ? "One club per player - leave " +
                    `${this.myClub.name || "your club"} first, ` +
                    "then start your own."
                : "One club per player. You become its Leader.";
            // Step435C cycle9: already in a club, CREATE
            // CLUB is honestly disabled (leave first),
            // not a bright button the server refuses.
            if (this.createButton) {
                this.createButton.disabled = Boolean(this.myClub);
            }
            this._showPopup(this.createPop);
        });
        side.appendChild(startOwn);
    }

    _renderChallenges(el) {
        this.bodyEl.appendChild(
            el("div", "sec p3d-clubs__section", "CLUB VS CLUB CHALLENGES"));
        this.bodyEl.appendChild(
            el("div", "p3d-clubs__line p3d-clubs__dim",
                "Friendly club matches — no entry fee. Wins earn " +
                "weekly league points. Accept is one tap on the card."));
        const form = el("div",
            "p3d-clubs__row p3d-clubs__challenge-form");
        this.targetSelect = el("select", "in p3d-clubs__select");
        const others = this.leaderboard.filter(
            (c) => (c.clubId || c.id) !== this.myClub.id);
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
        this.formatSelect = el("select", "in p3d-clubs__select");
        for (const format of CLUB_CHALLENGE_FORMATS) {
            const option = el("option", null, format);
            option.value = format;
            this.formatSelect.appendChild(option);
        }
        const throwButton = el("button", "b s y p3d-btn", "THROW CHALLENGE");
        throwButton.type = "button";
        throwButton.addEventListener("click", () =>
            this._throwChallenge());
        form.append(this.targetSelect, this.formatSelect, throwButton);
        this.bodyEl.appendChild(form);

        if (this.challenges.length === 0) {
            this.bodyEl.appendChild(
                el("div", "p3d-clubs__line p3d-clubs__dim",
                    "No open club challenges for your club yet."));
        }
        for (const challenge of this.challenges) {
            const card = el("div", "cut pad r sb p3d-clubs__item");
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
            if (challenge.status === "open") {
                card.appendChild(
                    el("div", "p3d-clubs__line p3d-clubs__dim",
                        challenge.toClubId === this.myClub.id
                            ? "Incoming challenge"
                            : "Outgoing challenge"));
            }
            card.appendChild(
                el("div", "p3d-clubs__line",
                    challengeText(challenge, nameOf)));
            if (challenge.status === "open" &&
                challenge.toClubId === this.myClub.id) {
                const row = el("div", "p3d-clubs__row");
                const acceptBtn = el("button", "b s l p3d-btn", "ACCEPT");
                acceptBtn.type = "button";
                acceptBtn.addEventListener("click", () =>
                    this._acceptChallenge(challenge.id));
                row.appendChild(acceptBtn);
                card.appendChild(row);
            }
            if (challenge.status === "accepted") {
                const row = el("div", "p3d-clubs__row");
                for (const winnerId of [
                    challenge.fromClubId, challenge.toClubId
                ]) {
                    const won = el("button", "b s q p3d-btn",
                        `${this._nameOf(winnerId)} WON`);
                    won.type = "button";
                    won.disabled = this._acting.has(
                        `result:${challenge.id}`);
                    won.addEventListener("click", () =>
                        this._recordResult(challenge, winnerId));
                    row.appendChild(won);
                }
                card.appendChild(row);
            }
            this.bodyEl.appendChild(card);
        }
    }

}
