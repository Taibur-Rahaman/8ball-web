// ============================================================
// THE PAGE KIT: what Ranks, Shop, Clubs and Profile share
// (2 Jan 2027)
// ============================================================
//
// One frame for the four pages behind the bottom bar, in the sizes
// of the approved drawings:
//
//   upright phone   top bar 60, title 44, tabs 50, then the page
//   everything else one bar: logo | title | tabs | balance | bell.
//                   54 high on a phone on its side, 68 on a tablet
//                   or a computer
//
// Type comes in few sizes: 28 page title, 19-21 card heading, 14-15
// text, 12-13 small text. Nothing is smaller than 12, and every text
// has at least 4.5 to 1 against what is behind it.
//
// Every rule starts with "#app .np", the class usePageKit() puts on a
// page, so no other page is touched.

import { pageIcon } from "./pageIcons.js";

const STYLE_ID = "pool3d-page-kit-style";

/** A phone on its side. Tablets and computers are higher. */
const SIDEWAYS = "(orientation: landscape) and (max-height: 560px)";

const CSS = `
#app .np, .np {
    --np-lime: #C6FF5A; --np-gold: #F7D250; --np-text: #EEF1E8; --np-muted: #B4BDAD;
    --np-line: #283528; --np-hair: #1C261C; --np-ink: #0B1405;
    --np-card: linear-gradient(180deg, #151D15, #0E140E);
    --np-side: 16px; --np-wide: 1240px;
    --np-d: var(--type-display); --np-t: var(--type-body);
}
#app .px.np {
    color: var(--np-text); font-family: var(--np-t);
    background: radial-gradient(90% 34% at 50% -4%, rgba(255, 214, 140, .1), rgba(255, 214, 140, 0) 70%),
        radial-gradient(140% 60% at 50% 112%, rgba(18, 70, 46, .38), rgba(18, 70, 46, 0) 70%), #070A07;
    /* the page reaches under the bottom bar, so its light has no edge there; what it shows still ends above the bar */
    bottom: 0 !important; box-sizing: border-box; padding-bottom: calc(var(--p3d-pagenav-clear, 90px) + env(safe-area-inset-bottom, 0px)) !important;
}
#app .np button { font-family: inherit; }
.np-i { display: inline-block; flex: none; }
.np-i > svg { width: 100%; height: 100%; display: block; }

/* ---------------------------------------------- top bar, title, tabs */
#app .px.np .pt { flex: none; padding: 0; border: 0; background: none; box-shadow: none; min-height: 0; }
#app .px.np .pt::before, #app .px.np .pt::after { content: none; display: none; }
#app .px.np .ptop { height: 60px; min-height: 60px; padding: 0 var(--np-side); gap: 10px; }
#app .px.np .pbrand { font-size: 25px !important; line-height: 1.1 !important; letter-spacing: .02em; }
#app .px.np .pbrand-x { margin-left: .03em; }
#app .px.np .pt .wm {
    height: 44px; min-height: 44px; padding: 0 5px 0 12px; gap: 8px;
    border: 1px solid #5A4C16; border-radius: 44px; background: #1A1608; color: var(--np-gold);
}
#app .px.np .pt .wm .am { gap: 8px; font: 700 16.5px/1.1 var(--np-d) !important; color: var(--np-gold); letter-spacing: 0; }
#app .px.np .pt .wm .am .i { width: 18px; height: 18px; }
#app .px.np .pt .wm .pplus {
    width: 32px; height: 32px; margin: 0; border: 1.5px solid #8A7430; border-radius: 50%; box-sizing: border-box;
    font: 500 21px/1 var(--np-t);
}
#app .px.np .pbell { width: 44px; height: 44px; border: 1px solid var(--np-line); border-radius: 12px; background: none; color: var(--np-text); }
#app .px.np .pbell svg { width: 20px; height: 20px; }
#app .px.np .ptitle { height: 44px; min-height: 44px; padding: 0 var(--np-side); gap: 10px; margin: 0; border: 0; }
#app .px.np .ptitle > .h { min-width: 0; margin: 0; font-size: 28px !important; line-height: 1.1 !important; letter-spacing: 0; text-transform: uppercase; color: var(--np-text); }
#app .px.np .ptitle > .bk { display: none; }
#app .px.np .ptitle .tb { display: none; }
#app .px.np .pst { display: block; flex: none; padding: 4px var(--np-side) 0; border: 0; background: none; }
#app .px.np .tb {
    height: 50px; box-sizing: border-box; padding: 2px; gap: 2px; overflow: visible;
    border: 1px solid var(--np-line); border-radius: 13px; background: #0F150F;
}
#app .px.np .tb button {
    flex: 1 1 auto; min-width: 0; height: 44px; min-height: 44px; padding: 0 10px; margin: 0; gap: 0;
    border: 0; border-radius: 10px; background: none; box-shadow: none; color: #C9D1C1;
}
#app .px.np .tb button, #app .px.np .tb .tb__label {
    font: 700 15.3px/1.1 var(--np-d) !important; letter-spacing: .02em !important;
    text-transform: none !important; white-space: nowrap; overflow: visible;
}
#app .px.np .tb button.on { background: var(--np-lime); color: var(--np-ink); }
#app .px.np .tb__indicator, #app .px.np .tb__icon { display: none; }
#app .px.np .ptitle > .tg { display: none; }
#app .px.np :focus-visible { outline: 2px solid var(--np-lime); outline-offset: 2px; }
#app .px.np .tb button.on:focus-visible { outline-color: #FFF; outline-offset: -3px; }

/* a word with an icon, on the right of the title */
#app .np .np-more {
    display: inline-flex; align-items: center; gap: 6px; flex: none; height: 44px; margin-left: auto; padding: 0 0 0 8px;
    border: 0; background: none; color: var(--np-lime); cursor: pointer; white-space: nowrap;
    font: 600 13px/1.3 var(--np-t);
}
#app .px.np .pbd { flex: 1 1 auto; min-height: 0; margin: 0; max-width: none; padding: 12px var(--np-side) 20px; gap: 0; }

/* ---------------------------------------------- parts */
#app .np .np-card { box-sizing: border-box; min-width: 0; padding: 12px 14px; border: 1px solid var(--np-line); border-radius: 14px; background: var(--np-card); }
#app .np .np-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
#app .np .np-fill { flex: 1 1 auto; min-width: 0; }
#app .np h2.np-head, #app .np h3.np-head {
    margin: 0; font: italic 800 19.4px/1.1 var(--np-d) !important; letter-spacing: 0; text-transform: uppercase; color: var(--np-text); white-space: nowrap;
}
#app .np .np-link {
    display: inline-flex; align-items: center; gap: 2px; flex: none; min-height: 44px; margin: -12px -6px -12px auto; padding: 0 2px 0 10px;
    border: 0; background: none; color: var(--np-lime); cursor: pointer; white-space: nowrap; font: 600 13px/1.3 var(--np-t);
}
#app .np .np-cut { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#app .np .np-track { display: block; height: 6px; overflow: hidden; border-radius: 6px; background: #2A342A; }
#app .np .np-track > i { display: block; height: 100%; border-radius: 6px; background: var(--np-lime); }
#app .np .np-face { display: grid; place-items: center; flex: none; overflow: hidden; border-radius: 50%; box-shadow: 0 0 0 2px #33432F; background: #0E140E; color: var(--np-lime); font: 800 15px/1 var(--np-d); text-transform: uppercase; }
#app .np .np-face > * { width: 100%; height: 100%; display: block; }
#app .np .np-face > svg, #app .np .np-face > img { filter: none; }
#app .np .np-cta {
    display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; min-height: 48px; padding: 0 16px; box-sizing: border-box;
    border: 0; border-radius: 12px; cursor: pointer; color: var(--np-ink); background: linear-gradient(180deg, #D8FF8A, #C6FF5A 45%, #A5EA35);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, .55); font: italic 800 18.4px/1.1 var(--np-d) !important; text-transform: uppercase; letter-spacing: 0;
    transition: transform .16s cubic-bezier(.3, 1.6, .5, 1);
}
#app .np .np-cta:active { transform: scale(.97); transition-duration: .06s; }
#app .np .np-cta[disabled] { opacity: .5; cursor: default; }
#app .np .np-quiet {
    display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 16px; box-sizing: border-box;
    border: 1px solid var(--np-line); border-radius: 12px; background: #131A13; color: var(--np-text); cursor: pointer; font: 600 14px/1.2 var(--np-t);
}
#app .np .np-quiet[disabled] { opacity: .5; cursor: default; }
#app .np .np-square { width: 44px; height: 44px; flex: none; display: grid; place-items: center; padding: 0; border: 1px solid var(--np-line); border-radius: 12px; background: none; color: var(--np-text); cursor: pointer; }
#app .np .emp { border: 0; background: none; }
#app .np .emp .h { text-wrap: balance; }

/* ---------------------------------------------- sheet: from below on an upright phone, a dialog elsewhere */
#app .np .np-scrim { position: fixed; inset: 0; z-index: 230; display: grid; place-items: center; padding: 14px; background: rgba(4, 7, 4, .8); animation: np-in .16s ease-out; }
#app .np .np-sheet {
    display: flex; flex-direction: column; width: min(480px, 100%); max-height: 100%; box-sizing: border-box; overflow: hidden;
    border: 1px solid var(--np-line); border-radius: 20px; background: linear-gradient(180deg, #161F16, #0D120D); box-shadow: 0 18px 50px rgba(0, 0, 0, .6);
}
#app .np .np-sheet__top { flex: none; display: flex; align-items: center; gap: 10px; padding: 12px 10px 8px 18px; }
#app .np .np-sheet__top h2 { flex: 1; min-width: 0; margin: 0; font: italic 800 23px/1.1 var(--np-d) !important; text-transform: uppercase; }
#app .np .np-sheet__in { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: 12px; padding: 4px 18px 20px; }
#app .np .np-sheet p { margin: 0; font: 500 14px/1.5 var(--np-t); color: #D5DBCF; text-wrap: pretty; }
#app .np .np-sheet h3 { margin: 6px 0 -4px; font: 700 14px/1.3 var(--np-t) !important; color: var(--np-text); }
#app .np .np-sheet__foot { flex: none; display: flex; gap: 10px; padding: 10px 18px calc(18px + env(safe-area-inset-bottom, 0px)); }
#app .np .np-sheet__foot > * { flex: 1 1 0; }
#app .px.np.P .np-scrim { place-items: end stretch; padding: 24px 0 0; }
#app .px.np.P .np-sheet { width: 100%; border-width: 1px 0 0; border-radius: 22px 22px 0 0; animation: np-up .24s cubic-bezier(.2, .8, .2, 1); }
#app .px.np.P .np-sheet__in:last-child { padding-bottom: calc(26px + env(safe-area-inset-bottom, 0px)); }
#app .np .np-acts { display: flex; flex-direction: column; margin: 0 -6px; }
#app .np .np-act { display: flex; align-items: center; gap: 14px; min-height: 52px; padding: 0 8px; border: 0; border-top: 1px solid var(--np-hair); background: none; color: var(--np-text); cursor: pointer; text-align: left; font: 600 15px/1.3 var(--np-t); }
#app .np .np-act:first-child { border-top: 0; }
#app .np .np-act .np-i { color: var(--np-lime); }
#app .np .np-act--stop, #app .np .np-act--stop .np-i { color: #FF9B8C; }
@keyframes np-in { from { opacity: 0; } }
@keyframes np-up { from { transform: translateY(40%); } }

/* ---------------------------------------------- one bar: phone on its side, tablet, computer */
#app .px.np:not(.P) { --np-side: max(20px, calc((100vw - var(--np-wide)) / 2)); }
#app .px.np:not(.P) .pt {
    display: flex; flex-flow: row nowrap; align-items: center; gap: 14px; height: 68px; min-height: 68px; box-sizing: border-box;
    padding: 0 var(--np-side);
}
#app .px.np:not(.P) .ptop, #app .px.np:not(.P) .ptitle { display: contents; }
#app .px.np:not(.P) .pbrand { order: 1; font-size: 25px !important; }
#app .px.np:not(.P) .ptitle > .h { order: 2; flex: 0 1 auto; padding-left: 14px; border-left: 1px solid var(--np-line); font-size: 25px !important; line-height: 1.3 !important; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#app .px.np:not(.P) .ptitle .tb { order: 4; display: flex; flex: 0 0 auto; margin: 0; }
#app .px.np:not(.P) .ptitle .tb button { flex: none; padding: 0 14px; }
#app .px.np:not(.P) .ptop > .f1 { order: 5; flex: 1 1 0; }
#app .px.np:not(.P) .np-more { order: 6; margin: 0; }
#app .px.np:not(.P) .pt .wm { order: 7; }
#app .px.np:not(.P) .pbell { order: 8; }
#app .px.np:not(.P) .pst { display: none; }
#app .px.np:not(.P) .pbd { padding: 6px var(--np-side) 12px; }

/* an upright tablet: the word goes, its icon stays */
@media (max-width: 959px) {
    #app .px.np:not(.P) .np-more { width: 44px; padding: 0; justify-content: center; }
    #app .px.np:not(.P) .np-more > span:last-child { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
}

@media ${SIDEWAYS} {
    /* phone-fixes.css keeps the notch free on every page; this is what is left of 16 px */
    #app .px.np:not(.P) { --np-side: max(0px, calc(16px - env(safe-area-inset-left, 0px))); }
    #app .px.np:not(.P) .pt { height: 54px; min-height: 54px; gap: 11px; }
    #app .px.np:not(.P) .pbrand { font-size: 21.5px !important; }
    #app .px.np:not(.P) .ptitle > .h { padding-left: 11px; font-size: 21.5px !important; }
    #app .px.np:not(.P) .ptitle .tb button { padding: 0 10px; }
    #app .px.np:not(.P) .pbd { padding: 2px var(--np-side) 0; }
}
/* an upright small tablet, a folding phone open: the tabs take a line of their own */
@media (max-width: 819px) and (min-height: 561px) {
    #app .px.np:not(.P) .pt { flex-wrap: wrap; row-gap: 12px; height: auto; padding-top: 12px; padding-bottom: 6px; }
    #app .px.np:not(.P) .ptitle .tb { order: 20; flex: 1 0 100%; }
    #app .px.np:not(.P) .ptitle .tb button { flex: 1 1 auto; }
}
/* the narrowest phones on their side: the logo makes room */
@media ${SIDEWAYS} and (max-width: 719px) {
    #app .px.np:not(.P) .pbrand { display: none; }
    #app .px.np:not(.P) .ptitle > .h { padding-left: 0; border-left: 0; }
}
@media (max-width: 359px) {
    #app .px.np.P .ptop { gap: 7px; }
    #app .px.np.P .pbrand { font-size: 21.5px !important; }
    #app .px.np.P .pt .wm { padding: 0 5px 0 9px; gap: 6px; }
    #app .px.np.P .pt .wm .am { gap: 6px; font-size: 15.3px !important; }
    #app .px.np.P { --np-side: 12px; }
    #app .px.np.P .tb button { padding: 0 5px; }
}
@media (prefers-reduced-motion: reduce) {
    #app .np .np-scrim, #app .np .np-sheet { animation: none; }
    #app .np .np-cta { transition: none; }
}
`;

/**
 * Puts the shared sheet in the page, once. A page calls this before it adds
 * its own sheet: that one then wins where both say something.
 */
export function ensurePageKit(doc) {

    if (doc?.head && typeof doc.getElementById === "function" && !doc.getElementById(STYLE_ID)) {
        const style = doc.createElement("style");
        style.id = STYLE_ID;
        style.textContent = CSS;
        doc.head.appendChild(style);
    }

}

/** Puts a page in the shared frame. `name` adds a class of its own, "np-ranks". */
export function usePageKit(doc, root, name) {

    ensurePageKit(doc);

    if (root) {
        root.className = `${root.className || ""} np np-${name}`.trim();
    }

}

/** createElement with a class and a text. */
export function part(doc, tag, className = "", text = undefined) {

    const node = doc.createElement(tag);

    if (className) {
        node.className = className;
    }
    if (text !== undefined && text !== null) {
        node.textContent = text;
    }

    return node;

}

/** "All 6 >": the way from a card to its whole page. */
export function moreLink(doc, text, onTap, label = "") {

    const link = part(doc, "button", "np-link");

    link.type = "button";
    link.append(part(doc, "span", "", text), pageIcon(doc, "chevron-right", 16));
    if (label) {
        link.setAttribute?.("aria-label", label);
    }
    link.addEventListener?.("click", onTap);

    return link;

}

/** A thin bar that is `share` (0 to 1) full. */
export function track(doc, share, tone = "") {

    const line = part(doc, "span", "np-track");
    const fill = part(doc, "i");
    const full = Math.max(0, Math.min(1, Number(share) || 0));

    fill.style.width = `${Math.round(full * 100)}%`;
    if (tone) {
        fill.style.background = tone;
    }
    line.appendChild(fill);

    return line;

}

/** 1st, 2nd, 3rd, 4th, 11th, 21st. */
export function ordinal(n) {

    const tens = n % 100;
    const end = tens > 10 && tens < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th";

    return `${n}${end}`;

}

const RANK_ORDER = Object.freeze([
    "bronze", "silver", "gold", "platinum", "diamond", "master", "grandmaster", "champion"
]);
const SVG = "http://www.w3.org/2000/svg";

/**
 * One drawn emblem per rank, in the rank's own colour: one, two or three
 * chevrons from Bronze to Gold; the same with a stone above them from
 * Platinum to Master; a star for Grandmaster; a crown for Champion.
 */
export function rankEmblem(doc, rank, size = 20) {

    const holder = part(doc, "span", "np-i");

    holder.setAttribute?.("aria-hidden", "true");
    if (holder.style) {
        holder.style.width = `${size}px`;
        holder.style.height = `${size}px`;
    }

    const place = RANK_ORDER.indexOf(rank && rank.id);

    if (place < 0 || typeof doc.createElementNS !== "function") {
        return holder;
    }

    const tone = rank.tone;
    const svg = doc.createElementNS(SVG, "svg");
    const draw = (d, filled) => {
        const path = doc.createElementNS(SVG, "path");
        path.setAttribute("d", d);
        path.setAttribute("fill", filled ? tone : "none");
        if (!filled) {
            path.setAttribute("stroke", tone);
            path.setAttribute("stroke-width", "2.3");
            path.setAttribute("stroke-linecap", "round");
            path.setAttribute("stroke-linejoin", "round");
        }
        svg.appendChild(path);
        return path;
    };

    svg.setAttribute("viewBox", "0 0 32 32");
    const frame = draw("M16 1.8 28 8.4v15.2L16 30.2 4 23.6V8.4z", false);
    frame.setAttribute("fill", "#0C120C");

    if (place === 7) {
        draw("M9 21.5h14M9.4 18.6 8.2 11.4l4.4 3L16 9.2l3.4 5.2 4.4-3-1.2 7.2z", true);
        draw("M10 22h12", false);
    } else if (place === 6) {
        draw("M16 7.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8L16 20.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z", true);
    } else {
        const chevrons = place % 3 + 1;
        const stone = place > 2;
        const gap = stone && chevrons === 3 ? 3.4 : 3.9;
        const foot = stone ? 24 : 21.4 + (chevrons - 1) * 1.7;

        for (let i = 0; i < chevrons; i += 1) {
            const y = foot - i * gap;
            draw(`M10.6 ${y.toFixed(1)} 16 ${(y - 4.4).toFixed(1)} 21.4 ${y.toFixed(1)}`, false);
        }
        if (stone) {
            const y = foot - (chevrons - 1) * gap - 4.4 - 2.2;
            draw(`M16 ${y.toFixed(1)}l2.7-3.1-2.7-3.1-2.7 3.1z`, true);
        }
    }

    holder.appendChild(svg);

    return holder;

}

/**
 * Opens a sheet over a page and returns { element, close }. Escape, a tap
 * beside it and the cross close it; the keyboard stays inside and goes back
 * to where it was.
 *
 * @param {Document} doc
 * @param {HTMLElement} page - the page the sheet belongs to
 * @param {object} options
 * @param {string} options.title
 * @param {(HTMLElement|null)[]} options.body
 * @param {HTMLElement[]} [options.foot] - buttons under it
 * @param {Function} [options.onClose]
 */
export function openPageSheet(doc, page, { title, body = [], foot = [], onClose = null }) {

    const opener = doc.activeElement;
    const scrim = part(doc, "div", "np-scrim");
    const sheet = part(doc, "section", "np-sheet");
    const top = part(doc, "div", "np-sheet__top");
    const inside = part(doc, "div", "np-sheet__in");
    const cross = part(doc, "button", "np-square");
    let open = true;

    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-label", title);
    cross.type = "button";
    cross.setAttribute("aria-label", "Close");
    cross.appendChild(pageIcon(doc, "x", 20));
    top.append(part(doc, "h2", "", title), cross);
    inside.append(...body.filter(Boolean));
    sheet.append(top, inside);

    if (foot.length) {
        const row = part(doc, "div", "np-sheet__foot");
        row.append(...foot);
        sheet.appendChild(row);
    }

    scrim.appendChild(sheet);

    const close = () => {
        if (!open) {
            return;
        }
        open = false;
        scrim.remove?.();
        if (opener && opener.isConnected && typeof opener.focus === "function") {
            opener.focus({ preventScroll: true });
        }
        if (typeof onClose === "function") {
            onClose();
        }
    };

    cross.addEventListener("click", close);
    scrim.addEventListener("click", (event) => {
        if (event.target === scrim) {
            close();
        }
    });
    scrim.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close();
        } else if (event.key === "Tab") {
            const stops = [...sheet.querySelectorAll("button:not([disabled]), input, select, textarea, a[href]")]
                .filter((stop) => stop.getClientRects().length);
            const place = stops.indexOf(doc.activeElement);
            const next = place + (event.shiftKey ? -1 : 1);

            if (stops.length) {
                event.preventDefault();
                stops[(next + stops.length) % stops.length].focus();
            }
        }
    });

    page.appendChild(scrim);
    cross.focus?.({ preventScroll: true });

    return { element: sheet, close };

}
