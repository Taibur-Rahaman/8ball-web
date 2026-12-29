import { ensureOverlayStyles } from "./overlayPrimitive.js";
import { paintBadge } from "./badges.js";
import { paintAvatar } from "./avatars.js";
import { emptyArtEl } from "./resourceArt.js";
import { ensureProtoTheme, watchProtoFit } from "./protoTheme.js";
import { mutedPlayers } from "./mutedPlayers.js";
import {
    AI_HOST_NAME, AI_HOST_BADGE, isAiHostMessage
} from "../../../shared/chat/aiHost.js";

export { isAiHostMessage };

// ============================================================
// GLOBAL CHAT VIEW (2026-12-12, Phase 1)
// ============================================================
//
// One Global channel, text only, in the lobby. A page like
// FriendsView: opaque, from the top, full-screen on a phone.
//
// ---- WHAT IT DOES NOT DO ----
// No challenge is posted from this view (2026-12-15): the
// THROW A CHALLENGE button is only an entry point - it hands
// off to the CHALLENGES board's existing compose flow via
// onComposeChallenge and sends nothing by itself. A challenge
// is thrown from that board (or from the result screen), and
// its card arrives here from the server. The pinned strip
// above the messages shows the
// latest live challenge line, so a challenge card has a place
// fast chat cannot bury; when no challenge has been posted
// yet, the strip says so and points at the board instead of
// promising anything "coming soon".
//
// ---- THE SERVER DECIDES ----
// History comes from GET /api/chat/global (last 50, last
// 24h). Live messages arrive on the socket (chat:message).
// A message is rendered only after the server accepts it:
// the client never renders optimistically, so a refused
// message can never appear on the sender's own screen.
//
// ---- SLOW SCROLL ----
// New messages do NOT yank the list while the player is
// reading older ones. If the list is scrolled up, a new
// message only lights the "New messages" button; tapping it
// jumps to the bottom. shouldAutoScroll() is the rule, kept
// pure so it can be tested without a browser.

const STYLE_ID = "pool3d-globalchat-style";

const CSS = `
/* Step 291 (2026-12-22): dead eyebrow removed (status--bad/good kept: dynamic); provably selector-only in production, no dynamic construction. */
.p3d-chat {
    --ch-lime: var(--arena-lime, #C6FF5A);
    --ch-gold: var(--arena-gold, #F7D250);
    --ch-text: var(--arena-text, #eef1e8);
    --ch-dim: rgba(237, 239, 232, 0.52);
    --ch-line: rgba(237, 239, 232, 0.08);
    --ch-display: var(--arena-font-display, system-ui, sans-serif);
    --ch-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.55);
}
.p3d-chat__card {
    /* 2026-12-15: 640px read as a narrow column on desktop;
       widened toward Profile (940px). The 96vw cap and the
       <=560px block below are unchanged, so phones render
       exactly as before. */
    width: min(900px, 96vw);
    max-width: calc(100vw - 24px);
    height: min(760px, 92vh);
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    text-align: left;
    padding: clamp(14px, 2vw, 24px);
    border-radius: 14px;
    background: rgba(20, 15, 12, 0.94);
    color: var(--ch-text);
}
.p3d-chat__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
}

/* Step461: supplement .pt column rule stacked/flushed
   this header; keep one row with safe inset. */
.px.p3d-chat .p3d-chat__head{flex-direction:row;
 align-items:center;gap:12px;padding:14px 16px 10px}
.p3d-chat__title {
    font-family: var(--ch-display);
    font-size: 32px;
    line-height: 1;
    letter-spacing: 0.02em;
}
.p3d-chat__strip {
    border: 1px solid var(--ch-line);
    border-radius: 10px;
    padding: 10px 12px;
    margin-bottom: 12px;
    font-family: var(--ch-body);
    font-size: 13px;
    color: var(--ch-gold);
}
.p3d-chat__strip--system {
    color: var(--ch-text);
    margin-bottom: 6px;
}
.p3d-chat__strip--challenge {
    color: var(--ch-gold);
    margin-bottom: 6px;
}
.p3d-chat__challenge-row {
    display: flex;
    margin-bottom: 12px;
}
.p3d-chat__empty {
    font-family: var(--ch-body);
    font-size: 14px;
    line-height: 1.5;
    color: var(--ch-dim);
    text-align: center;
    padding: 28px 16px;
}
.p3d-chat__list {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-right: 4px;
    min-height: 0;
}
.p3d-chat__msg {
    font-family: var(--ch-body);
    font-size: 14px;
    line-height: 1.45;
    overflow-wrap: anywhere;
}
.p3d-chat__msg--system {
    color: var(--ch-dim);
    font-style: italic;
}
.p3d-chat__msg--challenge {
    border-left: 2px solid var(--ch-gold);
    padding-left: 8px;
}
/* §6 winning card: kind 'winning' since migration 065 (the
   legacy system/WINNER: rows render the same) - gold card,
   not italic dim. */
.p3d-chat__msg--winning {
    border-left: 2px solid var(--ch-gold);
    padding: 6px 8px;
    color: var(--ch-gold);
    font-style: normal;
    font-weight: 700;
}
.p3d-chat__name {
    color: var(--ch-lime);
    font-weight: 700;
}
button.p3d-chat__name {
    background: none; border: none; padding: 0;
    font: inherit; cursor: pointer; text-decoration: underline;
    text-underline-offset: 2px;
}
/* Wave24-A embedded (drawer World tab): no scrim/page chrome,
   the drawer owns the frame and the lobby stays behind it. */
.p3d-chat--embedded { background: none; position: static; }
.p3d-chat--embedded .p3d-chat__card {
    width: 100%; max-width: none; height: 100%; max-height: none;
    border-radius: 0; padding: 10px 12px; background: none;
}
.p3d-chat__featured-badge {
    display: inline-block;
    width: 18px;
    height: 18px;
    margin-right: 5px;
    vertical-align: -4px;
}
.p3d-chat__time {
    color: var(--ch-dim);
    font-size: 11px;
    margin-left: 6px;
}
.p3d-chat__actions {
    display: inline;
    margin-left: 8px;
}
.p3d-chat__mini {
    background: none;
    border: none;
    padding: 0 4px;
    font-family: var(--ch-body);
    font-size: 11px;
    color: var(--ch-dim);
    cursor: pointer;
    text-decoration: underline;
}
.p3d-chat__blocks {
    border: 1px solid var(--ch-line);
    border-radius: 10px;
    padding: 10px 12px;
    margin-bottom: 12px;
    font-family: var(--ch-body);
    font-size: 13px;
    color: var(--ch-text);
}
.p3d-chat__blocks--empty {
    color: var(--ch-dim);
}
.p3d-chat__blockrow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 4px 0;
}
.p3d-chat__new {
    align-self: center;
    margin: 8px 0 0;
}
.p3d-chat__status {
    min-height: 18px;
    font-family: var(--ch-body);
    font-size: 13px;
    color: var(--ch-dim);
    margin: 8px 0;
}
.p3d-chat__status--bad { color: #ff7a7a; }
.p3d-chat__status--good { color: var(--ch-lime); }
.p3d-chat__compose {
    display: flex;
    gap: 8px;
}
.p3d-chat__input {
    flex: 1;
    min-width: 0;
    min-height: 44px;
    border-radius: 10px;
    border: 1px solid var(--ch-line);
    background: rgba(237, 239, 232, 0.06);
    color: var(--ch-text);
    font-family: var(--ch-body);
    font-size: 15px;
    padding: 0 12px;
}
@media (max-width: 560px) {
    .p3d-chat__card {
        height: 100vh;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(16px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-chat__card { height: 100dvh; max-height: 100dvh; }
    }
    .p3d-chat__title { font-size: 28px; }
    .p3d-chat .p3d-btn { min-height: 44px; }
}

/* Wave 26 A20/B13 world pane: prototype chat. */
.px.p3d-chat { display:flex; flex-direction:column; }
.px:not(.P) .pst { display:none; }
.px .p3d-chat__card { width:100%; max-width:none; height:100%; max-height:none; padding:0; border:0; border-radius:0; background:transparent; display:flex; flex-direction:column; overflow:hidden; }
.px.p3d-chat--embedded .p3d-chat__card { padding:0; }
.px .p3d-chat__body { flex:1; min-height:0; display:flex; flex-direction:column; gap:.7em; padding:.2em 1.2em 1.2em; }
.px.p3d-chat--embedded .p3d-chat__body { padding:.2em .2em .6em; }
.px .p3d-chat__strip { border:0; border-radius:0; margin:0; font:600 1.3em/1.35 var(--fb); color:var(--go); }
.px .p3d-chat__list { gap:.7em; padding:.2em .2em .6em; }
.px .p3d-chat__msg { font:600 1.3em/1.35 var(--fb); }
.px .p3d-chat__name { color:var(--mu); font:700 max(11px,1.15em)/1 var(--fb); }
.px .p3d-chat__time { font-size:max(11px,1.15em); color:var(--mu); }
.px .p3d-chat__blocks { border:0; border-radius:0; margin:0; font:600 1.3em/1.35 var(--fb); }
.px .p3d-chat__status { font:600 max(11px,1.2em)/1.4 var(--fb); color:var(--mu); margin:0; min-height:0; }
.px .p3d-chat__input { height:4em; min-height:4em; border-radius:2px; border:1px solid var(--ln); background:#070a07; font:600 1.4em var(--fb); padding:0 1.1em; }
.px .p3d-chat__empty { font:600 1.3em/1.35 var(--fb); color:var(--mu); }
.px .p3d-btn { min-height:max(41px,3.2em); padding:0 1em; font:800 1.35em/1 var(--fc); letter-spacing:.05em; text-transform:uppercase; border-radius:0; clip-path:polygon(.5em 0,100% 0,100% calc(100% - .5em),calc(100% - .5em) 100%,0 100%,0 .5em); }
/* Footer stacking: the message list is the ONLY shrinkable
   row. protoTheme .px .msgs{min-height:14em} (0,2,0) beat
   .p3d-chat__list{min-height:0} (0,1,0), so the list could
   not shrink and pushed the status/compose/lock rows into
   the drawer footer. Gate/strip/status/compose/lock keep
   their natural height and stack below the list. */
.px.p3d-chat--embedded { flex:1 1 auto; min-height:0; height:100%; }
.px .p3d-chat__card { min-height:0; }
.px .p3d-chat__body > * { flex:none; }
.px .p3d-chat__body .p3d-chat__list { flex:1 1 auto; min-height:0; overflow-y:auto; }
.px .p3d-chat__status, .px .p3d-chat__compose, .px .lkrow { flex:none; position:static; }
/* Lock row vs compose: .px .r{display:flex} ties
   .px .lkrow{display:none} and wins on sheet order, so the
   lock row showed even when posting was open. Decide both
   rows from the gate class at higher specificity. */
.px .p3d-chat__body:not(.gate) .lkrow { display:none; }
/* Step214 Batch B (FinalChatP/L): message row = avatar,
   name+rating+time, bubble; Report/Block are small text
   actions, not proto blocks squeezing the bubble. */
.px.p3d-chat .p3d-chat__msg { display:flex; gap:.7em;
  align-items:flex-start; }
.px.p3d-chat .p3d-chat__msg .c { flex:1 1 auto; min-width:0; }
.px.p3d-chat .p3d-chat__msg .bub { overflow-wrap:anywhere; }
.px.p3d-chat .p3d-chat__actions { display:flex; flex-direction:column;
  gap:.2em; flex:none; margin-left:0; }
.px.p3d-chat .p3d-chat__mini { min-height:32px; padding:.3em .5em;
  background:none; clip-path:none; font:600 max(11px,1.05em)/1 var(--fb);
  color:var(--mu); text-decoration:underline; }
.px .p3d-chat__rating { color:var(--mu);
  font:600 max(11px,1.1em)/1 var(--fb); }
.px .p3d-chat__body.gate .lkrow { display:flex; }
.px .p3d-chat__body.gate .p3d-chat__compose { display:none; }
.px .p3d-chat__body:not(.gate) .p3d-chat__compose { display:flex; }
/* Step 328 batch D: full-page chat centred at desktop/
   landscape width, rounded green bubbles/buttons. */
@media (orientation:landscape) and (max-height:560px),
       (min-width:1000px){
 .px.p3d-chat:not(.p3d-chat--embedded) .p3d-chat__body,
 .px.p3d-chat:not(.p3d-chat--embedded) .pt,
 .px.p3d-chat:not(.p3d-chat--embedded) .pst{
  width:min(980px,100%);margin:0 auto}
 .px.p3d-chat .bub{border-radius:14px;clip-path:none;
  background:rgba(32,41,26,.85)}
 .px.p3d-chat .p3d-btn{border-radius:12px;clip-path:none;
  min-height:44px;font-size:max(14px,1.35em)}
 .px.p3d-chat .p3d-chat__input{border-radius:14px;
  font-size:max(14px,1.4em)}
 .px.p3d-chat .p3d-chat__msg{font-size:max(13px,1.3em)}
}

/* Step 339 Social (FinalChatP/L): design rows are flat -
   round disc, name+rating, time right, plain text (no
   bubble box); Report/Block stay (product) as quiet text.
   Typed outside-match chat kept; in-match preset-only is
   server-side and untouched. */
.px.p3d-chat .bub{border-radius:0;clip-path:none;background:none;
 padding:0}
.px.p3d-chat .p3d-chat__msg .avw,.px.p3d-chat .p3d-chat__ava{
 border-radius:50%!important;clip-path:none!important}
.px.p3d-chat .p3d-chat__input{border-radius:14px}
.px.p3d-chat .p3d-btn{border-radius:14px;clip-path:none}
.px.p3d-chat .p3d-chat__mini{min-height:28px;text-decoration:none;
 opacity:.75}
.px.p3d-chat .p3d-chat__msg{animation:s339fade .3s ease both}
@keyframes s339fade{from{opacity:0}to{opacity:1}}
/* Step353 batch4 (FinalChatP/L): compact design rows -
   32px disc, name+rating inline, time right, body under
   name; pitch ~48px. Report/Block live behind the name
   tap (PlayerCard), never on the row. Gate row is one
   nowrap line so the BLOCKED entry can never wrap over
   the first message (the stray-chip/blacked-row bug:
   gateText took the full width, BLOCKED wrapped to a
   second line and overlapped row 1). */
.px.p3d-chat .p3d-chat__gate{flex-wrap:nowrap;gap:8px;align-items:flex-start}
.px.p3d-chat .p3d-chat__gate-text{flex:1 1 auto;min-width:0;
 font-size:12.5px;line-height:1.35;color:var(--mu)}
.px.p3d-chat .p3d-chat__blocked-btn{flex:none;min-height:32px;
 padding:0 10px;font-size:11px;border-radius:10px;clip-path:none}
.px.p3d-chat .p3d-chat__list{gap:12px;padding:2px 2px 6px}
.px.p3d-chat .p3d-chat__msg{gap:10px;font-size:14.5px;line-height:1.35}
.px.p3d-chat .p3d-chat__msg .avw{width:32px!important;height:32px!important;
 min-width:32px;border-radius:50%!important;display:grid;place-items:center;
 font-size:13px;padding:0}
.px.p3d-chat .p3d-chat__msg .c{gap:0}
.px.p3d-chat .p3d-chat__who{display:flex;align-items:baseline;gap:8px;
 flex-wrap:nowrap;min-width:0}
.px.p3d-chat .p3d-chat__name{font-size:14px;font-weight:700;color:#c6ff5a;/* Step385C sky token, design coloured names */
 text-decoration:none;white-space:nowrap}
.px.p3d-chat .p3d-chat__rating{font-size:11.5px;color:var(--mu)}
.px.p3d-chat .p3d-chat__time{margin-left:auto;font-size:11.5px;color:var(--mu);
 white-space:nowrap}
.px.p3d-chat .bub{font-size:14.5px;line-height:1.35}
.px.p3d-chat .p3d-chat__hint{font-size:11.5px;color:var(--mu);padding:2px 2px 0}
.px.p3d-chat .p3d-chat__input{height:48px;min-height:48px;font-size:15px}
.px.p3d-chat .p3d-chat__compose .p3d-btn{min-height:48px;border-radius:14px}
.px.p3d-chat .p3d-chat__msg--challenge{display:flex;align-items:center;gap:10px;
 border:1px solid rgba(247,210,80,.4);border-left:3px solid var(--go);
 border-radius:14px;padding:10px 12px;background:rgba(247,210,80,.06)}
.px.p3d-chat .p3d-chat__challenge-words{flex:1 1 auto;min-width:0;
 display:flex;flex-direction:column;gap:2px}
.px.p3d-chat .p3d-chat__challenge-kick{font-size:11px;letter-spacing:.08em;
 text-transform:uppercase;color:var(--go);font-weight:700}
.px.p3d-chat .p3d-chat__challenge-body{font-size:14px}
.px.p3d-chat .p3d-chat__accept{flex:none;min-height:44px;padding:0 16px;
 border-radius:14px;clip-path:none;font-size:14px}
@media (prefers-reduced-motion:reduce){.px.p3d-chat *{animation:none!important;transition:none!important}}

/* Step355B: design round send + gate line. */
.px.p3d-chat .p3d-chat__send{flex:none;width:48px;height:48px;
  min-height:48px;border-radius:50%;padding:0;font-size:19px;
  display:grid;place-items:center}
.p3d-chat__send-sr{position:absolute;width:1px;height:1px;
  overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.px.p3d-chat .p3d-chat__gate{padding:2px 2px 0}
.px.p3d-chat .p3d-chat__compose{align-items:center;gap:10px}
.px.p3d-chat .p3d-chat__input{border-radius:14px}
/* Step432C cycle6 (FinalChatL): plane centred in the
   round send; landscape strip+gate compact so 2+
   messages show above the composer (was ~1). */
/* Step436C cycle10: world send kept the proto .b
   cut-corner clip-path, so its bottom-right corner
   looked sliced off vs the design rounded square. */
.px.p3d-chat .p3d-chat__send{clip-path:none;border-radius:14px;
 padding:0}
.px.p3d-chat .p3d-chat__send::before{display:none}
.px.p3d-chat .p3d-chat__send-plane{display:grid;place-items:center;line-height:0}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-chat .p3d-chat__strip{padding:8px 12px}
 .px.p3d-chat .p3d-chat__gate{padding-top:0}
 .px.p3d-chat .p3d-chat__list{gap:8px}
 .px.p3d-chat .p3d-chat__hint{padding-top:0}
}
/* Step433C cycle7 (FinalChatL): challenge card +
   rules line compact in landscape so two full
   messages show above the composer (was ~1.5). */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-chat .p3d-chat__msg--challenge{padding:7px 12px}
 .px.p3d-chat .p3d-chat__accept{min-height:38px}
 .px.p3d-chat .p3d-chat__challenge-body{font-size:13.5px}
 .px.p3d-chat .p3d-chat__list{gap:6px}
 .px.p3d-chat .bub{line-height:1.28}
 .px.p3d-chat .p3d-chat__hint{font-size:11px}
 .px.p3d-chat .p3d-chat__challenge-words{gap:0;line-height:1.15}
 .px.p3d-chat .p3d-chat__challenge-kick{font-size:11px}
 .px.p3d-chat .p3d-chat__input{height:44px;min-height:44px}
 .px.p3d-chat .p3d-chat__send{width:44px;height:44px;min-height:44px}
 .px.p3d-chat .p3d-chat__gate-text{font-size:11px;line-height:1.2}
}

/* Step456B AI Host: one labelled automated host row.
   Lime-edged card, AI disc, AI HOST pill beside the name -
   visibly not a player row (no rating, no UID, name not
   tappable). Straight Barlow body, no weight 900. */
.px.p3d-chat .p3d-chat__msg--ai-host{gap:10px;
 border:1px solid rgba(198,255,90,.38);
 border-left:3px solid var(--li);border-radius:14px;
 padding:9px 11px;background:rgba(198,255,90,.06)}
.px.p3d-chat .p3d-chat__ai-disc{width:32px;height:32px;
 min-width:32px;border-radius:50%;display:grid;
 place-items:center;background:rgba(198,255,90,.16);
 border:1px solid rgba(198,255,90,.5);color:var(--li);
 font:800 11px/1 var(--fb);letter-spacing:.04em}
.px.p3d-chat .p3d-chat__msg--ai-host .p3d-chat__name{
 color:var(--li)}
.px.p3d-chat .p3d-chat__ai-badge{display:inline-flex;
 align-items:center;height:18px;padding:0 7px;
 border-radius:999px;background:var(--li);color:#101408;
 font:800 11px/1 var(--fb);letter-spacing:.07em;
 white-space:nowrap}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-chat .p3d-chat__msg--ai-host{padding:7px 10px}
}

/* Step441C cycle12 (FinalChatP/L): sender names were
   14px-tall tap targets and Wallet 18-19px; L showed
   ~1.5 messages with the top one sliced. Name/Wallet
   hit areas padded (negative margin keeps pitch);
   L banner/composer compact for 2+ whole messages. */
.px.p3d-chat button.p3d-chat__name{min-height:28px;
 padding:6px 2px;margin:-6px 0}
.px.p3d-chat .p3d-chat__head .wm{min-height:32px;
 padding:4px 8px;align-items:center}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-chat .p3d-chat__msg--challenge{padding:5px 11px}
 .px.p3d-chat .p3d-chat__accept{min-height:34px}
 .px.p3d-chat .p3d-chat__list{gap:4px}
 .px.p3d-chat .p3d-chat__input{height:40px;min-height:40px}
 .px.p3d-chat .p3d-chat__send{width:40px;height:40px;
  min-height:40px}
 .px.p3d-chat .p3d-chat__gate-text{font-size:11px}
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

/** The server's refusal codes, in words a player understands. */
export const MESSAGES = Object.freeze({
    EMPTY_MESSAGE: "Type a message first.",
    MESSAGE_TOO_LONG: "Keep it to 200 characters.",
    LINKS_NOT_ALLOWED: "Links aren't allowed in Global Chat.",
    WALLET_ADDRESS_NOT_ALLOWED: "Wallet addresses aren't allowed in chat.",
    PAYMENT_OFFER_NOT_ALLOWED: "Payment offers aren't allowed in chat.",
    PROFANITY: "That message isn't allowed.",
    DUPLICATE: "You already sent that.",
    RATE_LIMITED: "Slow down — wait a few seconds.",
    MUTED: "You're muted for a while. Wait before sending again.",
    NEW_ACCOUNT: "Play a few matches first.",
    NEW_ACCOUNT_LIMIT: "New accounts can send 10 messages an hour.",
    INVALID_MESSAGE: "That message isn't allowed.",
    MESSAGE_NOT_FOUND: "That message is gone.",
    CANNOT_REPORT_OWN: "You can't report your own message.",
    CANNOT_REPORT: "That message can't be reported.",
    ALREADY_REPORTED: "You already reported that message.",
    CANNOT_BLOCK_SELF: "You can't block yourself.",
    PLAYER_NOT_FOUND: "Couldn't find that player.",
    INVALID_REASON: "Keep the report reason to 200 characters.",
    INVALID_MUTE: "That mute length isn't allowed.",
    LEVEL_GATE: "Reach Level 3 to write in World chat. You can read along meanwhile."
});

const say = (reason) => MESSAGES[reason] || "Couldn't reach the server. Try again.";

const NO_CHALLENGE_LINE =
    "No open challenges — throw one from the CHALLENGES board.";

/** Empty-history line (2026-12-15): an empty room used to
 *  render as a blank column. Shown only once history has
 *  actually loaded empty (or the last message was removed),
 *  never while loading or after a failed fetch. */
export const EMPTY_HISTORY_LINE =
    "No messages yet — be the first to say hello. " +
    "Messages from the last 24 hours show here.";

/**
 * Whether a new message should pull the list to the bottom.
 * Pure, so it is tested without a browser: only when the
 * player is already at (or near) the bottom. Reading older
 * messages must never be interrupted by a new arrival.
 *
 * @param {object} metrics - {scrollTop, clientHeight, scrollHeight}
 * @param {number} [nearPx=48]
 */
export function shouldAutoScroll(
    { scrollTop, clientHeight, scrollHeight },
    nearPx = 48
) {
    return scrollHeight - scrollTop - clientHeight <= nearPx;
}

/** Escape a message for textContent-free insertion. The view
 *  uses textContent everywhere, so this is defence in depth
 *  for any caller that builds HTML from a message. */
export function escapeHtml(text) {
    return String(text)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/** §6 winning card, either era: kind 'winning' (065), or a
 * legacy Wave 2 system row recognised by its WINNER: prefix
 * (gone within the 24h retention). Pure, for the suite. */
export function isWinningCardMessage(message) {
    return Boolean(message) && (
        message.kind === "winning" ||
        (message.kind === "system" &&
            typeof message.body === "string" &&
            message.body.startsWith("WINNER: ")));
}

/** Whether a chat message is the signed-in player's own
 *  (Step 184). Usernames are unique case-insensitively on
 *  the server, so the match is too. Unknown identity (null /
 *  empty - signed out, or not loaded yet) is NEVER "own":
 *  the caller keeps offering Report/Block and the server
 *  decides, exactly as before this check existed. Pure, for
 *  the suite. Username only - no user id is compared, sent
 *  or stored here. */
/** Step464: repeated identical AI Host lines (welcome/tip
 * re-posted across restarts) collapse to the latest one -
 * one host, not a wall of the same host row. Player rows
 * are never touched. Pure. */
export function dedupeHostMessages(messages) {
    const list = Array.isArray(messages) ? messages : [];
    const lastHostAt = new Map();
    list.forEach((m, i) => {
        if (isAiHostMessage(m)) lastHostAt.set(m.body, i);
    });
    return list.filter((m, i) =>
        !isAiHostMessage(m) || lastHostAt.get(m.body) === i);
}

export function isOwnChatMessage(message, currentUsername) {
    if (!message ||
        typeof message.username !== "string" ||
        typeof currentUsername !== "string") {
        return false;
    }
    const mine = currentUsername.trim().toLowerCase();
    return mine !== "" &&
        message.username.trim().toLowerCase() === mine;
}

export default class GlobalChatView {

    /**
     * @param {object} options
     * @param {object} options.chatClient - ChatClient
     * @param {Function} [options.getSocket] - () => the live
     *        socket, or null when there is none
     * @param {Function} [options.onBack]
     * @param {Function} [options.onComposeChallenge] - entry
     *        to the CHALLENGES board compose flow; the button
     *        sends/posts nothing itself. Hidden when unwired.
     * @param {Function} [options.getCurrentUsername] - () =>
     *        the signed-in player's username, or null when
     *        unknown. A getter, not a snapshot: this view is
     *        built once at boot, before sign-in, so identity
     *        must be read at render time (Step 184). Own
     *        messages then carry no Report/Block; unknown
     *        identity keeps both and the server decides.
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            chatClient = null,
            getSocket = null,
            getCurrentUsername = null,
            onBack = null,
            onComposeChallenge = null,
            embedded = false,
            onNameTap = null,
            onActivity = null,
            onOnlineCount = null,
            onOpenChallenges = null,
            onAcceptChallenge = null,
            muteStore = null,
            wallet = null,
            onWallet = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.client = chatClient;
        this.getSocket = getSocket;
        this.getCurrentUsername = getCurrentUsername;
        this.onBack = onBack;
        this.onComposeChallenge = onComposeChallenge;
        this.embedded = embedded === true;
        this.onNameTap = onNameTap;
        this.onActivity = onActivity;
        this.onOnlineCount = onOnlineCount;
        this.onOpenChallenges = onOpenChallenges;
        this.onAcceptChallenge = onAcceptChallenge;
        this.muteStore = muteStore || mutedPlayers;
        this.onlineCount = null;
        this.wallet = wallet;
        this.onWallet = onWallet;
        this.level = null;
        this.canPost = true;
        this.minLevel = null;
        this.doc = doc;

        this.messages = [];
        this.slowMode = false;
        this._pending = null;
        this._boundSocket = null;
        this._unseen = 0;
        // message id -> rendered node, so a hidden message can
        // be removed without re-rendering (and re-scrolling)
        // the whole list.
        this._nodes = new Map();
        this._blocksOpen = false;
        this._blocksPending = null;
        this._emptyEl = null;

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

    _build() {
        ensureStyle(this.doc);
        ensureProtoTheme();

        const el = (t, c, x) => this._el(t, c, x);

        this.element = el("div", this.embedded
            ? "px p3d-chat p3d-chat--embedded"
            : "px ly pg bgx p3d-scrim p3d-scrim--show p3d-chat");
        if (!this.embedded &&
                typeof window !== "undefined") {
            this._unwatchProtoFit = watchProtoFit(this.element);
        }
        this.card = el("div", "p3d-panel p3d-chat__card");

        const head = el("header", "pt p3d-chat__head");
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
        head.append(this.backButton,
            el("h1", "h p3d-chat__title", "Chat"),
            el("span", "f1"), this._walletPill());

        // CoC gate row (prototype): lock + level words. The
        // server's canPost/minLevel/level paint it in
        // _applyGate; no level is invented before that.
        this.gateEl = el("div", "r sb p3d-chat__gate");
        this.gateText = el("span", "t sm m p3d-chat__gate-text",
            "World chat");
        this.blockedButton = el("button",
            "b q s p3d-btn p3d-chat__blocked-btn", "BLOCKED");
        this.blockedButton.type = "button";
        this.blockedButton.addEventListener("click", () => {
            this.toggleBlocks();
        });
        this.gateEl.append(this.gateText, this.blockedButton);

        this.stripEl = el("div",
            "cut pad p3d-chat__strip", NO_CHALLENGE_LINE);

        this.challengeButton = el(
            "button", "b y w p3d-btn", "THROW A CHALLENGE");
        this.challengeButton.type = "button";
        this.challengeButton.addEventListener("click", () => {
            if (typeof this.onComposeChallenge === "function") {
                this.onComposeChallenge();
            }
        });
        const challengeRow = el("div", "p3d-chat__challenge-row");
        challengeRow.appendChild(this.challengeButton);
        challengeRow.style.display =
            typeof this.onComposeChallenge === "function" ? "" : "none";
        this.challengeRow = challengeRow;

        this.blocksEl = el("div", "cut pad p3d-chat__blocks");
        this.blocksEl.style.display = "none";
        this.blocksListEl = el("div");
        this.blocksEl.appendChild(this.blocksListEl);

        this.listEl = el("div", "msgs p3d-chat__list");
        this.listEl.setAttribute?.("aria-live", "off");

        this.newButton = el("button",
            "b q s p3d-btn p3d-chat__new", "New messages \u2193");
        this.newButton.type = "button";
        this.newButton.style.display = "none";
        this.newButton.addEventListener("click", () => {
            this._scrollToBottom();
            this._setUnseen(0);
        });
        this.listEl.addEventListener("scroll", () => {
            if (this._isNearBottom()) {
                this._setUnseen(0);
            }
        });

        this.statusEl = el("div", "p3d-chat__status");
        this.statusEl.setAttribute?.("aria-live", "polite");

        const compose = el("div", "cin p3d-chat__compose");
        this.input = el("input", "in p3d-chat__input");
        this.input.type = "text";
        this.input.placeholder =
            "Say something to everyone";
        this.input.setAttribute?.("aria-label",
            "Message World chat");
        this.input.setAttribute?.("autocomplete", "off");
        this.input.setAttribute?.("maxlength", "200");
        this.input.addEventListener("keydown", (event) => {
            if (event && event.key === "Enter") {
                this.send(this.input.value);
            }
        });
        this.sendButton = el("button",
            "b l p3d-btn p3d-chat__send");
        // Step432C (FinalChatP/L): paper-plane SVG; the
        // U+27A4 glyph rendered as a plain triangle.
        const plane = el("span", "p3d-chat__send-plane");
        {
            const ns = "http://www.w3.org/2000/svg";
            const mk = (tag, attrs) => {
                const node = this.doc.createElementNS
                    ? this.doc.createElementNS(ns, tag)
                    : el(tag, null);
                for (const [k, v] of Object.entries(attrs)) {
                    node.setAttribute?.(k, v);
                }
                return node;
            };
            const svg = mk("svg", { viewBox: "0 0 24 24",
                width: "20", height: "20", fill: "none",
                stroke: "currentColor", "stroke-width": "2",
                "stroke-linejoin": "round",
                "aria-hidden": "true" });
            svg.append(mk("path", { d: "M21 3L10 14" }),
                mk("path", { d: "M21 3l-7 18-4-7-7-4z" }));
            plane.appendChild(svg);
        }
        this.sendButton.append(plane,
            el("span", "p3d-chat__send-sr", "SEND"));
        this.sendButton.type = "button";
        this.sendButton.setAttribute?.("aria-label", "Send");
        this.sendButton.addEventListener("click",
            () => this.send(this.input.value));
        compose.append(this.input, this.sendButton);
        this.composeEl = compose;
        // Design composer hint, with the REAL server limits
        // (ChatService: 200 chars, 3s gap, 10s in slow mode -
        // not the design's 140/5s sample copy).
        this.hintEl = el("div", "p3d-chat__hint",
            "200 characters \u00b7 one message every 3 seconds");


        this.lockRow = el("div", "lkrow cut pad r");
        this.lockText = el("span", "t f1",
            "Reach the level gate to post in World chat. " +
            "You can still read it.");
        this.lockRow.append(el("span", "h go", "\u{1F512}"),
            this.lockText);

        if (this.embedded) {
            head.style.display = "none";
            // Step214 tab isolation: embedded in the drawer
            // World tab, challenge strip/button belong to
            // the Challenges tab - never leak into World.
            this.stripEl.style.display = "none";
            challengeRow.style.display = "none";
        }
        const body = el("div", "p3d-chat__body");
        body.append(this.gateEl, this.stripEl, challengeRow,
            this.blocksEl, this.listEl, this.newButton,
            this.statusEl, compose, this.hintEl, this.lockRow);
        this.bodyEl = body;
        this.card.append(head, body);
        this.element.appendChild(this.card);
    }

    mount(parent) {
        if (parent && this.element) {
            parent.appendChild(this.element);
        }
        return this.element;
    }

    _status(text, tone = "") {
        this.statusEl.textContent = text || "";
        this.statusEl.className = "p3d-chat__status" +
            (tone ? ` p3d-chat__status--${tone}` : "");
    }

    _isNearBottom() {
        if (!this.listEl) {
            return true;
        }
        return shouldAutoScroll({
            scrollTop: this.listEl.scrollTop,
            clientHeight: this.listEl.clientHeight,
            scrollHeight: this.listEl.scrollHeight
        });
    }

    _scrollToBottom() {
        if (!this.listEl) {
            return;
        }
        this.listEl.scrollTop = this.listEl.scrollHeight;
    }

    _setUnseen(count) {
        this._unseen = count;
        this.newButton.style.display = count > 0 ? "" : "none";
        if (count > 0) {
            this.newButton.textContent = `New messages ↓ (${count})`;
        }
    }

    /** Open the view: fetch history and join the live room. */
    open() {
        this.refresh();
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
        socket.on("chat:history", (payload = {}) => {
            const { messages } = payload;
            this._applyGate(payload);
            if (Array.isArray(messages)) {
                this._renderMessages(messages);
            }
        });
        socket.on("chat:message", (message) => {
            if (message) {
                this._appendMessage(message);
            }
        });
        socket.on("chat:messageHidden", ({ id } = {}) => {
            if (id) {
                this._removeMessage(id);
            }
        });
        socket.on("chat:slowMode", ({ slowMode } = {}) => {
            this.slowMode = Boolean(slowMode);
            this._status(
                this.slowMode
                    ? "Slow mode is on — one message every 10 seconds."
                    : "",
                "");
            this._applyGate({});
        });
        socket.on("chat:error", ({ error, retryAfterMs } = {}) => {
            const wait = typeof retryAfterMs === "number" && retryAfterMs > 0
                ? ` Wait ${Math.ceil(retryAfterMs / 1000)}s.`
                : "";
            this._status(say(error) + wait, "bad");
        });
        socket.emit("chat:join");
    }

    /** CoC level gate (Wave24-A): server says canPost/minLevel
     *  on history; UI only mirrors it - postMessage enforces. */
    _applyGate(payload) {
        if (payload && typeof payload.canPost === "boolean") {
            this.canPost = payload.canPost;
        }
        if (payload && Number.isFinite(payload.minLevel)) {
            this.minLevel = payload.minLevel;
        }
        if (payload && Number.isFinite(payload.level)) {
            this.level = payload.level;
        }
        if (this.gateText) {
            const gate = this.minLevel || 3;
            // FinalChatP/L rules line once posting is open;
            // the level gate only while it actually gates.
            this.gateText.textContent = this.canPost
                ? "No links, no selling, no asking for " +
                    "money. Tap a name to mute or report. " +
                    "Ask the AI Host for help: \"@host help\"."
                : `\u{1F512} World chat opens at level ${gate}.` +
                    (this.level !== null
                        ? ` You are level ${this.level}.` : "");
        }
        if (this.lockText) {
            this.lockText.textContent =
                `Reach level ${this.minLevel || 3} to post ` +
                "in World chat. You can still read it.";
        }
        if (this.bodyEl) {
            this.bodyEl.className = "p3d-chat__body" +
                (this.canPost ? "" : " gate");
        }
        if (this.input) {
            this.input.disabled = !this.canPost;
            this.input.placeholder = this.canPost
                ? "Say something to everyone"
                : `Reach Level ${this.minLevel || 3} to write in World chat`;
        }
        if (this.sendButton) {
            this.sendButton.disabled = !this.canPost;
        }
        if (!this.canPost) {
            this._status(
                `World chat is read-only until Level ${this.minLevel || 3}.`,
                "");
        }
        // Online count only when the payload really carries
        // it (server live-socket count); absent = no claim.
        if (payload && Number.isInteger(payload.onlineCount) &&
                payload.onlineCount >= 0) {
            this.onlineCount = payload.onlineCount;
            if (typeof this.onOnlineCount === "function") {
                this.onOnlineCount(this.onlineCount);
            }
        }
        if (this.hintEl) {
            this.hintEl.textContent = this.slowMode
                ? "200 characters \u00b7 slow mode: one message every 10 seconds"
                : "200 characters \u00b7 one message every 3 seconds";
        }
    }

    /** The signed-in username right now, or null when the
     *  getter is unwired, throws, or identity is unknown.
     *  Read at render time so a login/register (or an account
     *  switch) after this view was built is honoured by the
     *  next history render and every live arrival. */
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

    _activity(message) {
        if (typeof this.onActivity === "function") {
            try { this.onActivity(message, this.messages); } catch { /* preview only */ }
        }
    }

    /** Fetches history again. One request at a time. */
    refresh() {
        if (this._pending) {
            return this._pending;
        }
        if (!this.client || typeof this.client.getHistory !== "function") {
            this._status("Couldn't reach the server. Try again.", "bad");
            return Promise.resolve({ ok: false });
        }
        this._pending = (async () => {
            const result = await this.client.getHistory();
            if (!result || !result.ok) {
                this._status(say(result && result.reason), "bad");
                return result;
            }
            this.slowMode = Boolean(result.slowMode);
            this._applyGate(result);
            this._renderMessages(result.messages || []);
            return result;
        })().finally(() => {
            this._pending = null;
        });
        return this._pending;
    }

    /** Send one message. The server decides; nothing is
     *  rendered until the room announces it back. */
    async send(text) {
        const value = typeof text === "string" ? text : "";
        if (value.trim().length === 0) {
            this._status(say("EMPTY_MESSAGE"), "bad");
            return { ok: false, reason: "EMPTY_MESSAGE" };
        }
        const socket = typeof this.getSocket === "function"
            ? this.getSocket()
            : null;
        if (socket && typeof socket.emit === "function" && socket.connected !== false) {
            socket.emit("chat:send", { text: value });
            this.input.value = "";
            return { ok: true, via: "socket" };
        }
        if (!this.client || typeof this.client.send !== "function") {
            this._status("Couldn't reach the server. Try again.", "bad");
            return { ok: false, reason: "NETWORK" };
        }
        const result = await this.client.send(value);
        if (!result || !result.ok) {
            const wait = result && typeof result.retryAfterMs === "number" &&
                result.retryAfterMs > 0
                ? ` Wait ${Math.ceil(result.retryAfterMs / 1000)}s.`
                : "";
            this._status(say(result && result.reason) + wait, "bad");
            return result;
        }
        this.input.value = "";
        if (result.message) {
            this._appendMessage(result.message);
        }
        return result;
    }

    /** Report one message. The server decides: your own
     *  message and server cards are refused, a repeat is
     *  refused, and the third distinct report hides the
     *  message for everyone. A hidden message is removed here
     *  at once, not on the next refresh. */
    async report(messageId, reason) {
        if (!this.client || typeof this.client.reportMessage !== "function") {
            this._status("Couldn't reach the server. Try again.", "bad");
            return { ok: false, reason: "NETWORK" };
        }
        const result = await this.client.reportMessage(messageId, reason);
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return result || { ok: false, reason: "NETWORK" };
        }
        if (result.hidden) {
            this._removeMessage(messageId);
            this._status("Reported — that message is now hidden.", "good");
        } else {
            this._status(
                `Reported (${result.reportCount || 1} of 3).`, "good");
        }
        return result;
    }

    /** Block the author of a message, by the username the chat
     *  shows. The server is the authority: on success the
     *  author's messages are removed here at once (a refetch
     *  would do the same), and the live announce already skips
     *  this viewer for that author. */
    async block(username) {
        if (!this.client || typeof this.client.blockUser !== "function") {
            this._status("Couldn't reach the server. Try again.", "bad");
            return { ok: false, reason: "NETWORK" };
        }
        const result = await this.client.blockUser(username);
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return result || { ok: false, reason: "NETWORK" };
        }
        const name = result.username || username;
        this.messages = this.messages.filter((m) => m.username !== name);
        // Drop the author's rendered rows without a full
        // re-render (which would yank the reader to the
        // bottom): any tracked node whose message is gone.
        const kept = new Set(this.messages.map((m) => m.id));
        for (const [id, node] of [...this._nodes.entries()]) {
            if (!kept.has(id) && node.parentNode === this.listEl) {
                this.listEl.removeChild(node);
                this._nodes.delete(id);
            }
        }
        this._syncEmptyState();
        this._status(`Blocked ${name}. Their messages are hidden from you.`,
            "good");
        if (this._blocksOpen) {
            this._loadBlocks();
        }
        return result;
    }

    /** Unblock by username, from the blocked panel. Their
     *  messages come back at once (Step 184): blocking dropped
     *  them locally and the live announce skipped them, so
     *  only a history refetch can restore them - previously
     *  they reappeared only on the next manual refresh. A
     *  failed refetch never turns the unblock itself into a
     *  failure; the status line still says unblocked. */
    async unblock(username) {
        if (!this.client || typeof this.client.unblockUser !== "function") {
            this._status("Couldn't reach the server. Try again.", "bad");
            return { ok: false, reason: "NETWORK" };
        }
        const result = await this.client.unblockUser(username);
        if (!result || !result.ok) {
            this._status(say(result && result.reason), "bad");
            return result || { ok: false, reason: "NETWORK" };
        }
        this._status(`Unblocked ${result.username || username}.`, "good");
        if (this._blocksOpen) {
            this._loadBlocks();
        }
        if (typeof this.client.getHistory === "function") {
            try {
                // A history fetch already in flight started
                // before the unblock, so its list may still
                // exclude them: let it land, then fetch again
                // instead of joining it via refresh().
                if (this._pending) {
                    await this._pending.catch(() => null);
                }
                await this.refresh();
            } catch {
                // The unblock succeeded; only the restore
                // fetch failed. Next open/refresh restores.
            }
            this._status(
                `Unblocked ${result.username || username}.`, "good");
        }
        return result;
    }

    /** Open or close the blocked-players panel. */
    toggleBlocks() {
        this._blocksOpen = !this._blocksOpen;
        if (!this.blocksEl) {
            return this._blocksOpen;
        }
        this.blocksEl.style.display = this._blocksOpen ? "" : "none";
        if (this._blocksOpen) {
            this._loadBlocks();
        }
        return this._blocksOpen;
    }

    /** Fetches the block list again. One request at a time. */
    _loadBlocks() {
        if (this._blocksPending) {
            return this._blocksPending;
        }
        if (!this.client || typeof this.client.listBlocks !== "function") {
            this._renderBlocks([]);
            return Promise.resolve({ ok: false });
        }
        this._blocksPending = (async () => {
            const result = await this.client.listBlocks();
            if (!result || !result.ok) {
                this._status(say(result && result.reason), "bad");
                return result;
            }
            this._renderBlocks(result.blocks || []);
            return result;
        })().finally(() => {
            this._blocksPending = null;
        });
        return this._blocksPending;
    }

    _renderBlocks(blocks) {
        if (!this.blocksListEl) {
            return;
        }
        while (this.blocksListEl.firstChild) {
            this.blocksListEl.removeChild(this.blocksListEl.firstChild);
        }
        if (!blocks.length) {
            this.blocksEl.className =
                "cut pad p3d-chat__blocks " +
                "p3d-chat__blocks--empty";
            this.blocksListEl.textContent =
                "Nobody blocked — players you block won't show up in your chat.";
            return;
        }
        this.blocksEl.className = "cut pad p3d-chat__blocks";
        for (const entry of blocks) {
            const row = this._el("div", "p3d-chat__blockrow");
            row.append(this._el("span", null, entry.username || "Player"));
            const unblock = this._el("button", "p3d-chat__mini", "UNBLOCK");
            unblock.type = "button";
            unblock.addEventListener("click", () => {
                this.unblock(entry.username);
            });
            row.append(unblock);
            this.blocksListEl.appendChild(row);
        }
    }

    /** Empty-state line iff the list is empty. Called only
     *  after history has loaded (render/append/remove/block),
     *  so it never flashes over a loading or failed fetch. */
    _syncEmptyState() {
        if (!this.listEl) {
            return;
        }
        const visible = this.messages.filter(
            (m) => !this._isMuted(m)).length;
        if (visible === 0) {
            if (!this._emptyEl) {
                this._emptyEl = this._el(
                    "div", "p3d-chat__empty");
                this._emptyEl.append(
                    emptyArtEl(this.doc, "messages", 56),
                    this._el("span", null, EMPTY_HISTORY_LINE));
            }
            if (this._emptyEl.parentNode !== this.listEl) {
                this.listEl.appendChild(this._emptyEl);
            }
        } else if (this._emptyEl &&
            this._emptyEl.parentNode === this.listEl) {
            this.listEl.removeChild(this._emptyEl);
        }
    }

    _renderMessages(messages) {
        const prev = this.messages || [];
        this.messages = dedupeHostMessages(
            Array.isArray(messages) ? messages.slice(-50) : []);
        this._renderStrip();
        if (!this.listEl) {
            return;
        }
        // Step453C (transition no refresh): a history
        // re-read / drawer re-open rebuilt every node and
        // yanked a reader who had scrolled up back to the
        // bottom, dropping focus on a tapped name. Reuse
        // the node for an unchanged message id, keep the
        // scroll place unless already near the bottom
        // (then follow new messages as before), and keep
        // focus on the same author's name button.
        const nearBottom = this._isNearBottom();
        const scrollTop = this.listEl.scrollTop || 0;
        const doc = this.doc;
        const active = doc?.activeElement;
        const focusName = active && this.listEl.contains?.(active)
            ? (active.getAttribute?.("aria-label") ||
                (active.textContent || "").trim() || null)
            : null;
        const prevById = new Map(prev.filter((m) => m.id)
            .map((m) => [m.id, m]));
        const oldNodes = this._nodes;
        // Replace children without innerHTML: message text is
        // never parsed as HTML.
        while (this.listEl.firstChild) {
            this.listEl.removeChild(this.listEl.firstChild);
        }
        this._nodes = new Map();
        this._emptyEl = null;
        for (const message of this.messages) {
            if (this._isMuted(message)) continue;
            const old = message.id && prevById.get(message.id);
            const reusable = old && old.body === message.body &&
                old.username === message.username &&
                old.kind === message.kind
                ? oldNodes.get(message.id) : null;
            const node = reusable || this._messageNode(message);
            this.listEl.appendChild(node);
            if (message.id) {
                this._nodes.set(message.id, node);
            }
        }
        this._syncEmptyState();
        this._setUnseen(0);
        if (nearBottom) {
            this._scrollToBottom();
        } else if (scrollTop > 0) {
            this.listEl.scrollTop = scrollTop;
        }
        if (focusName && doc &&
                (!doc.activeElement ||
                    doc.activeElement === doc.body)) {
            const target = [...this.listEl.querySelectorAll(
                "button")].find((n) =>
                (n.getAttribute?.("aria-label") ||
                    (n.textContent || "").trim()) === focusName);
            if (target) {
                try {
                    target.focus({ preventScroll: true });
                } catch { target.focus(); }
                if (!nearBottom && scrollTop > 0) {
                    this.listEl.scrollTop = scrollTop;
                }
            }
        }
        this._activity(null);
    }

    _renderStrip() {
        if (!this.stripEl) {
            return;
        }
        const challenges = this.messages.filter(
            (m) => m.kind === "challenge");
        const latestChallenge = challenges[challenges.length - 1];
        if (latestChallenge) {
            this.stripEl.textContent = latestChallenge.body;
            this.stripEl.className =
                "cut pad p3d-chat__strip " +
                "p3d-chat__strip--challenge";
            return;
        }
        // Winning cards shared the system strip slot when they
        // rode kind 'system'; kind 'winning' keeps that place.
        // Step456B: AI Host lines never take the strip - the
        // strip is for challenges/wins, the host speaks in
        // the list where its badge is visible.
        const system = this.messages.filter(
            (m) => (m.kind === "system" || m.kind === "winning") &&
                !isAiHostMessage(m));
        const latest = system[system.length - 1];
        this.stripEl.textContent = latest
            ? latest.body
            : NO_CHALLENGE_LINE;
        this.stripEl.className = "cut pad p3d-chat__strip" +
            (latest ? " p3d-chat__strip--system" : "");
    }

    _appendMessage(message) {
        this.messages.push(message);
        if (this.messages.length > 50) {
            this.messages.splice(0, this.messages.length - 50);
        }
        if ((message.kind === "system" &&
                !isAiHostMessage(message)) ||
            message.kind === "challenge" ||
            message.kind === "winning") {
            this._renderStrip();
        }
        if (!this.listEl) {
            return;
        }
        if (this._isMuted(message)) {
            this._activity(message);
            return;
        }
        const nearBottom = this._isNearBottom();
        this._syncEmptyState();
        const node = this._messageNode(message);
        this.listEl.appendChild(node);
        if (message.id) {
            this._nodes.set(message.id, node);
        }
        if (nearBottom) {
            this._scrollToBottom();
        } else {
            this._setUnseen(this._unseen + 1);
        }
        this._activity(message);
    }

    /** A message was auto-hidden by reports: drop it from the
     *  list and from the strip's source, without touching the
     *  reader's scroll position. Unknown ids are ignored. */
    _removeMessage(messageId) {
        this.messages = this.messages.filter((m) => m.id !== messageId);
        const node = this._nodes.get(messageId);
        this._nodes.delete(messageId);
        if (node && node.parentNode === this.listEl) {
            this.listEl.removeChild(node);
        }
        this._syncEmptyState();
        this._renderStrip();
    }

    /** Device-local mute (PlayerCard): hide that author's
     *  chat rows here. Own messages never hide. */
    _isMuted(message) {
        return Boolean(message) && message.kind === "message" &&
            message.username &&
            !isOwnChatMessage(message, this._currentUsername()) &&
            Boolean(this.muteStore?.isMuted?.(message.username));
    }

    /** Re-render after a mute/unmute from the PlayerCard. */
    refreshMuted() {
        this._renderMessages(this.messages);
    }

    _messageNode(message) {
        // \u00a76: kind 'winning' since 065; legacy system/WINNER:
        // rows render as the same gold card (isWinningCardMessage).
        const isWinningCard = isWinningCardMessage(message);
        // Step456B AI Host: the one automated host, rendered
        // as its own badged row - AI disc, host name (never
        // a tappable player name: no profile, report or
        // block behind it), AI HOST pill, then the line.
        // isAiHostMessage requires the server-speech kind,
        // so player text copying the name earns no badge.
        if (isAiHostMessage(message)) {
            const node = this._el("div",
                "msg p3d-chat__msg p3d-chat__msg--ai-host");
            node.setAttribute?.("aria-label",
                `${AI_HOST_NAME}, AI host message`);
            const disc = this._el("span",
                "p3d-chat__ai-disc", "AI");
            disc.setAttribute?.("aria-hidden", "true");
            const col = this._el("div", "c");
            const whoRow = this._el("span", "p3d-chat__who");
            whoRow.append(
                this._el("span", "p3d-chat__name",
                    AI_HOST_NAME),
                this._el("span", "p3d-chat__ai-badge",
                    AI_HOST_BADGE));
            if (message.createdAt) {
                const time = new Date(message.createdAt);
                if (!Number.isNaN(time.getTime())) {
                    whoRow.appendChild(this._el(
                        "span", "p3d-chat__time",
                        time.toLocaleTimeString("en-GB", {
                            hour: "2-digit", minute: "2-digit",
                            hour12: false
                        })));
                }
            }
            col.append(whoRow,
                this._el("span", "bub", message.body));
            node.append(disc, col);
            return node;
        }
        if (message.kind === "system" &&
                !isWinningCard) {
            return this._el("div",
                "sys p3d-chat__msg p3d-chat__msg--system",
                message.body);
        }
        if (message.kind === "winning" || isWinningCard) {
            const node = this._el("div",
                "cut gd pad p3d-chat__msg " +
                "p3d-chat__msg--winning");
            node.textContent = message.body;
            return node;
        }
        if (message.kind === "challenge") {
            // Design open-challenge card. ACCEPT only when
            // the payload really carries a challenge id and
            // a join handler is wired; the server chat line
            // carries neither, so it routes to the
            // Challenges tab/board where joining is real.
            const node = this._el("div",
                "p3d-chat__msg p3d-chat__msg--challenge");
            const words = this._el("span",
                "p3d-chat__challenge-words");
            words.append(
                this._el("span",
                    "p3d-chat__challenge-kick",
                    "Open challenge"),
                this._el("span",
                    "p3d-chat__challenge-body", message.body));
            node.appendChild(words);
            const canAccept = message.challengeId &&
                typeof this.onAcceptChallenge === "function";
            if (canAccept ||
                    typeof this.onOpenChallenges === "function") {
                const btn = this._el("button",
                    "b l p3d-btn p3d-chat__accept",
                    canAccept ? "ACCEPT" : "VIEW");
                btn.type = "button";
                btn.setAttribute?.("aria-label", canAccept
                    ? "Accept this challenge"
                    : "View open challenges");
                btn.addEventListener("click", () => {
                    if (canAccept) {
                        this.onAcceptChallenge(message);
                    } else {
                        this.onOpenChallenges();
                    }
                });
                node.appendChild(btn);
            }
            return node;
        }
        const node = this._el("div", "msg p3d-chat__msg");
        const av = this._el("span", "cut avw",
            (message.username || "P").slice(0, 1).toUpperCase());
        paintAvatar(av, message.avatar,
            (message.username || "P").slice(0, 1)
                .toUpperCase());
        av.style = av.style || {};
        av.style.setProperty?.("--s", "32px");
        av.style.textAlign = "center";
        const col = this._el("div", "c");
        const tappable = message.kind === "message" &&
            typeof this.onNameTap === "function" && message.username &&
            !isOwnChatMessage(message, this._currentUsername());
        const name = this._el(tappable ? "button" : "span",
            "who p3d-chat__name",
            message.username || "Player");
        if (tappable) {
            name.type = "button";
            name.setAttribute?.("aria-label",
                `Open ${message.username} profile card`);
            name.addEventListener("click", () => {
                // Step214 shared wiring: pass the real
                // rating + tapped message through to the
                // profile card (ChatDrawer renders only
                // fields the tap actually carried).
                this.onNameTap({
                    username: message.username,
                    // Step455D: author UID (public, capital
                    // hex) so the card can show + add by it.
                    ...(typeof message.publicUid === "string" &&
                            message.publicUid
                        ? { publicUid: message.publicUid }
                        : {}),
                    ...(Number.isFinite(message.rating)
                        ? { rating: message.rating } : {}),
                    ...(typeof message.body === "string" &&
                            message.body.trim()
                        ? { message: message.body } : {}),
                    ...(message.id
                        ? { messageId: message.id } : {})
                });
            });
        }
        const whoRow = this._el("span", "p3d-chat__who");
        whoRow.appendChild(name);
        if (Number.isFinite(message.rating)) {
            whoRow.appendChild(this._el("span",
                "p3d-chat__rating",
                message.rating.toLocaleString()));
        }
        // Featured badge chip beside the name (plan \u00a73,
        // Wave 4): cosmetic; absent/unknown draws nothing.
        if (message.kind === "message" && message.featuredBadge) {
            const chip = this._el(
                "span", "p3d-chat__featured-badge");
            if (paintBadge(chip, message.featuredBadge)) {
                whoRow.appendChild(chip);
            }
        }
        if (message.createdAt) {
            const time = new Date(message.createdAt);
            if (!Number.isNaN(time.getTime())) {
                whoRow.appendChild(this._el(
                    "span", "p3d-chat__time",
                    time.toLocaleTimeString("en-GB", {
                        hour: "2-digit", minute: "2-digit",
                        hour12: false
                    })));
            }
        }
        col.append(whoRow,
            this._el("span", "bub", message.body));
        node.append(av, col);
        // Step353 batch4: no Report/Block on the row -
        // both live behind the name tap (PlayerCard),
        // design geometry. report()/block() stay the
        // wired calls the card drives.
        return node;
    }

}
