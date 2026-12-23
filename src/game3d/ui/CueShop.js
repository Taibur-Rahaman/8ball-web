import { slotUrl } from "./branding.js";
import { formatUsdt } from "../../shared/money.js";
import { paintCuePreview } from "./cuePainting.js";
import { cuePalette } from "./cuePalettes.js";
import {
    setVar, protoSec, protoTag, protoIcon, protoEmpty
} from "./protoPage.js";

// ============================================================
// THE CUE SHOP, IN THE PROFILE (2026-12-08)
// ============================================================
//
// The owner asked that a player can choose and buy cue skins from
// their profile. This is that section: every skin with a picture,
// its price, and one button - BUY, USE, or the words IN USE.
//
// ---- DISPLAY AND INPUT ONLY ----
// The list, the prices, what is owned and what is in use all come
// from GET /api/cues and are drawn as sent. A tap sends a skin id.
// Nothing here knows the balance, takes a price off anything or
// marks a skin as owned on its own: after a purchase or a choice
// the list is fetched again and drawn from the server's answer.
//
// ---- BUYING TAKES TWO TAPS ----
// It spends real money, so the first tap turns BUY into CONFIRM
// and the second one buys. The confirm lapses after a few seconds
// or when another card is tapped.
//
// A skin is a look. It never changes how the cue plays, and the
// section says so.

const STYLE_ID = "pool3d-cueshop-style";

/**
 * A cue at this price or more wears the PREMIUM tag. A label on the
 * card and nothing else; the price itself is the server's.
 */
const PREMIUM_FROM_UNITS = 3_000_000;

/** How long a CONFIRM waits for its second tap. */
export const CONFIRM_MS = 5000;

const CSS = `
.p3d-cues__note {
    font-size: clamp(11px, 0.95vw, 13px);
    opacity: 0.7;
    margin: -4px 0 10px;
}
.p3d-cues__grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: clamp(8px, 1vw, 12px);
}
.p3d-cue {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: clamp(10px, 1vw, 14px);
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.045);
    border: 1px solid rgba(255, 255, 255, 0.09);
    min-width: 0;
}
.p3d-cue--equipped {
    border-color: rgba(198, 255, 90, 0.6);
    background: rgba(198, 255, 90, 0.06);
}
.p3d-cue__picture {
    position: relative;
    border-radius: 10px;
    background:
        radial-gradient(90% 140% at 30% 0%, rgba(255, 255, 255, 0.10) 0%, rgba(255, 255, 255, 0) 60%),
        linear-gradient(180deg, #14181d 0%, #07090b 100%);
    border: 1px solid rgba(255, 255, 255, 0.07);
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 9px;
    padding: 12px 12px 11px;
    overflow: hidden;
}
.p3d-cue__picture canvas {
    width: 100%;
    display: block;
    filter: drop-shadow(0 3px 3px rgba(0, 0, 0, 0.7));
}
.p3d-cue__detail { height: 30px; }
.p3d-cue__whole { height: 9px; opacity: 0.95; }
.p3d-cue__swatch { width: 100%; height: 8px; border-radius: 999px; }
.p3d-cue__tier {
    position: absolute;
    top: 6px;
    right: 8px;
    padding: 2px 7px;
    border-radius: 999px;
    font: 800 9px/1.5 system-ui, sans-serif;
    letter-spacing: 0.12em;
    color: #1a1305;
    background: linear-gradient(180deg, #ffe9a6 0%, #d9b24a 100%);
}
.p3d-cue__picture--tier { padding-top: 28px; }
.p3d-cue--premium { border-color: rgba(217, 178, 74, 0.38); }
.p3d-cue__row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-width: 0;
}
.p3d-cue__name {
    font: 800 clamp(13px, 1.2vw, 16px)/1.15 system-ui, sans-serif;
    overflow-wrap: anywhere;
}
.p3d-cue__price {
    margin-top: 3px;
    font-size: clamp(11px, 0.95vw, 13px);
    opacity: 0.72;
}
.p3d-cue__action.p3d-btn { min-height: 44px; min-width: 96px; padding: 10px 14px; flex: 0 0 auto; }
.p3d-cue__inuse {
    flex: 0 0 auto;
    min-width: 96px;
    text-align: center;
    padding: 6px 10px;
    border-radius: 999px;
    font: 800 11px/1.6 system-ui, sans-serif;
    letter-spacing: 0.1em;
    color: #C6FF5A;
    border: 1px solid rgba(198, 255, 90, 0.55);
}
.p3d-cues__message {
    min-height: 20px;
    margin-top: 10px;
    font-size: clamp(12px, 1vw, 14px);
}
.p3d-cues__message--good { color: #C6FF5A; }
.p3d-cues__message--bad { color: #FF9A9A; }
@media (max-width: 620px) {
    .p3d-cues__grid { grid-template-columns: minmax(0, 1fr); }
}

/* Step 328 Batch C: design compact cue rows (~52px, ~7 visible)
   instead of ~150px cards (2/fold); rounded green-black, lime
   #c6ff5a. Same DOM/buttons/prices - layout only. The hero keeps
   its branding art but stops eating the fold. */
.px .p3d-cues { display:flex; flex-direction:column; gap:8px; }
.px .p3d-cues .sec .h { font-size:14px; letter-spacing:.1em; }
.px .p3d-cues .p3d-cues__note { margin:0; font-size:12.5px; }
.px .p3d-cues > .cut.on { display:flex; align-items:center; gap:14px;
    padding:10px 14px; border-radius:16px; clip-path:none;
    background-color:#141b11; border:1px solid rgba(198,255,90,.4);
    min-height:72px; }
.px .p3d-cues > .cut.on::before { display:none; }
.px .p3d-cues > .cut.on .f1 { min-width:0 !important; }
.px .p3d-cues > .cut.on .cq { aspect-ratio:auto; height:34px; }
.px .p3d-cues > .cut.on .h { font-size:19px; }
.px .p3d-cues > .cut.on .lb { font-size:11px; }
.px .p3d-cues > .cut.on .t { font-size:12.5px; line-height:1.35; }
.px .p3d-cues .p3d-cues__grid { display:flex; flex-direction:column; gap:6px; }
.px .p3d-cues .p3d-cue { display:grid; align-items:center; column-gap:12px;
    grid-template-columns:118px minmax(0,1fr) auto;
    min-height:52px; padding:6px 10px; border-radius:12px;
    clip-path:none; background:#141b11;
    border:1px solid rgba(237,239,232,.08); }
.px .p3d-cues .p3d-cue::before { display:none; }
.px .p3d-cues .p3d-cue--equipped { border-color:rgba(198,255,90,.55);
    background:#18220f; }
.px .p3d-cues .p3d-cue__picture { padding:5px 8px; gap:0; border-radius:9px;
    background:linear-gradient(180deg,#20291a,#0d120d); }
.px .p3d-cues .p3d-cue__picture--tier { padding-top:5px; }
.px .p3d-cues .p3d-cue__detail { height:26px; }
.px .p3d-cues .p3d-cue__whole { display:none; }
.px .p3d-cues .p3d-cue__tier { top:2px; right:4px; font-size:7px; padding:1px 5px; }
.px .p3d-cues .p3d-cue .r.sb { min-width:0; }
.px .p3d-cues .p3d-cue__name { font-size:15px; white-space:nowrap;
    overflow:hidden; text-overflow:ellipsis; }
.px .p3d-cues .p3d-cue > .r.sb .tg { display:none; }
.px .p3d-cues .p3d-cue .tg { height:20px; padding:0 7px; border-radius:999px;
    font-size:10px; }
.px .p3d-cues .p3d-cue__row { gap:10px; flex-wrap:nowrap; }
.px .p3d-cues .p3d-cue__price { margin:0; font-size:13px; white-space:nowrap; }
.px .p3d-cues .p3d-cue__price .am { font-size:15px; color:#f7d250; }
.px .p3d-cues .p3d-cue__action.p3d-btn { min-height:44px; min-width:72px;
    padding:0 14px; font-size:13px; border-radius:10px;
    clip-path:none; }
.px .p3d-cues .p3d-cue__inuse { min-width:72px; padding:9px 10px; font-size:11px;
    color:#0b0f05; background:#c6ff5a; border-color:#c6ff5a; }
.px .p3d-cues .p3d-cues__message { min-height:0; margin:0; font-size:12.5px; }
@media (max-width:560px) {
    .px .p3d-cues .p3d-cue { grid-template-columns:88px minmax(0,1fr) auto;
        column-gap:9px; padding:6px 8px; }
    .px .p3d-cues > .cut.on .t { display:none; }
    .px .p3d-cues .p3d-cue__action.p3d-btn, .p3d-cue__inuse { min-width:60px; }
}
@media (min-width:700px) and (max-height:560px) {
    .px .p3d-cues { display:grid; column-gap:14px; row-gap:7px;
        grid-template-columns:1fr 1.25fr; align-items:start; }
    .px .p3d-cues > .sec:first-child,
    .px .p3d-cues__note { grid-column:1; }
    .px .p3d-cues > .cut.on { grid-column:1; grid-row:3 / span 6;
        min-height:150px; align-items:flex-start;
        flex-direction:column; justify-content:center; }
    .px .p3d-cues > .sec:not(:first-child),
    .px .p3d-cues .p3d-cues__grid,
    .px .p3d-cues__message { grid-column:2; }
    .px .p3d-cues .p3d-cues__grid { display:flex; }
}
/* Step340 batch5A (FinalCuesP/L): price/USE button 44px
   (design 62x44), name 14.5px, preview hero taller
   (design preview card ~140px P), entrance/press. */
.px .p3d-cues .p3d-cue__name { font-size:14.5px; }
.px .p3d-cues > .cut.on { min-height:112px; }
.px .p3d-cues > .cut.on .cq { height:52px; }
.px .p3d-cues { animation:p3d-cues-in .28s ease-out; }
@keyframes p3d-cues-in { from { opacity:0;
    transform:translateY(8px); } }
.px .p3d-cues .p3d-cue__action.p3d-btn:active {
    transform:scale(.96); }
.px .p3d-cues .p3d-cue__action.p3d-btn {
    transition:transform .14s ease-out; }
@media (prefers-reduced-motion: reduce) {
    .px .p3d-cues { animation:none; }
    .px .p3d-cues .p3d-cue__action.p3d-btn {
        transition:none; } }
@media (min-width:900px) {
    /* Desktop = phone-landscape design, two row columns. */
    .px .p3d-cues .p3d-cues__grid { display:grid;
        grid-template-columns:1fr 1fr; gap:8px; }
}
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

/** What the player reads when a purchase or a choice is refused. */
export function cueMessage(reason, { shortfallUnits = null } = {}) {

    switch (reason) {
        case "INSUFFICIENT_BALANCE":
            return Number.isSafeInteger(shortfallUnits) && shortfallUnits > 0
                ? `Not enough balance. You need ${formatUsdt(shortfallUnits)} more - add funds in your wallet.`
                : "Not enough balance. Add funds in your wallet.";
        case "ALREADY_OWNED":
            return "You already own this cue.";
        case "NOT_OWNED":
            return "You don't own this cue yet.";
        case "UNKNOWN_SKIN":
            return "That cue is no longer in the shop.";
        case "UNAUTHENTICATED":
            return "Please sign in again.";
        case "TIMEOUT":
        case "NETWORK":
            return "Couldn't reach the server. Check below whether the cue is yours - a cue is never charged twice.";
        default:
            return "That didn't work. Nothing was charged.";
    }

}

/** { by: "STREAK"|"LEAGUE", needs } from the server, or null. */
export function earnedOf(value) {

    if (!value || typeof value !== "object") {
        return null;
    }

    const by = value.by === "STREAK" || value.by === "LEAGUE" ? value.by : null;
    const needs = Number.isInteger(value.needs) && value.needs > 0 ? value.needs : null;

    return by && needs ? { by, needs } : null;

}

/** The short line under an earned cue's name. */
export function earnedLabel(earned) {
    return earned.by === "STREAK"
        ? `${earned.needs}-day streak`
        : `League top ${earned.needs}`;
}

/** The sentence a tap on HOW says. */
export function earnedHow(earned) {
    return earned.by === "STREAK"
        ? `Come in ${earned.needs} days in a row to earn this cue. It can't be bought.`
        : `Finish a week in the league's top ${earned.needs} to earn this cue. It can't be bought.`;
}

export default class CueShop {

    /**
     * @param {object} options
     * @param {object} options.cuesClient - list / purchase / equip
     * @param {(skinId: string) => void} [options.onEquipped] - the cue in use changed
     * @param {() => void} [options.onPurchased] - the balance changed
     * @param {Document} [options.document]
     * @param {Function} [options.setTimeout]
     * @param {Function} [options.clearTimeout]
     */
    constructor(options = {}) {

        const {
            cuesClient = null,
            onEquipped = null,
            onPurchased = null,
            document: doc = (typeof document !== "undefined" ? document : null),
            // wrapped: a browser's timers refuse to be called as
            // another object's methods ("Illegal invocation")
            setTimeout: setTimer = (typeof setTimeout === "function"
                ? (fn, ms) => setTimeout(fn, ms) : null),
            clearTimeout: clearTimer = (typeof clearTimeout === "function"
                ? (id) => clearTimeout(id) : null)
        } = options;

        this.cuesClient = cuesClient;
        this.onEquipped = onEquipped;
        this.onPurchased = onPurchased;
        this.doc = doc;
        this._setTimer = setTimer;
        this._clearTimer = clearTimer;

        /** The server's list, as last sent. */
        this.skins = [];
        this.equipped = null;

        // "idle" | "loading" | "ready" | "error"
        this.state = "idle";

        /** The skin whose BUY was tapped once and is waiting for its confirm. */
        this.confirming = null;
        this._confirmTimer = null;

        /** True while a purchase or a choice is on its way. */
        this.busy = false;

        this.message = "";
        this.messageKind = "";

        this.buttons = {};
        this.element = null;

        /** skin id -> its two pictures, painted once. */
        this._pictures = new Map();

        if (this.doc) {
            ensureStyle(this.doc);
            this.element = this._el("div", "p3d-section p3d-cues");
            this._render();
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

    /** Fetches the list and draws it. Never throws. */
    async refresh() {

        if (!this.cuesClient) {
            this.state = "error";
            this._render();
            return null;
        }

        if (this.state !== "ready") {
            this.state = "loading";
            this._render();
        }

        let result = null;

        try {
            result = await this.cuesClient.list();
        } catch {
            result = null;
        }

        if (!result || !result.ok || !Array.isArray(result.skins)) {
            this.state = "error";
            this._render();
            return null;
        }

        // Named fields only, as everywhere in the profile.
        this.skins = result.skins
            .filter((skin) => skin && typeof skin.id === "string")
            .map((skin) => ({
                id: skin.id,
                name: typeof skin.name === "string" ? skin.name : skin.id,
                priceUnits: Number.isSafeInteger(skin.priceUnits) ? skin.priceUnits : null,
                owned: skin.owned === true,
                equipped: skin.equipped === true,
                // An EARNED cue (2026-12-08): { by, needs } from the
                // server, or null for a cue that is free or for
                // sale. It has no price and no BUY button.
                earned: earnedOf(skin.earned)
            }));

        const previous = this.equipped;

        this.equipped = typeof result.equipped === "string" ? result.equipped : null;
        this.state = "ready";

        this._render();

        if (this.equipped && this.equipped !== previous &&
            typeof this.onEquipped === "function") {
            this.onEquipped(this.equipped);
        }

        return result;

    }

    _say(text, kind = "") {
        this.message = text;
        this.messageKind = kind;
    }

    _clearConfirm() {

        this.confirming = null;

        if (this._confirmTimer !== null && this._clearTimer) {
            this._clearTimer(this._confirmTimer);
        }

        this._confirmTimer = null;

    }

    /** A tap on a card's button. */
    async press(skinId) {

        if (this.busy) {
            return;
        }

        const skin = this.skins.find((s) => s.id === skinId);

        if (!skin || skin.equipped) {
            return;
        }

        if (skin.owned) {
            this._clearConfirm();
            await this._equip(skin);
            return;
        }

        // An earned cue is never bought: a tap on one the player
        // does not have yet says how it is earned, and sends nothing.
        if (skin.earned) {
            this._clearConfirm();
            this._say(earnedHow(skin.earned));
            this._render();
            return;
        }

        if (skin.priceUnits === null) {
            return;
        }

        // First tap: ask. Second tap on the same card: buy.
        if (this.confirming !== skin.id) {

            this._clearConfirm();
            this.confirming = skin.id;
            this._say(`Buy ${skin.name} for ${formatUsdt(skin.priceUnits)} from your balance? Tap CONFIRM.`);

            if (this._setTimer) {
                this._confirmTimer = this._setTimer(() => {
                    this._confirmTimer = null;
                    if (this.confirming === skin.id && !this.busy) {
                        this.confirming = null;
                        this._say("");
                        this._render();
                    }
                }, CONFIRM_MS);
            }

            this._render();

            return;

        }

        this._clearConfirm();
        await this._buy(skin);

    }

    async _buy(skin) {

        this.busy = true;
        this._say(`Buying ${skin.name}…`);
        this._render();

        let result = null;

        try {
            result = await this.cuesClient.purchase(skin.id);
        } catch {
            result = { ok: false, reason: "NETWORK" };
        }

        if (result && result.ok) {

            this._say(`${skin.name} is yours.`, "good");

            if (typeof this.onPurchased === "function") {
                this.onPurchased();
            }

            // Put it straight on the table: that is why it was bought.
            try {
                await this.cuesClient.equip(skin.id);
            } catch {
                // the list below shows what the server holds either way
            }

        } else {
            this._say(cueMessage(result && result.reason, result || {}), "bad");
        }

        this.busy = false;

        // Always from the server: owned or not is its answer, also
        // after a timeout, when the purchase may have gone through.
        await this.refresh();

    }

    async _equip(skin) {

        this.busy = true;
        this._say("");
        this._render();

        let result = null;

        try {
            result = await this.cuesClient.equip(skin.id);
        } catch {
            result = { ok: false, reason: "NETWORK" };
        }

        if (result && result.ok) {
            this._say(`Playing with ${skin.name}.`, "good");
        } else {
            this._say(cueMessage(result && result.reason), "bad");
        }

        this.busy = false;

        await this.refresh();

    }

    _picture(skin, hero = false) {

        const box = this._el("div", hero ? "cq" : "cq p3d-cue__picture");

        // The handle up close, where the work is, and the whole cue
        // under it.
        //
        // Painted once per skin and kept (2026-12-08): the shop is
        // redrawn on every tap, and repainting twelve pictures each
        // time froze a mid-range phone for a third of a second.
        let pictures = this._pictures.get(skin.id);

        if (!pictures) {

            pictures = { detail: null, whole: null };

            try {
                pictures.detail = paintCuePreview(this.doc, skin.id,
                    { width: 1100, height: 96, from: 0, to: 0.56 });
                pictures.whole = paintCuePreview(this.doc, skin.id,
                    { width: 1100, height: 30 });
            } catch {
                pictures = { detail: null, whole: null };
            }

            this._pictures.set(skin.id, pictures);

        }

        const { detail, whole } = pictures;

        if (skin.priceUnits !== null && skin.priceUnits >= PREMIUM_FROM_UNITS) {
            box.className += " p3d-cue__picture--tier";
            box.appendChild(this._el("div", "p3d-cue__tier", "PREMIUM"));
        }

        if (detail && whole) {
            detail.className = "p3d-cue__detail";
            whole.className = "p3d-cue__whole";
            box.appendChild(detail);
            box.appendChild(whole);
        } else {
            // no canvas here: a bar in the skin's colours
            const palette = cuePalette(skin.id);
            const swatch = this._el("div", "p3d-cue__swatch");
            swatch.style.background =
                `linear-gradient(90deg, ${palette.sleeve} 0 10%, ${palette.wrap} 10% 33%, ` +
                `${palette.forearm} 33% 52%, ${palette.shaft} 52% 96%, ${palette.tip} 96% 100%)`;
            box.appendChild(swatch);
        }

        return box;

    }

    _render() {

        if (!this.element) {
            return;
        }

        const el = (t, c, x) => this._el(t, c, x);

        if (typeof this.element.replaceChildren === "function") {
            this.element.replaceChildren();
        } else {
            this.element.children = [];
        }

        this.buttons = {};

        this.element.appendChild(protoSec(this.doc, "CUES"));
        this.element.appendChild(el("p", "t m p3d-cues__note",
            "Looks only. Every cue hits with the same power, aim and spin."));

        if (this.state === "loading" || this.state === "idle") {
            this.element.appendChild(el("div", "emp p3d-empty",
                "Loading cues…"));
            return;
        }

        if (this.state === "error") {

            const box = protoEmpty(this.doc, "cueball",
                "Unable to load the cues.",
                "Check your connection and try again.");

            this.retryButton = el("button", "b s l p3d-btn", "Retry");
            this.retryButton.type = "button";
            this.retryButton.addEventListener("click", () => this.refresh());

            box.appendChild(this.retryButton);
            this.element.appendChild(box);

            return;

        }

        // B7 equipped hero: the cue in use, large.
        const equippedSkin = this.skins.find((s) => s.equipped);
        if (equippedSkin) {
            const hero = el("div", "cut on pad r wr");
            setVar(hero, "--g", "1.2em");
            // Sir 20 Dec: rich design art behind the equipped
            // cue, not an empty green box (branding slot).
            const heroArt = slotUrl("hero-london-table");
            if (heroArt) {
                hero.style.backgroundImage =
                    "linear-gradient(90deg, rgba(5,8,4,0.88), " +
                    "rgba(5,8,4,0.45)), url(\"" + heroArt + "\")";
                hero.style.backgroundSize = "cover";
                hero.style.backgroundPosition = "center";
            }
            const picWrap = el("div", "f1");
            picWrap.style.minWidth = "22em";
            picWrap.appendChild(this._picture(equippedSkin, true));
            const heroText = el("div", "c");
            setVar(heroText, "--g", ".3em");
            const heroName = el("span", "h", equippedSkin.name);
            setVar(heroName, "--z", "1.9em");
            heroText.append(el("span", "lb", "Preview · In use"), heroName);
            const heroNote = el("div", "c f1");
            setVar(heroNote, "--g", ".4em");
            heroNote.style.minWidth = "20em";
            heroNote.appendChild(el("span", "t sm m",
                "Equipped cues show on your side of the table. " +
                "Stats never change: every cue plays the same."));
            hero.append(picWrap, heroText, heroNote);
            this.element.appendChild(hero);
        }

        const groups = [
            ["YOURS", this.skins.filter((x) => x.owned)],
            ["SHOP", this.skins.filter((x) => !x.owned && !x.earned)],
            ["EARNED, NEVER SOLD",
                this.skins.filter((x) => !x.owned && x.earned)]
        ];
        for (const [groupLabel, groupSkins] of groups) {
        if (!groupSkins.length) continue;
        this.element.appendChild(protoSec(this.doc, groupLabel));
        const grid = el("div", "gd2 p3d-cues__grid");
        setVar(grid, "--m", "19em");

        for (const skin of groupSkins) {

            const premium = skin.priceUnits !== null &&
                skin.priceUnits >= PREMIUM_FROM_UNITS;
            const card = el("div", "cut pad c p3d-cue" +
                (skin.equipped ? " on p3d-cue--equipped" : "") +
                (premium ? " gd p3d-cue--premium" : ""));
            setVar(card, "--g", ".7em");
            card.style.width = "100%";

            card.appendChild(this._picture(skin));

            const nameRow = el("span", "r sb");
            const name = el("span", "h p3d-cue__name", skin.name);
            setVar(name, "--z", "1.6em");
            nameRow.append(name, protoTag(this.doc,
                premium ? "Premium"
                    : skin.earned ? "Earned"
                    : skin.priceUnits === 0 ? "Common" : "Rare",
                premium ? "g" : skin.earned ? "k" : "m"));
            card.appendChild(nameRow);

            const row = el("span", "r sb p3d-cue__row");

            const priceText = skin.earned
                ? (skin.owned ? "Earned" : earnedLabel(skin.earned))
                : (skin.owned
                    ? (skin.priceUnits === 0 ? "Free" : "Owned")
                    : (skin.priceUnits === null
                        ? "—" : formatUsdt(skin.priceUnits)));
            const price = el("span", "p3d-cue__price");
            if (!skin.owned && !skin.earned &&
                skin.priceUnits !== null && skin.priceUnits > 0) {
                const am = el("span", "am u");
                am.append(el("span", null, priceText));
                price.appendChild(am);
            } else {
                price.appendChild(protoTag(this.doc, priceText,
                    skin.equipped ? "l" : "m"));
            }
            row.appendChild(price);

            if (skin.equipped) {
                row.appendChild(el("span",
                    "tg l p3d-cue__inuse", "IN USE"));
            } else {

                const confirming = this.confirming === skin.id;
                const label = skin.owned
                    ? "USE"
                    : (skin.earned ? "HOW"
                        : (confirming ? "CONFIRM" : "BUY"));

                const button = el("button",
                    "b s p3d-btn p3d-cue__action" +
                    (skin.owned ? " q p3d-btn--secondary" : " l"),
                    label);

                button.type = "button";
                button.disabled = this.busy;
                button.setAttribute("aria-label",
                    skin.owned
                        ? `Use ${skin.name}`
                        : skin.earned
                        ? `How to earn ${skin.name}`
                        : (confirming
                            ? `Confirm buying ${skin.name} for ${formatUsdt(skin.priceUnits)}`
                            : `Buy ${skin.name} for ${formatUsdt(skin.priceUnits)}`));
                button.addEventListener("click", () => this.press(skin.id));

                this.buttons[skin.id] = button;

                row.appendChild(button);

            }

            card.appendChild(row);
            grid.appendChild(card);

        }

        this.element.appendChild(grid);
        }

        this.messageEl = el("div",
            "t sm p3d-cues__message" +
            (this.messageKind ? ` p3d-cues__message--${this.messageKind}` : ""),
            this.message);
        this.messageEl.setAttribute("role", "status");

        this.element.appendChild(this.messageEl);

    }


}
