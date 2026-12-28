import { ensureOverlayStyles } from "./overlayPrimitive.js";
import {
    setVar, protoPage, protoIcon, protoSec, protoTag,
    protoEmpty, clearNode
} from "./protoPage.js";
import {
    XP_PER_MATCH, XP_WIN_BONUS
} from "../../ranking/XpSystem.js";
import { paintFrame, frameRank } from "./frames.js";

// ============================================================
// SEASONS VIEW (2026-12-13, WS5 UI)
// ============================================================
//
// The season screen (plan §9, WS5 services): the current
// monthly season, when it ends, the tier rewards for every
// band, and the player's own visible rating + tier + the
// reward that tier earns at season end.
//
// ---- DISPLAY ONLY ----
// Everything shown comes from GET /api/seasons and
// GET /api/seasons/me, drawn as sent. Nothing here knows a
// tier band, a reward amount or a reset rule: the server
// decides those, and the season id / end date / reward on
// screen are the server's answers.
//
// ---- THE HIDDEN POINT IS NEVER HERE ----
// The season moves the VISIBLE rating only. This view fetches
// only the two season endpoints, which never carry the hidden
// point, and it renders only named fields from those answers
// - never a dump of a payload - so no hidden-point, wallet or
// USDT figure can ever appear on this screen, whatever the
// server sends. The test pins that with adversarial payloads.

const STYLE_ID = "pool3d-seasons-style";

const CSS = `
/* Step 293 (2026-12-22): dead seasons head/eyebrow/title/section removed (status-bad kept: dynamic); provably selector-only in production, no dynamic construction. */
.p3d-seasons {
    --se-lime: var(--arena-lime, #C6FF5A);
    --se-gold: var(--arena-gold, #F7D250);
    --se-text: var(--arena-text, #EDEFE8);
    --se-dim: rgba(237, 239, 232, 0.52);
    --se-line: rgba(237, 239, 232, 0.08);
    --se-display: var(--arena-font-display, system-ui, sans-serif);
    --se-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.55);
}
.p3d-seasons__card {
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
    color: var(--se-text);
}
.p3d-seasons__body {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    min-height: 0;
    padding-right: 4px;
}
.p3d-seasons__line {
    font-family: var(--se-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-seasons__line--big {
    font-family: var(--se-display);
    font-size: 24px;
    line-height: 1.2;
}
.p3d-seasons__dim { color: var(--se-dim); }
.p3d-seasons__gold { color: var(--se-gold); }
.p3d-seasons__reward {
    border: 1px solid var(--se-line);
    border-radius: 10px;
    padding: 10px 12px;
    margin-top: 8px;
    font-family: var(--se-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-seasons__reward--mine {
    border-color: rgba(198, 255, 90, 0.4);
}
.p3d-seasons__status {
    min-height: 18px;
    font-family: var(--se-body);
    font-size: 13px;
    color: var(--se-dim);
    margin: 8px 0;
}
.p3d-seasons__status--bad { color: #FF8A7A; }
@media (max-width: 560px) {
    .p3d-seasons__card {
        height: 100vh;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(16px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-seasons__card { height: 100dvh; max-height: 100dvh; }
    }
    .p3d-seasons .p3d-btn { min-height: 44px; }
}

/* Step328 BatchE: capped centred body (was a 640px left
   column at wide), tier track + two-column earn/your
   season at landscape/wide, rounded green. */
.px .p3d-seasons__card { width:100%; max-width:1060px;
  margin:0 auto; height:auto; max-height:none;
  background:transparent; }
/* Step452C: status sticks to the card viewport bottom
   (in flow after the body, background so scrolled
   content never shows through); empty = no bar. */
.px .p3d-seasons__status { position:sticky; bottom:0;
  z-index:2; background:#070a07; padding:8px 2px;
  margin:0; }
.px .p3d-seasons__status:empty { display:none; }
/* Step452C: body flex:1 constrained it to the card
   viewport while overflow:visible spilled the content
   over the status line below it (equip screenshot).
   The card (.pbd) is the scroller: body sizes to its
   content and the status follows in flow. */
.px .p3d-seasons__body { overflow:visible; flex:none; }
.px .p3d-seasons__reward { border-radius:14px; }
.px .p3d-seasons .cut { border-radius:16px;
  background:linear-gradient(180deg,#161f16,#0d120d); }
.px .p3d-seasons .trk2 { display:grid; overflow:visible;
  grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
.px .p3d-seasons .tier { width:auto; height:auto; }
.px .p3d-seasons .rw { height:auto; min-height:118px; }
@media (min-width:700px) {
  .px .p3d-seasons .trk2 {
    grid-template-columns:repeat(4,minmax(0,1fr)); }
}


/* Step 340 Seasons: NO Final artboard in claude-139 (checked
   ZIP+geometry; nearest FinalGoals/FinalRanks) - matched
   tokens/chrome: back+title row, r16 cards, tier track
   2-col P / 4-col L-W, capped 1060, dock clearance.
   Season Pass honest SOON (see pass row), rewards free. */
.px .p3d-seasons .cut{border-radius:16px;clip-path:none}
.px .p3d-seasons .rw{border-radius:16px;clip-path:none}
.px .p3d-seasons .tier .no{border-radius:10px 10px 0 0}
.px .p3d-seasons__body{padding-bottom:
  calc(84px + env(safe-area-inset-bottom,0px))}
.px .p3d-seasons .cut,.px .p3d-seasons .rw{
  animation:s340rise .35s ease both}
.px .p3d-seasons button:active{transform:scale(.97)}
@keyframes s340rise{from{opacity:0;transform:translateY(6px)}
  to{opacity:1;transform:none}}
@media (max-width:620px){
  .px .p3d-seasons .trk2{grid-template-columns:
    repeat(2,minmax(0,1fr))}}
@media (min-width:700px) and (max-height:560px){
  .px .p3d-seasons__body{padding-bottom:
    calc(62px + env(safe-area-inset-bottom,0px))}}
@media (prefers-reduced-motion:reduce){
  .px .p3d-seasons *{animation:none!important;
    transition:none!important}}

/* Step353 batch5: NO Final artboard for Seasons
   (escalated) - proto chrome kept, inset 16, full
   shell width (1060 cap removed), r16 cards. */
.px .p3d-seasons__card{max-width:none;
 padding:14px 16px}
.px .p3d-seasons__body{gap:12px}
.px .p3d-seasons__body > *{flex:none}
.px .p3d-seasons .rw{flex:none;min-height:132px}
@media (min-width:700px){
 .px .p3d-seasons__card{padding-left:18px;
  padding-right:18px}
}
/* Step385D: tier track overflowed P (+55px, Diamond
   clipped) and PAUSED pill sat at x<0 in L. Force the
   grid, allow shrink, wrap tier text, pill in-flow. */
.px.p3d-seasons .trk2{display:grid!important;
 grid-template-columns:repeat(2,minmax(0,1fr))!important;
 overflow:visible}
.px.p3d-seasons .tier{min-width:0;width:auto}
.px.p3d-seasons .rw{min-width:0;height:auto;
 overflow-wrap:anywhere}
.px.p3d-seasons .rw .tg{position:static}
@media (min-width:700px){
 .px.p3d-seasons .trk2{
  grid-template-columns:repeat(4,minmax(0,1fr))!important}
}
/* Step421F1: tier names on the track bars; landscape
   compact so tier cards clear the bottom nav. */
.px.p3d-seasons .tier .no{font-size:12px;letter-spacing:.14em;
 font-weight:800;text-align:center}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-seasons .p3d-seasons__body{gap:8px;
  padding-bottom:calc(var(--p3d-pagenav-clear,96px) + 10px)}
 .px.p3d-seasons .rw{min-height:78px;padding:6px 8px}
 .px.p3d-seasons .p3d-seasons__tier-frame{
  width:2em!important;height:2em!important}
 .px.p3d-seasons .tier .no{padding:5px 4px}
}

/* Step426D cycle3 (no artboard): tier name bar attached
   to its card (was detached floating bar), landscape
   compact so tier cards clear the dock in first fold. */
.px.p3d-seasons .tier{gap:0}
.px.p3d-seasons .tier .no{border-radius:12px 12px 0 0}
.px.p3d-seasons .tier .rw{border-radius:0 0 16px 16px}
@media (orientation:landscape) and (max-height:560px){
.px.p3d-seasons .p3d-seasons__card{padding:8px 14px}
.px.p3d-seasons .rw{min-height:62px}
.px.p3d-seasons .p3d-seasons__body{gap:6px}
}

/* Step433C cycle7 (no artboard): portrait tier
   cards compact so EARN XP heading + first line
   clear the fold (was heading only at the dock). */
@media (orientation:portrait){
 .px .p3d-seasons__body{gap:10px}
 .px .p3d-seasons .rw{min-height:118px}
 .px .p3d-seasons__card{padding:12px 16px}
 .px .p3d-seasons .rw{padding:8px}
 .px .p3d-seasons__tier-frame{width:2.2em!important;height:2.2em!important}
}
/* Step441D cycle12: season id/end date/XP/reward numbers
   were italic .h (font rule: numbers straight); L tier
   pills scaled to 8.3px, floor at 11px. */
.p3d-seasons .p3d-seasons__straight{font:800 var(--z,1.8em)/1 var(--fc,'Barlow Condensed',sans-serif);font-style:normal;text-transform:uppercase;letter-spacing:.03em}
.p3d-seasons .tg{font-size:max(11px,1.05em);height:auto;min-height:20px}
/* Step442D: pass line scaled to 9.1px in landscape;
   done-tier bar white-on-#4F7D12 was 4.30:1 at 12px. */
.p3d-seasons .p3d-seasons__pass{font-size:max(11px,1.15em)}
.px.p3d-seasons .tier.done .no{background:#3d6310}

/* Step442C cycle13 (no artboard): portrait EARN XP
   first row sat half under the PLAY dock. Compact P
   tier-card pitch so the row shows whole above it. */
@media (orientation:portrait){
 .px .p3d-seasons .rw{min-height:104px}
 .px .p3d-seasons__body{gap:8px}
}

/* Step443C cycle14 (no artboard): L tier cards sat
   half under the dock, EARN XP heading under it
   (top 404); P 2nd earn row sat under it (bottom
   867). Compact tier/earn pitch: L tier cards whole
   above the dock (EARN scrolls), P 2nd row whole. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-seasons .p3d-seasons__body{gap:4px}
 .px.p3d-seasons .ptitle{min-height:30px}
 .px.p3d-seasons .p3d-seasons__card{padding:6px 14px}
 .px.p3d-seasons .rw{min-height:46px;padding:4px 8px}
 .px.p3d-seasons .p3d-seasons__tier-frame{width:1.2em!important;height:1.2em!important}
 .px.p3d-seasons .rw .h{font-size:15px}
 .px.p3d-seasons .rw .p3d-seasons__line{font-size:12px!important;line-height:1.15!important}
 .px.p3d-seasons .tier .no{padding:3px 4px}
}
@media (orientation:portrait){
 .px .p3d-seasons .rw{min-height:80px}
 .px .p3d-seasons__tier-frame{width:1.5em!important;height:1.5em!important}
 .px .p3d-seasons .rw .h{font-size:16px}
 .px .p3d-seasons__body{gap:6px}
 .px .p3d-seasons__card{padding:10px 16px}
}
/* Step445B (no artboard, token polish): tier cards in a
   row share one height (Gold 2-line reward made its card
   98px vs Diamond 78px in portrait); landscape pitch
   tightened so the Gold card clears the dock (bottom
   359 vs dock top 356, reward 2nd line under it).
   Landscape back stays design chrome 38px (protoPage). */
.px.p3d-seasons .trk2{align-items:stretch}
.px.p3d-seasons .tier{display:flex;flex-direction:column}
.px.p3d-seasons .tier .rw{flex:1}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-seasons__card{padding:4px 14px}
 .px.p3d-seasons .tier .no{padding:2px 4px}
 .px.p3d-seasons .rw .h{font-size:14px}
 .px.p3d-seasons .rw .p3d-seasons__line{font-size:11px!important}
 .px.p3d-seasons .p3d-seasons__tier-frame{width:.9em!important;height:.9em!important}
 .px.p3d-seasons .rw{padding:2px 8px}
 .px.p3d-seasons .tier .no{padding:1px 4px}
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

/** "BRONZE" -> "Bronze". Pure. */
export function tierName(tier) {
    const value = typeof tier === "string" ? tier : "";
    if (value.length === 0) {
        return "Bronze";
    }
    return value.charAt(0).toUpperCase() +
        value.slice(1).toLowerCase();
}

/**
 * One line for when the season ends. Pure.
 *
 * "Ends 1 Jan 2027 · 19 days left" while it runs, "Season
 * ended 1 Dec 2026" once it has, "" when the date is not one.
 * The date is built from UTC parts with fixed month names,
 * never toLocaleDateString: the season is a UTC month, and
 * the line must read the same on every device and locale.
 */
const MONTHS = Object.freeze([
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
]);

export function formatSeasonEnd(endsAt, nowMs = Date.now()) {
    // A null is not "no date" to the Date constructor - it is
    // the epoch - so non-string, non-Date input is refused
    // here rather than rendered as a 1970 season.
    if (typeof endsAt !== "string" && !(endsAt instanceof Date)) {
        return "";
    }
    const end = new Date(endsAt).getTime();
    if (!Number.isFinite(end)) {
        return "";
    }
    const d = new Date(end);
    const date = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    if (end <= nowMs) {
        return `Season ended ${date}`;
    }
    const days = Math.ceil((end - nowMs) / 86400000);
    return `Ends ${date} · ${days} day${days === 1 ? "" : "s"} left`;
}

// Human names for the cosmetic ids the server sends. The cue
// names mirror server/config/cueSkins.js (the catalog the shop
// shows); frame ids are "frame-<tier>". An unknown id is
// humanised (prefix dropped, words capitalised) so a raw id
// like "frame-bronze" or "royal-gold" never reaches the screen.
const CUE_SKIN_LABELS = Object.freeze({
    classic: "Arena Classic",
    midnight: "Midnight",
    crimson: "Crimson",
    ocean: "Ocean",
    "royal-gold": "Royal Gold",
    neon: "Neon Pulse",
    "streak-7": "Seven Day",
    "streak-30": "Thirty Day",
    "league-medal": "League Medal"
});

const FRAME_LABELS = Object.freeze({
    "frame-bronze": "Bronze",
    "frame-silver": "Silver",
    "frame-gold": "Gold",
    "frame-diamond": "Diamond"
});

function humaniseId(id) {
    return String(id)
        .replace(/^frame-/, "")
        .split(/[-_]+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ");
}

/**
 * "Midnight cue skin · Bronze profile frame". Pure.
 * Step353 batch5 decision: the coin denomination is NOT
 * printed - coins are hidden/dormant in the UI, so
 * promising "250 Coins" would promise a currency the
 * player cannot see or spend. A coins-only tier reads
 * as a tier reward at season end (true, denomination
 * hidden) until Sir unhides coins or rules otherwise.
 */
export function rewardText(reward) {
    if (!reward) {
        return "No reward for this tier.";
    }
    const parts = [];
    const hasCoins = Number.isFinite(reward.coins) &&
        reward.coins > 0;
    if (reward.cueSkin) {
        const label = CUE_SKIN_LABELS[reward.cueSkin] ||
            humaniseId(reward.cueSkin);
        if (label) {
            parts.push(`${label} cue skin`);
        }
    }
    if (reward.frame) {
        // The frame is persisted at rollover (migration 073)
        // and owned frames are named in YOUR FRAMES below,
        // where each can be equipped (Step445A). Its human
        // name is shown so the player knows which frame the
        // tier earns - never the raw id.
        const label = FRAME_LABELS[reward.frame] ||
            humaniseId(reward.frame);
        if (label) {
            parts.push(`${label} profile frame`);
        }
    }
    if (parts.length > 0) {
        return parts.join(" · ");
    }
    return hasCoins
        ? "Tier reward at season end"
        : "No reward for this tier.";
}

/** "Gold profile frame · Season 2026-11". Pure, display only. */
export function ownedFrameText(frame) {
    if (!frame || typeof frame.frameId !== "string" ||
        typeof frame.seasonId !== "string" ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(frame.seasonId)) {
        return "";
    }
    const label = FRAME_LABELS[frame.frameId] ||
        humaniseId(frame.frameId);
    return label
        ? `${label} profile frame · Season ${frame.seasonId}`
        : "";
}

/** Tier bands, in the order the server lists them. */
export const TIER_ORDER = Object.freeze([
    "BRONZE", "SILVER", "GOLD", "DIAMOND"
]);

export default class SeasonsView {

    /**
     * @param {object} options
     * @param {object} options.ws5Client - getSeason()/getMySeason()
     * @param {Function} [options.onBack]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            ws5Client = null,
            onBack = null,
            onNavigate = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.ws5Client = ws5Client;
        this.onBack = onBack;
        this.onNavigate = onNavigate;
        this.doc = doc;

        this.season = null;
        this.me = null;
        this.state = "idle";
        this.error = null;
        this.meError = null;
        this._pending = null;
        this._frameBusy = false;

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

    _build() {
        ensureStyle(this.doc);
        const el = (t, c, x) => this._el(t, c, x);
        // Wave 26 B10 page chrome.
        this._page = protoPage(this.doc, {
            title: "Seasons",
            onBack: () => {
                if (typeof this.onBack === "function") {
                    this.onBack();
                }
            },
            onWallet: typeof this.onNavigate === "function"
                ? () => this.onNavigate("wallet") : null,
            onNotifications:
                typeof this.onNavigate === "function"
                    ? () => this.onNavigate("notifications")
                    : null
        });
        this.element = this._page.root;
        this.element.className += " p3d-seasons";
        this.backButton = this._page.backButton;
        this.card = this._page.body;
        this.card.className += " p3d-panel p3d-seasons__card";
        this.bodyEl = el("div", "c p3d-seasons__body");
        this.statusEl = el("div", "t sm m p3d-seasons__status");
        this.statusEl.setAttribute?.("aria-live", "polite");
        this.card.append(this.bodyEl, this.statusEl);
        this._render();
    }

    /** Wallet pill figures from the shell (server text). */
    setBalances(balances = {}) {
        if (this._page) this._page.setBalances(balances);
    }

    mount(parent) {
        if (parent && this.element) {
            parent.appendChild(this.element);
        }
        return this.element;
    }

    _status(text, tone = "") {
        if (!this.statusEl) {
            return;
        }
        this.statusEl.textContent = text || "";
        // Step370: keep the proto text classes the element
        // was built with - resetting to the status class
        // alone dropped "t sm m" on the first status write.
        this.statusEl.className = "t sm m p3d-seasons__status" +
            (tone ? ` p3d-seasons__status--${tone}` : "");
    }

    /**
     * Refetches the season and the player's place in it.
     * Never throws: a failed call leaves an error line, not a
     * crash, and the other half still renders when it loaded.
     */
    refresh() {
        if (this._pending) {
            return this._pending;
        }
        if (!this.ws5Client ||
            typeof this.ws5Client.getSeason !== "function" ||
            typeof this.ws5Client.getMySeason !== "function") {
            this.state = "error";
            this.error = "NO_CLIENT";
            this._render();
            return Promise.resolve({ ok: false, reason: "NO_CLIENT" });
        }
        // Step453C: re-entry keeps the season on screen
        // during the fresh read (no loading flash/scroll
        // reset); first load still shows loading.
        const stale = this.state === "idle" && this.season;
        if (!stale) {
            this.state = "loading";
            this._render();
        }
        this._pending = (async () => {
            let season = null;
            let me = null;
            try {
                season = await this.ws5Client.getSeason();
            } catch {
                season = null;
            }
            try {
                me = await this.ws5Client.getMySeason();
            } catch {
                me = null;
            }
            if (!season || !season.ok) {
                if (stale) {
                    this._status(
                        "Couldn't refresh the season. " +
                        "Showing the last one.", "bad");
                    return { ok: false, reason:
                        (season && season.reason) ||
                        "REQUEST_FAILED" };
                }
                this.state = "error";
                this.error = (season && season.reason) || "REQUEST_FAILED";
                this._status(
                    `Could not load the season: ${this.error}`, "bad");
                this._render();
                return { ok: false, reason: this.error };
            }
            this.season = season;
            this.error = null;
            if (!me || !me.ok) {
                this.me = null;
                this.meError = (me && me.reason) || "REQUEST_FAILED";
            } else {
                this.me = me;
                this.meError = null;
            }
            this.state = "idle";
            this._status("", "");
            this._render();
            return { ok: true };
        })().finally(() => {
            this._pending = null;
        });
        return this._pending;
    }

    /**
     * Step445A: equip / clear the profile frame. The server
     * is the only judge of ownership - this sends the id and
     * renders the answer; a refusal leaves the current frame
     * exactly as it was and says so in the status line.
     */
    async _equipFrame(frameId) {
        if (this._frameBusy || !this.ws5Client ||
            typeof this.ws5Client.equipFrame !== "function") {
            return { ok: false, reason: "NO_CLIENT" };
        }
        const prevEquipped = this.me &&
            typeof this.me.equippedFrame === "string"
            ? this.me.equippedFrame : null;
        this._frameBusy = true;
        this._render();
        let result = null;
        try {
            result = await this.ws5Client.equipFrame(frameId);
        } catch {
            result = null;
        }
        this._frameBusy = false;
        if (!result || !result.ok) {
            const reason = (result && (result.reason ||
                result.error)) || "REQUEST_FAILED";
            this._status(reason === "FRAME_NOT_OWNED"
                ? "That frame is not in your collection."
                : `Could not change your frame: ${reason}`,
            "bad");
            this._render();
            const failedId = frameId || prevEquipped;
            const failed = failedId && this.bodyEl
                ? this.bodyEl.querySelector?.(
                    `[data-frame-id="${failedId}"]`)
                : null;
            if (failed && typeof failed.focus === "function") {
                // Step452C: preventScroll - refocus must not
                // yank the page scroll (probe 180->514).
                try { failed.focus({ preventScroll: true }); }
                catch { failed.focus(); }
            }
            return { ok: false, reason };
        }
        if (this.me) {
            this.me = { ...this.me,
                equippedFrame: result.equipped ?? frameId };
        }
        this._status(frameId
            ? "Frame equipped - it now rings your profile " +
              "avatar."
            : "Frame removed from your profile avatar.", "");
        this._render();
        // Step447C cycle16: _render() rebuilt the row, so
        // focus fell to BODY. Land it on the same frame's
        // new REMOVE/EQUIP control (keyboard/switch users
        // keep their place; scroll follows focus).
        const focusId = frameId || prevEquipped;
        const target = focusId && this.bodyEl
            ? this.bodyEl.querySelector?.(
                `[data-frame-id="${focusId}"]`)
            : null;
        if (target && typeof target.focus === "function") {
            try { target.focus({ preventScroll: true }); }
            catch { target.focus(); }
        }
        return { ok: true, equipped: frameId };
    }

    // Step447D cycle16: EQUIP/REMOVE (Step445A) rebuilt
    // the whole body on every render - busy, success,
    // refusal and refresh alike - so focus fell to <body>
    // and a keyboard player lost their place in YOUR
    // FRAMES. Capture the focused frame button's label,
    // restore its rebuilt equivalent (Equip X becomes
    // Remove X and back); while the busy render disables
    // it, keep the label pending for the final render.
    _captureFrameFocus() {
        const doc = this.doc;
        const a = doc && doc.activeElement;
        if (!a || a === doc.body || !this.bodyEl ||
                typeof this.bodyEl.contains !== "function" ||
                !this.bodyEl.contains(a) ||
                typeof a.getAttribute !== "function") {
            return this._pendingFocusLabel || null;
        }
        return a.getAttribute("aria-label") ||
            this._pendingFocusLabel || null;
    }

    _restoreFrameFocus(label) {
        if (!label || !this.bodyEl ||
                typeof this.bodyEl.querySelectorAll !==
                    "function") {
            return;
        }
        const doc = this.doc;
        if (doc && doc.activeElement &&
                doc.activeElement !== doc.body &&
                this.bodyEl.contains(doc.activeElement)) {
            this._pendingFocusLabel = null;
            return;
        }
        const swapped = label.startsWith("Equip ")
            ? label.replace(/^Equip (.+) on your avatar$/,
                "Remove $1 from your avatar")
            : label.replace(/^Remove (.+) from your avatar$/,
                "Equip $1 on your avatar");
        const buttons = [...this.bodyEl.querySelectorAll(
            ".p3d-seasons__frame-btn")];
        const target = buttons.find((b) =>
            b.getAttribute("aria-label") === label ||
            b.getAttribute("aria-label") === swapped) || null;
        if (target && !target.disabled &&
                typeof target.focus === "function") {
            this._pendingFocusLabel = null;
            try { target.focus({ preventScroll: true }); }
            catch { target.focus(); }
        } else if (target) {
            // Busy render: button exists but disabled.
            this._pendingFocusLabel = label;
        } else if (this.state !== "loading" &&
                this.statusEl &&
                typeof this.statusEl.focus === "function") {
            // Frame row gone (refresh dropped it): land on
            // the status line, never silently on <body>.
            this._pendingFocusLabel = null;
            this.statusEl.setAttribute?.("tabindex", "-1");
            try {
                this.statusEl.focus({ preventScroll: true });
            } catch { this.statusEl.focus(); }
        } else {
            this._pendingFocusLabel = label;
        }
    }

    _render() {
        if (!this.bodyEl) {
            return;
        }
        const focusLabel = this._captureFrameFocus();
        const el = (t, c, x) => this._el(t, c, x);
        // Step453C: rebuild clamped scroll 180->0 P+L.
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
        this._restoreScroll453 = restoreScroll;
        clearNode(this.bodyEl);

        if (this.state === "loading") {
            this.bodyEl.appendChild(
                el("div", "emp p3d-seasons__line",
                    "Loading the season…"));
            this._restoreFrameFocus(focusLabel);
            this._restoreScroll453?.();
            return;
        }

        if (this.state === "error" || !this.season) {
            // Step447C cycle16: retry in place, like every
            // sibling scope page - "try again from the lobby"
            // sent the player away with no way back here.
            const emp = protoEmpty(this.doc, "crest",
                "The season could not be loaded.",
                "Check your connection and try again.");
            this.retryButton = el("button",
                "b s l p3d-btn p3d-seasons__retry", "RETRY");
            this.retryButton.type = "button";
            this.retryButton.addEventListener("click", () => {
                // Step451C cycle19: RETRY focus restored on
                // re-fail (loading render drops it to BODY),
                // like every sibling scope page.
                this._retryFocus = true;
                this.refresh();
            });
            emp.appendChild(this.retryButton);
            this.bodyEl.appendChild(emp);
            if (this._retryFocus) {
                this._retryFocus = false;
                this.retryButton.focus?.();
            }
            this._restoreFrameFocus(focusLabel);
            this._restoreScroll453?.();
            return;
        }

        const me = this.me;
        const myTier = me && typeof me.tier === "string"
            ? me.tier : null;

        // ---- seasonHead ----
        const head = el("div", "cut gd pad r sb wr");
        const headMid = el("div", "c f1");
        setVar(headMid, "--g", ".5em");
        headMid.style.minWidth = "16em";
        const titleRow = el("span", "r");
        setVar(titleRow, "--g", ".6em");
        const title = el("span", "p3d-seasons__line--big p3d-seasons__straight",
            `Season ${this.season.seasonId || ""}`);
        setVar(title, "--z", "2.2em");
        titleRow.append(title, protoTag(this.doc,
            myTier ? `${tierName(myTier)} tier` : "This season", "g"));
        headMid.appendChild(titleRow);
        const progressRow = el("span", "r");
        setVar(progressRow, "--g", ".7em");
        const tierIndex = myTier
            ? TIER_ORDER.indexOf(myTier) : -1;
        const bar = el("span", "br f1");
        setVar(bar, "--v", tierIndex >= 0
            ? `${Math.round(((tierIndex + 1) / TIER_ORDER.length) * 100)}%`
            : "0%");
        bar.appendChild(el("i"));
        progressRow.append(bar, el("span", "t sm m",
            me && me.rating !== undefined && me.rating !== null
                ? `${tierName(myTier)} · ${me.rating} rating`
                : "Rating resets to 1000 at season end"));
        headMid.appendChild(progressRow);
        headMid.appendChild(el("span",
            "t sm m p3d-seasons__line p3d-seasons__dim",
            "At season end your visible rating resets to 1000. " +
            "Rewards are paid for the tier you finish in."));

        const ends = formatSeasonEnd(this.season.endsAt);
        const endsBox = el("div", "c");
        setVar(endsBox, "--g", ".4em");
        endsBox.style.alignItems = "flex-end";
        const endsValue = el("span", "p3d-seasons__straight",
            ends || "—");
        setVar(endsValue, "--z", "1.6em");
        endsBox.append(endsValue); // value already reads "Ends …"

        head.append(protoIcon(this.doc, "crest", 5.4),
            headMid, endsBox);
        this.bodyEl.appendChild(head);

        // ---- pass row: no pass exists, say what does ----
        const passRow = el("div", "r sb wr");
        setVar(passRow, "--g", ".6em");
        passRow.appendChild(el("span", "lb p3d-seasons__pass",
            "Season Pass · SOON — no pass to buy. " +
            "Tier rewards are free; finish in a tier to earn it."));
        if (me && !this.meError) {
            passRow.appendChild(protoTag(this.doc,
                `Your tier: ${tierName(myTier)}`, "g"));
        }
        this.bodyEl.appendChild(passRow);

        // ---- tier track (real tiers + rewards) ----
        const rewards = (this.season.rewards &&
            typeof this.season.rewards === "object")
            ? this.season.rewards : {};
        const track = el("div", "trk2");
        let shown = 0;
        TIER_ORDER.forEach((tier, i) => {
            if (!rewards[tier]) return;
            shown += 1;
            const mine = myTier === tier;
            const done = tierIndex > i;
            const cell = el("div",
                `tier${mine ? " cur" : done ? " done" : ""}`);
            cell.appendChild(el("span", "no", tier));
            const rw = el("div",
                `rw cut c ce p3d-seasons__reward` +
                (mine ? " cl p3d-seasons__reward--mine" : ""));
            setVar(rw, "--g", ".4em");
            // Step397: tier card art is the frame sequence
            // itself (Bronze->Diamond visibly different),
            // not one identical gold crest for every tier.
            const frameWrap = el("span",
                "p3d-seasons__tier-frame");
            frameWrap.style.position = "relative";
            frameWrap.style.width = "3.6em";
            frameWrap.style.height = "3.6em";
            frameWrap.style.flex = "none";
            frameWrap.style.display = "inline-flex";
            const frameDisc = el("span",
                "p3d-seasons__frame-disc", "8");
            frameDisc.style.position = "absolute";
            frameDisc.style.inset = "17%";
            frameDisc.style.borderRadius = "50%";
            frameDisc.style.display = "grid";
            frameDisc.style.placeItems = "center";
            frameDisc.style.background =
                "radial-gradient(circle at 35% 30%," +
                "#2e4a3a,#0a1a12)";
            frameDisc.style.color = "#edeFE8";
            frameDisc.style.fontWeight = "800";
            const frameArt = el("span",
                "p3d-seasons__frame-art");
            frameArt.style.position = "absolute";
            frameArt.style.inset = "0";
            paintFrame(frameArt,
                `frame-${String(tier).toLowerCase()}`);
            frameWrap.append(frameDisc, frameArt);
            rw.appendChild(frameWrap);
            const tierTitle = el("span", "h",
                tierName(tier) + (mine ? " · your tier" : ""));
            setVar(tierTitle, "--z", "1.3em");
            rw.appendChild(tierTitle);
            rw.appendChild(el("span",
                "t sm m p3d-seasons__line p3d-seasons__dim",
                rewardText(rewards[tier])));
            cell.appendChild(rw);
            track.appendChild(cell);
        });
        if (shown === 0) {
            this.bodyEl.appendChild(el("div",
                "t sm m p3d-seasons__line p3d-seasons__dim",
                "No tier rewards listed for this season."));
        } else {
            this.bodyEl.appendChild(track);
        }

        // ---- two columns: earn XP / your season + frames ----
        const two = el("div", "two");
        const left = el("div", "c");
        left.appendChild(protoSec(this.doc, "Earn XP"));
        const xpList = el("div", "lst");
        for (const [icon, label, xp] of [
            ["cueball", "Play any match", XP_PER_MATCH],
            ["ball8", "Win a match (bonus)", XP_WIN_BONUS]
        ]) {
            const row = el("div", "li");
            const value = el("span", "lm p3d-seasons__straight", `+${xp} XP`);
            setVar(value, "--z", "1.6em");
            row.append(protoIcon(this.doc, icon, 3.2),
                el("span", "f1 nm", label), value);
            xpList.appendChild(row);
        }
        left.appendChild(xpList);
        left.appendChild(el("p", "t sm m",
            "Higher stakes earn more XP. XP raises your level, " +
            "not your rating."));
        two.appendChild(left);

        const right = el("div", "c");
        right.appendChild(protoSec(this.doc, "Your season"));
        if (this.meError || !me) {
            right.appendChild(el("div",
                "t m p3d-seasons__line",
                "Your season could not be loaded. " +
                "The season above is still current."));
        } else {
            const mine = el("div",
                "cut gd pad c p3d-seasons__reward " +
                "p3d-seasons__reward--mine");
            mine.appendChild(el("span", "lb",
                "Your tier reward at season end"));
            const rewardLine = el("span",
                "go p3d-seasons__line p3d-seasons__gold p3d-seasons__straight",
                rewardText(me.reward));
            setVar(rewardLine, "--z", "1.7em");
            mine.appendChild(rewardLine);
            mine.appendChild(el("span", "t sm m",
                `Season ${me.seasonId || this.season.seasonId || ""}`));
            right.appendChild(mine);

            right.appendChild(protoSec(this.doc, "YOUR FRAMES"));
            // Step395: frame art in sequence Bronze -> Diamond
            // (then season), name + season text kept.
            // Step450D cycle18: the same tier frame earned in
            // two seasons is two grant rows (UNIQUE user+season)
            // but ONE frame - listing both rows showed two
            // IN USE tags and two REMOVE buttons for the single
            // equipped frame. Group by frameId, seasons kept
            // as provenance in the line.
            const ownedById = new Map();
            if (Array.isArray(me.ownedFrames)) {
                for (const frame of me.ownedFrames) {
                    if (!ownedFrameText(frame)) continue;
                    const group = ownedById.get(frame.frameId) ||
                        { frame, seasons: [] };
                    if (!group.seasons.includes(frame.seasonId)) {
                        group.seasons.push(frame.seasonId);
                    }
                    ownedById.set(frame.frameId, group);
                }
            }
            const owned = [...ownedById.values()]
                .map((group) => {
                    const seasons = group.seasons.slice().sort();
                    const base = ownedFrameText({
                        ...group.frame, seasonId: seasons[0]
                    });
                    return {
                        frame: group.frame,
                        line: seasons.length > 1
                            ? base.replace(
                                `Season ${seasons[0]}`,
                                `Seasons ${seasons.join(", ")}`)
                            : base
                    };
                })
                .sort((a, b) =>
                    frameRank(a.frame.frameId) -
                        frameRank(b.frame.frameId) ||
                    a.line.localeCompare(b.line));
            if (owned.length === 0) {
                right.appendChild(el("div",
                    "t sm m p3d-seasons__line p3d-seasons__dim",
                    "No season frames yet. Finish a season to " +
                    "earn your tier's profile frame."));
            } else {
                const list = el("div", "lst");
                for (const { frame, line } of owned) {
                    const row = el("div", "li p3d-seasons__reward");
                    const wrap = el("span",
                        "p3d-seasons__frame-wrap");
                    wrap.style.position = "relative";
                    wrap.style.width = "3.6em";
                    wrap.style.height = "3.6em";
                    wrap.style.flex = "none";
                    wrap.style.display = "inline-flex";
                    const disc = el("span",
                        "p3d-seasons__frame-disc", "8");
                    disc.style.position = "absolute";
                    disc.style.inset = "17%";
                    disc.style.borderRadius = "50%";
                    disc.style.display = "grid";
                    disc.style.placeItems = "center";
                    disc.style.background =
                        "radial-gradient(circle at 35% 30%," +
                        "#2e4a3a,#0a1a12)";
                    disc.style.color = "#edeFE8";
                    disc.style.fontWeight = "800";
                    const art = el("span",
                        "p3d-seasons__frame-art");
                    art.style.position = "absolute";
                    art.style.inset = "0";
                    paintFrame(art, frame.frameId);
                    wrap.append(disc, art);
                    row.append(wrap,
                        el("span", "f1 nm", line));
                    // Step445A: every row here is a frame the
                    // server says this player earned, so each
                    // can be equipped; the one in use says so
                    // and can be removed. No row, no button -
                    // an unearned frame is never offered.
                    const equippedId = me &&
                        typeof me.equippedFrame === "string"
                        ? me.equippedFrame : null;
                    const canEquip = this.ws5Client &&
                        typeof this.ws5Client.equipFrame ===
                            "function";
                    if (frame.frameId === equippedId) {
                        row.className +=
                            " p3d-seasons__frame--in-use";
                        row.appendChild(protoTag(
                            this.doc, "IN USE", "g"));
                        const remove = el("button",
                            "b q p3d-seasons__frame-btn " +
                            "p3d-seasons__frame-remove",
                            "REMOVE");
                        remove.type = "button";
                        remove.disabled = this._frameBusy ||
                            !canEquip;
                        remove.setAttribute?.("aria-label",
                            `Remove ${line} from your avatar`);
                        remove.setAttribute?.("data-frame-id",
                            frame.frameId);
                        remove.addEventListener("click",
                            () => this._equipFrame(null));
                        row.appendChild(remove);
                    } else {
                        const equip = el("button",
                            "b q p3d-seasons__frame-btn " +
                            "p3d-seasons__frame-equip",
                            "EQUIP");
                        equip.type = "button";
                        equip.disabled = this._frameBusy ||
                            !canEquip;
                        equip.setAttribute?.("aria-label",
                            `Equip ${line} on your avatar`);
                        equip.setAttribute?.("data-frame-id",
                            frame.frameId);
                        equip.addEventListener("click",
                            () => this._equipFrame(
                                frame.frameId));
                        row.appendChild(equip);
                    }
                    list.appendChild(row);
                }
                right.appendChild(list);
            }
        }
        two.appendChild(right);
        this.bodyEl.appendChild(two);
        this._restoreFrameFocus(focusLabel);
            this._restoreScroll453?.();
    }


}
