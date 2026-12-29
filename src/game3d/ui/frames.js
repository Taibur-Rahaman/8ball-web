// ============================================================
// SEASON PROFILE FRAMES (Step395, 2026-12-25, Sir's order:
// "image icon badge and frame with sequence")
// ============================================================
//
// Frame ids existed since migration 073 (frame-bronze ..
// frame-diamond, granted by SeasonService) but had NO art —
// SeasonsView named them in text only. This module draws the
// sequence Bronze -> Silver -> Gold -> Diamond as original
// glossy SVG rings with a transparent centre, so the avatar
// disc underneath shows through. Richness escalates per tier:
// bronze plain band, silver double band + studs, gold laurel
// + gems, diamond crown + big gems + sparkles.
//
// Same safety rule as badges.js / avatars.js: the art is this
// file's own constant table keyed by id; nothing a server
// sends becomes markup. Unknown ids draw nothing.

import {
    artOverrideUrl, brandArtImgHtml, tagBrandArt,
    untagBrandArt, registerArtRepainter
} from "./branding.js";
import { frameSlotKey }
    from "../../../shared/branding/brandingSlots.js";

const STYLE_ID = "pool3d-frames-style";

const CSS = `
.p3d-frame-art { padding: 0 !important; overflow: visible;
    background: none !important; pointer-events: none; }
.p3d-frame-art > svg { width: 100%; height: 100%;
    display: block; overflow: visible; }
`;

/** Tier sequence, lowest to highest. Order is the product. */
export const FRAME_SEQUENCE = Object.freeze([
    "frame-bronze", "frame-silver", "frame-gold", "frame-diamond"
]);

const TIERS = Object.freeze({
    "frame-bronze": Object.freeze({
        name: "Bronze", rank: 0,
        light: "#f0c8a0", mid: "#b87333", dark: "#5e3418",
        gem: "#e8a06a", studs: 0, laurel: false, crown: false
    }),
    "frame-silver": Object.freeze({
        name: "Silver", rank: 1,
        light: "#ffffff", mid: "#c3ccd6", dark: "#5a6470",
        gem: "#dfeaf6", studs: 8, laurel: false, crown: false
    }),
    "frame-gold": Object.freeze({
        name: "Gold", rank: 2,
        light: "#fff3b0", mid: "#e8b93c", dark: "#7a5410",
        gem: "#d43a3a", studs: 8, laurel: true, crown: false
    }),
    "frame-diamond": Object.freeze({
        name: "Diamond", rank: 3,
        light: "#ffffff", mid: "#9fdcff", dark: "#1d5f86",
        gem: "#bfeaff", studs: 12, laurel: true, crown: true
    })
});

export function isFrame(id) {
    return typeof id === "string" &&
        Object.prototype.hasOwnProperty.call(TIERS, id);
}

/** Sequence position 0..3, or -1 for unknown. Pure. */
export function frameRank(id) {
    return isFrame(id) ? TIERS[id].rank : -1;
}

function studs(tier) {
    if (!tier.studs) return "";
    let out = "";
    for (let i = 0; i < tier.studs; i += 1) {
        const a = (i / tier.studs) * Math.PI * 2 - Math.PI / 2;
        const x = 50 + Math.cos(a) * 44;
        const y = 50 + Math.sin(a) * 44;
        out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" ` +
            `r="${tier.rank >= 3 ? 3.4 : 2.6}" fill="${tier.gem}" ` +
            `stroke="${tier.dark}" stroke-width="0.8"/>`;
    }
    return out;
}

function laurel(tier) {
    if (!tier.laurel) return "";
    const leaf = (side) => {
        let out = "";
        for (let i = 0; i < 5; i += 1) {
            const a = (140 - i * 22) * Math.PI / 180;
            const x = 50 + side * Math.cos(a) * 47;
            const y = 50 + Math.sin(a) * 47;
            const rot = side * (50 - i * 22);
            out += `<ellipse cx="${x.toFixed(1)}" ` +
                `cy="${y.toFixed(1)}" rx="8" ry="3.6" ` +
                `fill="${tier.mid}" stroke="${tier.dark}" ` +
                `stroke-width="0.7" transform="rotate(${rot} ` +
                `${x.toFixed(1)} ${y.toFixed(1)})"/>`;
        }
        return out;
    };
    return leaf(-1) + leaf(1);
}

function crown(tier) {
    if (!tier.crown) return "";
    return `<g><path d="M33 14 37 2l7 7 6-10 6 10 7-7 4 12z" ` +
        `fill="${tier.mid}" stroke="${tier.dark}" ` +
        `stroke-width="1.2" stroke-linejoin="round"/>` +
        `<circle cx="50" cy="7" r="3" fill="${tier.gem}"/>` +
        `<circle cx="41" cy="10" r="1.8" fill="${tier.gem}"/>` +
        `<circle cx="59" cy="10" r="1.8" fill="${tier.gem}"/></g>` +
        `<path d="M14 26l1.6 3.4L19 31l-3.4 1.6L14 36l-1.6-3.4` +
        `L9 31l3.4-1.6zM86 26l1.6 3.4L91 31l-3.4 1.6L86 36` +
        `l-1.6-3.4L81 31l3.4-1.6z" fill="#ffffff" opacity="0.9"/>`;
}

let frameSeq = 0;
function frameSvg(id) {
    const tier = TIERS[id];
    // Step442D: same frame shown twice (tier track +
    // owned frames) duplicated gradient ids; unique per
    // instance so url(#) never resolves to another copy.
    frameSeq += 1;
    const gid = `fr-${tier.name.toLowerCase()}-${frameSeq}`;
    const band = 7 + tier.rank * 1.6;
    return `<svg viewBox="0 0 100 100" ` +
        `xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
        `<defs><linearGradient id="${gid}" x1="0" y1="0" ` +
        `x2="1" y2="1"><stop offset="0" ` +
        `stop-color="${tier.light}"/><stop offset="0.45" ` +
        `stop-color="${tier.mid}"/><stop offset="1" ` +
        `stop-color="${tier.dark}"/></linearGradient></defs>` +
        // outer + inner ring, transparent centre
        `<circle cx="50" cy="50" r="46" fill="none" ` +
        `stroke="${tier.mid}" stroke-width="${band + 5}" opacity="0.22"/>` +
        `<circle cx="50" cy="50" r="44" fill="none" ` +
        `stroke="url(#${gid})" stroke-width="${band}"/>` +
        `<circle cx="50" cy="50" r="44" fill="none" ` +
        `stroke="#ffffff" stroke-width="1.2" opacity="0.35" ` +
        `stroke-dasharray="70 210" stroke-linecap="round" ` +
        `transform="rotate(-55 50 50)"/>` +
        `<circle cx="50" cy="50" r="${44 + band / 2}" fill="none" ` +
        `stroke="${tier.dark}" stroke-width="1.4"/>` +
        `<circle cx="50" cy="50" r="${44 - band / 2}" fill="none" ` +
        `stroke="${tier.dark}" stroke-width="1.4"/>` +
        (tier.rank >= 1
            ? `<circle cx="50" cy="50" r="37.5" fill="none" ` +
              `stroke="${tier.light}" stroke-width="1.6" ` +
              `opacity="0.85"/>`
            : "") +
        // glossy sweep on the band
        `<path d="M22 30a36 36 0 0 1 30-19" fill="none" ` +
        `stroke="#ffffff" stroke-width="${3 + tier.rank}" ` +
        `stroke-linecap="round" opacity="0.55"/>` +
        laurel(tier) + studs(tier) + crown(tier) +
        // bottom gem, bigger every tier
        `<path d="M50 ${94 - tier.rank} l${4 + tier.rank} ` +
        `${5 + tier.rank} l-${4 + tier.rank} ${5 + tier.rank} ` +
        `l-${4 + tier.rank}-${5 + tier.rank}z" ` +
        `fill="${tier.gem}" stroke="${tier.dark}" ` +
        `stroke-width="1"/>` +
        `</svg>`;
}

function ensureStyle(doc) {
    if (!doc || !doc.head ||
        typeof doc.getElementById !== "function" ||
        doc.getElementById(STYLE_ID)) {
        return;
    }
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

/**
 * Paints a season frame ring into an element (overlay it on
 * the avatar disc; centre stays transparent). Unknown ids
 * draw nothing and clear the element. Returns success.
 */
export function paintFrame(element, frameId) {
    if (!element) return false;
    const classes = element.classList;
    if (!isFrame(frameId)) {
        element.innerHTML = "";
        element.textContent = "";
        if (classes && typeof classes.remove === "function") {
            classes.remove("p3d-frame-art");
        }
        if (element.dataset) delete element.dataset.frameTier;
        untagBrandArt(element);
        return false;
    }
    ensureStyle(element.ownerDocument ||
        (typeof document !== "undefined" ? document : null));
    element.textContent = "";
    // Step404: an admin upload for the frame slot replaces
    // the built-in SVG ring; no upload (the shipped state)
    // draws this file's own constant art, never server markup.
    const slotKey = frameSlotKey(frameId);
    element.innerHTML =
        brandArtImgHtml(artOverrideUrl(slotKey)) ||
        frameSvg(frameId);
    tagBrandArt(element, "frame", frameId, slotKey);
    if (classes && typeof classes.add === "function") {
        classes.add("p3d-frame-art");
    }
    if (element.dataset) {
        element.dataset.frameTier =
            TIERS[frameId].name.toLowerCase();
    }
    element.setAttribute &&
        element.setAttribute("aria-label",
            `${TIERS[frameId].name} profile frame`);
    element.title = `${TIERS[frameId].name} profile frame`;
    return true;
}

// Step404: repaint in place when a branding payload lands
// after first paint (upload appears / reset restores SVG).
registerArtRepainter((element) => {
    if (!element || !element.dataset ||
        element.dataset.brandArtKind !== "frame") {
        return false;
    }
    return paintFrame(element, element.dataset.brandArtId);
});
