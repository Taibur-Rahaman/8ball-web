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
    BADGES, resolveBadge
} from "../../../shared/badges/badgeCatalogue.js";
import {
    artOverrideUrl, brandArtImgHtml, tagBrandArt,
    untagBrandArt, registerArtRepainter
} from "./branding.js";
import { badgeSlotKey }
    from "../../../shared/branding/brandingSlots.js";

const STYLE_ID = "pool3d-badges-style";

/** Rarity sequence rank, common -> legendary (Step395). */
export const RARITY_RANK = Object.freeze({
    common: 0, rare: 1, epic: 2, legendary: 3
});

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
        `<text x="32" y="38" text-anchor="middle" font-family="'Barlow Condensed',sans-serif" font-style="normal" font-weight="800" font-size="16" fill="#111">8</text>` +
        `<ellipse cx="25" cy="21" rx="5.4" ry="3" fill="#fff" opacity="0.45" transform="rotate(-30 25 21)"/>`

});

let badgeSeq = 0;

/** Shield ground + glyph, as this file's own SVG string. */
function badgeSvg(resolved) {

    const { glyph, from, to, ink } = resolved.art;
    const draw = GLYPHS[glyph];

    if (!draw) {
        return null;
    }

    // A name of its own for every copy: a browser takes the first
    // gradient with that name, and if that copy is on a hidden
    // page the visible one loses its colour.
    badgeSeq += 1;
    const gid = `bd-${resolved.templateId}-${badgeSeq}`;

    // Step395 glossy sequence: rarity trim escalates
    // common (plain) -> rare (double rim) -> epic (gems) ->
    // legendary (gems + crown studs + sparkle), highlight
    // sweep on every shield, level badges carry their
    // milestone number in a pill so 10..100 reads at a glance.
    const rank = RARITY_RANK[resolved.rarity] ?? 0;
    const trim = ({ BRONZE: "#cd8a52", SILVER: "#dfeaf6",
        GOLD: "#f7d250", DIAMOND: "#bfeaff" })[resolved.tierBand] ||
        ["#9aa3a8", "#8fd3ff", "#c39bff", "#f7d250"][rank];
    const gems = rank >= 2
        ? `<circle cx="14" cy="16" r="2.6" fill="${trim}"/>` +
          `<circle cx="50" cy="16" r="2.6" fill="${trim}"/>` +
          `<circle cx="32" cy="57" r="2.6" fill="${trim}"/>`
        : "";
    const crownStuds = rank >= 3
        ? `<path d="M24 8l2.5-4L32 8l5.5-4L40 8l-1.5 4h-13z" ` +
          `fill="${trim}"/>` +
          `<path d="M52 34l1.2 2.6L56 38l-2.8 1.4L52 42l-1.2-2.6` +
          `L48 38l2.8-1.4z" fill="#ffffff" opacity="0.9"/>`
        : "";
    const milestone = Number.isInteger(resolved.milestone)
        ? `<rect x="${resolved.milestone >= 100 ? 19 : 22}" ` +
          `y="47" width="${resolved.milestone >= 100 ? 26 : 20}" ` +
          `height="12" rx="6" fill="#101418" ` +
          `stroke="${trim}" stroke-width="1.4"/>` +
          `<text x="32" y="56.5" text-anchor="middle" ` +
          // Step440D: numbers straight Barlow Condensed
          // 800, never 900/system-ui (font rule).
          `font-family="'Barlow Condensed',sans-serif" ` +
          `font-weight="800" ` +
          `font-size="9.5" fill="${trim}">${resolved.milestone}</text>`
        : "";
    return `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
        `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1">` +
        `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>` +
        `<path d="M32 3l22 7v20c0 15-9 25-22 31C19 55 10 45 10 30V10z" fill="url(#${gid})" stroke="${trim}" stroke-width="${1.6 + rank * 0.7}"/>` +
        (rank >= 1
            ? `<path d="M32 7.5l18 5.7V30c0 12.4-7.4 20.7-18 25.7C21.4 50.7 14 42.4 14 30V13.2z" fill="none" stroke="${trim}" stroke-width="1" opacity="0.75"/>`
            : "") +
        `<ellipse cx="24" cy="17" rx="10" ry="5.5" fill="#ffffff" opacity="0.20" transform="rotate(-24 24 17)"/>` +
        draw(ink) + gems + crownStuds + milestone +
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
function paintResolved(element, badgeId, resolved,
    isTemplate = false) {

    if (!element) {
        return false;
    }

    const svg = resolved ? badgeSvg(resolved) : null;
    const classes = element.classList;

    if (svg) {

        ensureStyle(element.ownerDocument ||
            (typeof document !== "undefined" ? document : null));

        // Step404: an admin upload for badge-<templateId>
        // replaces the built-in SVG shield (seasonal stamped
        // ids share their template slot); no upload (the
        // shipped state) draws this file's own constant,
        // never anything sent or typed.
        const slotKey = badgeSlotKey(resolved.templateId);
        element.textContent = "";
        element.innerHTML =
            brandArtImgHtml(artOverrideUrl(slotKey)) || svg;
        tagBrandArt(element, "badge", badgeId, slotKey);
        if (element.dataset) {
            if (isTemplate) {
                element.dataset.brandArtTemplate = "1";
            } else {
                delete element.dataset.brandArtTemplate;
            }
        }

        if (classes && typeof classes.add === "function") {
            classes.add("p3d-badge-art");
        }

        element.dataset && (element.dataset.badge = badgeId);
        element.dataset &&
            (element.dataset.rarity = resolved.rarity);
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
    untagBrandArt(element);

    return false;

}

export function paintBadge(element, badgeId) {
    return paintResolved(element, badgeId,
        resolveBadge(badgeId));
}

/**
 * Shop/catalogue display only: paint a badge TEMPLATE
 * (incl. bare season-bronze..season-diamond, which
 * resolveBadge rightly refuses as a granted id).
 * Granted-id rules are unchanged - this never grants,
 * owns or features anything; it only draws catalogue art.
 */
export function paintBadgeTemplate(element, templateId) {
    const template = typeof templateId === "string" &&
        Object.prototype.hasOwnProperty.call(BADGES, templateId)
        ? BADGES[templateId] : null;
    return paintResolved(element, templateId,
        template ? { ...template, templateId: template.id,
            seasonId: null } : null, true);
}

export { resolveBadge };

// Step404: repaint in place when a branding payload lands
// after first paint (upload appears / reset restores SVG).
registerArtRepainter((element) => {
    if (!element || !element.dataset ||
        element.dataset.brandArtKind !== "badge") {
        return false;
    }
    return element.dataset.brandArtTemplate
        ? paintBadgeTemplate(element, element.dataset.brandArtId)
        : paintBadge(element, element.dataset.brandArtId);
});
