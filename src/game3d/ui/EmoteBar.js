// ============================================================
// QUICK CHAT - six phrases, a bubble, and a mute
// ============================================================
//
// A round button on the table, in online matches only. It opens a
// short list of fixed phrases (shared/constants/Emotes.js); tapping
// one hands its ID to the caller, which sends it to the server. When
// the server relays a phrase - the player's own included - a bubble
// shows who said it for a moment.
//
// ---- ONLINE: PHRASE + EMOJI ONLY (Batch F/G, Sir 22 Dec);
// LOCAL PRACTICE/BOT: KEYBOARD TOO (Step452F, Sir phone) ----
// Online in-match chat is preset phrases + emoji, relayed by
// id only; setFreeTextAllowed() can never enable typing there
// and the server locks the same rule. At a local practice/bot
// table there is nobody to send to, but Sir tapped the visible
// chat button and nothing worked: local mode now opens the
// same panel, phrases/emoji/typed text show as your own
// bubble on this device only, and nothing is sent anywhere.
//
// ---- WATCHERS (§9, 2026-12-15) ----
// An admitted watcher gets this same bar: fixed phrases only. The server flags a watcher's phrase
// (watcher: true) and the bubble says "Watcher" - the watcher's
// name is nobody at the table's business. A seated player's
// bubble keeps the masked seat name, as before.
//
// ---- MUTE ----
// One switch in the list: with it on, the other player's phrases are
// not shown. It is kept for this device (storage is wrapped - it can
// be missing or throw) and changes nothing on the server.
//
// The bubble alone also serves a local practice table (Step
// 182): the button and list stay hidden there - there is nobody
// to send a phrase to - and showLocalLine() puts the opponent's
// pre-set line in the same bubble, under the same mute.
//
// Display only. No rule, shot, clock or payout knows this exists.

import { EMOTES, findEmote, emoteAllowed, MATCH_CHAT_MAX_BODY } from "../../../shared/constants/Emotes.js";
import { maskUsername } from "../../../shared/identity/maskUsername.js";
import { uiTicker } from "./uiTicker.js";
import { ensureProtoTheme } from "./protoTheme.js";
// Headless DOM stubs may lack dataset; the theme is decoration.
const ensureProto = (doc) => {
    try {
        const d = doc || (typeof document !== "undefined"
            ? document : null);
        if (d && d.createElement("style").dataset) {
            ensureProtoTheme();
        }
    } catch { /* theme only */ }
};

export const STYLE_ID = "p3d-emote";
export const BUBBLE_MS = 2600;
// Step460E: an online send is only "sent" when the server
// relays it back (the bubble). If no relay of my own phrase
// arrives inside this window the send failed - say so and
// hand the cooldown back so a retry is possible, instead
// of the old silent nothing.
export const SEND_ACK_MS = 4000;
const MUTE_KEY = "p3d.chat.muted";

const CSS = `
.p3d-emote { position:absolute; z-index:6; top:calc(var(--pad, 12px) + 116px); right:var(--pad, 12px);
  display:none; pointer-events:auto; }
.p3d-emote--on { display:block; }
.p3d-emote__button { width:44px; height:44px; border-radius:50%; display:grid; place-items:center; padding:0;
  border:1px solid rgba(255,255,255,.14); background:rgba(7,9,6,.85); color:var(--arena-text,#eef1e8); cursor:pointer; }
.p3d-emote__button svg { width:21px; height:21px; }
.p3d-emote__button[disabled] { opacity:.45; cursor:default; }
.p3d-emote__list { position:absolute; top:0; right:calc(100% + 8px); width:168px; display:none; flex-direction:column; gap:6px;
  padding:8px; border-radius:14px; border:1px solid #2a3a26; background:rgba(10,13,9,.96); box-shadow:0 12px 28px rgba(0,0,0,.55); }
.p3d-emote--open .p3d-emote__list { display:flex; }
.p3d-emote__phrase { min-height:40px; padding:0 10px; border-radius:10px; border:1px solid rgba(237,239,232,.16);
  background:rgba(0,0,0,.3); color:var(--arena-text,#eef1e8); text-align:left; cursor:pointer;
  font:600 13px/1 var(--arena-font-body,system-ui,sans-serif); }
.p3d-emote__mute { min-height:40px; padding:0 10px; border:0; background:none; color:rgba(237,239,232,.6); text-align:left;
  cursor:pointer; font:500 12px/1 var(--arena-font-body,system-ui,sans-serif); text-decoration:underline; }
.p3d-emote__bubble { position:absolute; z-index:6; left:50%; top:calc(var(--pad, 12px) + 118px); transform:translateX(-50%);
  max-width:min(78vw, 320px); padding:8px 14px; border-radius:999px; pointer-events:none; white-space:nowrap; overflow:hidden;
  text-overflow:ellipsis; border:1px solid rgba(198,255,90,.35); background:rgba(10,13,9,.94); color:var(--arena-text,#eef1e8);
  font:600 13px/1.2 var(--arena-font-body,system-ui,sans-serif); box-shadow:0 8px 22px rgba(0,0,0,.5); display:none; }
.p3d-emote__bubble--on { display:block; }
.p3d-emote__bubble b { color:var(--arena-lime,#C6FF5A); font-weight:800; }
@media (orientation: portrait) and (max-width: 700px) {
  /* On a phone the right-hand column under the sound button holds the
     prize pill, so the chat button goes on the LEFT, under EXIT, and
     its list opens to the right. (Seen covering the pill in a real
     match, 2026-12-08.) */
  .p3d-emote { top:calc(max(6px, env(safe-area-inset-top)) + 104px); left:8px; right:auto; }
  .p3d-emote__list { left:calc(100% + 8px); right:auto; }
  .p3d-emote__button { width:40px; height:40px; }
  .p3d-emote__button svg { width:17px; height:17px; }
  .p3d-emote__bubble { top:calc(max(6px, env(safe-area-inset-top)) + 108px); max-width:min(64vw, 280px); }
}
@media (orientation: landscape) and (max-height: 520px) {
  /* A phone on its side is short: tighter rows, and the list scrolls
     rather than run off the bottom. */
  .p3d-emote__list { gap:4px; padding:6px; max-height:calc(100vh - 56px); overflow-y:auto; }
  .p3d-emote__phrase { min-height:40px; }
  .p3d-emote__mute { min-height:40px; }
  .p3d-emote { top:46px; right:max(6px, env(safe-area-inset-right)); }
  .p3d-emote__button { width:40px; height:40px; }
  .p3d-emote__button svg { width:17px; height:17px; }
  .p3d-emote__bubble { top:46px; }
}
/* Wave 26 B4/B21: prototype Quick chat panel - cut card, phrase
   grid (.phr), emotes row (.emo), quiet note. Same ids/handlers. */
.p3d-emote.px .p3d-emote__button {
    border: 0; border-radius: 0;
    clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px),
        calc(100% - 8px) 100%, 0 100%, 0 8px);
    background: linear-gradient(180deg, #161f16, #070a07);
    box-shadow: inset 0 0 0 1px rgba(237,239,232,0.16);
}
.p3d-emote.px .p3d-emote__list {
    width: min(340px, calc(100vw - 76px)); gap: 10px; padding: 14px;
    border: 0; border-radius: 0;
    clip-path: polygon(12px 0, 100% 0, 100% calc(100% - 12px),
        calc(100% - 12px) 100%, 0 100%, 0 12px);
    background: linear-gradient(180deg, #161f16, #070a07);
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.42),
        0 12px 28px rgba(0,0,0,0.55);
}
.p3d-emote__head { display: flex; align-items: center;
  justify-content: space-between; gap: 8px; }
.p3d-emote__title { font: 800 20px/1 "Barlow Condensed", sans-serif;
  letter-spacing: 0.03em; text-transform: uppercase; color: #eef1e8; }
.p3d-emote__close { width: 40px; height: 40px; display: grid;
  place-items: center; color: #a9b2a2; border: 1px solid rgba(237,239,232,0.16);
  border-radius: 2px; background: none; cursor: pointer; font-size: 16px; }
.p3d-emote__phr { display: grid; gap: 6px;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); }
.p3d-emote.px .p3d-emote__phrase {
    border: 0; border-radius: 0; text-align: center; min-height: 40px;
    clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px),
        calc(100% - 6px) 100%, 0 100%, 0 6px);
    background: rgba(237,239,232,0.05); color: #eef1e8;
    box-shadow: inset 0 0 0 1px rgba(237,239,232,0.16);
    font: 800 15px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.04em; text-transform: uppercase;
}
.p3d-emote.px .p3d-emote__phrase:hover { color: #C6FF5A; }
.p3d-emote__cap { font: 700 11px/1 "Barlow Condensed", sans-serif;
  letter-spacing: 0.08em; text-transform: uppercase; color: #a9b2a2; }
.p3d-emote__emos { display: flex; gap: 4px; flex-wrap: wrap; }
.p3d-emote.px .p3d-emote__phrase--emoji {
    flex: 1 1 0; min-width: 0; font-size: 22px; min-height: 46px;
    text-transform: none;
}
.p3d-emote__note { font: 600 12px/1.4 "Barlow", system-ui, sans-serif;
  color: #a9b2a2; }
.p3d-emote__bubble.px {
    border: 0; border-radius: 0;
    clip-path: polygon(0 0, 100% 0, 100% calc(100% - 6px),
        calc(100% - 6px) 100%, 0 100%);
    background: rgba(198,255,90,0.16);
}

/* ---- FINAL MATCH (Batch F, Sir 22 Dec): the said-phrase bubble
   sits where the design draws it - centre of the EXIT row in
   portrait, top centre in landscape - and the quick-chat panel
   is rounded green-black, no cut corners. The bar's own button
   stays where the HUD phrases button expects it. */
.p3d-emote.px .p3d-emote__button{clip-path:none;border-radius:12px;background:linear-gradient(180deg,#20291a,#0d120d);border:1px solid rgba(237,239,232,.16);box-shadow:0 8px 18px rgba(0,0,0,.45)}
.p3d-emote.px .p3d-emote__list{clip-path:none;border-radius:16px;background:linear-gradient(180deg,#20291a,#0d120d);border:1px solid rgba(198,255,90,.35)}
.p3d-emote.px .p3d-emote__phrase{clip-path:none;border-radius:10px;background:rgba(237,239,232,.05);border:1px solid rgba(237,239,232,.14);box-shadow:none}
.p3d-emote__bubble.px{clip-path:none;border-radius:12px;background:linear-gradient(180deg,#20291a,#0d120d);border:1px solid rgba(237,239,232,.14)}
@media (orientation:portrait) and (max-width:700px){
 .p3d-emote__bubble{top:calc(max(6px,env(safe-area-inset-top)) + 102px);max-width:min(52vw,220px)}
}
@media (orientation:landscape) and (max-height:520px){
 .p3d-emote__bubble{top:10px}
}


/* Batch F: ONE chat button on the board - the HUD phrases
   button (which toggles this bar via p3d:phrases). This bar's
   own button stays in the DOM for its cooldown/disabled logic
   but is not drawn twice. The list opens from the phrases
   button's corner. */
.p3d-emote__button{display:none}
@media (orientation:portrait) and (max-width:700px){
 .p3d-emote{top:108px;left:auto;right:8px}
 .p3d-emote__list{top:calc(100% + 52px);right:0;left:auto}
}
@media (orientation:landscape) and (max-height:520px){
 .p3d-emote{top:auto;bottom:8px;left:8px;right:auto}
 /* Step441B: panel beside the left rail, below the player
    cards. At left:0/bottom:52 its ~380px height ran under
    the cards and the EXIT/rotate rail (higher z) clipped
    QUICK CHAT and GOOD LUCK at 912x420 and 844x390. */
 .p3d-emote__list{top:auto;bottom:0;left:64px;right:auto;
  max-height:calc(100dvh - 64px);overflow-y:auto}
}
@media (min-width:901px){
 .p3d-emote{top:164px;left:16px;right:auto}
 .p3d-emote__list{top:0;left:56px;right:auto}
}


/* ---- Step446D items 13/17: bubble rides the heading/strip slot
   (never the board); the preset list is a transient menu anchored
   to the rail/panel edge. No typing input exists (dead text-row
   CSS removed with this step). */
@media (orientation:portrait){
 #app .p3d-emote.p3d-emote{top:116px;right:calc((var(--s446-rail,clamp(54px,15dvw,64px)) - 38px)/2);left:auto}
 #app .p3d-emote.p3d-emote .p3d-emote__list{top:0;right:52px;left:auto;width:min(320px,calc(100dvw - var(--s446-rail,54px) - 28px));max-height:calc(100dvh - 128px);overflow-y:auto}
 #app .p3d-emote__bubble.p3d-emote__bubble{top:auto;bottom:2px;left:92px;right:calc(var(--s446-rail,clamp(54px,15dvw,64px)) + 12px);height:38px;transform:none;max-width:none}
}
@media (orientation:landscape) and (max-height:700px){
 #app .p3d-emote.p3d-emote{top:auto;bottom:4px;left:116px;right:auto}
 #app .p3d-emote.p3d-emote .p3d-emote__list{top:auto;bottom:52px;left:0;right:auto;width:min(340px,calc(100dvw - 24px));max-height:calc(100dvh - 116px);overflow-y:auto;padding:10px;gap:6px}
 #app .p3d-emote.p3d-emote .p3d-emote__phrase{min-height:34px}
 #app .p3d-emote.p3d-emote .p3d-emote__phrase--emoji{min-height:38px}
 #app .p3d-emote__bubble.p3d-emote__bubble{top:5px;left:272px;right:272px;height:42px;transform:none;max-width:none}
}
@media (orientation:landscape) and (max-height:700px) and (max-width:800px){
 #app .p3d-emote__bubble.p3d-emote__bubble{left:262px;right:262px}
}


/* Step448: chat bubble in design row2/centre slot; list transient. */
@media (orientation:portrait){
 #app .p3d-emote.p3d-emote{top:108px;right:8px;left:auto;width:40px;height:40px;opacity:0;pointer-events:none}
 #app .p3d-emote.p3d-emote .p3d-emote__list{top:44px;right:0;left:auto;width:min(320px,calc(100dvw - 24px));max-height:calc(100dvh - 170px);overflow-y:auto}
 #app .p3d-emote__bubble.p3d-emote__bubble{top:111px;bottom:auto;left:86px;right:146px;height:34px;transform:none;max-width:none;border-radius:14px}
}
@media (orientation:portrait) and (max-height:700px){
 #app .p3d-emote.p3d-emote{top:96px;width:36px;height:36px}
 #app .p3d-emote__bubble.p3d-emote__bubble{top:97px;left:84px;right:132px;height:34px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .p3d-emote.p3d-emote{top:auto;bottom:6px;left:calc(var(--s448-colx,6px) + 6px);right:auto;width:44px;height:38px;opacity:0;pointer-events:none}
 #app .p3d-emote.p3d-emote .p3d-emote__list{top:auto;bottom:0;left:52px;right:auto;width:min(340px,calc(100dvw - 130px));max-height:calc(100dvh - 70px);overflow-y:auto}
 #app .p3d-emote__bubble.p3d-emote__bubble{top:13px;bottom:auto;left:50%;right:auto;transform:translateX(-50%);width:150px;height:30px;max-width:150px;border-radius:14px}
}
@media (orientation:landscape) and (max-height:700px) and (max-width:640px){
 #app .p3d-emote__bubble.p3d-emote__bubble{width:104px;max-width:104px}
}

/* Step449B chat: presets+emoji only, no typing; bubble transient
   over heading slot, list clear of board edge. */
@media (orientation:portrait){
 #app .p3d-emote.p3d-emote{top:96px;right:6px;width:38px;height:38px}
 #app .p3d-emote__bubble.p3d-emote__bubble{top:98px;left:84px;right:134px;height:34px}
}
@media (orientation:portrait) and (max-height:700px){
 #app .p3d-emote.p3d-emote{top:86px;width:34px;height:34px}
 #app .p3d-emote__bubble.p3d-emote__bubble{top:87px;left:80px;right:124px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .p3d-emote.p3d-emote{bottom:4px;left:calc(var(--s448-colx,6px) + 6px);width:44px;height:36px}
 #app .p3d-emote__bubble.p3d-emote__bubble{top:11px}
}

/* Step450B: open preset list must receive clicks - it inherited
   pointer-events:none from the hidden emote anchor (probe:
   #app intercepted phrase clicks, presets unclickable). */
#app .p3d-emote--open .p3d-emote__list{pointer-events:auto!important;z-index:70!important}
/* Step451B: the open list was INVISIBLE (real-game probe P+L,
   also step450B chatopen): Step448 set opacity:0 on the emote
   anchor to hide its own button, opacity inherits to the list,
   and Step450B restored only pointer-events. The anchor's own
   button is display:none, so restoring anchor opacity while
   open draws the list and nothing twice. */
#app .p3d-emote.p3d-emote--open{opacity:1!important}
#app .p3d-emote__phrase{pointer-events:auto!important}
/* Step450B cycle18 chat presets+emoji only, no typing; bubble
   transient over row2 centre, list clear of board edge. */
@media (orientation:portrait){
 #app .p3d-emote.p3d-emote{top:94px!important;right:4px!important;width:36px!important;height:36px!important}
 #app .p3d-emote__bubble.p3d-emote__bubble{top:94px!important;left:76px!important;right:86px!important;height:36px!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .p3d-emote.p3d-emote{top:84px!important;width:32px!important;height:32px!important}
 #app .p3d-emote__bubble.p3d-emote__bubble{top:84px!important;left:68px!important;right:78px!important;height:32px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .p3d-emote.p3d-emote{bottom:4px!important;left:calc(var(--s448-colx,2px) + 2px)!important;width:44px!important;height:36px!important}
 #app .p3d-emote__bubble.p3d-emote__bubble{top:9px!important}
}
/* Step452F local keyboard row: only in local mode, 44px tap
   targets, 16px font so iOS does not zoom the page on focus,
   pointer-events explicit so canvas/HUD layers cannot eat
   the tap (click-through root cause on Sir's phone). */
.p3d-emote__typerow{display:none;gap:6px;pointer-events:auto}
.p3d-emote--local .p3d-emote__typerow{display:flex}
/* Step455C self-found (chat-open P358 screenshot): SEND hung
   past the panel's right edge, clipped by the glass. The row
   now takes exactly the panel content width and the input
   flexes from a zero basis, so SEND always lands inside. */
.p3d-emote--local .p3d-emote__typerow{width:100%;box-sizing:border-box}
.p3d-emote__input{flex:1 1 0;width:0;min-width:0;height:44px;box-sizing:border-box;
 padding:0 10px;border-radius:10px;border:1px solid rgba(237,239,232,.25);
 background:rgba(0,0,0,.45);color:#EEF1E8;pointer-events:auto;
 font:400 16px/1.2 "Barlow",system-ui,sans-serif}
.p3d-emote__send{flex:0 0 56px;width:56px;padding:0;min-width:56px;text-align:center;height:44px;border:0;
 border-radius:10px;background:#C6FF5A;color:#070a07;cursor:pointer;
 pointer-events:auto;font:800 14px/1 "Barlow Condensed",system-ui,sans-serif;
 letter-spacing:.05em;text-transform:uppercase}
#app .p3d-emote--open .p3d-emote__list{pointer-events:auto!important}
#app .p3d-emote__phrase,#app .p3d-emote__close,#app .p3d-emote__mute{min-height:44px}
#app .p3d-emote__send{background:#C6FF5A!important;color:#070a07!important}
/* Step453B: on short phones (568px portrait, 320px landscape)
   the panel content is taller than its max-height and the
   keyboard row sat below the scroll fold - Sir tapped chat
   and saw no keyboard. The type row now sticks to the panel
   bottom, always visible/tappable without scrolling; phrases
   and emotes scroll above it. Local mode only (row hidden
   online, so online preset+emoji layout is unchanged). */
.p3d-emote--local .p3d-emote__typerow{position:sticky;bottom:-14px;z-index:2;
 padding:10px 0 14px;margin-bottom:-14px;
 background:#0d120d}
/* Step453B: landscape phrase/emoji rows measured 34/38px -
   the Step446D landscape min-height beat the later 44px rule
   on specificity. Tap targets are 44px in both orientations;
   the panel scrolls and the type row sticks (above). */
#app .p3d-emote.p3d-emote .p3d-emote__phrase,
#app .p3d-emote.p3d-emote .p3d-emote__phrase--emoji,
#app .p3d-emote.p3d-emote .p3d-emote__close,
#app .p3d-emote.p3d-emote .p3d-emote__mute{min-height:44px}
/* Step455A chat bubble in design row2 slot; list anchored to
   phrases button, opacity restored while open (451B kept). */
@media (orientation:portrait){
 #app .p3d-emote.p3d-emote{top:130px!important;right:10px!important;width:40px!important;height:40px!important}
 #app .p3d-emote__bubble.p3d-emote__bubble{top:133px!important;left:88px!important;right:106px!important;height:34px!important}
 #app .p3d-emote.p3d-emote .p3d-emote__list{top:44px!important;right:0!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .p3d-emote.p3d-emote{top:102px!important;width:36px!important;height:36px!important}
 #app .p3d-emote__bubble.p3d-emote__bubble{top:103px!important;left:80px!important;right:94px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .p3d-emote.p3d-emote{bottom:8px!important;left:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.2705 - 22px)!important;width:44px!important;height:42px!important}
 #app .p3d-emote__bubble.p3d-emote__bubble{top:14px!important;left:50%!important;right:auto!important;transform:translateX(-50%)!important;width:150px!important;height:30px!important}
 #app .p3d-emote.p3d-emote .p3d-emote__list{bottom:0!important;left:52px!important}
}
@media (orientation:landscape) and (max-height:340px){
 #app .p3d-emote.p3d-emote{left:4px!important}
}

`

const SVG = "http://www.w3.org/2000/svg";

function ensureStyle(doc) {
    if (!doc || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.documentElement).appendChild(style);
}

/** A speech-bubble icon, drawn with elements (no markup string). */
function icon(doc) {

    if (typeof doc.createElementNS !== "function") {
        return null;
    }

    const svg = doc.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    const path = doc.createElementNS(SVG, "path");
    path.setAttribute("d", "M4 5h16v11H9l-5 4z");
    svg.appendChild(path);

    return svg;

}

export default class EmoteBar {

    /**
     * @param {object} options
     * @param {Document} [options.doc]
     * @param {(id: string) => void} options.onSend - hands the id on
     * @param {Storage|null} [options.storage]
     * @param {() => number} [options.now]
     * @param {object} [options.ticker]
     */
    constructor({ doc = typeof document !== "undefined" ? document : null,
        onSend = null, onSendText = null, storage, now = () => Date.now(), ticker = uiTicker } = {}) {

        this.doc = doc;
        this.onSend = onSend;
        // onSendText accepted for caller compatibility; free
        // typing is removed (Batch F), so it is never called.
        void onSendText;
        this.freeTextAllowed = false;
        this.now = now;
        this.ticker = ticker;

        this.storage = storage !== undefined
            ? storage
            : (() => { try { return globalThis.localStorage || null; } catch { return null; } })();

        this.active = false;
        this.localMode = false;
        this.watcherMode = false;
        this.open = false;
        this.muted = this._readMuted();

        this._lastSentAt = null;
        this._hideBubble = null;
        this._rearm = null;
        this._pendingAck = null;

        this.element = null;
        this.bubbleEl = null;

        if (this.doc) {
            this._build();
        }

    }

    _readMuted() {
        try {
            return Boolean(this.storage) && this.storage.getItem(MUTE_KEY) === "1";
        } catch {
            return false;
        }
    }

    _writeMuted() {
        try {
            if (this.storage) {
                this.storage.setItem(MUTE_KEY, this.muted ? "1" : "0");
            }
        } catch {
            // Storage can be full, blocked or missing; the choice
            // then lasts for this visit only.
        }
    }

    _build() {

        const doc = this.doc;

        ensureProto();
        ensureStyle(doc);

        const root = doc.createElement("div");
        root.className = "px p3d-emote";

        const button = doc.createElement("button");
        button.type = "button";
        button.className = "p3d-emote__button";
        button.setAttribute("aria-label", "Quick chat");
        button.setAttribute("aria-expanded", "false");

        const svg = icon(doc);

        if (svg) {
            button.appendChild(svg);
        } else {
            button.textContent = "…";
        }

        button.addEventListener("click", () => this.toggle());
        this.button = button;

        const list = doc.createElement("div");
        list.className = "p3d-emote__list";
        list.setAttribute("role", "menu");

        // Prototype B4 Quick chat head + close (same toggle).
        const head = doc.createElement("div");
        head.className = "p3d-emote__head";
        const title = doc.createElement("span");
        title.className = "p3d-emote__title";
        title.textContent = "Quick chat";
        const close = doc.createElement("button");
        close.type = "button";
        close.className = "p3d-emote__close";
        close.textContent = "×";
        close.setAttribute("aria-label", "Close quick chat");
        close.addEventListener("click", () => this.toggle());
        head.append(title, close);
        list.appendChild(head);

        const phr = doc.createElement("div");
        phr.className = "p3d-emote__phr";
        const cap = doc.createElement("span");
        cap.className = "p3d-emote__cap";
        cap.textContent = "Emotes";
        const emos = doc.createElement("div");
        emos.className = "p3d-emote__emos";

        this.phraseButtons = [];

        for (const emote of EMOTES) {

            const b = doc.createElement("button");
            b.type = "button";
            const emoji = !/[A-Za-z]/.test(emote.text);
            b.className = "p3d-emote__phrase" +
                (emoji ? " p3d-emote__phrase--emoji" : "");
            b.textContent = emote.text;
            b.setAttribute("role", "menuitem");
            b.addEventListener("click", () => this.send(emote.id));
            this.phraseButtons.push(b);
            (emoji ? emos : phr).appendChild(b);

        }
        list.append(phr, cap, emos);

        this.chatNote = doc.createElement("div");
        this.chatNote.className = "p3d-emote__note";
        list.appendChild(this.chatNote);
        this._paintChatNote();

        // Step452F keyboard row (local mode only, CSS-gated).
        const typerow = doc.createElement("div");
        typerow.className = "p3d-emote__typerow";
        const input = doc.createElement("input");
        input.type = "text";
        input.className = "p3d-emote__input";
        input.setAttribute("placeholder", "Type a message");
        input.setAttribute("aria-label", "Type a message");
        input.setAttribute("maxlength", String(MATCH_CHAT_MAX_BODY));
        input.setAttribute("enterkeyhint", "send");
        input.setAttribute("autocomplete", "off");
        const sendBtn = doc.createElement("button");
        sendBtn.type = "button";
        sendBtn.className = "p3d-emote__send";
        sendBtn.textContent = "Send";
        const submitTyped = () => {
            if (this.sendText(input.value)) {
                input.value = "";
            }
        };
        sendBtn.addEventListener("click", submitTyped);
        input.addEventListener("keydown", (event) => {
            // Typing must not drive board shortcuts (Escape
            // closes the panel via the capture handler only
            // when not typing; Enter sends).
            event.stopPropagation?.();
            if (event.key === "Enter") {
                event.preventDefault?.();
                submitTyped();
            }
        });
        // The canvas aim layer must not steal the tap that
        // focuses the keyboard.
        for (const el of [input, sendBtn]) {
            el.addEventListener?.("pointerdown",
                (event) => event.stopPropagation?.());
        }
        typerow.append(input, sendBtn);
        list.appendChild(typerow);
        this.textInput = input;
        this.textRow = typerow;

        const mute = doc.createElement("button");
        mute.type = "button";
        mute.className = "p3d-emote__mute";
        mute.addEventListener("click", () => this.setMuted(!this.muted));
        this.muteButton = mute;
        list.appendChild(mute);

        root.append(button, list);

        // Step433B: Escape while quick chat is open closes
        // quick chat only. Capture on the document so it wins
        // over the HUD bubble-phase Escape -> Leave sheet,
        // wherever focus sits (the HUD phrases button that
        // opened this bar is outside this root).
        this._onEscape = (event) => {
            // Step435B: Tab past the last phrase left the
            // menu open + aria-expanded=true while focus
            // walked the board controls (probe). Menu
            // pattern: Tab closes it; focus returns to the
            // opener first so the browser's own Tab then
            // moves on from there (no preventDefault).
            if (event && event.key === "Tab" &&
                this.active && this.open &&
                this.element?.contains?.(event.target)) {
                this.open = false;
                this._paint();
                this._returnFocus();
                return;
            }
            // Step444B: the Leave sheet is a modal ABOVE
            // this panel (EXIT tapped with quick chat
            // open). Escape belongs to the topmost layer:
            // yield so the HUD closes Leave, instead of
            // consuming Escape on the panel beneath it
            // (probe P+L: chat closed, Leave stayed).
            if (event && event.key === "Escape" &&
                this.active && this.open &&
                !this.doc?.querySelector?.(
                    ".p3d-exit.p3d-over--show")) {
                event.preventDefault?.();
                event.stopPropagation?.();
                this.open = false;
                this._paint();
                this._returnFocus();
            }
        };
        if (doc && typeof doc.addEventListener === "function") {
            doc.addEventListener("keydown", this._onEscape, true);
        }

        const bubble = doc.createElement("div");
        bubble.className = "px p3d-emote__bubble";
        bubble.setAttribute("role", "status");
        this.bubbleEl = bubble;

        this.element = root;

        this._labelMute();

    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
            parent.appendChild(this.bubbleEl);
        }

        return this.element;

    }

    _labelMute() {
        if (this.muteButton) {
            this.muteButton.textContent = this.watcherMode
                ? (this.muted ? "Show table emotes" : "Mute table emotes")
                : (this.muted
                    ? "Show opponent's chat"
                    : "Mute opponent's chat");
        }
    }

    /** Watching, not seated: same phrases, watcher words. */
    setWatcherMode(on) {

        this.watcherMode = on === true;
        if (this.watcherMode) this.setFreeTextAllowed(false);

        if (this.button) {
            this.button.setAttribute("aria-label", this.watcherMode
                ? "Watcher emotes"
                : "Quick chat");
        }

        this._labelMute();

    }

    _paint() {

        if (!this.element) {
            return;
        }

        this.element.className = "px p3d-emote" +
            (this.active ? " p3d-emote--on" : "") +
            (this.localMode ? " p3d-emote--local" : "") +
            (this.active && this.open ? " p3d-emote--open" : "");

        this.button.setAttribute("aria-expanded", String(this.active && this.open));
        // Step434B: the visible opener is the HUD phrases
        // button (this bar's own button is display:none), so
        // its expanded state must track the panel too.
        try {
            this.doc?.querySelector?.(".p3d-hud__phrases")
                ?.setAttribute?.("aria-expanded",
                    String(this.active && this.open));
        } catch { /* stub */ }

    }

    /** Focus back to whoever opened quick chat (Step434B). */
    _returnFocus() {
        try {
            const opener = this._opener;
            this._opener = null;
            if (opener && typeof opener.focus === "function" &&
                opener.isConnected !== false) {
                opener.focus();
            }
        } catch { /* stub */ }
    }

    /** Shown only while an online match is on the table. */
    setActive(active) {

        this.active = active === true;

        if (this.active) {
            // A fresh table starts with no bubble: one left over
            // from the last game is not this opponent speaking.
            this._clearBubble();
        }

        if (!this.active) {

            this.localMode = false;
            this.freeTextAllowed = false;
            this.open = false;
            this._clearBubble();
            this._clearPendingAck();
            this._lastSentAt = null;

            if (this._rearm) {
                this._rearm();
                this._rearm = null;
            }

            if (this.button) {
                this.button.disabled = false;
            }

        }

        this._paint();

    }

    /**
     * Step452F local practice/bot table: panel, phrases, emoji
     * and keyboard all work on-device; nothing is relayed.
     * Turning it off does not deactivate an online table -
     * main3d calls setActive(true) right after for those.
     */
    setLocalMode(on) {

        this.localMode = on === true;
        if (this.localMode) {
            this.watcherMode = false;
            this.setActive(true);
            this.localMode = true;
        }
        this._paintChatNote();
        this._paint();
        return this.localMode;

    }

    /** Close without sending (rotate / leaving the table). */
    close() {
        if (this.open) {
            this.open = false;
            this._paint();
        }
    }

    toggle() {

        // Step460E: opening the panel is never gated on the
        // send cooldown. It was: button.disabled (the hidden
        // own button, disabled for the 3s cooldown) made the
        // HUD phrases tap do nothing after every send, so
        // chat looked dead. The cooldown gates SEND (with a
        // wait message), not looking at the panel.
        if (!this.active) {
            return;
        }

        this.open = !this.open;
        this._paint();
        // Step434B: opening left focus on the opener, so Tab
        // walked the whole board (power/spin/fine/shoot)
        // before reaching a phrase, and closing dropped
        // focus to BODY. Focus the first phrase on open;
        // _returnFocus hands it back on close/send/Escape.
        try {
            if (this.open) {
                this._opener = this.doc?.activeElement || null;
                this.phraseButtons?.[0]?.focus?.();
            } else {
                this._returnFocus();
            }
        } catch { /* stub */ }

    }

    setMuted(muted) {

        this.muted = muted === true;
        this._writeMuted();
        this._labelMute();

        if (this.muted) {
            this._clearBubble();
        }

    }

    /**
     * A phrase was tapped. Hands its id on - at most one every
     * cooldown, the same rule the server enforces - and closes the
     * list. Nothing is shown yet: the bubble appears when the server
     * relays it, which is how the player knows it arrived.
     */
    send(id) {

        const emote = findEmote(id);

        if (!this.active || !emote) {
            return false;
        }

        const now = this.now();

        if (!emoteAllowed(this._lastSentAt, now)) {
            // Honest wait state, panel stays open: the old
            // silent false (plus a toggle that would not
            // reopen) read as "message not going".
            this._showBubble("Chat",
                "Wait a moment\u2026");
            return false;
        }

        if (!this.localMode) {
            // Hand it on FIRST. onSend returns false when
            // there is no live socket/match to send on; a
            // throw is the same. Either way nothing was
            // sent: say so, keep the panel open, and do not
            // consume the cooldown for a phrase never said.
            let handed = false;
            try {
                handed = typeof this.onSend === "function" &&
                    this.onSend(emote.id) !== false;
            } catch {
                handed = false;
            }
            if (!handed) {
                this._showBubble("Chat",
                    "Not sent. Try again.");
                return false;
            }
        }

        this._lastSentAt = now;
        this.open = false;
        this._paint();
        this._returnFocus();

        if (this.button) {

            this.button.disabled = true;

            this._rearm = this.ticker.after(3000, () => {
                this._rearm = null;
                if (this.button) {
                    this.button.disabled = false;
                }
            });

        }

        if (this.localMode) {
            this._showBubble("You", emote.text);
        } else {
            this._armPendingAck();
        }

        return true;

    }

    /** No relay of my phrase in time = it did not go. */
    _armPendingAck() {
        this._clearPendingAck();
        this._pendingAck = this.ticker.after(SEND_ACK_MS, () => {
            this._pendingAck = null;
            if (!this.active || this.localMode) return;
            this._releaseCooldown();
            this._showBubble("Chat",
                "Not sent. Try again.");
        });
    }

    _clearPendingAck() {
        if (this._pendingAck) {
            this._pendingAck();
            this._pendingAck = null;
        }
    }

    /** Hand the cooldown back after a failed send. */
    _releaseCooldown() {
        this._lastSentAt = null;
        if (this._rearm) {
            this._rearm();
            this._rearm = null;
        }
        if (this.button) {
            this.button.disabled = false;
        }
    }

    /**
     * The server refused a send (pool:chatRejected, sender
     * only): show its words, never pretend it went. A
     * cooldown refusal keeps the cooldown; every other
     * refusal hands it back for a corrected retry.
     */
    showRejected(message, { keepCooldown = false } = {}) {
        if (!this.active || !this.bubbleEl) {
            return false;
        }
        this._clearPendingAck();
        if (!keepCooldown) {
            this._releaseCooldown();
        }
        // The bubble slot ellipsises long words; a refusal
        // the player cannot finish reading is not honest.
        const raw = typeof message === "string"
            ? message.trim() : "";
        const words = !raw ? "Not sent."
            : raw.length <= 34 ? raw
            : "Not sent. Presets & emoji only.";
        return this._showBubble("Chat", words);
    }

    _clearBubble() {

        if (this._hideBubble) {
            this._hideBubble();
            this._hideBubble = null;
        }

        if (this.bubbleEl) {
            this.bubbleEl.className = "px p3d-emote__bubble";
        }

    }

    /** Said plainly in the panel, per mode. */
    _paintChatNote() {
        if (this.chatNote) {
            this.chatNote.textContent = this.localMode
                ? "Practice chat: phrases, emotes and typing " +
                    "show on this device only."
                : "Free typing is off during online matches. " +
                    "Phrases and emotes only.";
        }
    }

    /**
     * Kept for caller compatibility (main3d still forwards
     * pool:chatEligibility): free typing is removed, so this
     * can never enable an input. Always returns false.
     */
    setFreeTextAllowed() {
        this.freeTextAllowed = false;
        return false;
    }

    /**
     * Typed send: local practice/bot only (Step452F). Online
     * and watcher tables always refuse - the server rule is
     * unchanged and nothing typed is ever relayed from here.
     */
    sendText(text) {
        if (!this.active || !this.localMode ||
            typeof text !== "string" || !text.trim()) {
            return false;
        }
        this.open = false;
        this._paint();
        this._returnFocus();
        return this._showBubble(
            "You", text.trim().slice(0, MATCH_CHAT_MAX_BODY));
    }

    /** Server relayed a typed message (friend/clubmate only). */
    receiveText(message, { myId = null, nameOf = null } = {}) {
        if (!this.active || !message || !this.bubbleEl ||
            typeof message.text !== "string" || !message.text.trim() ||
            typeof message.userId !== "string") {
            return false;
        }
        const mine = myId !== null && message.userId === myId;
        if (!mine && this.muted) return false;
        let name = mine ? "You" : null;
        if (!mine && typeof nameOf === "function") {
            name = maskUsername(nameOf(message.userId)) || null;
        }
        const label = `${name || "Opponent"}: ` +
            message.text.trim().slice(0, MATCH_CHAT_MAX_BODY);
        this.bubbleText = label;
        this.bubbleEl.textContent = label;
        if (this._hideBubble) this._hideBubble();
        this.bubbleEl.className = "px p3d-emote__bubble p3d-emote__bubble--on";
        this._hideBubble = this.ticker.after(BUBBLE_MS, () => {
            this._hideBubble = null;
            if (this.bubbleEl) this.bubbleEl.className = "px p3d-emote__bubble";
        });
        return true;
    }

    /**
     * The server relayed a phrase.
     *
     * @param {{userId: string, id: string}} message
     * @param {{myId: string|null, nameOf?: (userId: string) => string|null}} who
     * @returns {boolean} whether a bubble was shown
     */
    receive(message, { myId = null, nameOf = null } = {}) {

        if (!this.active || !message || !this.bubbleEl) {
            return false;
        }

        const emote = findEmote(message.id);

        // Step460E root cause: the server relays a watcher's
        // phrase with userId:null on purpose (the count says
        // how many watch, never who), and this check demanded
        // a string - so every watcher message was dropped on
        // arrival at every table, the watcher's own included.
        // A seated phrase still must carry its sender id.
        const watcherPhrase = message.watcher === true;
        if (!emote || (!watcherPhrase &&
                typeof message.userId !== "string")) {
            return false;
        }

        const mine = myId !== null && message.userId === myId;

        // My phrase came back: the send is acknowledged.
        // A watcher cannot tell their own relay from another
        // watcher's (no id, by design); either clears the
        // pending state, and the bubble below is the proof
        // a watcher phrase reached the table.
        if (mine || (watcherPhrase && this.watcherMode)) {
            this._clearPendingAck();
        }

        if (!mine && this.muted) {
            return false;
        }

        // A watcher's phrase is labelled as a watcher's, never
        // with a name the table was not sent.
        let name = mine ? "You" : (message.watcher === true ? "Watcher" : null);

        if (!mine && message.watcher !== true &&
            typeof nameOf === "function") {
            const given = nameOf(message.userId);
            // Decision 12: quick chat is in-match, so the other
            // player's bubble carries the same masked name as
            // their seat card. (Global chat is a different
            // surface and keeps full names; my own bubble above
            // already says "You".)
            name = maskUsername(given) || null;
        }

        return this._showBubble(name || "Opponent", emote.text);

    }

    /** Paint the bubble: masked name in bold, words as text. */
    _showBubble(name, text) {

        const who = this.doc.createElement("b");
        who.textContent = `${name}:\u00a0`;

        const said = this.doc.createTextNode
            ? this.doc.createTextNode(text)
            : null;

        if (typeof this.bubbleEl.replaceChildren === "function" && said) {
            this.bubbleEl.replaceChildren(who, said);
        } else {
            this.bubbleEl.textContent = `${name}: ${text}`;
        }

        this.bubbleText = `${name}: ${text}`;

        if (this._hideBubble) {
            this._hideBubble();
        }

        this.bubbleEl.className = "px p3d-emote__bubble p3d-emote__bubble--on";

        this._hideBubble = this.ticker.after(BUBBLE_MS, () => {
            this._hideBubble = null;
            if (this.bubbleEl) {
                this.bubbleEl.className = "px p3d-emote__bubble";
            }
        });

        return true;

    }

    /**
     * A pre-set line from the opponent at a LOCAL table (Step
     * 182), where the bar itself stays hidden: only the bubble
     * shows, under the same mute and the same masked name as a
     * networked opponent's phrase. The caller picks the words
     * from its own fixed list; they are painted as text, never
     * markup, and nothing is sent anywhere.
     *
     * @param {string} text
     * @param {{name?: string|null}} [who]
     * @returns {boolean} whether a bubble was shown
     */
    showLocalLine(text, { name = null } = {}) {

        if (!this.bubbleEl || this.muted ||
            typeof text !== "string" || !text.trim()) {
            return false;
        }

        return this._showBubble(
            maskUsername(name) || "Opponent",
            text.trim().slice(0, MATCH_CHAT_MAX_BODY));

    }

}
