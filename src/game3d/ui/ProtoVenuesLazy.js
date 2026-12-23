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
    STAKE_TIERS, LOBBY_MODES, modePrizeUnits,
    platformFeePercentText
} from "../../match/StakeConfig.js";
import { slotUrl, guardBrandImage } from "./branding.js";
import {
    pel, setVar, protoPage, clearNode, fmtNum
} from "./protoPage.js";
import { titleCase, fkUnits } from "./ProtoVenues.js";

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
.p3d-vcard .b.s { min-height:2em; border-radius:.8em;
  padding:0 .8em; box-shadow:none; }
.p3d-mm .pt { flex-wrap:wrap; }
.p3d-mm .pt .h { white-space:nowrap; }
/* Step 328 batch D: venues grid centred at desktop width
   with taller rounded art cards (FinalVenuesL shape). */
@media (orientation:landscape) and (max-height:560px),
       (min-width:1000px){
 .px .pbd:has(.p3d-vcard){width:min(1240px,100%);
  margin:0 auto;padding:16px 18px 84px}
 .px:has(.p3d-vcard) .pt{width:min(1240px,100%);margin:0 auto}
 .p3d-vcard{min-height:190px;border-radius:18px}
 .p3d-vcard .b.s{min-height:42px;border-radius:12px;
  font-size:max(13px,1.35em)}
}
@media (min-width:1000px){
 .p3d-vcard{min-height:230px}
}
/* Step338 All venues: design card height/radius, filter row,
   entrance/press motion (mode row = Sir flow, kept). */
.p3d-vcard{display:flex;flex-direction:column;justify-content:flex-end;min-height:162px;border-radius:18px;
 transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.p3d-vcard:active{transform:scale(.985);transition-duration:.06s}
.px .pbd:has(.p3d-vcard) .vcardw{animation:p3d-vcard-rise .45s cubic-bezier(.2,.8,.2,1) backwards}
.px .pbd:has(.p3d-vcard) .vcardw:nth-child(2){animation-delay:.05s}
.px .pbd:has(.p3d-vcard) .vcardw:nth-child(3){animation-delay:.1s}
@keyframes p3d-vcard-rise{from{opacity:0;transform:translateY(10px)}}
@media (prefers-reduced-motion:reduce){
 .p3d-vcard,.px .pbd:has(.p3d-vcard) .vcardw{animation:none!important;transition:none!important}}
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
            onShortfall = null,
            onNavigate = null,
            balanceUnits = null,
            selectedId = null,
            modeSize = 2,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        this.onPlay = onPlay;
        this.onShortfall = onShortfall;
        this.doc = doc;
        this.balanceUnits = Number.isSafeInteger(balanceUnits)
            ? balanceUnits : null;
        this.selectedId = selectedId;
        this.modeSize = [2, 4, 8, 16].includes(modeSize)
            ? modeSize : 2;
        this.filter = "all";
        this.activity = null;
        this.element = null;
        this.cards = {};
        if (doc) {
            ensureVenueStyle(doc);
            this._page = protoPage(doc, {
                title: "All venues",
                onBack: () => { if (onBack) onBack(); },
                onWallet: onNavigate
                    ? () => onNavigate("wallet") : null
            });
            this.element = this._page.root;
            this.backButton = this._page.backButton;
            this._render();
        }
    }

    mount(parent) {
        if (parent && this.element) parent.appendChild(this.element);
        return this.element;
    }

    setBalances(balances = {}) {
        if (this._page) this._page.setBalances(balances);
    }

    setBalance(units) {
        this.balanceUnits = Number.isSafeInteger(units)
            ? units : null;
        this._render();
    }

    /** rows: [{size, entryFeeUnits, playing, waiting}] */
    setActivity(rows) {
        this.activity = Array.isArray(rows) ? rows : null;
        this._render();
    }

    selectTier(tierId) {
        if (STAKE_TIERS.some((t) => t.id === tierId)) {
            this.selectedId = tierId;
            this.filter = "all";
            this._render();
        }
    }

    setMode(size) {
        if ([2, 4, 8, 16].includes(size)) {
            this.modeSize = size;
            this._render();
        }
    }

    _playing(tier) {
        if (!this.activity) return null;
        const row = this.activity.find((r) =>
            r && r.size === this.modeSize &&
            r.entryFeeUnits === tier.entryFeeUnits);
        return row && Number.isInteger(row.playing)
            ? row.playing : null;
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

        const mode = LOBBY_MODES.find((m) => m.size === this.modeSize)
            || LOBBY_MODES[0];

        const controls = el("div", "r sb wr");
        const left = el("div", "r wr");
        setVar(left, "--g", ".8em");
        const sgMode = el("div", "sg");
        for (const m of LOBBY_MODES) {
            const b = el("button",
                m.size === this.modeSize ? "on" : "", m.label);
            b.type = "button";
            b.addEventListener("click", () => this.setMode(m.size));
            sgMode.appendChild(b);
        }
        left.append(el("span", "lb", "1 · Players"),
            sgMode, el("span", "t sm m",
            `${titleCase(mode.kind)}: ${titleCase(mode.title)}`));
        const sgFilter = el("div", "sg");
        for (const id of VENUE_TIERS) {
            const label = id === "all" ? "ALL" : id.toUpperCase();
            const b = el("button",
                this.filter === id ? "on" : "", label);
            b.type = "button";
            b.addEventListener("click", () => {
                this.filter = id;
                this._render();
            });
            sgFilter.appendChild(b);
        }
        controls.append(left, sgFilter);
        body.appendChild(controls);
        body.appendChild(el("p", "t sm m",
            (this.balanceUnits !== null
                ? `Your balance is ${formatUsdt(this.balanceUnits, { group: true })}. ` +
                  "Venues above it open once deposits do. "
                : "") +
            "Entries double from one venue to the next."));

        const grid = el("div", "gd2");
        setVar(grid, "--m", "18em");
        setVar(grid, "--g", "1em .9em");

        STAKE_TIERS.forEach((tier, i) => {
            const need = this._need(tier);
            if (this.filter !== "all" &&
                    venueTier(i) !== this.filter) return;
            const wrap = el("div", "vcardw");
            const card = el("button",
                `vcard cut p3d-vcard${tier.id === this.selectedId ? " on" : ""}`);
            card.style.paddingTop = "1em";
            card.type = "button";
            card.setAttribute("aria-label",
                `${titleCase(tier.name)}: entry ` +
                `${formatUsdt(tier.entryFeeUnits, { group: true })}, ` +
                `winner gets ${formatUsdt(
                    modePrizeUnits(tier.entryFeeUnits, this.modeSize),
                    { group: true })}`);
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
                img.setAttribute("loading", "lazy");
                img.setAttribute("decoding", "async");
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
            setVar(name, "--z", "2em");
            // Step 240 (backlog A8): no separate card foot
            // row. The honest playing count rides the room
            // line (right), and PLAY / DEPOSIT SOON sits
            // inline on the money row, as FinalVenues draws
            // it ("Entry 1 USDT Winner gets 1.80 [PLAY]").
            const playing = this._playing(tier);
            const crowd = el("span", "r t sm");
            setVar(crowd, "--g", ".4em");
            crowd.append(el("span",
                `dot${playing ? " on" : ""}`),
                el("span", null, playing === null
                    ? "— playing" : `${fmtNum(playing)} playing`));
            const roomRow = el("span", "r sb wr t sm");
            setVar(roomRow, "--g", ".5em");
            roomRow.append(el("span", null, room), crowd);
            card.append(name, roomRow);

            const moneyRow = el("span",
                "r wr t sm p3d-vcard__money");
            setVar(moneyRow, "--g", ".5em");
            moneyRow.append(
                el("span", "m", "Entry"),
                el("span", null,
                    `${fkUnits(tier.entryFeeUnits)} USDT`),
                el("span", "m", "Winner gets"),
                el("span", "go",
                    `${fkPrizeUnits(modePrizeUnits(
                        tier.entryFeeUnits, this.modeSize))} USDT`),
                need > 0
                    ? el("span", "b s y p3d-vcard__play",
                        "DEPOSIT SOON")
                    : el("span", "b s l p3d-vcard__play",
                        "PLAY"));
            card.appendChild(moneyRow);

            card.addEventListener("click", () => {
                this.selectedId = tier.id;
                if (need > 0 &&
                    typeof this.onShortfall === "function") {
                    this.onShortfall({
                        shortfallUnits: need,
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

        body.appendChild(el("p", "t sm m",
            "Every venue is open to every level. The winner " +
            "gets the pot minus the " +
            `${platformFeePercentText()} fee. ` +
            "Every cue plays the same. Cues only change the look."));
    }

}

export default ProtoVenues;
