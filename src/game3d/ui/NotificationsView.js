import { ensureOverlayStyles } from "./overlayPrimitive.js";
import { ensureProtoTheme, watchProtoFit } from "./protoTheme.js";
import { tabUid, paintTab, wireTabKeys, wireTabPanel, labelTabPanel } from "./tablist.js";
import { protoTopBar } from "./protoPage.js";
import { emptyArtEl } from "./resourceArt.js";

// ============================================================
// NOTIFICATIONS VIEW (2026-12-13, plan P5)
// ============================================================
//
// In-app notifications, display-only: the list, the unread
// badge, mark-read on open and per item. A page like
// GlobalChatView: opaque, from the top, full-screen on a phone.
//
// ---- THE SERVER DECIDES ----
// The list comes from GET /api/notifications (newest first,
// plus the unread count). Live arrivals come on the socket
// (notification:new) - they only nudge the list; the list
// itself is always refetched on entry, so a missed emit costs
// a badge, not a notification. Marking read goes through
// POST /api/notifications/:id/read (one) or /read-all (all).
//
// ---- WHAT IS RENDERED ----
// Only the fields the server sends: kind, title, body, the
// challenge / match it is about, readAt, createdAt. A payload
// carrying anything else (a hidden point, a balance, a fee)
// is rendered as nothing - the row is built from the known
// keys only, with textContent throughout, never innerHTML.
//
// ---- DEEP LINKS (Wave 13) ----
// Every row carries the server's deepLink {view, id}: tapping
// a row marks it read and hands the link to onNavigate,
// which main3d routes to the screen that already exists for
// it (friends, clubs, seasons, invite, challenges, lobby).
// The view is allowlisted here as well as on the server, so
// a payload naming some other screen navigates nowhere. A
// row from before deep links existed derives its link from
// its kind and subject ids, exactly as the server does.

const STYLE_ID = "pool3d-notifications-style";

const CSS = `
/* Step 293 (2026-12-22): dead notifications head/eyebrow removed (status-bad kept: dynamic); provably selector-only in production, no dynamic construction. */
.p3d-notifications {
    --nt-lime: var(--arena-lime, #C6FF5A);
    --nt-gold: var(--arena-gold, #F7D250);
    --nt-text: var(--arena-text, #eef1e8);
    --nt-dim: rgba(237, 239, 232, 0.52);
    --nt-line: rgba(237, 239, 232, 0.08);
    --nt-display: var(--arena-font-display, system-ui, sans-serif);
    --nt-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.55);
}
.p3d-notifications__card {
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
    color: var(--nt-text);
}
.p3d-notifications__title {
    font-family: var(--nt-display);
    font-size: 32px;
    line-height: 1;
    letter-spacing: 0.02em;
}
.p3d-notifications__badge {
    font-family: var(--nt-body);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: var(--nt-lime);
}
.p3d-notifications__list {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-right: 4px;
    min-height: 0;
}
.p3d-notifications__item {
    border: 1px solid var(--nt-line);
    border-radius: 10px;
    padding: 10px 12px;
    font-family: var(--nt-body);
    font-size: 14px;
    line-height: 1.45;
    text-align: left;
    background: transparent;
    color: var(--nt-text);
    cursor: pointer;
}
.p3d-notifications__item--unread {
    border-color: rgba(198, 255, 90, 0.4);
}
.p3d-notifications__kind {
    font-size: 11px;
    letter-spacing: 0.18em;
    color: var(--nt-dim);
}
.p3d-notifications__item--unread .p3d-notifications__kind {
    color: var(--nt-lime);
}
.p3d-notifications__body {
    margin-top: 4px;
    overflow-wrap: anywhere;
}
.p3d-notifications__time {
    color: var(--nt-dim);
    font-size: 11px;
    margin-top: 4px;
}
.p3d-notifications__empty {
    font-family: var(--nt-body);
    font-size: 14px;
    color: var(--nt-dim);
    padding: 24px 4px;
}
.p3d-notifications__status {
    min-height: 18px;
    font-family: var(--nt-body);
    font-size: 13px;
    color: var(--nt-dim);
    margin: 8px 0;
}
.p3d-notifications__status--bad { color: #ff7a7a; }
@media (max-width: 560px) {
    .p3d-notifications__card {
        height: 100vh;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(16px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-notifications__card { height: 100dvh; max-height: 100vh; }
    }
    /* Step496 (FinalNotificationsP): at 28px the title
       measured 227px into the 194px left beside
       Mark all read and ellipsised to NOTIFICATI...
       Design title rect is 204.7 wide, one line. */
    .px.p3d-notifications .ptitle > .h.p3d-notifications__title {
        font-size: 25px; letter-spacing: 0;
        white-space: nowrap; }
    .p3d-notifications .p3d-btn { min-height: 44px; }
}

/* Wave 26 B16: prototype mail page over the real list. */
.px.p3d-notifications { display:flex; flex-direction:column; }
/* Step431C FinalNotificationsP/L: tabs sentence case */
#app .px.p3d-notifications .tb button,#app .px.p3d-notifications .sg button{text-transform:none;letter-spacing:.01em}
.px:not(.P) .pst { display:none; }
.px .p3d-notifications__card { width:100%; max-width:none; height:100%; max-height:none; padding:0; border:0; border-radius:0; background:transparent; display:flex; flex-direction:column; overflow:hidden; }
.px .p3d-notifications__list { gap:.4em; padding:0; }
.px .p3d-notifications__item { border:0; border-radius:0; padding:.7em 1em; background:rgba(237,239,232,.05); font:600 1.3em/1.35 var(--fb); }
.px .p3d-notifications__item--unread { box-shadow:inset 2px 0 0 var(--go); }
.px .p3d-notifications__kind { font:700 max(11px,1.15em)/1 var(--fc); letter-spacing:.08em; color:var(--mu); }
.px .p3d-notifications__item--unread .p3d-notifications__kind { color:var(--li); }
.px .p3d-notifications__body { margin:0; }
.px .p3d-notifications__time { font-size:max(11px,1.15em); color:var(--mu); margin:0; }
.px .p3d-notifications__badge { font:700 max(11px,1.15em)/1 var(--fc); letter-spacing:.08em; text-transform:uppercase; color:var(--mu); }
.px .p3d-notifications__status { font:600 max(11px,1.2em)/1.4 var(--fb); color:var(--mu); margin:0; min-height:0; }
.px .p3d-notifications__empty { font:600 1.3em/1.35 var(--fb); color:var(--mu); }
.px .p3d-btn { min-height:max(41px,3.2em); padding:0 1em; font:800 1.35em/1 var(--fc); letter-spacing:.05em; text-transform:uppercase; border-radius:0; clip-path:polygon(.5em 0,100% 0,100% calc(100% - .5em),calc(100% - .5em) 100%,0 100%,0 .5em); }

/* Step 328 Batch C: design density (rows ~84px, not ~150-190px),
   rounded green-black surfaces, lime #c6ff5a. px units on purpose:
   the proto em scale is 9px in phone landscape and 17px on desktop,
   so em sizing is what stretched/shrank this screen. Screen-scoped. */
.px.p3d-notifications .pbd { gap:10px; padding:12px 14px 28px; }
.px.p3d-notifications .tb { gap:6px; }
.px.p3d-notifications .tb button { height:36px; padding:0 14px;
    font-size:14px; border:1px solid rgba(237,239,232,.16);
    border-radius:999px; color:#a9b2a2; }
.px.p3d-notifications .tb button.on { background:#c6ff5a;
    border-color:#c6ff5a; color:#0b0f05; }
.px.p3d-notifications .p3d-notifications__badge { font-size:12px; }
.px.p3d-notifications .p3d-btn { min-height:36px; padding:0 14px;
    font-size:13px; border-radius:10px; clip-path:none; }
.px.p3d-notifications .sec .h { font-size:13px; letter-spacing:.1em; }
.px.p3d-notifications .p3d-notifications__list { gap:8px; }
.px.p3d-notifications .p3d-notifications__item { display:flex;
    align-items:center; gap:12px; min-height:84px; padding:8px 12px;
    border-radius:14px; background:#161f16;
    border:1px solid rgba(237,239,232,.08); font-size:14px; }
.px.p3d-notifications .p3d-notifications__item--unread {
    border-color:rgba(198,255,90,.45); box-shadow:none;
    background:#161f16; }
.px.p3d-notifications .p3d-notifications__item > .h.go {
    flex:none; width:40px; height:40px; display:grid;
    place-items:center; border-radius:50%; background:#20291a;
    color:#c6ff5a; font-size:18px; }
.px.p3d-notifications .p3d-notifications__item .f1.c { gap:2px; min-width:0; }
.px.p3d-notifications .p3d-notifications__item .nm {
    font-size:15px; line-height:1.2; white-space:nowrap;
    overflow:hidden; text-overflow:ellipsis; }
.px.p3d-notifications .p3d-notifications__body { font-size:13px;
    line-height:1.3; display:-webkit-box; -webkit-line-clamp:3;
    -webkit-box-orient:vertical; overflow:hidden; }
.px.p3d-notifications .p3d-notifications__kind { font-size:11px;
    letter-spacing:.12em; }
.px.p3d-notifications .p3d-notifications__item > .c:last-child {
    gap:6px; align-items:flex-end; flex:none; }
.px.p3d-notifications .p3d-notifications__time { font-size:12px; }
.px.p3d-notifications .p3d-notifications__action { height:26px;
    padding:0 10px; border-radius:999px; font-size:11px; }
/* The stray detail card is not in the design; the row itself is
   the tap target (same mark-read + deep link), so it stays in the
   DOM for its Open control but never takes layout space. */
.px.p3d-notifications .two { display:block; }
.px.p3d-notifications .two > .cut { display:none; }
@media (min-width:700px) {
    /* Phone-landscape design on desktop: capped width, list in
       two columns, never a ~1300px stretched row. */
    .px.p3d-notifications .pbd { width:100%; max-width:980px;
        margin-inline:auto; padding:14px 18px 28px; }
    .px.p3d-notifications .p3d-notifications__list {
        display:grid; grid-template-columns:1fr 1fr;
        align-content:start; }
    .px.p3d-notifications .p3d-notifications__list .sec {
        grid-column:1 / -1; }
}
@media (orientation:landscape) and (max-height:560px) {
    /* Step432C cycle6 (FinalNotificationsL): design is
       TWO columns; the list scrolls clear of the dock
       (Step421C1 padding), so 3-col squeeze is gone. */
    .px.p3d-notifications .p3d-notifications__list {
        grid-template-columns:repeat(2,minmax(0,1fr)); }
}
/* Step341 Notifications: task page (no tab bar in main3d),
   r16 rows, entrance + press, reduced-motion off. */
@keyframes p3d341-not-in { from { opacity:0; transform:translateY(8px); } }
.px .p3d-notifications__item { border-radius:16px; min-height:64px;
  animation:p3d341-not-in .22s ease both; }
.px button:active { transform:scale(.985); }
.px.p3d-notifications .p3d-notifications__item > .h.go{position:relative}
.p3d-notifications__unread-dot{position:absolute;top:2px;right:2px;
 width:9px;height:9px;border-radius:50%;background:#f7d250;
 box-shadow:0 0 0 2px #161f16}
.px.p3d-notifications .tb button{flex:1 1 0;min-width:0}
/* Step355B (FinalNotificationsP/L): segmented bar in .pst
   (P) / title row (L), Mark all read beside the title,
   rows = 40px icon disc + title/time + body + action pill
   below-left, unread dot on the disc. */
.px.p3d-notifications .p3d-notifications__markall{
  margin-left:auto;flex:none;min-height:44px;padding:0 4px;
  background:none;border:0;cursor:pointer;color:var(--li);
  font:700 13px/1 var(--fb);white-space:nowrap}
.px.p3d-notifications .p3d-notifications__markall:disabled{
  color:var(--mu);cursor:default;opacity:.55}
.px.p3d-notifications .ptitle .tb{margin-left:12px}
.p3d-notifications__badge--sr{position:absolute;width:1px;
  height:1px;overflow:hidden;clip:rect(0 0 0 0);
  white-space:nowrap}
.px.p3d-notifications .pbd{padding:4px 16px 28px;gap:8px}
.px.p3d-notifications .sec{margin:8px 0 2px}
#app .px.p3d-notifications .sec .h{font-family:var(--fb) !important;
  font-style:normal !important;font-weight:700;font-size:11px;
  letter-spacing:.14em;color:var(--mu)}
.px.p3d-notifications .p3d-notifications__item{
  align-items:flex-start;min-height:0;padding:14px;
  border-radius:16px;gap:12px}
.px.p3d-notifications .p3d-notifications__item > .h.go{
  width:40px;height:40px;font-size:17px;margin-top:2px}
.px.p3d-notifications .p3d-notifications__titlerow{
  display:flex;align-items:baseline;gap:10px;min-width:0;
  width:100%;justify-content:flex-start;align-self:stretch}
.px.p3d-notifications .p3d-notifications__item .f1.c{
  align-items:stretch;gap:2px}
.px.p3d-notifications .p3d-notifications__titlerow .nm{
  flex:1 1 auto;min-width:0;font-size:15px;font-weight:700}
.px.p3d-notifications .p3d-notifications__time{
  flex:none;font-size:12px;color:var(--mu)}
.px.p3d-notifications .p3d-notifications__item{text-align:left}
.px.p3d-notifications .p3d-notifications__item .f1.c{
  flex:1 1 auto;min-width:0}
.px.p3d-notifications .p3d-notifications__titlerow .nm{
  text-align:left}
.px.p3d-notifications .p3d-notifications__body{
  font-size:13px;line-height:1.4;color:var(--mu);
  white-space:normal;overflow-wrap:anywhere}
.px.p3d-notifications .p3d-notifications__action{
  align-self:flex-start;height:38px;padding:0 16px;
  display:inline-grid;place-items:center;border-radius:999px;
  background:var(--li);color:#070a07;font:800 12.5px/1 var(--fc);
  letter-spacing:.05em;margin-top:8px}
@media (min-width:700px){
 .px.p3d-notifications .pbd{max-width:none;
  padding:6px clamp(16px,3vw,48px) 28px}
}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-notifications .p3d-notifications__markall{
  margin-left:8px}
 .px.p3d-notifications .pbd{padding:2px 14px 20px}
}
@media (prefers-reduced-motion: reduce) {
  .px .p3d-notifications__item { animation:none !important; }
  .px button { transition:none !important; } }


/* Step385C: design action radius ~12 (not pill), token
   card shadow on rows. */
.px.p3d-notifications .p3d-notifications__action{border-radius:12px}
.px.p3d-notifications .p3d-notifications__item{
 box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 10px 22px rgba(0,0,0,.42)}
.px.p3d-notifications .ptitle .bk::before{content:"‹";
  font:800 28px/1 system-ui,sans-serif;color:#EEF1E8}
/* Step396: back glyph literal (was literal escape text) and the
   title can never slide under the back button. */
.px.p3d-notifications .ptitle .bk{flex:none}
.px.p3d-notifications .ptitle .h{min-width:0;
 overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* Step421C1: per-type icon discs, ACCEPT/DECLINE row
   actions, landscape list scrolls clear of the tab bar
   (3rd row was clipped under it). */
.px.p3d-notifications .p3d-notifications__actions{
 display:flex;gap:8px;margin-top:8px;flex-wrap:wrap}
.px.p3d-notifications .p3d-notifications__actions
 .p3d-notifications__action{margin-top:0;border:0;cursor:pointer}
.px.p3d-notifications .p3d-notifications__action--quiet{
 background:rgba(237,239,232,.08);color:var(--tx);
 border:1px solid var(--ln)}
.px.p3d-notifications .p3d-notifications__action:disabled{
 opacity:.55;cursor:default}
.px.p3d-notifications .pbd{overflow-y:auto;min-height:0;
 padding-bottom:calc(96px + env(safe-area-inset-bottom))}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-notifications .pbd{
  padding-bottom:calc(84px + env(safe-area-inset-bottom))}
 .px.p3d-notifications .p3d-notifications__item{
  padding:10px 12px}
}

/* Step443C cycle14 (FinalNotificationsL): YESTERDAY
   heading sat under the dock (top 394; design shows
   yesterday whole in column 2). Compact L card pitch
   so the heading clears the dock at first paint. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-notifications .pbd{gap:5px}
 .px.p3d-notifications .p3d-notifications__list{gap:6px}
 .px.p3d-notifications .sec{margin:4px 0 0}
 .px.p3d-notifications .p3d-notifications__item{padding:6px 12px;gap:10px}
 .px.p3d-notifications .ptitle{min-height:30px}
 .px.p3d-notifications .tb button{height:34px}
 .px.p3d-notifications .p3d-notifications__item > .h.go{width:34px;height:34px}
 .px.p3d-notifications .p3d-notifications__action{height:34px;margin-top:5px}
 /* Step456D: 34px compact actions/tabs keep their drawn
    size but get a 44px hit area (invisible ::after), so
    ACCEPT/DECLINE are not dead-feeling small targets. */
 .px.p3d-notifications .p3d-notifications__action,
 .px.p3d-notifications .tb button{position:relative}
 .px.p3d-notifications .p3d-notifications__action::after,
 .px.p3d-notifications .tb button::after{content:"";
  position:absolute;inset:-5px 0}
 .px.p3d-notifications .p3d-notifications__actions{margin-top:5px}
 .px.p3d-notifications .p3d-notifications__body{line-height:1.25!important}
 .px.p3d-notifications .p3d-notifications__item .nm{line-height:1.15}
}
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

/** The short label for a kind. Pure, so it is tested without a browser. */
export function kindLabel(kind) {
    switch (kind) {
        case "CHALLENGE_JOINED": return "CHALLENGE JOINED";
        case "CHALLENGE_STARTING": return "CHALLENGE STARTING";
        case "CHALLENGE_INVITED": return "PRIVATE CHALLENGE";
        case "YOUR_TURN": return "YOUR TURN";
        case "FRIEND_REQUEST": return "FRIEND REQUEST";
        case "FRIEND_ACCEPTED": return "FRIEND ACCEPTED";
        case "CLUB_CHALLENGE": return "CLUB CHALLENGE";
        case "SEASON_REWARD": return "SEASON REWARD";
        case "AFFILIATE_FIRST_MATCH": return "INVITE MILESTONE";
        default: return "NOTIFICATION";
    }
}

/** Per-type icon (FinalNotifications discs). Pure. */
export function kindIcon(kind) {
    switch (kind) {
        case "CHALLENGE_INVITED": return "\u26A1";
        case "CHALLENGE_JOINED": return "\u2694";
        case "CHALLENGE_STARTING": return "\uD83C\uDFC6";
        case "YOUR_TURN": return "\uD83C\uDFB1";
        case "FRIEND_REQUEST": return "\uD83D\uDC64+";
        case "FRIEND_ACCEPTED": return "\uD83E\uDD1D";
        case "CLUB_CHALLENGE": return "\uD83D\uDEE1";
        case "SEASON_REWARD": return "\uD83C\uDFC6";
        case "AFFILIATE_FIRST_MATCH": return "\uD83D\uDCB3";
        default: return "\u2709";
    }
}

/** The screens a notification may open. Mirrors the server. */
export const DEEP_LINK_VIEWS = Object.freeze([
    "challenges", "friends", "clubs", "seasons", "affiliate",
    "lobby"
]);

/**
 * The deep-link target for one notification, or null. The
 * server's deepLink wins when its view is allowlisted; a
 * pre-deep-link payload derives the same link from its kind
 * and subject ids. Pure, so it is tested without a browser.
 */
export function deepLinkForNotification(notification) {

    if (!notification) {
        return null;
    }

    const link = notification.deepLink;

    if (link && DEEP_LINK_VIEWS.includes(link.view)) {
        return {
            view: link.view,
            id: typeof link.id === "string" ? link.id : null
        };
    }

    switch (notification.kind) {
        case "CHALLENGE_JOINED":
        case "CHALLENGE_STARTING":
        case "CHALLENGE_INVITED":
            return { view: "challenges",
                id: notification.challengeId || null };
        case "YOUR_TURN":
            return { view: "lobby",
                id: notification.matchId || null };
        case "FRIEND_REQUEST":
        case "FRIEND_ACCEPTED":
            return { view: "friends", id: null };
        case "CLUB_CHALLENGE":
            return { view: "clubs", id: null };
        case "SEASON_REWARD":
            return { view: "seasons", id: null };
        case "AFFILIATE_FIRST_MATCH":
            return { view: "affiliate", id: null };
        default:
            return null;
    }

}

/**
 * How long ago a notification arrived, in words. Pure, so it
 * is tested without a browser.
 *
 * @param {string} iso - createdAt
 * @param {number} [nowMs=Date.now()]
 */
export function timeAgo(iso, nowMs = Date.now()) {
    const then = new Date(iso).getTime();
    if (Number.isNaN(then)) {
        return "";
    }
    const seconds = Math.max(0, Math.floor((nowMs - then) / 1000));
    if (seconds < 60) {
        return "just now";
    }
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) {
        return `${minutes}m ago`;
    }
    const hours = Math.floor(minutes / 60);
    if (hours < 24) {
        return `${hours}h ago`;
    }
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
}

/** FinalNotifications day group. Pure. */
export function dayGroup(iso, nowMs = Date.now()) {
    const then = new Date(iso);
    if (Number.isNaN(then.getTime())) return "EARLIER";
    const start = (d) => { const x = new Date(d);
        x.setHours(0, 0, 0, 0); return x.getTime(); };
    const days = Math.round(
        (start(nowMs) - start(then)) / 86_400_000);
    return days <= 0 ? "TODAY"
        : days === 1 ? "YESTERDAY" : "EARLIER";
}
/** Clock time for today/yesterday rows, date for earlier. Pure. */
export function clockLabel(iso, nowMs = Date.now()) {
    const then = new Date(iso);
    if (Number.isNaN(then.getTime())) return "";
    if (dayGroup(iso, nowMs) === "EARLIER") {
        return then.toLocaleDateString("en-GB",
            { day: "numeric", month: "short" });
    }
    return then.toLocaleTimeString("en-GB",
        { hour: "2-digit", minute: "2-digit", hour12: false });
}
/** Row action word (FinalNotifications). Pure. */
export function actionLabel(notification) {
    switch (notification && notification.kind) {
        case "CHALLENGE_INVITED": return "ANSWER";
        case "CLUB_CHALLENGE": return "ANSWER";
        case "YOUR_TURN": return "GO TO MATCH";
        case "SEASON_REWARD": return "RANKS";
        default:
            return deepLinkForNotification(notification)
                ? "VIEW" : null;
    }
}

/** True for a notification the player has not read yet. */
export function isUnread(notification) {
    return Boolean(notification) && !notification.readAt;
}

/** B16 mail tab for a kind. Pure. */
/** Design taxonomy All/Matches/Wallet/Friends over the
 *  real server kinds. Unknown kinds stay in All only. */
export function mailCategory(kind) {
    switch (kind) {
        case "SEASON_REWARD":
        case "AFFILIATE_FIRST_MATCH":
            return "wallet";
        case "FRIEND_REQUEST":
        case "FRIEND_ACCEPTED":
            return "friends";
        case "CHALLENGE_JOINED":
        case "CHALLENGE_STARTING":
        case "CHALLENGE_INVITED":
        case "YOUR_TURN":
        case "CLUB_CHALLENGE":
            return "matches";
        default:
            return "all";
    }
}

export const MAIL_TABS = Object.freeze([
    Object.freeze({ id: "all", label: "All" }),
    Object.freeze({ id: "matches", label: "Matches" }),
    Object.freeze({ id: "wallet", label: "Wallet" }),
    Object.freeze({ id: "friends", label: "Friends" })
]);

/** Richer body line only from fields the payload really
 *  carries (venue/entry/winner/answer-by); absent fields
 *  add nothing - the server body stays the base text. */
export function notificationBody(notification) {
    const base = notification?.body || "";
    const bits = [];
    if (typeof notification?.venue === "string" &&
            notification.venue) bits.push(notification.venue);
    if (typeof notification?.entryLabel === "string" &&
            notification.entryLabel) {
        bits.push(notification.entryLabel);
    }
    if (typeof notification?.winnerLabel === "string" &&
            notification.winnerLabel) {
        bits.push(notification.winnerLabel);
    }
    if (notification?.expiresAt) {
        const left = Date.parse(notification.expiresAt) -
            Date.now();
        if (Number.isFinite(left) && left > 0) {
            const s = Math.floor(left / 1000);
            bits.push(
                `${String(Math.floor(s / 60)).padStart(2, "0")}:` +
                `${String(s % 60).padStart(2, "0")} left to answer`);
        }
    }
    return bits.length
        ? `${base}${base ? " " : ""}${bits.join(" \u00b7 ")}.`
        : base;
}

export default class NotificationsView {

    /**
     * @param {object} options
     * @param {object} options.notificationClient - NotificationClient
     * @param {Function} [options.getSocket] - () => the live
     *        socket, or null when there is none
     * @param {Function} [options.onBack]
     * @param {Function} [options.onNavigate] - (deepLink,
     *        notification) when a row is tapped; main3d
     *        routes the link to its screen
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            notificationClient = null,
            getSocket = null,
            onBack = null,
            onNavigate = null,
            wallet = null,
            onWallet = null,
            friendAction = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.client = notificationClient;
        this.getSocket = getSocket;
        this.onBack = onBack;
        this.onNavigate = onNavigate;
        this.wallet = wallet;
        this.onWallet = onWallet;
        // ACCEPT/DECLINE on FRIEND_REQUEST rows: real
        // FriendsClient accept/remove by requester id
        // (the notification deep-link id).
        this.friendAction = friendAction;
        this.tab = "all";
        this.selectedId = null;
        this.doc = doc;

        this.notifications = [];
        this.unreadCount = 0;
        // Wave 13: called with the server's unread count
        // whenever the list (re)loads or clears, so the lobby
        // badge and this list can never disagree for long.
        this.onUnreadCount = null;
        this._pending = null;
        this._boundSocket = null;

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

    _walletPill() {
        const el = (t, c, x) => this._el(t, c, x);
        const pill = el(typeof this.onWallet === "function"
            ? "button" : "span", "r wm");
        pill.setAttribute?.("aria-label", "Wallet");
        pill.type = "button";
        const w = this.wallet;
        if (w && (w.usdt !== undefined)) {
            if (w.usdt !== undefined) {
                pill.appendChild(el("span", "am u", String(w.usdt)));
            }
        } else {
            pill.appendChild(el("span", "am", "Wallet"));
        }
        if (typeof this.onWallet === "function") {
            pill.addEventListener("click", () => this.onWallet());
        }
        this.walletPill = pill;
        return pill;
    }

    _tabs() {
        const el = (t, c, x) => this._el(t, c, x);
        const tabs = el("div", "tb");
        tabs.setAttribute?.("role", "tablist");
        // Step 241 (A9): roving tabindex + arrow keys; one
        // shared panel (the list, wired in _build).
        this._tabUid ||= tabUid("p3d-mail");
        const buttons = [];
        for (const tab of MAIL_TABS) {
            const b = el("button",
                "p3d-notifications__tab" +
                (this.tab === tab.id ? " on" : ""), tab.label);
            b.type = "button";
            b.id = `${this._tabUid}-tab-` +
                `${(this._tabButtonSets?.[tab.id] || []).length}` +
                `-${tab.id}`;
            b.setAttribute?.("role", "tab");
            b.setAttribute?.("aria-controls",
                `${this._tabUid}-panel`);
            paintTab(b, this.tab === tab.id);
            b.addEventListener("click", () => {
                this.tab = tab.id;
                this._buildChromeTabs();
                this._renderNotifications(this.notifications);
            });
            tabs.appendChild(b);
            (this.tabButtons ||= {})[tab.id] =
                this.tabButtons[tab.id] || b;
            if (!this._tabButtonSets) this._tabButtonSets = {};
            (this._tabButtonSets[tab.id] ||= []).push(b);
            buttons.push(b);
        }
        wireTabKeys(buttons, (i) => {
            this.tab = MAIL_TABS[i].id;
            this._buildChromeTabs();
            this._renderNotifications(this.notifications);
        });
        return tabs;
    }

    _buildChromeTabs() {
        for (const tab of MAIL_TABS) {
            for (const b of this._tabButtonSets?.[tab.id] || []) {
                b.className = "p3d-notifications__tab" +
                    (this.tab === tab.id ? " on" : "");
                paintTab(b, this.tab === tab.id);
            }
        }
        labelTabPanel(this.listEl,
            this.tabButtons?.[this.tab]);
    }

    _build() {
        ensureStyle(this.doc);
        ensureProtoTheme();

        const el = (t, c, x) => this._el(t, c, x);

        this.element = el("div",
            "px ly pg bgx p3d-scrim p3d-scrim--show " +
            "p3d-notifications");
        if (typeof window !== "undefined") {
            this._unwatchProtoFit = watchProtoFit(this.element);
        }
        this.card = el("div", "p3d-panel p3d-notifications__card");

        // Prototype layer('pg'): back / Mail / tabs / wallet,
        // tabs repeated in .pst for portrait.
        const head = el("header", "pt pt--social");
        // No bell here: this IS the notifications page, so
        // a bell would be a dead/self control. Brand + the
        // real wallet pill only.
        this.topBar = protoTopBar(this.doc, {
            onWallet: this.onWallet
        });
        if (this.wallet && this.wallet.usdt !== undefined) {
            this.topBar.setBalances(
                { usdt: String(this.wallet.usdt) });
        }
        this.walletPill = this.topBar.walletButton;
        const titleRow = el("div", "ptitle");
        this.backButton = el("button", "bk cut");
        this.backButton.setAttribute("aria-label", "Back");
        this.backButton.appendChild(
            el("span", "bk-label", "Back"));
        this.backButton.type = "button";
        this.backButton.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });
        this.tabButtons = {};
        this._tabButtonSets = {};
        this.markAllButton = el("button",
            "p3d-notifications__markall", "Mark all read");
        this.markAllButton.type = "button";
        this.markAllButton.addEventListener("click", () => {
            this.markAllRead();
        });
        titleRow.append(this.backButton,
            el("h1", "h p3d-notifications__title", "Notifications"),
            this.markAllButton, this._tabs());
        head.append(this.topBar.element, titleRow);
        const pst = el("div", "pst");
        pst.appendChild(this._tabs());

        const body = el("div", "pbd");
        // Unread count stays for assistive tech + the lobby
        // badge feed; design shows the per-row dot instead
        // of a count row.
        this.badgeEl = el("span",
            "lb p3d-notifications__badge p3d-notifications__badge--sr", "");
        this.badgeEl.setAttribute?.("aria-live", "polite");
        const actions = el("div", "r sb");
        actions.append(this.badgeEl);

        const two = el("div", "two");
        two.style = two.style || {};
        two.style.setProperty?.("--cols", "1fr 1.1fr");
        const left = el("div", "c");
        this.listEl = el("div", "lst p3d-notifications__list");
        this.listEl.setAttribute?.("aria-live", "off");
        wireTabPanel(this.listEl, this.tabButtons?.[this.tab],
            `${this._tabUid}-panel`);
        left.appendChild(this.listEl);
        this.detailEl = el("div", "cut pad c ne");
        this.detailEl.style = this.detailEl.style || {};
        this.detailEl.style.alignSelf = "start";
        two.append(left, this.detailEl);

        this.statusEl = el("div", "p3d-notifications__status");
        this.statusEl.setAttribute?.("aria-live", "polite");

        body.append(actions, two, this.statusEl);
        this.card.append(head, pst, body);
        this.element.appendChild(this.card);
        this._renderDetail(null);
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

    _status(text, tone = "") {
        this.statusEl.textContent = text || "";
        this.statusEl.className = "p3d-notifications__status" +
            (tone ? ` p3d-notifications__status--${tone}` : "");
    }

    _setBadge() {
        const count = this.notifications.filter(isUnread).length;
        this.unreadCount = count;
        this.badgeEl.textContent = count > 0
            ? `${count} UNREAD`
            : "ALL READ";
        // Step434C cycle8: nothing unread = nothing to mark;
        // the control disables instead of firing a no-op.
        if (this.markAllButton) {
            this.markAllButton.disabled = count === 0;
        }
        if (typeof this.onUnreadCount === "function") {
            this.onUnreadCount(count);
        }
    }

    /** Open the view: fetch the list, join the live feed, mark read. */
    open() {
        this.refresh().then((result) => {
            if (result && result.ok) {
                // Mark-read on open: opening the list is reading
                // it. Best-effort - a failure here leaves the
                // badge, not an error screen.
                this.markAllRead();
            }
        });
        this._bindSocket();
    }

    _bindSocket() {
        const socket = typeof this.getSocket === "function"
            ? this.getSocket()
            : null;
        if (!socket || typeof socket.on !== "function" ||
            socket === this._boundSocket) {
            return;
        }
        this._boundSocket = socket;
        socket.on("notification:new", (notification) => {
            if (notification) {
                this._prepend(notification);
            }
        });
    }

    /** Fetches the list again. One request at a time. */
    refresh() {
        if (this._pending) {
            return this._pending;
        }
        if (!this.client || typeof this.client.list !== "function") {
            this._renderLoadError();
            return Promise.resolve({ ok: false });
        }
        // Step447C cycle16: loading + error states like every
        // sibling scope page (profile/friends/ranks/seasons).
        // Before: a blank list while loading, and on error a
        // status line with no RETRY and Mark-all-read still
        // enabled over an empty list.
        if (!this.notifications.length && this.listEl) {
            this.listEl.replaceChildren(this._el(
                "div", "emp p3d-notifications__empty",
                "Loading notifications\u2026"));
            this._renderDetail(null);
        }
        this._pending = (async () => {
            let result = null;
            try {
                result = await this.client.list();
            } catch {
                result = null;
            }
            if (!result || !result.ok) {
                // Step450A: failed refresh keeps last list.
                if (!this.notifications.length) {
                    this._renderLoadError();
                } else {
                    this._status(
                        "Couldn't reach the server. " +
                        "Showing last known.", "bad");
                }
                return result || { ok: false };
            }
            this._status("", "");
            let signature = null;
            try {
                signature = JSON.stringify(
                    result.notifications || []);
            } catch { signature = null; }
            if (signature === null ||
                    signature !== this._listSignature ||
                    !this.notifications.length) {
                this._listSignature = signature;
                this._renderNotifications(
                    result.notifications || []);
            }
            return result;
        })().finally(() => {
            this._pending = null;
        });
        return this._pending;
    }

    _renderLoadError() {
        this._status("Couldn't reach the server. Try again.", "bad");
        if (this.markAllButton) {
            this.markAllButton.disabled = true;
        }
        if (!this.listEl) {
            return;
        }
        const emp = this._el("div", "emp");
        this.retryButton = this._el(
            "button", "b s l p3d-btn p3d-notifications__retry",
            "RETRY");
        this.retryButton.type = "button";
        // Step450C cycle18: RETRY focus restored on
        // re-fail (loading render drops it to BODY),
        // like Clubs Step449C.
        this.retryButton.addEventListener("click", () => {
            this._retryFocus = true;
            this.refresh();
        });
        emp.append(
            this._el("div", "h", "Couldn't load notifications"),
            this._el("div",
                "t m p3d-notifications__empty",
                "Check your connection and try again."),
            this.retryButton);
        this.listEl.replaceChildren(emp);
        this._renderDetail(null);
        if (this._retryFocus) {
            this._retryFocus = false;
            this.retryButton.focus?.();
        }
    }

    /** Mark one notification read. Tapping an unread row does this. */
    async markRead(id) {
        if (!this.client || typeof this.client.markRead !== "function") {
            return { ok: false };
        }
        const result = await this.client.markRead(id);
        if (result && result.ok) {
            const row = this.notifications.find((n) => n.id === id);
            if (row) {
                row.readAt = result.notification
                    ? result.notification.readAt
                    : new Date().toISOString();
                this._renderNotifications(this.notifications);
            }
        }
        return result;
    }

    /** Mark all read. The badge clears with the list. */
    async markAllRead() {
        if (!this.client || typeof this.client.markAllRead !== "function") {
            return { ok: false };
        }
        const result = await this.client.markAllRead();
        if (result && result.ok) {
            const stamp = new Date().toISOString();
            for (const row of this.notifications) {
                row.readAt = row.readAt || stamp;
            }
            this._renderNotifications(this.notifications);
        }
        return result;
    }

    _prepend(notification) { if(notification&&this.items&&this.items.some(x=>x.id===notification.id)) return;
        // Newest first, capped at 50 like the server's list.
        this.notifications.unshift(notification);
        if (this.notifications.length > 50) {
            this.notifications.length = 50;
        }
        this._renderNotifications(this.notifications);
    }

    _visible() {
        return this.tab === "all"
            ? this.notifications
            : this.notifications.filter(
                (n) => mailCategory(n.kind) === this.tab);
    }

    _renderNotifications(notifications) {
        // Step452C: rebuilding the list dropped the focused
        // row to BODY, and Mark-all-read disabling itself
        // while focused did the same (probe P+L). Capture
        // both and restore after the rebuild.
        const active0 = this.doc?.activeElement;
        const focusRowId = active0 && this.listEl &&
                this.listEl.contains?.(active0)
            ? active0.getAttribute?.(
                "data-notification-id") ||
                active0.closest?.(
                    "[data-notification-id]")
                    ?.getAttribute?.(
                        "data-notification-id")
            : null;
        const focusMarkAll = Boolean(active0 &&
            active0 === this.markAllButton);
        const focusDetailOpen = Boolean(active0 &&
            this.detailEl &&
            this.detailEl.contains?.(active0));
        // Step454C: rebuilding the list (mark-read on
        // open, a live prepend, a tab re-render) clamped
        // scroll to the top - the one social list without
        // the scroll restore its siblings carry. Capture
        // every scroller in the card; restore after.
        const scrollState = [];
        if (this.card?.querySelectorAll) {
            for (const node of [this.card,
                    ...this.card.querySelectorAll("*")]) {
                if (node.scrollTop > 0) {
                    scrollState.push([node, node.scrollTop]);
                }
            }
        }
        const restoreScroll = () => {
            for (const [node, top] of scrollState) {
                if (node.scrollTop !== top) {
                    node.scrollTop = top;
                }
            }
        };
        this.notifications = Array.isArray(notifications)
            ? notifications.slice(0, 50)
            : [];
        this._setBadge();
        const restoreFocus = () => {
            const active = this.doc?.activeElement;
            // Disabling the focused Mark-all button leaves
            // it as activeElement in Chrome, then focus
            // falls to BODY - treat disabled/detached as
            // already lost.
            if (active && active !== this.doc.body &&
                    !active.disabled &&
                    active.isConnected !== false) return;
            let target = null;
            if (focusRowId && this.listEl?.querySelector) {
                target = this.listEl.querySelector(
                    `[data-notification-id="${focusRowId}"]`);
            }
            if (!target && focusDetailOpen) {
                target = this.detailOpenButton || null;
            }
            if (!target && focusMarkAll) {
                // All read: the button disables itself.
                // Land on the visible selected tab, never
                // the sr-only badge (invisible focus).
                target = this.markAllButton &&
                        !this.markAllButton.disabled
                    ? this.markAllButton
                    : (this._tabButtonSets?.[this.tab] || [])
                        .find((n) => !n.getClientRects ||
                            n.getClientRects().length) ||
                        this.backButton || null;
            }
            if (target && typeof target.focus ===
                    "function") {
                try {
                    target.focus({ preventScroll: true });
                } catch { target.focus(); }
            }
        };
        this._restoreNotifFocus = restoreFocus;
        if (!this.listEl) {
            return;
        }
        this.listEl.replaceChildren();
        const visible = this._visible();
        if (!visible.some((n) => n.id === this.selectedId)) {
            this.selectedId = visible[0] ? visible[0].id : null;
        }
        if (visible.length === 0) {
            const emp = this._el("div", "emp");
            emp.append(
                emptyArtEl(this.doc, "notifications", 64),
                this._el("div", "h", "No notifications"),
                this._el("div",
                    "t m p3d-notifications__empty",
                    this.notifications.length === 0
                        ? "Nothing yet \u2014 friend requests, club " +
                          "challenges, season rewards and your " +
                          "turn at the table show up here."
                        : "Nothing in this tab yet. Rewards, " +
                          "friend requests and club news land " +
                          "here."));
            this.listEl.appendChild(emp);
            this._renderDetail(null);
            restoreScroll();
            restoreFocus();
            return;
        }
        let group = null;
        for (const notification of visible) {
            const g = dayGroup(notification.createdAt);
            if (g !== group) {
                group = g;
                const sec = this._el("div", "sec");
                sec.appendChild(this._el("span", "h", g));
                this.listEl.appendChild(sec);
            }
            this.listEl.appendChild(
                this._notificationNode(notification));
        }
        this._renderDetail(visible.find(
            (n) => n.id === this.selectedId) || visible[0]);
        restoreScroll();
        restoreFocus();
        restoreScroll();
    }

    _renderDetail(notification) {
        if (!this.detailEl) return;
        this.detailEl.replaceChildren();
        if (!notification) {
            this.detailEl.appendChild(this._el(
                "div", "t m", "Select a message to read it."));
            return;
        }
        const el = (t, c, x) => this._el(t, c, x);
        const head = el("div", "r");
        head.append(
            el("span", "h go",
                kindIcon(notification.kind)),
            el("span", "c f1"));
        head.children[1].append(
            el("span", "h", notification.title || ""),
            el("span", "t sm m",
                `${kindLabel(notification.kind)} \u00b7 ` +
                `${timeAgo(notification.createdAt)}`));
        this.detailEl.append(head,
            el("p", "t", notification.body || ""));
        const row = el("div", "r wr");
        const link = deepLinkForNotification(notification);
        if (link) {
            const open = el("button", "b l s p3d-btn", "Open");
            open.type = "button";
            open.addEventListener("click", () => {
                if (isUnread(notification)) {
                    this.markRead(notification.id);
                }
                if (typeof this.onNavigate === "function") {
                    this.onNavigate(link, notification);
                }
            });
            this.detailOpenButton = open;
            row.appendChild(open);
        }
        this.detailEl.appendChild(row);
    }

    _notificationNode(notification) {
        const unread = isUnread(notification);
        const selected = notification.id === this.selectedId;
        const node = this._el("div",
            "li p3d-notifications__item" +
            (unread ? " un p3d-notifications__item--unread" : "") +
            (selected ? " me" : ""));
        node.setAttribute?.("role", "button");
        node.setAttribute?.("tabindex", "0");
        node.setAttribute?.("data-notification-id",
            String(notification.id ?? ""));
        // Only the known keys are rendered: title, body, kind,
        // createdAt. A payload carrying a hidden point, a
        // balance or any other field renders none of it.
        const mid = this._el("span", "f1 c");
        const titleEl = this._el("span", "nm",
            notification.title || "");
        titleEl.style.whiteSpace = "normal";
        titleEl.style.overflowWrap = "anywhere";
        const titleRow = this._el("span",
            "p3d-notifications__titlerow");
        titleRow.append(titleEl, this._el("span",
            "t sm m p3d-notifications__time",
            clockLabel(notification.createdAt)));
        mid.append(
            titleRow,
            this._el("span",
                "t sm m p3d-notifications__body",
                notificationBody(notification)));
        const link0 = deepLinkForNotification(notification);
        if (notification.kind === "FRIEND_REQUEST" &&
                link0?.id && this.friendAction) {
            const row = this._el("span",
                "p3d-notifications__actions");
            const mk = (label, fn, quiet) => {
                const b = this._el("button",
                    "tg l p3d-notifications__action" +
                    (quiet
                        ? " p3d-notifications__action--quiet"
                        : ""), label);
                b.type = "button";
                b.addEventListener("click", async (e) => {
                    e?.stopPropagation?.();
                    b.disabled = true;
                    const r = await fn(link0.id)
                        .catch(() => null);
                    if (r?.ok) {
                        b.textContent = label === "ACCEPT"
                            ? "ACCEPTED" : "DECLINED";
                        if (isUnread(notification)) {
                            this.markRead(notification.id);
                        }
                    } else {
                        b.disabled = false;
                        b.textContent = "TRY AGAIN";
                    }
                });
                return b;
            };
            row.append(
                mk("ACCEPT",
                    (id) => this.friendAction.accept(id)),
                mk("DECLINE",
                    (id) => this.friendAction.remove(id),
                    true));
            mid.appendChild(row);
        } else {
            const action = actionLabel(notification);
            if (action) {
                mid.appendChild(this._el("span",
                    "tg l p3d-notifications__action",
                    action));
            }
        }
        const icon = this._el("span", "h go",
            kindIcon(notification.kind));
        if (unread) {
            const dot = this._el("span",
                "p3d-notifications__unread-dot");
            dot.setAttribute?.("aria-label", "Unread");
            icon.appendChild(dot);
        }
        node.append(icon, mid);
        // Tapping a row selects it, marks it read and
        // follows its deep link (the established behaviour;
        // the detail pane's Open button does the same).
        node.addEventListener("click", () => {
            this.selectedId = notification.id;
            if (isUnread(notification)) {
                this.markRead(notification.id);
            }
            this._renderNotifications(this.notifications);
            const link = deepLinkForNotification(notification);
            if (link &&
                typeof this.onNavigate === "function") {
                this.onNavigate(link, notification);
            }
        });
        return node;
    }

}
