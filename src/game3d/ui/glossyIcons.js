// ============================================================
// GLOSSY ICON SET (Step395, 2026-12-25, Sir's order: image
// icons with sequence, into the app)
// ============================================================
//
// The 7 design webp icons (challenge/spin/hourly/knockouts/
// season-pass/win-box/world-chat) stay as they are. The
// everyday controls — wallet, bell, gear, friends, clubs,
// ranks, shop, chat — were plain line glyphs (NAV_ICONS).
// This module draws those eight as original glossy SVG:
// rounded tile, two-colour gradient, white highlight, bold
// glyph. Same box as the line icon it replaces, so no layout
// shift. Own constant table only; unknown names draw nothing.

import {
    artOverrideUrl, brandArtImgHtml, tagBrandArt,
    untagBrandArt, registerArtRepainter
} from "./branding.js";
import { glossyIconSlotKey }
    from "../../../shared/branding/brandingSlots.js";

const STYLE_ID = "pool3d-glossy-icons-style";

const CSS = `
.p3d-glossy-icon { padding: 0 !important; overflow: hidden;
    background: none !important; display: inline-flex;
    flex: none; }
.p3d-glossy-icon > svg { width: 100%; height: 100%;
    display: block; }
.p3d-settings-gear > svg { width: 100%; height: 100%;
    display: block; }
`;

/** Icon sequence: money -> alerts -> settings -> social -> play. */
export const GLOSSY_ICON_SEQUENCE = Object.freeze([
    "wallet", "bell", "gear", "friends",
    "clubs", "ranks", "shop", "chat"
]);

const ALIASES = Object.freeze({
    notifications: "bell", mail: "bell",
    settings: "gear", trophy: "ranks",
    leaderboard: "ranks", podium: "ranks"
});

const W = "#ffffff";
const ICONS = Object.freeze({
    wallet: Object.freeze({
        label: "Wallet", from: "#f7d250", to: "#b8860b",
        art: `<rect x="13" y="20" width="38" height="27" rx="6" ` +
            `fill="#7a5410"/><rect x="13" y="20" width="38" ` +
            `height="10" rx="5" fill="#a8730f"/>` +
            `<rect x="36" y="29" width="17" height="11" rx="5.5" ` +
            `fill="#f7d250" stroke="#7a5410" stroke-width="1.6"/>` +
            `<circle cx="44" cy="34.5" r="2.6" fill="#7a5410"/>` +
            `<circle cx="24" cy="27" r="4.5" fill="#ffe9a8"/>` +
            `<text x="24" y="30.5" text-anchor="middle" ` +
            `font-family="Barlow Condensed,sans-serif" font-weight="800" ` +
            `font-size="8" fill="#7a5410">$</text>`
    }),
    bell: Object.freeze({
        label: "Notifications", from: "#ffb37a", to: "#e2621b",
        art: `<path d="M32 12a13 13 0 0 1 13 13c0 9 3.5 12 3.5 12` +
            `h-33S19 34 19 25a13 13 0 0 1 13-13z" fill="${W}"/>` +
            `<circle cx="32" cy="44" r="5" fill="${W}"/>` +
            `<circle cx="32" cy="10" r="3.4" fill="${W}"/>` +
            `<path d="M24 22a8 8 0 0 1 5-6" fill="none" ` +
            `stroke="#e2621b" stroke-width="3" ` +
            `stroke-linecap="round"/>`
    }),
    gear: Object.freeze({
        label: "Settings", from: "#9fb4c8", to: "#46617c",
        art: `<g fill="#22364a"><circle cx="32" cy="32" r="11"/>` +
            [0, 45, 90, 135, 180, 225, 270, 315].map((deg) =>
                `<rect x="28.5" y="10" width="7" height="11" ` +
                `rx="2.5" transform="rotate(${deg} 32 32)"/>`
            ).join("") +
            `</g><circle cx="32" cy="32" r="6" fill="#46617c"/>` +
            `<circle cx="29.5" cy="29.5" r="2" fill="#dfeaf6"/>`
    }),
    friends: Object.freeze({
        label: "Friends", from: "#5fe0d0", to: "#128a7a",
        art: `<circle cx="25" cy="24" r="8" fill="${W}"/>` +
            `<path d="M10 48c1.5-9 7-13.5 15-13.5S38.5 39 40 48z" ` +
            `fill="${W}"/><circle cx="43" cy="27" r="6.5" ` +
            `fill="#d8fff8"/><path d="M40 36c6.5.5 11 4.5 12.5 12` +
            `H42c-.6-4.8-2-8.8-4.5-11.6z" fill="#d8fff8"/>`
    }),
    clubs: Object.freeze({
        label: "Clubs", from: "#c39bff", to: "#6d3fc0",
        art: `<path d="M32 9l17 6v15c0 12-7.5 20-17 25C22.5 50 ` +
            `15 42 15 30V15z" fill="${W}"/>` +
            `<circle cx="32" cy="29" r="8.5" fill="#1a1026"/>` +
            `<circle cx="32" cy="29" r="4.6" fill="${W}"/>` +
            `<text x="32" y="32.6" text-anchor="middle" ` +
            `font-family="Barlow Condensed,sans-serif" font-weight="800" ` +
            `font-size="8" fill="#1a1026">8</text>` +
            `<ellipse cx="28" cy="24" rx="3" ry="1.8" fill="${W}" ` +
            `opacity="0.65" transform="rotate(-30 28 24)"/>`
    }),
    ranks: Object.freeze({
        label: "Ranks", from: "#ffe9a8", to: "#d99a16",
        art: `<path d="M22 12h20v9a10 10 0 0 1-20 0z" ` +
            `fill="#8a6414"/><path d="M22 15h-7a7 7 0 0 0 8 9` +
            `M42 15h7a7 7 0 0 1-8 9" fill="none" ` +
            `stroke="#8a6414" stroke-width="4"/>` +
            `<path d="M32 31v7M24 48h16M27 38h10l1.5 10h-13z" ` +
            `fill="#8a6414"/><path d="m32 16 1.8 3.8 4.2.5-3.1 2.9` +
            `.8 4.1-3.7-2-3.7 2 .8-4.1-3.1-2.9 4.2-.5z" ` +
            `fill="#fff3b0"/>`
    }),
    shop: Object.freeze({
        label: "Shop", from: "#8fd3ff", to: "#2c6fd4",
        art: `<path d="M20 24h24l3 28a4 4 0 0 1-4 4.4H21A4 4 0 0 1 17 52z" ` +
            `fill="${W}"/><path d="M25 24v-3a7 7 0 0 1 14 0v3" ` +
            `fill="none" stroke="${W}" stroke-width="4.5"/>` +
            `<circle cx="25" cy="28" r="2.4" fill="#2c6fd4"/>` +
            `<circle cx="39" cy="28" r="2.4" fill="#2c6fd4"/>` +
            `<path d="m32 34 2.2 4.6 5 .6-3.7 3.4 1 4.9-4.5-2.5` +
            `-4.5 2.5 1-4.9-3.7-3.4 5-.6z" fill="#f7d250"/>`
    }),
    chat: Object.freeze({
        label: "Chat", from: "#a8ff7a", to: "#3f9e1f",
        art: `<path d="M14 14h36a4 4 0 0 1 4 4v20a4 4 0 0 1-4 4` +
            `H28l-12 10v-10h-2a4 4 0 0 1-4-4V18a4 4 0 0 1 4-4z" ` +
            `fill="${W}"/><circle cx="22" cy="28" r="3.2" ` +
            `fill="#3f9e1f"/><circle cx="32" cy="28" r="3.2" ` +
            `fill="#3f9e1f"/><circle cx="42" cy="28" r="3.2" ` +
            `fill="#3f9e1f"/>`
    })
});

export function resolveGlossyIcon(name) {
    if (typeof name !== "string") return null;
    const key = ALIASES[name] || name;
    return Object.prototype.hasOwnProperty.call(ICONS, key)
        ? key : null;
}

function iconSvg(key) {
    const icon = ICONS[key];
    return `<svg viewBox="0 0 64 64" ` +
        `xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
        `<defs><linearGradient id="gi-${key}" x1="0" y1="0" ` +
        `x2="0" y2="1"><stop offset="0" ` +
        `stop-color="${icon.from}"/><stop offset="1" ` +
        `stop-color="${icon.to}"/></linearGradient></defs>` +
        `<rect x="3" y="3" width="58" height="58" rx="15" ` +
        `fill="url(#gi-${key})"/>` +
        `<rect x="3" y="3" width="58" height="29" rx="15" ` +
        `fill="#ffffff" opacity="0.28"/>` +
        `<rect x="3" y="3" width="58" height="58" rx="15" ` +
        `fill="none" stroke="#000000" stroke-opacity="0.25" ` +
        `stroke-width="1.5"/>` +
        icon.art + `</svg>`;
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
 * Paints a glossy icon into an element. Unknown names draw
 * nothing and clear the element. Returns success.
 */
export function paintIcon(element, name) {
    if (!element) return false;
    const key = resolveGlossyIcon(name);
    const classes = element.classList;
    if (!key) {
        element.innerHTML = "";
        element.textContent = "";
        if (classes && typeof classes.remove === "function") {
            classes.remove("p3d-glossy-icon");
        }
        if (element.dataset) delete element.dataset.icon;
        untagBrandArt(element);
        return false;
    }
    ensureStyle(element.ownerDocument ||
        (typeof document !== "undefined" ? document : null));
    element.textContent = "";
    // Step404: an admin upload for icon-glossy-<name> replaces
    // the built-in SVG; no upload (the shipped state) draws
    // this file's own constant art, never server markup.
    const slotKey = glossyIconSlotKey(key);
    element.innerHTML =
        brandArtImgHtml(artOverrideUrl(slotKey)) || iconSvg(key);
    tagBrandArt(element, "glossy-icon", key, slotKey);
    if (classes && typeof classes.add === "function") {
        classes.add("p3d-glossy-icon");
    }
    if (element.dataset) element.dataset.icon = key;
    element.setAttribute &&
        element.setAttribute("aria-hidden", "true");
    return true;
}

/**
 * Step427B I3: ONE settings gear everywhere - the white
 * outline gear Sir approved on Home (issue 12), shared by
 * Home, the subpage HUD, the lobby HUD and the Profile
 * SETTINGS tile. (The glossy blue gear tile stays in the
 * icon set for admin-art slots; headers no longer use it.)
 */
export const SETTINGS_GEAR_SVG =
    '<svg viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" ' +
    'aria-hidden="true">' +
    '<circle cx="12" cy="12" r="6.4"/><circle cx="12" cy="12" r="2.2"/>' +
    '<path d="M12 2.8v2.8M12 18.4v2.8M2.8 12h2.8M18.4 12h2.8' +
    'M5.5 5.5l2 2M16.5 16.5l2 2M18.5 5.5l-2 2M7.5 16.5l-2 2"/></svg>';

/** The shared outline gear as a sized span. */
export function settingsGearEl(doc, sizePx = 22) {
    if (!doc || typeof doc.createElement !== "function") {
        return null;
    }
    ensureStyle(doc);
    const span = doc.createElement("span");
    span.className = "p3d-settings-gear";
    span.setAttribute?.("aria-hidden", "true");
    span.setAttribute?.("data-icon", "settings-gear");
    if (span.style) {
        span.style.display = "inline-flex";
        span.style.width = `${sizePx}px`;
        span.style.height = `${sizePx}px`;
        span.style.flex = "none";
    }
    span.innerHTML = SETTINGS_GEAR_SVG;
    return span;
}

/** A sized glossy-icon span, drop-in for protoIcon boxes. */
export function glossyIconEl(doc, name, sizeEm = 3.2) {
    if (!doc || typeof doc.createElement !== "function") {
        return null;
    }
    const size = Number.isFinite(Number(sizeEm)) &&
        Number(sizeEm) > 0 ? Math.min(Number(sizeEm), 16) : 3.2;
    const span = doc.createElement("span");
    span.className = "px-ic";
    if (span.style) {
        span.style.width = `${size}em`;
        span.style.height = `${size}em`;
    }
    paintIcon(span, name);
    return span;
}

// Step404: repaint in place when a branding payload lands
// after first paint (upload appears / reset restores SVG).
registerArtRepainter((element) => {
    if (!element || !element.dataset ||
        element.dataset.brandArtKind !== "glossy-icon") {
        return false;
    }
    return paintIcon(element, element.dataset.brandArtId);
});
