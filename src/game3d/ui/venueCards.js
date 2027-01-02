// ============================================================
// VENUE CARDS: pick a table by swiping (2 Jan 2027, owner)
// ============================================================
//
// The square venue pictures of the 1v1 step, for the pages that have
// other choices next to them: Practice and New challenge. The card in
// the middle is the chosen one. Swipe the row, tap a neighbour, drag
// with a mouse, or use the arrows (on the page or on the keyboard).
//
// It goes round, like 1v1: Manhattan is left of London. The row holds
// the sixteen three times, and whenever it has come to rest it jumps
// back to the middle set, where everything looks the same. It's a
// native scroller, so a phone gives it its own momentum.
//
// Only the pictures near the chosen card are downloaded: one is 150 to
// 300 KB, and nobody sees sixteen at once.

import { STAKE_TIERS } from "../../match/StakeConfig.js";
import { venueWords } from "../../challenges/ChallengeVenue.js";
import { slotUrl, guardBrandImage } from "./branding.js";
import { pageIcon } from "./pageIcons.js";

const STYLE_ID = "pool3d-venue-cards-style";

// Two pages can hold a row each, and ids have to be their own.
let rows = 0;

const CSS = `
#app .tcards { --tcard: 200px; min-width: 0; }
#app .tcards__row {
    position: relative; display: flex; gap: 10px; padding: 3px 0; overflow-x: auto; overflow-y: hidden;
    scroll-snap-type: x mandatory; overscroll-behavior-x: contain; scrollbar-width: none; -webkit-overflow-scrolling: touch; cursor: grab;
}
#app .tcards__row::-webkit-scrollbar { display: none; }
#app .tcards__row:focus { outline: none; }
#app .tcards__row:focus-visible .tcard.is-on { outline: 2px solid #FFF; outline-offset: -5px; }
#app .tcards__row.is-held { cursor: grabbing; scroll-snap-type: none; }
#app .tcard {
    position: relative; flex: none; width: var(--tcard); height: var(--tcard); box-sizing: border-box; overflow: hidden; scroll-snap-align: center;
    border: 1.5px solid #2A362A; border-radius: 16px; background: linear-gradient(180deg, #1B2812, #070A07 78%); color: #EEF1E8;
    -webkit-user-select: none; user-select: none; -webkit-tap-highlight-color: transparent;
    transform: scale(.93); transition: transform .2s ease-out, border-color .2s;
}
#app .tcard.is-on { transform: none; border-color: #C6FF5A; box-shadow: 0 0 0 1px rgba(198, 255, 90, .4), 0 8px 20px rgba(0, 0, 0, .5); }
#app .tcard > img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 68% 50%; pointer-events: none; opacity: .5; filter: saturate(.7); transition: opacity .2s; }
#app .tcard.is-on > img { opacity: 1; filter: none; }
#app .tcard__words { position: absolute; inset: auto 0 0; display: block; padding: 34px 12px 10px; pointer-events: none; background: linear-gradient(0deg, rgba(7, 10, 7, .95) 30%, rgba(7, 10, 7, 0)); }
#app .tcard__city { display: block; font: italic 800 clamp(18px, calc(var(--tcard) * .125), 34px)/1.05 var(--type-display); text-transform: uppercase; white-space: nowrap; text-shadow: 0 2px 8px rgba(0, 0, 0, .8); }
#app .tcard__line { display: flex; align-items: center; gap: 5px; margin-top: 3px; font: 600 13px/1.3 var(--type-body); color: #D7DDD0; white-space: nowrap; }
#app .tcard__line.is-gold { color: #F7D250; font-weight: 700; }
#app .tcard__tick { position: absolute; top: 9px; right: 9px; display: none; place-items: center; width: 26px; height: 26px; border-radius: 50%; background: #C6FF5A; color: #0B1405; box-shadow: 0 2px 8px rgba(0, 0, 0, .5); }
#app .tcard.is-on .tcard__tick { display: grid; }
#app .tcard.is-shut .tcard__tick { background: #161F16; color: #F7D250; display: grid; }
#app .tcard.is-shut.is-on { border-color: #8A7430; box-shadow: none; }
#app .tsteps { display: flex; align-items: center; gap: 2px; margin-left: auto; flex: none; }
#app .tsteps__at { min-width: 46px; text-align: center; font: 600 13px/1.3 var(--type-body); color: #B4BDAD; font-variant-numeric: tabular-nums; }
#app .tsteps button {
    position: relative; display: grid; place-items: center; width: 36px; height: 36px; min-height: 36px; padding: 0; border: 1px solid #283528; border-radius: 50%;
    background: #131A13; color: #C6FF5A; cursor: pointer;
}
/* 44 to tap, 36 to see */
#app .tsteps button::before { content: ""; position: absolute; inset: -5px; }
#app .tsteps button:focus-visible { outline: 2px solid #C6FF5A; outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { #app .tcard, #app .tcard > img { transition: none; } }
`;

/** The picture of a venue: "venue-tokyo-lantern-hall". */
export function venueSlot(venue) {

    const { city, room } = venueWords(venue);

    return `venue-${city} ${room}`.toLowerCase().replaceAll(" ", "-");

}

function make(doc, tag, className, text) {

    const node = doc.createElement(tag);

    if (className) {
        node.className = className;
    }
    if (text !== undefined) {
        node.textContent = text;
    }

    return node;

}

/**
 * @param {Document} doc
 * @param {object} options
 * @param {string} options.chosen - the venue id it opens on
 * @param {(venue: object) => {text: string, gold?: boolean, shut?: boolean}} options.under
 *   the small line on a card: its room, its entry, or what opens it
 * @param {(venue: object) => void} options.onPick - another card is in the middle
 * @returns {{element: HTMLElement, steps: HTMLElement, show: Function, repaint: Function}}
 *   `steps` is the "‹ 3 / 16 ›" for the page's own heading row
 */
export function venueCards(doc, { chosen, under, onPick }) {

    if (doc.head && typeof doc.getElementById === "function" && !doc.getElementById(STYLE_ID)) {
        const style = make(doc, "style", "", CSS);
        style.id = STYLE_ID;
        doc.head.appendChild(style);
    }

    rows += 1;

    const number = rows;
    const element = make(doc, "div", "tcards");
    const row = make(doc, "div", "tcards__row");
    const steps = make(doc, "div", "tsteps");
    const back = make(doc, "button");
    const at = make(doc, "span", "tsteps__at");
    const next = make(doc, "button");
    const count = STAKE_TIERS.length;
    const placeOf = (id) => Math.max(0, STAKE_TIERS.findIndex((venue) => venue.id === id));
    let place = placeOf(chosen);
    // The card in the middle: 0 to 47, resting between 16 and 31.
    let spot = count + place;
    // A tap or an arrow is scrolling: the cards passed on the way aren't picks.
    let travelling = false;
    let touched = false;
    let rest = 0;

    row.setAttribute?.("role", "listbox");
    row.setAttribute?.("aria-label", "Table");
    row.setAttribute?.("aria-orientation", "horizontal");
    row.setAttribute?.("tabindex", "0");

    const cards = [0, 1, 2].flatMap((set) => STAKE_TIERS.map((venue, index) => {

        const card = make(doc, "div", "tcard");
        const words = make(doc, "span", "tcard__words");
        const line = make(doc, "span", "tcard__line");
        const tick = make(doc, "span", "tcard__tick");
        const img = make(doc, "img");

        if (set === 1) {
            card.id = `tcard-${number}-${venue.id}`;
            card.setAttribute?.("role", "option");
        } else {
            card.setAttribute?.("aria-hidden", "true");
        }
        card.setAttribute?.("data-venue", venue.id);
        img.setAttribute?.("alt", "");
        img.setAttribute?.("draggable", "false");
        words.append(make(doc, "span", "tcard__city", venueWords(venue).city), line);
        card.append(img, words, tick);
        card.addEventListener?.("click", () => go(set * count + index));
        row.appendChild(card);

        return { venue, index, card, img, line, tick, shut: null };

    }));

    const calm = () => Boolean(doc.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    /** From one card to the next, in pixels. 0 while the page isn't shown. */
    const pitch = () => row.clientWidth ? cards[1].card.offsetLeft - cards[0].card.offsetLeft : 0;

    /** Puts the card at `spot` in the middle. */
    function centre(smooth) {

        const { card } = cards[spot];

        if (pitch() && typeof row.scrollTo === "function") {
            row.scrollTo({
                left: card.offsetLeft - (row.clientWidth - card.offsetWidth) / 2,
                behavior: smooth && !calm() ? "smooth" : "instant"
            });
        }

    }

    /** The card closest to the middle. */
    function middle() {

        const first = cards[0].card;
        const way = row.scrollLeft + row.clientWidth / 2 - first.offsetLeft - first.offsetWidth / 2;

        return Math.max(0, Math.min(cards.length - 1, Math.round(way / pitch())));

    }

    function paint() {

        for (const entry of cards) {

            const { venue, index, card, img, line, tick } = entry;
            const on = index === place;
            const away = Math.abs(index - place);
            const { text, gold = false, shut = false } = under(venue);

            card.className = `tcard${on ? " is-on" : ""}${shut ? " is-shut" : ""}`;
            card.setAttribute?.("aria-selected", String(on));
            line.textContent = text;
            line.className = `tcard__line${gold ? " is-gold" : ""}`;

            if (entry.shut !== shut) {
                entry.shut = shut;
                tick.replaceChildren?.(pageIcon(doc, shut ? "lock" : "check", 15));
            }
            if (Math.min(away, count - away) < 3 && !img.getAttribute?.("src")) {
                const slot = venueSlot(venue);
                img.setAttribute?.("data-brand-slot", slot);
                img.setAttribute?.("src", slotUrl(slot));
                guardBrandImage(img, slot, doc);
            }

        }

        at.textContent = `${place + 1} / ${count}`;
        row.setAttribute?.("aria-activedescendant", cards[count + place].card.id);

    }

    function pick(to) {

        spot = to;

        if (to % count !== place) {
            place = to % count;
            paint();
            onPick(STAKE_TIERS[place]);
        }

    }

    function go(to) {

        travelling = true;
        pick(Math.max(0, Math.min(cards.length - 1, to)));
        centre(true);
        restSoon();

    }

    // At rest when nothing moved for a moment ("scrollend" isn't everywhere yet).
    function restSoon() {

        clearTimeout(rest);
        rest = setTimeout(() => {
            travelling = false;
            if (!touched && Math.floor(spot / count) !== 1) {
                spot = count + place;
                centre(false);
            }
        }, 160);

    }

    row.addEventListener?.("scroll", () => {
        if (!travelling && pitch()) {
            pick(middle());
        }
        restSoon();
    }, { passive: true });
    row.addEventListener?.("touchstart", () => { travelling = false; touched = true; }, { passive: true });
    for (const end of ["touchend", "touchcancel"]) {
        row.addEventListener?.(end, () => { touched = false; restSoon(); }, { passive: true });
    }
    row.addEventListener?.("keydown", (event) => {
        const by = { ArrowLeft: -1, ArrowRight: 1, Home: -place, End: count - 1 - place }[event.key];
        if (by !== undefined) {
            event.preventDefault();
            go(spot + by);
        }
    });

    // A mouse has no swipe of its own: hold and drag.
    let held = null;

    row.addEventListener?.("pointerdown", (event) => {
        if (event.pointerType === "mouse" && event.button === 0) {
            held = { x: event.clientX, from: row.scrollLeft, moved: false };
        }
    });
    row.addEventListener?.("pointermove", (event) => {
        if (!held || (!held.moved && Math.abs(event.clientX - held.x) < 6)) {
            return;
        }
        if (!held.moved) {
            held.moved = true;
            travelling = false;
            touched = true;
            row.setPointerCapture(event.pointerId);
            row.className = "tcards__row is-held";
        }
        row.scrollLeft = held.from + held.x - event.clientX;
    });
    for (const end of ["pointerup", "pointercancel"]) {
        row.addEventListener?.(end, () => {
            if (held?.moved) {
                touched = false;
                row.className = "tcards__row";
                go(middle());
            }
            held = null;
        });
    }

    for (const [button, name, icon, by] of [[back, "Previous table", "chevron-left", -1], [next, "Next table", "chevron-right", 1]]) {
        button.type = "button";
        button.setAttribute?.("aria-label", name);
        button.appendChild(pageIcon(doc, icon, 18));
        button.addEventListener?.("click", () => go(spot + by));
    }
    at.setAttribute?.("aria-hidden", "true");
    steps.append(back, at, next);
    element.appendChild(row);
    paint();

    // Shown for the first time, turned on its side, another size: the chosen card stays in the middle.
    const Observer = doc.defaultView?.ResizeObserver;

    if (Observer) {
        new Observer(() => centre(false)).observe(row);
    }

    return {
        element,
        steps,
        /** Moves to a venue without calling onPick. */
        show(id) {
            place = placeOf(id);
            spot = count + place;
            paint();
            centre(false);
        },
        /** Draws the small lines again, after something they depend on changed. */
        repaint: paint
    };

}
