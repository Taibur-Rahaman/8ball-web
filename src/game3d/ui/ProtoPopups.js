// ============================================================
// PROTO POPUPS (Wave 26 Group 1, 2026-12-17)
// ============================================================
// Every Part A open-state from Claude's prototype
// (8BallX-prototype-claude-2026-12-17.html): profile-pop,
// shop + cue-detail, deposit-soon, wallet-pop, buy-coins,
// mail-drawer, settings-pop, menu (NavDrawer), league-pop,
// play-setup, venue, special, practice, season-pop, event,
// promo, timed, friends-pop, collect, invite-pop, player,
// challenge-join, challenge-create, gift, copy-uid toast,
// formats states. A20 chat is ChatDrawer (Group 3).
//
// Markup/classes mirror the prototype def() screens under
// .px (protoTheme.js). Data is real: server clients below,
// LobbyView state via ctx.getState(). Where no backend
// exists (coin packs, hourly/win-box timers, cue stats)
// the control is disabled/dash and says so -
// no demo figures, no fake purchases. Deposits/payouts stay
// OFF unless the server money rails say otherwise; demo
// top-up is labelled DEMO and only when the rail is on.
//
// Step 275 (backlog A11, ProtoPopups dedicated split): this
// file is now ONLY the synchronous shell, and it stays
// eager and behaviour-identical - constructor CSS sheets
// (proto theme/extra/supplement/venue-swipe, same order, so
// the cascade vs home is unchanged), the document keydown
// Escape/Tab-trap listener, the stack, isOpen()/top(),
// toast(), open()/back()/closeAll()/refresh(), and the
// layer chrome (title, Close, focus). The heavy screen
// bodies (_scr_* + _fetch* + body helpers + default
// clients) moved verbatim to ProtoPopupScreens.js and load
// through one dynamic import on first open, idle-prefetched
// from the lobby (main3d, like the lazy door pages). No
// server event opens a popup - every open is a tap/door -
// so a tap that beats the chunk gets the real layer at
// once (stack/isOpen/Escape/Close/focus all live) with a
// loading body and no body buttons; when the chunk lands
// every stacked entry re-renders in place and its data
// load starts. A failed chunk is not cached: the body says
// not available, Close still works, and the next open (or
// refresh) retries. Entries closed before the chunk lands
// are never resurrected.

import { ensureProtoTheme, watchProtoFit }
    from "./protoTheme.js";
import { createProtoLayer } from "./overlayPrimitive.js";
import { ensureProtoSupplement } from "./protoPage.js";
import {
    ensureProtoExtraCss, protoEl, protoIcon, protoGlyph,
    protoDemoTag, protoEmpty, protoButton
} from "./HomeView.js";
import { ensureVenueSwipeCss } from "./venueSwipe.js";
import { displayUid }
    from "../../../shared/identity/publicUid.js";
import { MOTION, drawerOut, exitThen, fadeOut, runMotion }
    from "./motion.js";

// Step 275: once the bodies chunk has landed, later
// ProtoPopups instances (a rebuilt lobby) install it
// synchronously in the constructor - no placeholder flash.
let loadedScreensModule = null;

// Step422: only screens with a live door are registered.
// Superseded duplicates (profile/shop/league/venue/friends/
// invite/promo/timed pops -> full pages) and coins-gated
// (buy-coins/gift) removed from registry; bodies dormant.
export const PROTO_POPUP_SCREENS = Object.freeze([
    "deposit-soon", "wallet-pop", "mail-drawer",
    "settings-pop", "menu", "play-setup", "special",
    "practice", "season-pop", "event", "collect",
    "player", "challenge-join", "challenge-create"
]);

const TITLES = Object.freeze({
    "profile-pop": "Profile", "shop": "Shop",
    "deposit-soon": "Deposits are off",
    "wallet-pop": "Wallet", "buy-coins": "Shop",
    "mail-drawer": "Notifications",
    "settings-pop": "Settings", "menu": "Menu",
    "league-pop": "Weekly league",
    "play-setup": "Choose a table", "special": "Play special",
    "practice": "Practice", "season-pop": "Season pass",
    "event": "Event", "promo": "Club clash",
    "friends-pop": "Friends", "collect": "Daily spin",
    "invite-pop": "Invite and earn", "player": "Player",
    "challenge-join": "Join challenge",
    "challenge-create": "New challenge",
    "gift": "Gift"
});
const WIDTHS = Object.freeze({
    "profile-pop": 48, "shop": 66, "cue-detail": 54,
    "deposit-soon": 44, "wallet-pop": 48, "buy-coins": 54,
    "settings-pop": 44, "league-pop": 54, "play-setup": 70,
    "venue": 48, "special": 58, "practice": 48,
    "season-pop": 72, "event": 50, "promo": 44, "timed": 42,
    "friends-pop": 52, "collect": 46, "invite-pop": 48,
    "player": 42, "challenge-join": 44,
    "challenge-create": 54, "gift": 42
});



// Step 328 Batch H: popup sheet integration cleanup.
// Rounded green sheet (radius 20, #20291a -> #0d120d),
// capped width at wide, footer CTAs side by side instead
// of stacked full-width, compact at short landscape.
// play-setup is excluded: Batch D owns its table layout
// (venueSwipe); only its far-venue img placeholder landed
// here (ProtoPopupScreens.img). Layout only.
const BATCH_H_STYLE_ID = "pool3d-proto-popups-batch-h";
function ensureBatchHCss(doc) {
    if (!doc || typeof doc.getElementById !== "function" ||
        doc.getElementById(BATCH_H_STYLE_ID)) {
        return;
    }
    const style = doc.createElement("style");
    style.id = BATCH_H_STYLE_ID;
    style.textContent = `
.px-popups .px-layer:not([data-go="play-setup"]) .dlg{
 clip-path:none;border-radius:20px;
 border:1px solid rgba(198,255,90,.35);
 background:linear-gradient(180deg,#20291a,#0d120d);
 width:min(var(--w,46em),calc(100% - 24px),980px);
 max-height:calc(100dvh - 24px)}
.px-popups .px-layer:not([data-go="play-setup"]) .dlg::before{
 display:none}
.px-popups .px-layer:not([data-go="play-setup"]) .dlg .cut{
 clip-path:none;border-radius:14px;
 border:1px solid #283528;
 background:linear-gradient(180deg,#1a2417,#0d120d)}
.px-popups .px-layer:not([data-go="play-setup"]) .dlg .cut::before{
 display:none}
.px-popups .px-layer:not([data-go="play-setup"]) .dlg .cut.on{
 border-color:#c6ff5a;
 background:linear-gradient(180deg,#263a18,#10160c)}
.px-popups .px-layer:not([data-go="play-setup"]) .dlg .b,
.px-popups .px-layer:not([data-go="play-setup"]) .dlg .sg button{
 clip-path:none;border-radius:14px;background:var(--f);
 border:1px solid var(--k)}
.px-popups .px-layer:not([data-go="play-setup"]) .dlg .b::before,
.px-popups .px-layer:not([data-go="play-setup"]) .dlg .sg button::before{
 display:none}
.px-popups .px-layer:not([data-go="play-setup"]) .dlg .sg button.on{
 background:#c6ff5a;color:#0b0f05;border-color:#c6ff5a}
.px-popups .px-layer .df{flex-wrap:wrap}
.px-popups .px-layer .df .b{min-width:0}
@media (min-width:700px){
 .px-popups .px-layer .df{flex-wrap:nowrap}
}
.px-popups .px-layer .df .b.w{width:auto;flex:1 1 auto}
/* Step435C cycle9: a disabled footer CTA (SEND with no
   friend picked, MARK ALL READ with no unread) must LOOK
   disabled - the lime .b.l fill outranked the theme's
   .b[disabled] grey in the popup layer. */
.px-popups .px-layer .df .b[disabled]{--k:rgba(237,239,232,.14);--f:#0d100c;background:#0d100c;color:#8b9486;cursor:not-allowed;filter:none;transform:none}
.px-popups .px-layer[data-go="challenge-create"] .dlg{
 width:min(780px,calc(100% - 24px))}
.px-popups .px-layer[data-go="challenge-join"] .dlg{
 width:min(640px,calc(100% - 24px))}
.px-popups .px-layer[data-go="challenge-create"] .sg button{
 clip-path:none;border-radius:14px;min-height:44px}
.px-popups .px-layer[data-go="challenge-create"] .sg .i{
 width:28px;height:28px}
@media (orientation:landscape) and (max-height:560px){
 .px-popups .px-layer:not([data-go="play-setup"]) .dlg{
  max-height:calc(100dvh - 12px)}
 .px-popups .px-layer .dh{padding:.7em 1.2em .4em}
 .px-popups .px-layer .db{padding:.2em 1.2em .8em;gap:.7em}
 .px-popups .px-layer .df{padding:.6em 1.2em .8em}
 .px-popups .px-layer[data-go="challenge-create"] .sg .i{
  width:22px;height:22px}
}
@media (min-width:1000px){
 .px-popups .px-layer[data-go="challenge-create"] .dlg,
 .px-popups .px-layer[data-go="challenge-join"] .dlg{
  font-size:14px}
 .px-popups .px-layer[data-go="challenge-create"] .sg button{
  padding:.5em .8em}
}
.px-popups .px-layer[data-go="challenge-create"] .sg button.on .am{
 color:#0b0f05}
/* Step353 batch3 (FinalNewChallengeP/L): full-page
   who/entry geometry, friend radio rows, entry chips,
   SEND pinned in footer; labels 10-11px. */
.px-popups .px-layer[data-go="challenge-create"] .dlg{width:min(860px,100%);max-height:100dvh;height:100dvh;border-radius:0}
.px-popups .px-layer[data-go="challenge-create"] .lb{font-size:11px;letter-spacing:.1em}
.px-popups .p3d-nc-friend{width:100%;text-align:left;cursor:pointer}
.px-popups .p3d-nc-friend.on{border-color:#c6ff5a}
.px-popups .p3d-nc-radio{font-size:20px;color:#a9b2a2;flex:none}
.px-popups .p3d-nc-radio.on{color:#c6ff5a}
.px-popups .p3d-nc-search{flex:1 1 auto;min-width:0}
.px-popups .p3d-nc-entry button{min-height:48px;flex:1 1 0}
.px-popups .p3d-nc-stake{font:800 20px/1 var(--fc)}
.px-popups .px-layer[data-go="challenge-create"] .df .b.l{min-height:54px;font-size:18px}
@media (orientation:landscape) and (max-height:560px){
 .px-popups .px-layer[data-go="challenge-create"] .db{overflow-y:auto}
}

/* Step355A playflow round2 (FinalNewChallengeP/L): design
   top bar painted in the body, title row at y85, who rows
   51px pitch, entry chips 48px, money rows pitch 31,
   SEND footer pinned. Tiers stay server 1/5/25/100. */
.px-popups .px-layer[data-go="challenge-create"] .dh{
 padding:0 16px;min-height:60px;align-items:flex-start}
.px-popups .px-layer[data-go="challenge-create"] .dh .h{
 font-size:28px;line-height:1.21;padding-top:14px}
.px-popups .p3d-nc-top{display:flex;align-items:center;gap:10px;
 min-height:71px;margin:-16px -16px 0;padding:14px 16px 11px;
 box-sizing:border-box}
.px-popups .p3d-nc-brand{font:italic 800 24px/1.2 var(--fc);flex:none}
.px-popups .p3d-nc-brand-x{color:#c6ff5a}
.px-popups .p3d-nc-bal{margin-left:auto;display:flex;align-items:center;
 min-height:46px;padding:0 15px;border:1px solid #5a4c16;
 border-radius:22px;background:#1a1608;color:#f7d250;
 font:700 15px/1 var(--fb)}
.px-popups .px-layer[data-go="challenge-create"] .db{
 padding:0 16px 16px;gap:10px;overflow-y:auto}
.px-popups .p3d-nc{gap:14px!important}
/* Step355A round2b: top bar first, title row under it;
   dialog header keeps only Close (absolute). */
.px-popups .px-layer[data-go="challenge-create"] .dlg{position:relative}
.px-popups .px-layer[data-go="challenge-create"] .dh{
 position:absolute;top:78px;right:8px;z-index:3;min-height:0;padding:0}
.px-popups .px-layer[data-go="challenge-create"] .dh .h,
.px-popups .px-layer[data-go="challenge-create"] .dh .tg{display:none}
.px-popups .p3d-nc-title{font:800 28px/1.21 var(--fb);margin:0;
 padding-top:14px}
@media (orientation:landscape) and (max-height:560px){
 .px-popups .px-layer[data-go="challenge-create"] .dh{top:58px}
 .px-popups .p3d-nc-title{font-size:24px;line-height:1;padding-top:7px;
  grid-column:1/-1}
}

.px-popups .p3d-nc .sg button{min-height:48px}
.px-popups .p3d-nc-search{min-height:44px;height:44px}
.px-popups .p3d-nc-friend{min-height:46px;padding:6px 12px}
.px-popups .p3d-nc-entry button{min-height:48px;padding:4px}
.px-popups .p3d-nc-entry .t{font-size:11px}
.px-popups .px-layer[data-go="challenge-create"] .kv{padding:7px 0}
.px-popups .px-layer[data-go="challenge-create"] .df{
 padding:10px 16px 14px}
@media (orientation:landscape) and (max-height:560px){
 .px-popups .p3d-nc-top{min-height:54px;padding:4px 14px;margin:-12px -16px 0}
 .px-popups .px-layer[data-go="challenge-create"] .dh{min-height:44px}
 .px-popups .px-layer[data-go="challenge-create"] .dh .h{
  font-size:24px;line-height:1;padding-top:7px}
 .px-popups .p3d-nc{display:grid!important;
  grid-template-columns:1fr 1fr;gap:8px 16px!important;
  align-items:start}
 .px-popups .p3d-nc-top{grid-column:1/-1}
}
@media (min-width:1100px){
 .px-popups .px-layer[data-go="challenge-create"] .dlg{width:min(1100px,100%)}
}
/* Step357 pixel round3 (FinalNewChallengeP/L): top bar
   at design slot (was pulled -16px up, pill off-frame),
   back chevron + uppercase title, bell span, compact
   search/type, entry chips 48px, footer SEND only. */
.px-popups .p3d-nc-top{margin:0 -16px;padding:14px 16px 11px}
.px-popups .p3d-nc-bal{padding:0 8px 0 15px}
.px-popups .p3d-nc-bal::after{content:"+";width:30px;height:30px;margin-left:8px;border:1.5px solid #8a7428;border-radius:50%;display:grid;place-items:center;font-size:18px}
.px-popups .p3d-nc-bell{width:46px;height:46px;flex:none;display:grid;place-items:center;border:1px solid #283528;border-radius:12px;color:#eef1e8;font-size:20px}
.px-popups .px-layer[data-go="challenge-create"] .dh{display:none}
.px-popups .p3d-nc-titlerow{display:flex;align-items:center;gap:12px}
.px-popups .p3d-nc-back{width:46px;height:46px;flex:none;border:1px solid #283528;border-radius:12px;background:rgba(237,239,232,.04);color:#eef1e8;font-size:28px;line-height:1;cursor:pointer;display:grid;place-items:center;padding:0;text-align:center;box-sizing:border-box}
.px-popups .p3d-nc-title{text-transform:uppercase;font-family:var(--fc);letter-spacing:.02em;padding-top:0}
.px-popups .p3d-nc{gap:10px!important}
.px-popups .p3d-nc-search{min-height:40px;height:40px}
.px-popups .p3d-nc-entry button{min-height:48px;height:48px;padding:2px}
.px-popups .p3d-nc-entry .t{font-size:11px}
.px-popups .px-layer[data-go="challenge-create"] .df .b.q{display:none}
/* Step421B1 loop: NC landscape fits winner-gets + search
   above SEND footer. */
@media (orientation:landscape) and (max-height:560px){
 .px-popups .p3d-nc{gap:6px 16px!important}
 .px-popups .p3d-nc-friend{min-height:40px;padding:4px 12px}
 .px-popups .p3d-nc-search{min-height:36px;height:36px}
 .px-popups .p3d-nc-entry button{min-height:42px;height:42px}
 .px-popups .p3d-nc-money{padding:8px 14px}
 .px-popups .p3d-nc-money .kv{padding:3px 0;font-size:13px}
 .px-popups .p3d-nc-note{font-size:12px;line-height:1.35}
 .px-popups .p3d-nc-who{gap:6px}
 .px-popups .p3d-nc-note{display:none}
 .px-popups .p3d-nc-money{display:grid;grid-template-columns:1fr 1fr;column-gap:18px}
 .px-popups .p3d-nc-type button{min-height:36px}
 .px-popups .p3d-nc-friend .avw{width:34px;height:34px}
 .px-popups .p3d-nc-top{min-height:44px;padding:2px 14px}
 .px-popups .p3d-nc-back{width:40px;height:40px}
 .px-popups .p3d-nc-title{font-size:22px}
 .px-popups .p3d-nc-friend{min-height:36px}
 .px-popups .p3d-nc-money .kv{font-size:11px;padding:2px 0;flex-direction:row;justify-content:space-between;align-items:center;gap:6px}
 .px-popups .p3d-nc-money .kv>*{white-space:nowrap}
 .px-popups .px-layer[data-go="challenge-create"] .df{padding:8px 16px 10px}
 .px-popups .px-layer[data-go="challenge-create"] .df .b{min-height:48px}
 .px-popups .p3d-nc-friend{min-height:32px;padding:2px 12px}
 .px-popups .p3d-nc-search{min-height:32px;height:32px}
 .px-popups .p3d-nc-who{gap:4px}
 .px-popups .p3d-nc-searchlabel{display:none}
}
@media (orientation:landscape) and (max-height:560px){
 .px-popups .p3d-nc-top{margin:0 -16px;padding:4px 14px}
 .px-popups .p3d-nc-back{width:40px;height:40px}
 .px-popups .p3d-nc-bell{width:44px;height:44px}
 .px-popups .p3d-nc-titlerow{grid-column:1/-1}
}


/* Step358 pixel round4 (FinalNewChallengeP/L): friend
   rows design pitch, type chips compact, summary pitch,
   note clear of footer (was overlapped by SEND button).
   Tiers stay server 1/5/25/100; TYPE+search kept. */
.px-popups .p3d-nc{gap:8px!important}
.px-popups .p3d-nc-friend{min-height:44px;padding:5px 12px}
.px-popups .p3d-nc .sg button{min-height:44px}
.px-popups .p3d-nc-search{min-height:38px;height:38px}
@media (orientation:landscape) and (max-height:560px){
 .px-popups .p3d-nc-friend{min-height:40px;padding:4px 10px}
 .px-popups .p3d-nc .sg button{min-height:40px}
 .px-popups .p3d-nc-search{min-height:36px;height:36px}
}


.px-popups .p3d-nc .kv{padding:5px 0}
.px-popups .p3d-nc .sg button{height:44px}


.px-popups .p3d-nc{gap:6px!important}
.px-popups .p3d-nc-friend{min-height:42px}
.px-popups .p3d-nc-entry button{height:44px;min-height:44px}
.px-popups .p3d-nc .kv{padding:4px 0}

/* Step385A play-flow (FinalNewChallenge vs tokens):
   stake number Barlow 15/700 (was condensed 20/900),
   entry tiles r12, segment 15/700 Barlow ls normal.
   Server tiers 1/5/25/100 + TYPE + search kept. */
.px-popups .p3d-nc-stake{font:700 15px Barlow,sans-serif;letter-spacing:normal}
/* Step421B1 (FinalNewChallengeL): explicit two-column
   placement - who left, entry/type/money/note right -
   so Winner gets is never clipped under the SEND footer;
   friend list scrolls inside its column. */
@media (orientation:landscape) and (max-height:560px){
 .px-popups .p3d-nc{grid-template-rows:auto auto auto auto auto auto;align-content:start}
 .px-popups .p3d-nc-who{grid-column:1;grid-row:3/7;min-height:0;overflow-y:auto;padding-right:2px}
 .px-popups .p3d-nc-entrywrap{grid-column:2;grid-row:3}
 .px-popups .p3d-nc-type{grid-column:2;grid-row:4}
 .px-popups .p3d-nc-money{grid-column:2;grid-row:5}
 .px-popups .p3d-nc-note{grid-column:2;grid-row:6;margin:0}
 .px-popups .p3d-nc-money .kv{padding:2px 0}
 .px-popups .px-layer[data-go="challenge-create"] .db{padding-bottom:10px}
}
.px-popups .p3d-nc-entry button{min-height:48px}
.px-popups .p3d-nc-stake{font-size:17px}
.px-popups .p3d-nc-entry button{border-radius:12px}
.px-popups .p3d-nc .sg button{font:700 15px Barlow,sans-serif;letter-spacing:normal;border-radius:12px}

`;
    (doc.head || doc.body).appendChild(style);
}

export default class ProtoPopups {

    /**
     * @param {object} ctx
     * @param {Document} ctx.document
     * @param {Record<string,string>} ctx.icons NAV_ICONS
     * @param {() => object} ctx.getState LobbyView state
     * @param {(id:string)=>void} ctx.navigate real nav ids
     * @param {(index:number,size:number)=>boolean} ctx.playVenue
     * @param {(levelId:string)=>void} ctx.practice
     * @param {()=>void} ctx.practiceQueue
     * @param {()=>Promise<any>} ctx.collectDaily
     * @param {(text:string,msg:string)=>void} ctx.copyText
     * @param {()=>void} ctx.logout
     * @param {()=>void} ctx.openMenu NavDrawer
     * @param {()=>void} ctx.refreshHome balances/badges
     * @param {object} [ctx.clients] test overrides
     * @param {()=>Promise<object>} [ctx.screensLoader]
     *        test seam for the lazy bodies module
     */
    constructor(ctx = {}) {
        this.ctx = ctx;
        this.doc = ctx.document ||
            (typeof document !== "undefined" ? document : null);
        this.icons = ctx.icons || {};
        // Step 275: default clients ride with the lazy
        // bodies (ProtoPopupScreens.protoPopupClients);
        // ctx overrides are kept and win on install.
        this._clientOverrides = { ...(ctx.clients || {}) };
        this.clients = { ...this._clientOverrides };
        this._screensLoaded = false;
        this._screensPromise = null;
        if (loadedScreensModule) {
            this._installScreens(loadedScreensModule);
        }
        this.stack = [];
        this.element = null;
        this._toastTimer = null;
        this._local = {
            topAmt: 10, spun: 0
        };
        if (!this.doc) return;
        ensureProtoTheme();
        ensureProtoExtraCss(this.doc);
        ensureProtoSupplement(this.doc);
        ensureVenueSwipeCss(this.doc);
        ensureBatchHCss(this.doc);
        this.element = protoEl(this.doc, "div",
            "px px-popups");
        this.element.style.position = "absolute";
        this.element.style.inset = "0";
        // Above the fixed PageNav (40) / CurrencyHud (45) so a
        // modal is never painted under the menu or wallet bar;
        // below NavDrawer (90) and the account/trust sheets.
        this.element.style.zIndex = "80";
        this.element.style.pointerEvents = "none";
        if (typeof window !== "undefined") {
            watchProtoFit(this.element);
        }
        // Prototype: Escape closes the top layer.
        if (this.doc &&
            typeof this.doc.addEventListener === "function") {
            this.doc.addEventListener("keydown", (event) => {
                if (!event || !this.stack.length) return;
                if (event.key === "Escape") {
                    this.back();
                } else if (event.key === "Tab") {
                    this._trapTab(event);
                }
            });
        }
    }


    mount(parent) {
        if (parent && this.element) {
            parent.appendChild(this.element);
        }
        return this.element;
    }

    state() {
        try {
            return (this.ctx.getState &&
                this.ctx.getState()) || {};
        } catch {
            return {};
        }
    }

    el(tag, cls, kids, opts) {
        return protoEl(this.doc, tag, cls, kids, opts);
    }

    ic(name, size) {
        return protoIcon(this.doc, this.icons, name, size);
    }

    /** Design image via branding slot (admin-overridable). */
    btn(label, onClick, tone = "", opts = {}) {
        return protoButton(this.doc, label, onClick, tone, opts);
    }

    /** Prototype toast (.tst), inside the .px root. */

    toast(message, icon = null) {
        if (!this.element) return;
        if (this._toastEl) this._toastEl.remove?.();
        const toast = this.el("div", "tst cut", [
            icon ? this.ic(icon, 2.4)
                : this.el("span", "lm",
                    [protoGlyph(this.doc, "ok", 18, 3)]),
            this.el("span", null, String(message))
        ], { attrs: { role: "status" } });
        toast.style.pointerEvents = "none";
        // Step506 defect5: long error toasts wrap inside
        // the screen instead of clipping on one line.
        toast.style.whiteSpace = "normal";
        toast.style.overflowWrap = "anywhere";
        toast.style.textAlign = "center";
        toast.style.boxSizing = "border-box";
        this.element.appendChild(toast);
        this._toastEl = toast;
        clearTimeout(this._toastTimer);
        this._toastTimer = setTimeout(() => toast.remove?.(),
            2400);
        if (this._toastTimer &&
            typeof this._toastTimer.unref === "function") {
            this._toastTimer.unref();
        }
    }

    isOpen(id) {
        return this.stack.some((entry) => entry.id === id);
    }

    top() {
        return this.stack[this.stack.length - 1] || null;
    }

    /**
     * Open a Part A screen. replace=true swaps the top layer
     * (prototype data-rep). Returns the layer element or null.
     */

    open(id, param = null, { replace = false } = {}) {
        if (!this.element) return null;
        if (id === "menu") {
            if (this.ctx.openMenu) this.ctx.openMenu();
            return null;
        }
        if (id === "chat") {
            if (this.ctx.navigate) this.ctx.navigate("chat");
            return null;
        }
        if (id === "copy-uid") {
            const uid = displayUid(
                this.state().identity?.uid);
            if (uid && this.ctx.copyText) {
                this.ctx.copyText(String(uid), "UID copied");
            }
            this.toast(uid ? "UID copied" : "UID is still loading");
            return null;
        }
        if (!PROTO_POPUP_SCREENS.includes(id)) { console.warn("[popup] unknown screen", id); return null; }
        if (replace && this.stack.length) this.back();
        // Step 230 M3: remember the opener so back() can
        // restore focus (aria-modal promises it). Captured
        // after any replace-back() restored focus first.
        const opener = this.doc && this.doc.activeElement &&
            typeof this.doc.activeElement.focus === "function"
            ? this.doc.activeElement : null;
        const entry = { id, param, layer: null, opener };
        entry.layer = this._layer(entry);
        entry.layer.style.pointerEvents = "auto";
        this.stack.push(entry);
        this.element.appendChild(entry.layer);
        if (entry.closeButton &&
            typeof entry.closeButton.focus === "function") {
            try { entry.closeButton.focus(); } catch { /* noop */ }
        }
        // Step420A (issue 1): opening Choose asks the server
        // for fresh playing/waiting counts at once; the poll
        // then keeps the open screen refreshed.
        if (id === "play-setup") {
            this.ctx.refreshActivity?.();
        }
        if (this._screensLoaded) {
            entry._dataLoadStarted = true;
            this._load(entry);
        } else {
            // Step 275: layer/stack/focus are already live;
            // the body fills in when the chunk lands (see
            // _ensureScreens). Never blocks the tap.
            this._ensureScreens();
        }
        return entry.layer;
    }


    /**
     * Step454C cycle22: a popup layer is rebuilt when its
     * data lands (_load), on refresh() and on chunk install
     * (_rerender). The rebuild used to drop the player's
     * place: typed search text survived only where a screen
     * kept it in entry.local, focus fell to BODY (or Close)
     * and the body scroll reset - a slow client typing a
     * UID into New challenge lost focus mid-type (probe
     * P+L). Capture the old layer's inputs, focus identity
     * and scroll positions; restore them onto the fresh
     * layer's equivalents. No node is moved, nothing is
     * re-fetched: the transition stays in place.
     */
    _layerStateKey(node) {
        if (!node || typeof node !== "object") return null;
        const label = typeof node.getAttribute === "function"
            ? node.getAttribute("aria-label") : null;
        const ph = typeof node.getAttribute === "function"
            ? node.getAttribute("placeholder") : null;
        const text = (node.textContent || "")
            .replace(/\s+/g, " ").trim().slice(0, 60);
        const key = label || ph || text;
        return key ? `${node.tagName || ""}|${key}` : null;
    }

    _captureLayerState(layer) {
        if (!layer || typeof layer.querySelectorAll !== "function") {
            return null;
        }
        const inputs = [];
        for (const node of layer.querySelectorAll(
                "input, textarea, select")) {
            const key = this._layerStateKey(node);
            if (key && typeof node.value === "string" &&
                    node.value) {
                inputs.push({ key, value: node.value,
                    start: node.selectionStart ?? null,
                    end: node.selectionEnd ?? null });
            }
        }
        const scrolls = [];
        const seen = new Map();
        for (const node of [layer,
                ...layer.querySelectorAll("*")]) {
            const cls = typeof node.className === "string"
                ? node.className : "";
            const idx = seen.get(cls) || 0;
            seen.set(cls, idx + 1);
            if (node.scrollTop > 0 || node.scrollLeft > 0) {
                scrolls.push({ cls, idx,
                    top: node.scrollTop, left: node.scrollLeft });
            }
        }
        const active = this.doc?.activeElement;
        const focusKey = active && layer.contains?.(active)
            ? this._layerStateKey(active) : null;
        return { inputs, scrolls, focusKey,
            hadFocus: Boolean(focusKey) };
    }

    _restoreLayerState(entry, state) {
        const layer = entry?.layer;
        if (!layer || !state ||
                typeof layer.querySelectorAll !== "function") {
            return false;
        }
        for (const saved of state.inputs) {
            const node = [...layer.querySelectorAll(
                "input, textarea, select")]
                .find((n) => this._layerStateKey(n) ===
                    saved.key);
            if (node && node.value !== saved.value) {
                node.value = saved.value;
                if (typeof Event === "function") {
                    node.dispatchEvent?.(new Event("input",
                        { bubbles: true }));
                }
            }
        }
        if (state.scrolls.length) {
            const seen = new Map();
            const byKey = new Map();
            for (const node of [layer,
                    ...layer.querySelectorAll("*")]) {
                const cls = typeof node.className === "string"
                    ? node.className : "";
                const idx = seen.get(cls) || 0;
                seen.set(cls, idx + 1);
                byKey.set(`${cls}|${idx}`, node);
            }
            for (const saved of state.scrolls) {
                const node = byKey.get(
                    `${saved.cls}|${saved.idx}`);
                if (node) {
                    node.scrollTop = saved.top;
                    node.scrollLeft = saved.left;
                }
            }
        }
        if (state.focusKey) {
            const target = this._focusables(layer)
                .find((n) => this._layerStateKey(n) ===
                    state.focusKey);
            if (target) {
                try {
                    target.focus({ preventScroll: true });
                } catch { target.focus?.(); }
                const saved = state.inputs.find(
                    (i) => i.key === state.focusKey);
                if (saved && saved.start !== null &&
                        typeof target.setSelectionRange ===
                            "function") {
                    try {
                        target.setSelectionRange(
                            saved.start, saved.end);
                    } catch { /* search inputs may refuse */ }
                }
                return true;
            }
        }
        return false;
    }

    /** Swap an entry's layer, keeping the player's place. */
    _swapLayer(entry) {
        const old = entry.layer;
        const state = this._captureLayerState(old);
        entry.layer = this._layer(entry);
        entry.layer.style.pointerEvents = "auto";
        if (old && old.parentNode &&
                typeof old.parentNode.replaceChild ===
                    "function") {
            old.parentNode.replaceChild(entry.layer, old);
        } else if (this.element) {
            old?.remove?.();
            this.element.appendChild(entry.layer);
        }
        const restored = this._restoreLayerState(entry, state);
        if (!restored && state?.hadFocus &&
                entry.closeButton &&
                typeof entry.closeButton.focus === "function") {
            try { entry.closeButton.focus(); } catch { /* noop */ }
        }
        return state;
    }

    /** Focusable controls inside a layer, DOM order. */

    _focusables(layer) {
        const out = [];
        const walk = (node) => {
            if (!node || typeof node !== "object") return;
            const tag = String(node.tagName || "").toUpperCase();
            const tab = typeof node.getAttribute === "function"
                ? node.getAttribute("tabindex") : null;
            if (!node.disabled && tab !== "-1" &&
                (tag === "BUTTON" || tag === "A" ||
                    tag === "INPUT" || tag === "SELECT" ||
                    tag === "TEXTAREA" || tab !== null)) {
                const hidden = node.getAttribute &&
                    node.getAttribute("aria-hidden") === "true";
                const rects = typeof node.getClientRects ===
                    "function" ? node.getClientRects() : null;
                if (!hidden && (!rects || rects.length)) {
                    out.push(node);
                }
            }
            for (const child of node.children || []) walk(child);
        };
        walk(layer);
        return out;
    }

    /**
     * Step 230 M3: Tab trap for the top modal. The panel
     * claims aria-modal=true, so focus must cycle inside
     * it instead of tabbing into the obscured page.
     */
    _trapTab(event) {
        const entry = this.top();
        if (!entry || !entry.layer) return;
        const items = this._focusables(entry.layer);
        if (!items.length) return;
        const active = this.doc && this.doc.activeElement;
        const at = items.indexOf(active);
        let target = null;
        if (at === -1) {
            // Step444C cycle15: a scrollable .db body is
            // natively tabbable in landscape but is not in
            // _focusables, so Tab from it reset to Close
            // and footer JOIN/CANCEL were unreachable
            // (challenge-join L probe). From inside the
            // layer, move to the next focusable in DOM
            // order instead of restarting.
            const inside = active && entry.layer.contains &&
                entry.layer.contains(active);
            if (inside &&
                    typeof active.compareDocumentPosition ===
                        "function") {
                const after = items.filter((n) =>
                    (active.compareDocumentPosition(n) &
                        4) !== 0);
                target = event.shiftKey
                    ? (items.filter((n) =>
                        (active.compareDocumentPosition(n) &
                            2) !== 0).pop() ||
                        items[items.length - 1])
                    : (after[0] || items[0]);
            } else {
                target = event.shiftKey
                    ? items[items.length - 1] : items[0];
            }
        } else if (event.shiftKey && at === 0) {
            target = items[items.length - 1];
        } else if (!event.shiftKey &&
            at === items.length - 1) {
            target = items[0];
        }
        if (target) {
            if (typeof event.preventDefault === "function") {
                event.preventDefault();
            }
            try { target.focus(); } catch { /* noop */ }
        }
    }

    back() {
        const entry = this.stack.pop();
        if (entry && entry.layer) {
            // Step455F: sheet scale-fades out (drawer slides)
            // instead of vanishing; stack/focus settle now,
            // the layer leaves after ~190ms, untappable.
            // Reduced motion / fake DOM: removed at once.
            const layer = entry.layer;
            const panel = typeof layer.querySelector ===
                    "function"
                ? layer.querySelector(".dlg, .drw") : null;
            const isDrawer = entry.id === "mail-drawer";
            // Panel moves, layer fades: one opacity curve,
            // not two multiplied (that vanished too fast).
            const anim = panel
                ? (isDrawer ? drawerOut(panel, "R")
                    : runMotion(panel, [
                        { transform:
                            "translate3d(0, 0, 0) scale(1)" },
                        { transform:
                            "translate3d(0, 14px, 0) scale(0.97)" }
                    ], { duration: MOTION.sheetOutMs }))
                : null;
            if (anim) fadeOut(layer);
            exitThen(layer, anim, () => layer.remove?.());
        }
        if (entry) {
            // Step 230 M3: focus restore. A layer beneath
            // takes focus on its Close; otherwise the
            // opener regains it (if still in the document).
            const beneath = this.top();
            const target = beneath && beneath.closeButton
                ? beneath.closeButton
                : entry.opener &&
                    entry.opener.isConnected !== false
                    ? entry.opener : null;
            if (target && typeof target.focus === "function") {
                try { target.focus(); } catch { /* noop */ }
            }
        }
        return entry ? entry.id : null;
    }

    closeAll() {
        while (this.stack.length) this.back();
    }

    /** Re-render the top screen in place (prototype refresh). */

    refresh() {
        const entry = this.top();
        if (!entry) return;
        // Step454C: keep typed input / focus / scroll
        // across the rebuild (was: focus to Close only).
        this._swapLayer(entry);
        if (this._screensLoaded) {
            entry._dataLoadStarted = true;
            this._load(entry);
        } else {
            entry._refreshOnLoad = true;
            this._ensureScreens();
        }
    }


    navigate(id, payload = null) {
        this.closeAll();
        if (this.ctx.navigate) this.ctx.navigate(id, payload);
    }

    /**
     * Step420A (issues 2/3): All Venues is a detour from
     * Choose, not an exit. The Choose layer stays on the
     * stack (hidden with the lobby) so Back / a venue pick
     * returns to it, refreshed from the shared selection.
     */
    openAllVenues(entry) {
        if (entry && entry.local) {
            if (Number.isInteger(entry.local.venue)) {
                this.ctx.setVenue?.(entry.local.venue);
            }
            if (Number.isInteger(entry.local.size)) {
                this.ctx.setFormat?.(entry.local.size);
            }
        }
        if (this.ctx.navigate) {
            this.ctx.navigate("venues-from-choose");
        }
    }

    /** Re-render Choose in place when it is the top layer. */
    refreshPlaySetup() {
        const entry = this.top();
        if (!entry || entry.id !== "play-setup" ||
                entry.local?.animating) {
            return false;
        }
        // Step450A: activity poll paints only the two
        // count texts in place - same layer/card/dots,
        // scroll and focus stay (was full layer rebuild
        // every poll = page refresh flash).
        const els = entry.local?.countEls;
        if (els && els.playing && els.waiting) {
            const state = this.state();
            const venues = state.venues || [];
            const venue = venues[entry.local.venue ??
                state.venueIndex] || {};
            const size = entry.local.size ||
                state.formatSize || 2;
            const activity = venue.activity &&
                venue.activity[size];
            els.playing.textContent = activity &&
                Number.isFinite(activity.playing)
                ? String(activity.playing) : "\u2014";
            els.waiting.textContent = activity &&
                Number.isFinite(activity.waiting)
                ? String(activity.waiting) : "\u2014";
            return true;
        }
        this.refresh();
        return true;
    }

    /**
     * Step420A: adopt the shared venue/mode (picked in All
     * Venues) into the preserved Choose layer and repaint
     * immediately. False when Choose is not open.
     */
    syncPlaySetup(venueIndex, size) {
        const entry = this.stack.find(
            (e) => e.id === "play-setup");
        if (!entry) return false;
        entry.local = { ...(entry.local || {}),
            venue: venueIndex, size,
            animating: false };
        if (this.top() === entry) {
            // Step452G: returning from All Venues paints
            // the preserved Choose layer in place (same
            // nodes/focus/scroll) instead of refreshing it.
            if (entry.local.paintVenue &&
                    entry.local.paintMode) {
                entry.local.paintMode(size);
                entry.local.paintVenue(venueIndex);
            } else {
                this.refresh();
            }
        }
        return true;
    }

    _title(entry) {
        if (entry.id === "cue-detail") {
            return entry.param?.name || "Cue detail";
        }
        if (entry.id === "venue") {
            const venue = this._venue(entry.param);
            return venue ? venue.name : "Venue";
        }
        if (entry.id === "timed") {
            return entry.param ? "Win box" : "Hourly bonus";
        }
        if (entry.id === "promo") {
            return entry.param ? "Your cue" : "Club clash";
        }
        if (entry.id === "event") {
            return entry.data?.tournament?.name || "Event";
        }
        return TITLES[entry.id] || "Menu";
    }

    _layer(entry) {
        const doc = this.doc;
        const drawer = entry.id === "mail-drawer";
        const layer = createProtoLayer(doc, {
            kind: drawer ? "dr" : "ov",
            side: "R",
            label: this._title(entry)
        });
        layer.className += " px-layer";
        if (!layer.dataset) layer.dataset = {};
        layer.dataset.go = entry.id;
        layer.setAttribute?.("data-go", entry.id);
        layer.addEventListener?.("click", (event) => {
            if (event && event.target === layer) this.back();
        });
        // Step 353 batch 2 (FinalTableP/L): play-setup is a
        // full page under the home top bar, not a sheet:
        // icon back at the left, title, ALL VENUES link to
        // the real venues page (navigate("venues") is wired
        // in LobbyView/main3d). Other popups keep Close X.
        const tablePage = entry.id === "play-setup";
        entry.closeButton = this.el("button",
            tablePage ? "x p3d-table-back" : "x",
            [protoGlyph(doc, tablePage ? "back" : "x",
                tablePage ? 24 : 16, 2.2)], {
                type: "button",
                ariaLabel: tablePage ? "Back" : "Close",
                dataset: { back: "" },
                on: { click: () => this.back() }
            });
        const head = tablePage
            ? this.el("header", "dh p3d-table-head", [
                entry.closeButton,
                this.el("h2", "h", this._title(entry)),
                this.state().demo ? protoDemoTag(doc) : null,
                this.el("button", "p3d-table-all", "ALL VENUES", {
                    type: "button",
                    on: { click: () =>
                        this.openAllVenues(entry) }
                })
            ])
            : this.el("header", "dh", [
                this.el("h2", "h", this._title(entry)),
                this.state().demo ? protoDemoTag(doc) : null,
                entry.closeButton
            ]);
        const screen = this._screen(entry);
        const body = drawer
            ? screen.body
            : this.el("div", "db", [screen.body]);
        const foot = screen.foot
            ? this.el("div", "df", [screen.foot]) : null;
        const panel = drawer
            ? this.el("aside", "drw", [head, body, foot], {
                style: { "--w": "38em" },
                attrs: {
                    role: "dialog", "aria-modal": "true",
                    "aria-label": this._title(entry)
                }
            })
            : this.el("section", "dlg cut", [head, body, foot], {
                style: {
                    "--w": `${WIDTHS[entry.id] || 46}em`
                },
                attrs: {
                    role: "dialog", "aria-modal": "true",
                    "aria-label": this._title(entry)
                }
            });
        layer.appendChild(panel);
        entry.bodyEl = body;
        return layer;
    }

    _venue(index) {
        const venues = this.state().venues || [];
        const i = Number.isInteger(index) ? index
            : (this.state().venueIndex || 0);
        return venues[i] || venues[0] || null;
    }


    _screen(entry) {
        const method = "_scr_" + entry.id.replace(/-/g, "_");
        if (this._screensLoaded &&
            typeof this[method] === "function") {
            return this[method](entry);
        }
        if (this._screensLoaded) {
            return {
                body: protoEmpty(this.doc, this.icons, "lock",
                    "Not available",
                    "This screen is not wired yet.")
            };
        }
        // Step 275 placeholder: same layer chrome, Close
        // live, no body buttons until the chunk lands.
        if (entry._screensFailed) {
            return {
                body: protoEmpty(this.doc, this.icons, "lock",
                    "Not available",
                    "This screen could not load. " +
                    "Close it and try again.")
            };
        }
        return {
            body: protoEmpty(this.doc, this.icons, "lock",
                "Loading", "One moment…")
        };
    }

    _installScreens(mod) {
        Object.assign(this, mod.protoPopupScreens);
        this.clients = {
            ...mod.protoPopupClients,
            ...this._clientOverrides
        };
        this._screensLoaded = true;
    }

    /**
     * Step 275: idle-prefetch / first-open load of the
     * popup bodies. Cached on success; a failed chunk is
     * not cached, so the next open/refresh/preload retries
     * (lazyView / winningCard pattern). Resolves true when
     * the bodies are installed, false on failure; never
     * throws into a tap handler.
     */
    preload() {
        return this._ensureScreens();
    }

    _ensureScreens() {
        if (this._screensLoaded) return Promise.resolve(true);
        if (!this._screensPromise) {
            const load = this.ctx.screensLoader ||
                (() => import("./ProtoPopupScreens.js"));
            for (const entry of [...this.stack]) {
                if (entry._screensFailed) {
                    entry._screensFailed = false;
                    this._rerender(entry);
                }
            }
            this._screensPromise = Promise.resolve()
                .then(load)
                .then((mod) => {
                    if (!this.ctx.screensLoader) {
                        loadedScreensModule = mod;
                    }
                    this._installScreens(mod);
                    this._screensPromise = null;
                    // Fill in every entry still stacked (an
                    // entry closed meanwhile is gone from
                    // the stack and stays closed), then
                    // start each entry's data load exactly
                    // once - or again if refresh() queued
                    // while the chunk was in flight.
                    const stacked = [...this.stack];
                    for (const entry of stacked) {
                        this._rerender(entry);
                    }
                    for (const entry of stacked) {
                        if (!this.stack.includes(entry)) {
                            continue;
                        }
                        if (!entry._dataLoadStarted ||
                            entry._refreshOnLoad) {
                            entry._dataLoadStarted = true;
                            entry._refreshOnLoad = false;
                            this._load(entry);
                        }
                    }
                    return true;
                })
                .catch(() => {
                    this._screensPromise = null;
                    for (const entry of [...this.stack]) {
                        entry._screensFailed = true;
                        this._rerender(entry);
                    }
                    return false;
                });
        }
        return this._screensPromise;
    }

    /** Swap an entry's layer for a fresh render in place. */
    _rerender(entry) {
        // Step454C: same place-keeping swap as refresh();
        // focus is only restored when it was in this layer
        // (capture checks containment), so a buried entry
        // never steals focus from the top one.
        this._swapLayer(entry);
    }
}
