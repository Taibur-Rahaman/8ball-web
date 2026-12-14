// ============================================================
// BADGE EMBLEMS (2026-12-15, client changes 14 Dec §3)
// ============================================================
//
// Draws a badge id as an original shield emblem: a two-colour
// ground and a plain-shape glyph (rack triangle, cue, crown,
// laurel, star, eight ball...), all drawn for this game.
// The catalogue (shared/badges/badgeCatalogue.js) carries an
// art DESCRIPTOR per badge - glyph name + colours - never
// markup. paintBadge() looks the glyph up in this file's own
// table and writes this file's own string, or draws nothing
// for an unknown id. Nothing a server sends becomes markup,
// the same rule avatars.js follows.

import {
    resolveBadge
} from "../../../shared/badges/badgeCatalogue.js";

const STYLE_ID = "pool3d-badges-style";

const CSS = `
.p3d-badge-art { padding: 0 !important; overflow: hidden; background: none !important; }
.p3d-badge-art > svg { width: 100%; height: 100%; display: block; }
`;

/** Glyph name -> drawing, in the badge's ink colour. */
const GLYPHS = Object.freeze({

    rack: (ink) =>
        `<path d="M32 14 50 48H14z" fill="none" stroke="${ink}" stroke-width="3.4" stroke-linejoin="round"/>` +
        `<circle cx="32" cy="27" r="4" fill="${ink}"/>` +
        `<circle cx="26" cy="38" r="4" fill="${ink}" opacity="0.75"/>` +
        `<circle cx="38" cy="38" r="4" fill="${ink}" opacity="0.75"/>`,

    cue: (ink) =>
        `<g stroke-linecap="round"><path d="M16 48 48 16" stroke="${ink}" stroke-width="4.4"/>` +
        `<path d="M16 48l9-9" stroke="#17120f" stroke-width="5.4"/>` +
        `<path d="M46 18l2-2" stroke="#3d6fb0" stroke-width="4.4"/></g>` +
        `<circle cx="44" cy="40" r="6" fill="#f6f2e6"/>`,

    chalk: (ink) =>
        `<path d="M18 27 32 19l14 8-14 8z" fill="${ink}"/>` +
        `<path d="M18 27v13l14 8V35z" fill="${ink}" opacity="0.65"/>` +
        `<path d="M46 27v13l-14 8V35z" fill="${ink}" opacity="0.45"/>`,

    bolt: (ink) =>
        `<path d="M36 9 17 36h12l-3 19 21-29H34z" fill="${ink}" stroke-linejoin="round"/>`,

    flame: (ink) =>
        `<path d="M32 9c2 10 13 14 13 27a13 13 0 0 1-26 0c0-7 4-10 6-14 2 4 4 5 5 5-2-7 0-13 2-18z" fill="${ink}"/>`,

    star: (ink) =>
        `<path d="M32 11l6.2 13.6 14.8 1.6-11 10 3.1 14.5L32 43.4l-13.1 7.3L22 36.2l-11-10 14.8-1.6z" fill="${ink}" stroke-linejoin="round"/>`,

    crown: (ink) =>
        `<path d="M15 43 13 23l10 8 9-13 9 13 10-8-2 20z" fill="${ink}" stroke-linejoin="round"/>` +
        `<rect x="15" y="43" width="34" height="6" rx="2" fill="${ink}"/>`,

    diamond: (ink) =>
        `<path d="M21 17h22l9 11-20 24L12 28z" fill="${ink}"/>` +
        `<path d="M21 17l5 11H12zM43 17l-5 11h14z" fill="#ffffff" opacity="0.45"/>` +
        `<path d="M26 28h12L32 52z" fill="#000000" opacity="0.18"/>`,

    laurel: (ink) =>
        `<path d="M21 50c-6-8-7-20-2-31l5 3c-4 9-3 18 2 25z" fill="${ink}"/>` +
        `<path d="M43 50c6-8 7-20 2-31l-5 3c4 9 3 18-2 25z" fill="${ink}"/>` +
        `<circle cx="32" cy="34" r="7" fill="${ink}"/>`,

    eight: (ink) =>
        `<circle cx="32" cy="32" r="19" fill="#111116"/>` +
        `<circle cx="32" cy="32" r="10" fill="${ink}"/>` +
        `<text x="32" y="38" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="16" fill="#111">8</text>` +
        `<ellipse cx="25" cy="21" rx="5.4" ry="3" fill="#fff" opacity="0.45" transform="rotate(-30 25 21)"/>`

});

/** Shield ground + glyph, as this file's own SVG string. */
function badgeSvg(resolved) {

    const { glyph, from, to, ink } = resolved.art;
    const draw = GLYPHS[glyph];

    if (!draw) {
        return null;
    }

    // Gradient ids must be unique per badge template on a page.
    const gid = `bd-${resolved.templateId}`;

    return `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
        `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1">` +
        `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>` +
        `<path d="M32 3l22 7v20c0 15-9 25-22 31C19 55 10 45 10 30V10z" fill="url(#${gid})" stroke="${ink}" stroke-width="2"/>` +
        draw(ink) +
        `</svg>`;

}

function ensureStyle(doc) {

    if (!doc || !doc.head || typeof doc.getElementById !== "function" ||
        doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    doc.head.appendChild(style);

}

/**
 * Puts a badge emblem in an element. Unknown ids draw
 * nothing and clear the element. Returns whether an emblem
 * was drawn.
 */
export function paintBadge(element, badgeId) {

    if (!element) {
        return false;
    }

    const resolved = resolveBadge(badgeId);
    const svg = resolved ? badgeSvg(resolved) : null;
    const classes = element.classList;

    if (svg) {

        ensureStyle(element.ownerDocument ||
            (typeof document !== "undefined" ? document : null));

        // this file's own constant, never anything sent or typed
        element.textContent = "";
        element.innerHTML = svg;

        if (classes && typeof classes.add === "function") {
            classes.add("p3d-badge-art");
        }

        element.dataset && (element.dataset.badge = badgeId);
        element.setAttribute &&
            element.setAttribute("aria-label", resolved.name);
        element.title = `${resolved.name} · ${resolved.rarity}`;

        return true;

    }

    element.innerHTML = "";
    element.textContent = "";

    if (classes && typeof classes.remove === "function") {
        classes.remove("p3d-badge-art");
    }

    if (element.dataset) {
        delete element.dataset.badge;
    }

    return false;

}

export { resolveBadge };
