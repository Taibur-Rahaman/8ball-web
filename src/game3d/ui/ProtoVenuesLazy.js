// ============================================================
// PROTO VENUES PAGE (Wave 26 B2, lazy since Step 265)
// ============================================================
//
// The prototype all-venues page, moved verbatim from
// ProtoVenues.js (backlog A11 phase 7, 2026-12-21). It is a
// door page: main3d loads it through ui/lazyView.js on first
// entry (setMode/selectTier are the entry delegates) and
// idle-prefetches it from the lobby, so sign-in never pays
// for it. Synchronous shell state (setBalances/setBalance
// from refreshHud, setActivity from the venues door's
// activity read) queues in lazyView and replays on load.
// ProtoMatchmaking - the searching screen - stayed eager in
// ProtoVenues.js: it appears the moment a queue joins with
// the entry held, and its Cancel button must never wait on
// a chunk. titleCase/fkUnits are shared with it and import
// from there.

import { formatUsdt } from "../../shared/money.js";
import {
    STAKE_TIERS, LOBBY_MODES, modePrizeUnits
} from "../../match/StakeConfig.js";
import { slotUrl, guardBrandImage } from "./branding.js";
import {
    pel, setVar, protoPage, clearNode, fmtNum
} from "./protoPage.js";
import { titleCase, fkUnits } from "./ProtoVenues.js";
import { VenueDisplayCounts } from "./venueDisplayCounts.js";

/**
 * Step 240 (backlog A8): the FinalVenues card prints the
 * winner amount to two decimals ("Winner gets 1.80", entry
 * stays "1"). fkUnits/formatUsdt trim the trailing zero
 * ("1.8"), so pad the fraction here, card-only: the shared
 * formatter and every other surface are untouched. The
 * compact K form (29.5K) has no exact cents to pad.
 */
export function fkPrizeUnits(units) {
    const text = fkUnits(units);
    if (text.endsWith("K")) return text;
    const dot = text.indexOf(".");
    if (dot === -1) return `${text}.00`;
    const fraction = text.slice(dot + 1);
    return fraction.length >= 2
        ? text : `${text}${"0".repeat(2 - fraction.length)}`;
}

// FinalVenues card names: city big, room under it.
const VENUE_CITY = Object.freeze({
    london: ["LONDON", "Downtown"],
    "las-vegas": ["LAS VEGAS", "Neon Room"]
});
export function venueCityRoom(tier) {
    if (VENUE_CITY[tier.id]) return VENUE_CITY[tier.id];
    const words = String(tier.name || "").split(" ");
    return [words[0] || "", titleCase(words.slice(1).join(" "))];
}
// FinalVenues tier tabs: four venues per tier, in entry order.
export const VENUE_TIERS = Object.freeze(
    ["all", "Classic", "Club", "Elite", "Legend"]);
export function venueTier(index) {
    return VENUE_TIERS[1 + Math.min(3, Math.floor(index / 4))];
}
/**
 * Step446B item 6 (Sir biggest mistake): 1v1 and Knockout
 * are distinct flows, never one page with 2/4/8/16 mixed.
 * Size 2 is the 1v1 flow (only the 1v1 option); 4/8/16 is
 * the Knockout flow (only player tabs). The flow is derived
 * from the shared modeSize state, so it survives venue
 * swipe/selection, the All-Venues detour and back/refresh.
 */
export function venueFlow(size) {
    return size === 2 ? "1v1" : "knockout";
}
export function venueFlowModes(size) {
    return venueFlow(size) === "1v1"
        ? LOBBY_MODES.filter((m) => m.size === 2)
        : LOBBY_MODES.filter((m) => m.size > 2);
}
export function venueFlowLabel(size) {
    return size === 2 ? "1v1 \u00b7 2 PLAYERS" : `${size} PLAYERS`;
}
const VENUE_STYLE_ID = "p3d-venues-style";
const VENUE_CSS = `
.p3d-vcard { position:relative; overflow:hidden; text-align:left;
  min-height:11.8em; justify-content:flex-end;
  border-radius:1.6em; padding:1em 1.2em; gap:.2em; }
.p3d-vcard__img { position:absolute; inset:0; width:100%;
  height:100%; object-fit:cover; }
.p3d-vcard__shade { position:absolute; inset:0;
  background:linear-gradient(90deg,rgba(7,10,7,.88) 0%,
  rgba(7,10,7,.45) 42%,rgba(7,10,7,0) 64%),
  linear-gradient(0deg,rgba(7,10,7,.6) 0%,rgba(7,10,7,0) 45%); }
.p3d-vcard > *:not(.p3d-vcard__img):not(.p3d-vcard__shade) {
  position:relative; z-index:1; min-width:0; }
.p3d-vcard .r { flex-wrap:wrap; row-gap:.4em; }
.p3d-vcard .r > span { min-width:0; overflow-wrap:anywhere; }
/* Step460D PC wide: large-amount money rows ran together
   ("256 USDTWinner gets1,843.20") - the flex spans shrank
   and ate the gap. Keep each amount whole, gap explicit,
   chip wraps to its own line instead of squeezing text. */
.p3d-vcard__money { column-gap:.5em; flex-wrap:wrap;
  width:100%; max-width:100%; box-sizing:border-box; }
.p3d-vcard__money > span { flex:0 0 auto; }
.p3d-vcard .b.s { min-height:2em; border-radius:.8em;
  padding:0 .8em; box-shadow:none; }
.p3d-mm .pt { flex-wrap:wrap; }
.p3d-mm .pt .h { white-space:nowrap; }
/* Step 328 batch D: venues grid centred at desktop width
   with taller rounded art cards (FinalVenuesL shape). */
@media (orientation:landscape) and (max-height:560px),
       (min-width:1000px){
 /* Step 353 batch 1 wide: full shell, cards stretch. */
 .px .pbd:has(.p3d-vcard){width:100%;
  margin:0 auto;padding:16px clamp(18px,3vw,48px) 84px}
 .px:has(.p3d-vcard) .pt{width:100%;margin:0 auto}
 .px .pbd:has(.p3d-vcard) .gd2{
  grid-template-columns:repeat(auto-fill,minmax(320px,1fr))}
 .p3d-vcard{min-height:190px;border-radius:18px}
 .p3d-vcard .b.s{min-height:42px;border-radius:12px;
  font-size:max(13px,1.35em)}
}
@media (min-width:1000px){
 .p3d-vcard{min-height:230px}
}
/* Step338 All venues: design card height/radius, filter row,
   entrance/press motion (mode row = Sir flow, kept). */
/* Step441A: venue-tone placeholder so undecoded art is
   never a black card at first paint. */
.p3d-vcard{display:flex;flex-direction:column;justify-content:flex-end;min-height:162px;border-radius:18px;background:linear-gradient(160deg,#24351f,#101a12 55%,#0b100b);
 transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.p3d-vcard:active{transform:scale(.985);transition-duration:.06s}
.px .pbd:has(.p3d-vcard) .vcardw{animation:p3d-vcard-rise .45s cubic-bezier(.2,.8,.2,1) backwards}
.px .pbd:has(.p3d-vcard) .vcardw:nth-child(2){animation-delay:.05s}
.px .pbd:has(.p3d-vcard) .vcardw:nth-child(3){animation-delay:.1s}
@keyframes p3d-vcard-rise{from{opacity:0;transform:translateY(10px)}}
@media (prefers-reduced-motion:reduce){
 .p3d-vcard,.px .pbd:has(.p3d-vcard) .vcardw{animation:none!important;transition:none!important}}
/* Step 353 batch 2 (FinalVenuesP/L geometry): card pitch
   was 191px P (162 card + 1.6em margin + grid gap) vs
   design pitch 162 (152 card + 10 gap) - the cumulative
   dy. Players row (Sir flow, kept) compacts to one 40px
   row; tier tabs take the design 40px/11.5px. The
   constant dy left is the players row itself. */
.px.p3d-venues-page .ptitle{padding:4px 16px 6px;
 min-height:56px}
.px .pbd:has(.p3d-vcard){padding:10px 16px 84px;gap:8px}
.p3d-venues-controls{display:flex;flex-wrap:wrap;gap:8px;
 align-items:center}
.p3d-venues-left{display:flex;align-items:center;gap:8px;
 flex:1 1 100%;min-width:0}
.p3d-venues-left .lb{flex:none;font-size:11px}
.p3d-venues-left .sg{flex:1 1 auto}
.p3d-venues-match{display:none}
.p3d-venues-tier{flex:1 1 100%}
.px .pbd:has(.p3d-vcard) .sg{gap:2px}
.px .pbd:has(.p3d-vcard) .sg button{min-height:40px;
 height:40px;font-size:11.5px;border-radius:12px;
 padding:0 4px;min-width:0}
.px .p3d-venues-note{font-size:11.5px;line-height:1.35;
 margin:0}
.px .pbd:has(.p3d-vcard) .p3d-venues-grid{gap:10px;
 grid-template-columns:1fr}
.px .p3d-vcard{height:152px;min-height:152px;margin-top:0;
 padding:12px 13px;gap:2px;border-radius:18px}
.px .p3d-vcard .tn{position:absolute;top:8px;right:10px;left:auto;width:auto;font-size:11px;z-index:3;text-shadow:0 1px 4px rgba(0,0,0,.8)}
.px.p3d-venues-page .ptitle>.h{font-size:30px;text-transform:uppercase}
.px .p3d-vcard .h{font-size:30px;line-height:.95}
.px .p3d-vcard__room{font-size:12.5px;line-height:1.25}
.px .p3d-vcard__crowd{font-size:11px;background:rgba(5,8,5,.72);border-radius:999px;padding:2px 6px}/* Step434A: portrait crowd chip like landscape; text sat on cue ball */
.px .p3d-vcard.on{outline:2px solid #C6FF5A;outline-offset:-2px}
.px .p3d-vcard__crowd span{font-size:11px}
.px .p3d-vcard__money{font-size:12px;line-height:1.2;
 margin-top:4px;align-items:center}
.px .p3d-vcard .b.s.p3d-vcard__play{min-height:19px;
 height:19px;font-size:11px;padding:0 8px;
 border-radius:6px}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-venues-page .ptitle{padding:0 14px 8px;
  min-height:48px}
 .px.p3d-venues-page .ptitle>.h{font-size:24px;
  text-transform:uppercase}
 .px .pbd:has(.p3d-vcard){padding:8px 14px 64px}
 .p3d-venues-controls{flex-wrap:nowrap}
 .p3d-venues-left{flex:0 1 auto}
 .p3d-venues-left .sg{flex:none}
 .p3d-venues-left .sg button{width:52px}
 .px .p3d-venues-match{display:inline;font-size:12px;font-size:11px;
  white-space:nowrap}
 .p3d-venues-tier{flex:1 1 auto;max-width:420px;
  margin-left:auto}
 .px .pbd:has(.p3d-vcard) .sg button{min-height:36px;
  height:36px}
 .px .p3d-venues-note{display:none}
 .px .pbd:has(.p3d-vcard) .p3d-venues-grid{
  grid-template-columns:repeat(4,minmax(0,1fr))}
 .px .p3d-vcard{height:106px;min-height:106px;
  padding:10px 12px}
 .px .p3d-vcard .tn,
 .p3d-vcard__wlab,.p3d-vcard__unit{display:none}
 /* Step420A: counts stay visible in landscape too. */
 .px .p3d-vcard__crowd{display:inline-flex;flex:none;
  font-size:11px;white-space:nowrap;
  background:rgba(5,8,5,.72);border-radius:999px;
  padding:2px 5px}
 .px .p3d-vcard__crowd span{font-size:11px}
 .px .p3d-vcard__room{flex-wrap:nowrap}
 .px .p3d-vcard__room>span:first-child{
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 /* Step385B: locked state must read in L too (DEPOSIT
    SOON was hidden with PLAY). */
 .px .p3d-vcard .b.s.p3d-vcard__play{display:inline-flex;
  min-height:18px;height:18px;font-size:11px;padding:0 6px;
  border-radius:6px;flex:none;white-space:nowrap}
 .px .p3d-vcard__money{flex-wrap:nowrap;font-size:11px}
 .px .p3d-vcard__money>span{white-space:nowrap;overflow-wrap:normal}
 .px .p3d-vcard .h{font-size:21px}
 .px .p3d-vcard__room{font-size:11px}
 .px .p3d-vcard__money{font-size:11px;margin-top:2px}
 .p3d-vcard__wamt::before{content:"· win ";
  color:#D8DECF;font-weight:400}
}
/* Step424A: back always visible/tappable on All Venues. */
.px.p3d-venues-page .ptitle .bk{display:grid!important;
 width:46px;height:46px;min-width:46px;min-height:46px;
 flex:none;place-items:center}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-venues-page .ptitle .bk{width:42px;height:42px;
  min-width:42px;min-height:42px}}
/* Step431A: manual counts refresh (Sir venues refresh) +
   landscape card fit: Entry128/DEPOSIT SOON overlapped the
   win amount and room names ellipsised beside the crowd
   pill at 912x420. */
.px .p3d-venues-refresh{flex:none;width:44px;height:44px;min-width:44px;/* Step443A tap */
 border-radius:12px;border:1px solid #283528;background:#161f16;
 color:#C6FF5A;font-size:19px;line-height:1;cursor:pointer;
 display:grid;place-items:center}
.p3d-venues-refresh[disabled],.p3d-venues-refresh[aria-busy="true"]{opacity:.45;cursor:wait}
@media (orientation:landscape) and (max-height:560px){
 .p3d-venues-refresh{width:36px;height:36px;min-width:36px}
 .px .p3d-vcard{padding:10px}
 .px .p3d-vcard__room{font-size:11px;gap:4px}
 .px .p3d-vcard__crowd{font-size:11px;padding:2px 4px;gap:3px}
 .px .p3d-vcard__crowd span{font-size:11px}
 /* Step436A: room name computed 14px (proto .t.sm beat
    the row rule) so Harbour/Lakeshore/Bosphorus
    ellipsised, and 11px money squeezed the gap out of
    "Entry4,096" beside DEPOSIT SOON. Size the spans
    directly so name + counts + money all fit 912 L. */
 .px .p3d-vcard__room>span:first-child{font-size:11px}
 .px .p3d-vcard__crowd,.px .p3d-vcard__crowd span{font-size:11px}
 .px .p3d-vcard__money{font-size:11px;gap:2px;flex-wrap:nowrap}
 .px .p3d-vcard__money>span{font-size:11px}
 .px .p3d-vcard .b.s.p3d-vcard__play{font-size:11px;
  padding:0 5px;min-height:19px;height:19px}
}
/* Step443A cycle14: L card text under 10px (PLAY/DEPOSIT
   SOON 8, crowd 9, money 9.5) unreadable vs design;
   raise within card width, back/refresh tap up. */
@media (orientation:landscape) and (max-height:560px){
 .px .p3d-vcard__crowd,.px .p3d-vcard__crowd span{font-size:11px}
 .px .p3d-vcard__money,.px .p3d-vcard__money>span{font-size:11px}
 .px .p3d-vcard .b.s.p3d-vcard__play{font-size:11px;
  padding:0 5px;min-height:19px;height:19px}
 .px.p3d-venues-page .ptitle .bk{width:44px;height:44px;
  min-width:44px;min-height:44px}
 .p3d-venues-refresh{width:40px;height:40px;min-width:40px}
}
@media (min-width:1000px){
 /* Step385B: DEPOSIT SOON chip wrapped under money line on
    high-entry cards, misaligning rows. */
 .px .p3d-vcard__money{flex-wrap:nowrap;font-size:11px;
  column-gap:4px}
 .px .p3d-vcard__money>span{white-space:nowrap;overflow-wrap:normal}
 .px .p3d-vcard .b.s.p3d-vcard__play{flex:none;
  white-space:nowrap;padding:0 5px}
 .px .pbd:has(.p3d-vcard){padding:16px clamp(18px,3vw,48px) 84px}
 .px .pbd:has(.p3d-vcard) .p3d-venues-grid{
  grid-template-columns:repeat(auto-fill,minmax(320px,1fr))}
 .px .p3d-vcard{height:190px;min-height:190px}
 .p3d-venues-left{flex:0 1 auto}
 .p3d-venues-left .sg button{width:64px}
 .p3d-venues-match{display:inline}
 .p3d-venues-tier{flex:0 1 520px;margin-left:auto}
}

/* Step446B items 5-6: distinct 1v1 / Knockout flows +
   in-place select animation (no flash on tab switch). */
#app .px .pbd:has(.p3d-vcard) .p3d-venues-left .sg button{
 transition:background .18s ease,color .18s ease,
 transform .16s cubic-bezier(.3,1.6,.5,1);
 text-transform:none;white-space:nowrap}
#app .px .p3d-vcard__play{text-transform:none}
.px .p3d-venues-left .sg button.on{
 animation:p3d-venues-seg-pop .22s cubic-bezier(.3,1.6,.5,1)}
@keyframes p3d-venues-seg-pop{0%{transform:scale(.94)}100%{transform:scale(1)}}
.px .p3d-vcard__play{white-space:nowrap}
/* Title keeps Sir's 1v1 small-v (no uppercase transform). */
.px.p3d-venues-page .ptitle>.h{text-transform:none}
@media (orientation:landscape) and (max-height:560px){
 /* Flow labels are words now, not 2X: the old fixed 52px
    segment width clipped "1v1 - 2 PLAYERS"/"16 PLAYERS". */
 .px .pbd:has(.p3d-vcard) .p3d-venues-left .sg button{
  width:auto;min-width:96px;padding:0 12px}
 .px.p3d-venues-page[data-flow="1v1"] .pbd:has(.p3d-vcard)
  .p3d-venues-left .sg button{min-width:156px}}
.px .p3d-vcard__money.p3d-venues-money-in{
 animation:p3d-venues-money-in .22s ease-out}
@keyframes p3d-venues-money-in{from{opacity:.3;transform:translateY(3px)}}
/* Step447A: category filter selects in place - surviving
   card nodes stay, grid eases in (no rebuild flash). */
.px .p3d-venues-grid.p3d-venues-grid-in{
 animation:p3d-venues-grid-in .22s ease-out}
@keyframes p3d-venues-grid-in{from{opacity:.35;transform:translateY(4px)}}
.px .p3d-venues-tier button{transition:background .18s ease,
 color .18s ease,transform .16s cubic-bezier(.3,1.6,.5,1)}
.px .p3d-venues-tier button.on{
 animation:p3d-venues-seg-pop .22s cubic-bezier(.3,1.6,.5,1)}
@media (prefers-reduced-motion:reduce){
 .px .p3d-venues-left .sg button,
 .px .p3d-venues-tier button,
 .px .p3d-venues-grid.p3d-venues-grid-in,
 .px .p3d-vcard__money.p3d-venues-money-in{
  animation:none!important;transition:none!important}}
`;
function ensureVenueStyle(doc) {
    if (!doc || !doc.head ||
            (typeof doc.getElementById === "function" &&
                doc.getElementById(VENUE_STYLE_ID))) return;
    const style = doc.createElement("style");
    style.id = VENUE_STYLE_ID; style.textContent = VENUE_CSS;
    doc.head.appendChild(style);
}

export class ProtoVenues {

    constructor(options = {}) {
        const {
            onBack = null,
            onPlay = null,
            onSelect = null,
            activityClient = null,
            onShortfall = null,
            onNavigate = null,
            balanceUnits = null,
            selectedId = null,
            modeSize = 2,
            displayCounts = false,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        this.onPlay = onPlay;
        this.onSelect = onSelect;
        this.activityClient = activityClient;
        this._activityPending = null;
        // Step427A: sequence guard + last-answer stamp/stale.
        this._activitySeq = 0;
        this._activityAt = null;
        this._activityStale = false;
        this.onShortfall = onShortfall;
        this.doc = doc;
        this.balanceUnits = Number.isSafeInteger(balanceUnits)
            ? balanceUnits : null;
        this.selectedId = selectedId;
        this.modeSize = [2, 4, 8, 16].includes(modeSize)
            ? modeSize : 2;
        this.filter = "all";
        this.activity = null;
        this.displayCounts = displayCounts === true;
        this._displayCountsStore = new VenueDisplayCounts();
        this._displayCountTimer = null;
        this.element = null;
        this.cards = {};
        if (doc) {
            ensureVenueStyle(doc);
            this._page = protoPage(doc, {
                title: "All venues",
                onBack: () => { if (onBack) onBack(); },
                onWallet: onNavigate
                    ? () => onNavigate("wallet") : null,
                onNotifications: onNavigate
                    ? () => onNavigate("notifications")
                    : null
            });
            this.element = this._page.root;
            this.element.className += " p3d-venues-page";
            this.backButton = this._page.backButton;
            if (this.backButton && this.backButton.style) {
                this.backButton.style.display = "";
            }
            // Step424A: Escape returns to the previous
            // screen (same onBack as the visible button),
            // only while this page is the shown view.
            this._onBack = onBack;
            if (typeof doc.addEventListener === "function") {
                doc.addEventListener("keydown", (event) => {
                    if (!event || event.key !== "Escape") return;
                    if (!this.element ||
                        this.element.style.display === "none") {
                        return;
                    }
                    const tag = event.target?.tagName;
                    if (tag === "INPUT" || tag === "TEXTAREA" ||
                        tag === "SELECT") return;
                    if (typeof this._onBack === "function") {
                        this._onBack();
                    }
                });
            }
            this._render();
            this._startDisplayCountTimer();
        }
    }

    mount(parent) {
        if (parent && this.element) parent.appendChild(this.element);
        return this.element;
    }

    setBalances(balances = {}) {
        if (this._page) this._page.setBalances(balances);
    }

    _moneyLive() {
        return Boolean(this.moneyRails) &&
            this.moneyRails.depositsEnabled === true &&
            this.moneyRails.payoutsEnabled === true;
    }

    setMoneyRails(rails) {
        this.moneyRails = rails && typeof rails === "object"
            ? { depositsEnabled: rails.depositsEnabled === true,
                payoutsEnabled: rails.payoutsEnabled === true }
            : null;
        if (this._page) this._page.setMoneyRails(this.moneyRails);
        // Step450A: rails/balance/activity are text-only
        // updates - paint in place, never rebuild (Sir:
        // venue/button refresh OFF, same data stays).
        if (this.doc) this._paintAllOrRender();
        return this._moneyLive();
    }

    setBalance(units) {
        this.balanceUnits = Number.isSafeInteger(units)
            ? units : null;
        this._paintAllOrRender();
    }

    /** rows: [{size, entryFeeUnits, playing, waiting}] */
    setActivity(rows) {
        this.activity = Array.isArray(rows) ? rows : null;
        if (this.activity) {
            this._activityAt = Date.now();
            this._activityStale = false;
        }
        this._paintAllOrRender();
    }

    /**
     * Step420A (issue 1) + Step427A: ask the server again.
     * Sequence-guarded: only the LATEST request may land, so a
     * slow older answer (or its failure) can never overwrite a
     * newer one. A failure KEEPS the last answer, marked stale
     * ("last known" on the cards) instead of blinking to dash;
     * dash is only for "no answer yet". Concurrent calls are
     * allowed precisely so a mode/filter change refetch is not
     * coalesced into the pre-change request.
     */
    refreshActivity() {
        const client = this.activityClient;
        if (!client ||
                typeof client.getActivity !== "function") {
            return Promise.resolve(null);
        }
        const seq = ++this._activitySeq;
        const pending = (async () => {
            let tables = null;
            try {
                const r = await client.getActivity();
                if (r && r.ok && Array.isArray(r.tables)) {
                    tables = r.tables;
                }
            } catch { /* keep last below */ }
            if (seq !== this._activitySeq) {
                return this.activity; // superseded: never land
            }
            if (tables) {
                this.setActivity(tables);
                return tables;
            }
            if (this.activity) {
                this._activityStale = true;
                this._paintAllOrRender();
                return this.activity;
            }
            this.setActivity(null);
            return null;
        })().finally(() => {
            if (this._activityPending === pending) {
                this._activityPending = null;
            }
        });
        this._activityPending = pending;
        return pending;
    }

    selectTier(tierId) {
        if (STAKE_TIERS.some((t) => t.id === tierId)) {
            this.selectedId = tierId;
            this.filter = "all";
            if (this._cardRefs && this._cardRefs.length) {
                this._applyFilter(false);
                this._paintAllOrRender();
            } else {
                this._render();
            }
        }
    }

    setMode(size) {
        if ([2, 4, 8, 16].includes(size)) {
            const changed = size !== this.modeSize;
            const sameFlow = venueFlow(size) ===
                venueFlow(this.modeSize);
            this.modeSize = size;
            // Step446B item 5: a Knockout tab switch (4/8/16)
            // updates in place - same card nodes, animated
            // segment + money rows, no rebuild flash. A flow
            // change (entry from 1v1 vs Knockout) re-renders
            // the distinct page.
            if (!changed && this.doc &&
                    this._cardRefs && this._cardRefs.length) {
                // Step453A: re-tapping the current size (and
                // every Venues entry, which setMode()s the
                // shared size) rebuilt the whole grid -
                // card nodes lost, focus to <body> (probe
                // P+L+P390). Same size paints in place.
                this._paintFlow(false);
            } else if (changed && sameFlow && this.doc &&
                    this._cardRefs && this._cardRefs.length) {
                this._paintFlow();
            } else if (this.doc) {
                this._render();
            }
            // Step427A: mode change refetches - the newly shown
            // mode's counts must not sit a poll cycle stale.
            // (Entry setMode with the same size does not fetch;
            // main's entry refresh covers it.)
            if (changed) this.refreshActivity();
        }
    }

    /** Flow state on the root + title, for CSS/tests. */
    _paintFlowChrome() {
        const flow = venueFlow(this.modeSize);
        if (this.element) {
            if (this.element.dataset) {
                this.element.dataset.flow = flow;
                this.element.dataset.modeSize =
                    String(this.modeSize);
            }
            this.element.setAttribute?.("data-flow", flow);
            this.element.setAttribute?.("data-mode-size",
                String(this.modeSize));
        }
        const title = this._titleEl();
        if (title) {
            title.textContent = flow === "1v1"
                ? "1v1 VENUES" : "KNOCKOUT VENUES";
        }
        return flow;
    }

    _titleEl() {
        const walk = (node, inTitleRow) => {
            if (!node) return null;
            const cls = String(node.className || "");
            const here = inTitleRow || cls.includes("ptitle");
            if (here && cls.split(/\s+/).includes("h")) {
                return node;
            }
            for (const child of node.children || []) {
                const found = walk(child, here);
                if (found) return found;
            }
            return null;
        };
        return walk(this.element, false);
    }

    /** In-place repaint after a same-flow size switch. */
    /** Step450A: repaint every card + note in place.
     * Same nodes, scroll and focus stay; only changed
     * text/class transitions. Full render only when no
     * cards exist yet or the note must appear/vanish. */
    _paintAllOrRender() {
        // Step454A: the balance note is always mounted
        // (hidden while unknown), so balance arriving /
        // clearing paints in place - it used to rebuild
        // the whole grid, losing card node + focus
        // (probe P+L cardSame/focusSame false).
        if (!this._cardRefs || !this._cardRefs.length) {
            if (this.doc) this._render();
            return false;
        }
        if (this._noteEl) {
            if (this.balanceUnits === null) {
                this._noteEl.textContent = "";
                if (this._noteEl.style) {
                    this._noteEl.style.display = "none";
                }
            } else {
                if (this._noteEl.style) {
                    this._noteEl.style.display = "";
                }
                this._noteEl.textContent = this._moneyLive()
                    ? `Your balance is ${formatUsdt(this.balanceUnits, { group: true })}.`
                    : `Your demo balance is ${formatUsdt(this.balanceUnits, { group: true })} ` +
                      "- no cash value, deposits are off.";
            }
        }
        for (const ref of this._cardRefs) {
            this._paintCard(ref, false);
        }
        return true;
    }

    _paintFlow(animate = true) {
        this._paintFlowChrome();
        for (const b of this._modeButtons || []) {
            const on = b._venueSize === this.modeSize;
            b.className = on ? "on" : "";
            b.setAttribute?.("aria-pressed", String(on));
        }
        for (const ref of this._cardRefs || []) {
            this._paintCard(ref, animate);
        }
    }

    /** Step447A: category filter in place. Every card is
     * rendered once; filtering only toggles wrap display
     * and paints the segment .on - surviving card nodes,
     * scroll and art stay put (no _render rebuild flash). */
    _applyFilter(animate = false) {
        for (const b of this._filterButtons || []) {
            const on = b._venueFilter === this.filter;
            b.className = on ? "on" : "";
            b.setAttribute?.("aria-pressed", String(on));
        }
        for (const ref of this._cardRefs || []) {
            const show = this.filter === "all" ||
                venueTier(ref.index) === this.filter;
            if (ref.wrap && ref.wrap.style) {
                ref.wrap.style.display = show ? "" : "none";
            }
        }
        if (animate && this._gridEl && this._gridEl.classList) {
            this._gridEl.classList.remove(
                "p3d-venues-grid-in");
            void this._gridEl.offsetWidth;
            this._gridEl.classList.add(
                "p3d-venues-grid-in");
        }
    }

    /** Crowd + winner + chip + aria for one card, in place. */
    _paintCard(ref, animate = false) {
        const { tier, card, crowdDot, crowdText,
            winText, chip } = ref;
        const flow = venueFlow(this.modeSize);
        const counts = this._counts(tier);
        if (crowdDot) {
            crowdDot.className =
                `dot${counts && counts.playing ? " on" : ""}`;
        }
        if (crowdText) {
            const staleSuffix = this.displayCounts
                ? ""
                : (this._activityStale ? " \u00b7 last known" : "");
            crowdText.textContent = counts === null
                ? "\u2014 playing \u00b7 \u2014 waiting"
                : `${fmtNum(counts.playing)} playing \u00b7 ` +
                    `${fmtNum(counts.waiting)} waiting` +
                    staleSuffix;
        }
        if (winText) {
            winText.textContent = fkPrizeUnits(
                modePrizeUnits(tier.entryFeeUnits, this.modeSize));
        }
        if (chip) {
            const need = this._need(tier);
            chip.textContent = tier.id === this.selectedId
                ? "SELECTED"
                : need > 0 ? "DEPOSIT SOON"
                : flow === "1v1" ? "PLAY 1v1" : "KNOCKOUT";
            chip.className = "b s p3d-vcard__play " +
                (need > 0 && tier.id !== this.selectedId
                    ? "y" : "l");
        }
        if (card) {
            card.className = "vcard cut p3d-vcard" +
                (tier.id === this.selectedId ? " on" : "");
            card.setAttribute("aria-label",
                `${flow === "1v1" ? "1v1" : "Knockout"} ` +
                `${titleCase(tier.name)}: entry ` +
                `${formatUsdt(tier.entryFeeUnits, { group: true })}, ` +
                `winner gets ${formatUsdt(
                    modePrizeUnits(tier.entryFeeUnits, this.modeSize),
                    { group: true })}` +
                (this._moneyLive() ? "" : " in demo balance") +
                (tier.id === this.selectedId ? ", selected" : "") +
                (typeof this.onSelect === "function"
                    ? ". Select and return to Choose a table"
                    : ""));
            card.setAttribute("aria-pressed",
                String(tier.id === this.selectedId));
        }
        if (animate && ref.moneyRow && ref.moneyRow.classList) {
            ref.moneyRow.classList.remove(
                "p3d-venues-money-in");
            void ref.moneyRow.offsetWidth;
            ref.moneyRow.classList.add("p3d-venues-money-in");
        }
        return ref;
    }

    /**
     * Step420A: counts for one venue. The feed omits empty
     * tables, so with an answer in hand a missing row is
     * honest 0/0; no answer is null (dash).
     */
    _counts(tier) {
        if (this.displayCounts) {
            return this._displayCountsStore.pairFor(
                this.modeSize,
                tier && (tier.id ?? tier.entryFeeUnits)
            );
        }
        if (!this.activity) return null;
        const row = this.activity.find((r) =>
            r && r.size === this.modeSize &&
            r.entryFeeUnits === tier.entryFeeUnits);
        if (!row) return { playing: 0, waiting: 0 };
        return {
            playing: Number.isInteger(row.playing)
                ? row.playing : 0,
            waiting: Number.isInteger(row.waiting)
                ? row.waiting : 0
        };
    }

    _displayCountsVisible() {
        if (!this.displayCounts || !this.doc) return false;
        if (this.doc.hidden) return false;
        const el = this.element;
        if (!el) return true;
        if (el.isConnected === false) return false;
        if (el.style && el.style.display === "none") return false;
        // jsdom has no layout; offsetParent is null there even when
        // connected. Real browsers hide the inactive view via an
        // ancestor, where offsetParent is also null.
        return el.offsetParent !== null ||
            typeof el.getClientRects !== "function" ||
            el.getClientRects().length > 0;
    }

    _startDisplayCountTimer() {
        if (!this.displayCounts || this._displayCountTimer) return;
        const schedule = () => {
            this._displayCountTimer = setTimeout(() => {
                this._displayCountTimer = null;
                try {
                    this._displayCountsTick();
                } finally {
                    if (this.displayCounts) schedule();
                }
            }, this._displayCountsStore.nextRefreshDelayMs());
            if (typeof this._displayCountTimer.unref === "function") {
                this._displayCountTimer.unref();
            }
        };
        schedule();
    }

    _displayCountsTick({ force = false } = {}) {
        if (!this.displayCounts || !Array.isArray(this._cardRefs)) {
            return false;
        }
        if (!force && !this._displayCountsVisible()) return false;
        for (const ref of this._cardRefs) {
            const tier = ref.tier || {};
            this._displayCountsStore.roll(
                this.modeSize,
                tier.id ?? ref.index ?? tier.entryFeeUnits
            );
        }
        this._paintAllOrRender();
        return true;
    }

    stopDisplayCountTimer() {
        if (this._displayCountTimer) {
            clearTimeout(this._displayCountTimer);
            this._displayCountTimer = null;
        }
    }

    _playing(tier) {
        const counts = this._counts(tier);
        return counts ? counts.playing : null;
    }

    _need(tier) {
        if (this.balanceUnits === null) return 0;
        return Math.max(0, tier.entryFeeUnits - this.balanceUnits);
    }

    _render() {
        const doc = this.doc;
        const body = this._page.body;
        clearNode(body);
        const el = (t, c, x) => pel(doc, t, c, x);
        this.cards = {};
        this._cardRefs = [];
        this._paintFlowChrome();

        const controls = el("div", "p3d-venues-controls");
        const left = el("div", "p3d-venues-left");
        const sgMode = el("div", "sg");
        sgMode.setAttribute?.("role", "group");
        sgMode.setAttribute?.("aria-label",
            venueFlow(this.modeSize) === "1v1"
                ? "1v1" : "Knockout player count");
        this._modeButtons = [];
        // Step446B item 6: only this flow's options render -
        // 1v1 flow has no 4/8/16, Knockout has no 1v1/2X.
        for (const m of venueFlowModes(this.modeSize)) {
            const b = el("button",
                m.size === this.modeSize ? "on" : "",
                venueFlowLabel(m.size));
            b.type = "button";
            b._venueSize = m.size;
            b.setAttribute?.("aria-pressed",
                String(m.size === this.modeSize));
            b.addEventListener("click", () => this.setMode(m.size));
            sgMode.appendChild(b);
            this._modeButtons.push(b);
        }
        // Step427A subheading sweep: no step label, no mode
        // caption - the segment row speaks for itself.
        const refreshBtn = el("button",
            "p3d-venues-refresh", "\u21bb");
        refreshBtn.type = "button";
        refreshBtn.setAttribute("aria-label",
            "Refresh venue counts");
        refreshBtn.title = "Refresh venue counts";
        // Step451A: busy via aria-busy, never disabled -
        // disabling the focused button dropped focus to
        // <body> for the whole fetch (probe P+L).
        let refreshBusy = false;
        refreshBtn.addEventListener("click", () => {
            if (refreshBusy) return;
            refreshBusy = true;
            refreshBtn.setAttribute("aria-busy", "true");
            refreshBtn.setAttribute("aria-disabled", "true");
            Promise.resolve(this.refreshActivity())
                .catch(() => {})
                .finally(() => {
                    refreshBusy = false;
                    refreshBtn.removeAttribute("aria-busy");
                    refreshBtn.removeAttribute("aria-disabled");
                });
        });
        left.append(sgMode, refreshBtn);
        const sgFilter = el("div", "sg p3d-venues-tier");
        this._filterButtons = [];
        for (const id of VENUE_TIERS) {
            const label = id === "all" ? "ALL" : id.toUpperCase();
            const b = el("button",
                this.filter === id ? "on" : "", label);
            b.type = "button";
            b._venueFilter = id;
            b.setAttribute?.("aria-pressed",
                String(this.filter === id));
            b.addEventListener("click", () => {
                if (this.filter !== id) {
                    this.filter = id;
                    // Step447A: in place, no rebuild.
                    this._applyFilter(true);
                    // Step427A: filter change refetches too.
                    this.refreshActivity();
                }
            });
            sgFilter.appendChild(b);
            this._filterButtons.push(b);
        }
        controls.append(left, sgFilter);
        body.appendChild(controls);
        // Step427A: note paragraphs swept; only the balance /
        // demo-money honesty line stays, one line, when known.
        // Step454A: always mounted, hidden while the
        // balance is unknown (see _paintAllOrRender).
        this._noteEl = el("p", "t sm m p3d-venues-note",
            this.balanceUnits === null ? ""
                : this._moneyLive()
                    ? `Your balance is ${formatUsdt(this.balanceUnits, { group: true })}.`
                    : `Your demo balance is ${formatUsdt(this.balanceUnits, { group: true })} ` +
                      "- no cash value, deposits are off.");
        if (this.balanceUnits === null && this._noteEl.style) {
            this._noteEl.style.display = "none";
        }
        body.appendChild(this._noteEl);

        const grid = el("div", "gd2 p3d-venues-grid");
        this._gridEl = grid;

        STAKE_TIERS.forEach((tier, i) => {
            const wrap = el("div", "vcardw");
            const card = el("button",
                `vcard cut p3d-vcard${tier.id === this.selectedId ? " on" : ""}`);
            card.type = "button";
            card.setAttribute("aria-label",
                `${titleCase(tier.name)}: entry ` +
                `${formatUsdt(tier.entryFeeUnits, { group: true })}, ` +
                `winner gets ${formatUsdt(
                    modePrizeUnits(tier.entryFeeUnits, this.modeSize),
                    { group: true })}` +
                (this._moneyLive() ? "" : " in demo balance") +
                (tier.id === this.selectedId
                    ? ", selected" : "") +
                (typeof this.onSelect === "function"
                    ? ". Select and return to Choose a table"
                    : ""));
            card.setAttribute("aria-pressed",
                String(tier.id === this.selectedId));
            const slot = `venue-${tier.environment || tier.id}-` +
                venueCityRoom(tier)[1].toLowerCase()
                    .replace(/[^a-z]+/g, "-");
            // Tag the slot that actually supplied the URL
            // (Step 223E): tagging the constructed key when the
            // fallback supplied the art meant a branding payload
            // could never swap this image (unknown key -> null).
            const effectiveSlot = slotUrl(slot)
                ? slot : `venue-${tier.id}`;
            const imgUrl = slotUrl(effectiveSlot);
            if (imgUrl) {
                const img = el("img", "p3d-vcard__img");
                img.src = imgUrl; img.alt = "";
                img.setAttribute("aria-hidden", "true");
                // Step440A: landscape shows 8 cards (2 rows) in frame;
                // lazy row 2 painted black. Eager the first 8.
                // Step460D PC wide shows ~15 cards in frame:
                // cards 9-16 painted black. Eager all on wide.
                const eager = i < 8 || !!doc.defaultView
                    ?.matchMedia?.("(min-width:1000px)")?.matches;
                img.setAttribute("loading", eager ? "eager" : "lazy");
                // Step441A cycle12: eager alone still painted
                // landscape row 2 black at first paint (async
                // decode, low priority). First 8 high priority.
                img.setAttribute("fetchpriority",
                    eager ? "high" : "low");
                img.setAttribute("decoding",
                    eager ? "auto" : "async");
                if (img.dataset) {
                    img.dataset.brandSlot = effectiveSlot;
                }
                img.setAttribute?.("data-brand-slot", effectiveSlot);
                guardBrandImage(img, effectiveSlot, doc);
                card.append(img, el("span", "p3d-vcard__shade"));
            }
            card.appendChild(el("span", "tn",
                `${i + 1}/${STAKE_TIERS.length}`));
            const [city, room] = venueCityRoom(tier);
            const name = el("span", "h", city);
            // Step 240 (backlog A8): no separate card foot
            // row. The honest playing count rides the room
            // line (right), and PLAY / DEPOSIT SOON sits
            // inline on the money row, as FinalVenues draws
            // it ("Entry 1 USDT Winner gets 1.80 [PLAY]").
            const crowd = el("span", "r t sm p3d-vcard__crowd");
            setVar(crowd, "--g", ".4em");
            const crowdDot = el("span", "dot");
            const crowdText = el("span", null, "");
            crowd.append(crowdDot, crowdText);
            const roomRow = el("span",
                "r sb wr t sm p3d-vcard__room");
            setVar(roomRow, "--g", ".5em");
            roomRow.append(el("span", null, room), crowd);
            card.append(name, roomRow);

            const moneyRow = el("span",
                "r wr t sm p3d-vcard__money");
            setVar(moneyRow, "--g", ".5em");
            const entryAmt = el("span", null,
                fkUnits(tier.entryFeeUnits));
            entryAmt.appendChild(el("span",
                "p3d-vcard__unit", " USDT"));
            const winAmt = el("span", "go p3d-vcard__wamt");
            const winText = el("span", null, "");
            winAmt.append(winText, el("span",
                "p3d-vcard__unit", " USDT"));
            const chip = el("span",
                "b s l p3d-vcard__play", "");
            moneyRow.append(
                el("span", "m", "Entry"),
                entryAmt,
                el("span", "m p3d-vcard__wlab",
                    "Winner gets"),
                winAmt, chip);
            card.appendChild(moneyRow);
            const ref = { tier, index: i, card, wrap, crowdDot,
                crowdText, winAmt, winText, chip, moneyRow };
            this._cardRefs.push(ref);
            this._paintCard(ref);

            card.addEventListener("click", () => {
                this.selectedId = tier.id;
                // Step420A (issue 2): with onSelect wired a
                // tap only selects and returns to Choose
                // refreshed - it never starts a match and
                // never detours to the wallet; Choose shows
                // the shortfall/deposit state itself.
                if (typeof this.onSelect === "function") {
                    this._paintAllOrRender();
                    this.onSelect(tier, this.modeSize, i);
                    return;
                }
                // Step454A: need at CLICK time, not render
                // time - balance paints in place, so the
                // captured need went stale: chip said
                // DEPOSIT SOON yet the tap played (probe
                // P+L plays=1, shorts=[]).
                const needNow = this._need(tier);
                if (needNow > 0 &&
                    typeof this.onShortfall === "function") {
                    this.onShortfall({
                        shortfallUnits: needNow,
                        tier, modeSize: this.modeSize
                    });
                    return;
                }
                if (typeof this.onPlay === "function") {
                    this.onPlay(tier.entryFeeUnits, tier,
                        this.modeSize);
                }
            });
            this.cards[tier.id] = card;
            wrap.append(card);
            grid.appendChild(wrap);
        });
        body.appendChild(grid);
        this._applyFilter(false);
    }

}

export default ProtoVenues;
