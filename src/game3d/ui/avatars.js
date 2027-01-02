import { withBase } from "../../basePath.js";
// ============================================================
// AVATARS (2026-12-08)
// ============================================================
//
// The owner asked for a way to change the avatar. A player picks
// one of twelve drawn emblems in their profile; the server stores
// its id (users.avatar, a short name - never an image, an upload or
// a URL) and everyone sees the same emblem by id.
//
// The drawings are original, made of plain shapes, and live here as
// SVG. Nothing a player types or a server sends ever becomes
// markup: paintAvatar() looks the id up in this file's own table
// and writes this file's own string, or falls back to initials
// written as text.
//
// Ownership (2026-12-15, plan §4): the original twelve are
// default-free forever; seasonal / box / good-shot avatars
// are earned and ownership-checked server-side. Tier and
// how-to-earn metadata come from the shared catalogue
// (shared/avatars/avatarCatalogue.js) so client and server
// cannot disagree; this file only adds the drawings. A test
// pins that every catalogue id has a drawing here.

import {
    AVATAR_CATALOGUE, AVATAR_CATALOGUE_IDS
} from "../../../shared/avatars/avatarCatalogue.js";

const STYLE_ID = "pool3d-avatars-style";

const CSS = `
.p3d-ava-art { padding: 0 !important; overflow: hidden; background: none !important; }
.p3d-ava-art > svg { width: 100%; height: 100%; display: block;
  filter: drop-shadow(0 3px 6px rgba(0,0,0,.5)) saturate(1.12); }
.p3d-ava-art > img { width: 100%; height: 100%; display: block;
  object-fit: contain;
  filter: drop-shadow(0 3px 6px rgba(0,0,0,.55)) saturate(1.1); }
`;

/** A round badge: a two-colour ground and whatever is drawn on it. */
const badge = (id, from, to, art) =>
    `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
    `<defs><linearGradient id="av-${id}" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>` +
    `<circle cx="32" cy="32" r="32" fill="url(#av-${id})"/>` +
    `<ellipse cx="32" cy="58" rx="30" ry="14" fill="#000" opacity="0.28"/>` +
    `${art}` +
    `<ellipse cx="22" cy="13" rx="17" ry="8" fill="#fff" opacity="0.20" transform="rotate(-24 22 13)"/>` +
    `<circle cx="32" cy="32" r="30.5" fill="none" stroke="#fff" stroke-opacity="0.22" stroke-width="1.6"/>` +
    `<circle cx="32" cy="32" r="27.5" fill="none" stroke="#000" stroke-opacity="0.30" stroke-width="1.2"/></svg>`;

const ball = (fill, number, stripe) =>
    `<circle cx="32" cy="32" r="21" fill="${stripe ? "#f6f2e6" : fill}"/>` +
    (stripe ? `<path d="M12.5 24h39a21 21 0 0 1 0 16h-39a21 21 0 0 1 0-16z" fill="${fill}"/>` : "") +
    `<circle cx="32" cy="32" r="10" fill="#f6f2e6"/>` +
    `<text x="32" y="38" text-anchor="middle" font-family="'Barlow Condensed',sans-serif" font-style="normal" font-weight="800" font-size="16" fill="#111">${number}</text>` +
    `<ellipse cx="24" cy="20" rx="6" ry="3.4" fill="#fff" opacity="0.45" transform="rotate(-30 24 20)"/>`;

/** id -> drawing. The ids are what the server stores. */
const DRAWINGS = Object.freeze({

    eight: badge("eight", "#2b3a2f", "#0c130e", ball("#111", "8", false)),

    nine: badge("nine", "#3a3320", "#14110a", ball("#f2c21b", "9", true)),

    "cue-ball": badge("cue-ball", "#1d4d33", "#0a2417",
            `<circle cx="32" cy="32" r="21" fill="#f6f2e6"/><circle cx="32" cy="32" r="4" fill="#d43a3a"/>` +
            `<ellipse cx="24" cy="20" rx="6" ry="3.4" fill="#fff" opacity="0.7" transform="rotate(-30 24 20)"/>`),

    rack: badge("rack", "#17603a", "#0a2a1a",
            `<path d="M32 12 52 48H12z" fill="none" stroke="#d9b24a" stroke-width="3" stroke-linejoin="round"/>` +
            `<circle cx="32" cy="24" r="4.2" fill="#f2c21b"/><circle cx="27" cy="33" r="4.2" fill="#2f63c9"/>` +
            `<circle cx="37" cy="33" r="4.2" fill="#d43a3a"/><circle cx="22" cy="42" r="4.2" fill="#7b3fb5"/>` +
            `<circle cx="32" cy="42" r="4.2" fill="#111"/><circle cx="42" cy="42" r="4.2" fill="#e2752a"/>`),

    cues: badge("cues", "#3b2a1c", "#150e08",
            `<g stroke-linecap="round"><path d="M14 50 50 14" stroke="#ecd2a0" stroke-width="4"/>` +
            `<path d="M14 50 24 40" stroke="#17120f" stroke-width="5"/><path d="M48 16 50 14" stroke="#3d6fb0" stroke-width="4"/>` +
            `<path d="M50 50 14 14" stroke="#ecd2a0" stroke-width="4"/>` +
            `<path d="M50 50 40 40" stroke="#17120f" stroke-width="5"/><path d="M16 16 14 14" stroke="#3d6fb0" stroke-width="4"/></g>` +
            `<circle cx="32" cy="32" r="5" fill="#d9b24a"/>`),

    chalk: badge("chalk", "#1c2f4d", "#0a1322",
            `<path d="M18 26 32 18 46 26 32 34z" fill="#6aa2e6"/><path d="M18 26v14l14 8V34z" fill="#3d6fb0"/>` +
            `<path d="M46 26v14l-14 8V34z" fill="#2c548a"/><ellipse cx="32" cy="26" rx="6" ry="3.4" fill="#9cc4f2"/>`),

    crown: badge("crown", "#4a1730", "#1a0711",
            `<path d="M14 44 12 22l11 9 9-14 9 14 11-9-2 22z" fill="#f0cf6a" stroke="#8f6f22" stroke-width="1.5" stroke-linejoin="round"/>` +
            `<rect x="14" y="44" width="36" height="6" rx="2" fill="#d9b24a"/>` +
            `<circle cx="32" cy="38" r="3" fill="#d43a3a"/><circle cx="22" cy="40" r="2" fill="#f6f2e6"/><circle cx="42" cy="40" r="2" fill="#f6f2e6"/>`),

    bolt: badge("bolt", "#1f2a12", "#0a0f05",
            `<path d="M36 8 16 36h13l-3 20 22-30H34z" fill="#c6ff5a" stroke="#f4ffd6" stroke-width="1.5" stroke-linejoin="round"/>`),

    flame: badge("flame", "#4d1c12", "#1c0805",
            `<path d="M32 8c2 10 14 14 14 28a14 14 0 0 1-28 0c0-7 4-10 6-15 2 4 4 5 5 5-2-7 0-13 3-18z" fill="#f2702a"/>` +
            `<path d="M32 30c1 5 7 7 7 13a7 7 0 0 1-14 0c0-5 5-7 7-13z" fill="#f6d04a"/>`),

    star: badge("star", "#2a2350", "#0e0b20",
            `<path d="M32 10l6.5 14.2 15.5 1.7-11.6 10.4 3.3 15.2L32 43.6 18.3 51.5l3.3-15.2L10 25.900l15.500-1.700z" fill="#f0cf6a" stroke="#fffbe0" stroke-width="1.5" stroke-linejoin="round"/>`),

    shark: badge("shark", "#0e5a78", "#062433",
            `<path d="M20 42c4-16 12-24 22-28-3 9-2 19 4 28z" fill="#cfd4d6"/><path d="M33 20c-2 7-1 15 3 22h10c-6-9-7-19-4-28-3 1-6 3-9 6z" fill="#9aa3a8"/>` +
            `<path d="M-2 44c5-4 10-4 15 0s10 4 15 0 10-4 15 0 10 4 15 0 6-3 8-3v25H-2z" fill="#5fe0d0" opacity="0.9"/>`),

    diamond: badge("diamond", "#123a4d", "#06161f",
            `<path d="M20 16h24l10 12-22 26L10 28z" fill="#8fd3ff"/><path d="M20 16 26 28H10zM44 16 38 28h16z" fill="#c9ecff"/>` +
            `<path d="M26 28h12L32 54z" fill="#5fb4ea"/><path d="M26 28 32 16l6 12z" fill="#eaf7ff"/>`),

    // ---- seasonal (tier-gated at rollover) ----
    "season-comet": badge("season-comet", "#1c2f4d", "#080f1c",
        `<path d="M46 14c-8 2-20 12-28 28l6 6c14-8 22-18 24-30z" fill="#8fd3ff"/>` +
        `<circle cx="44" cy="20" r="7" fill="#eaf7ff"/>` +
        `<path d="M14 50l10-4-4 10z" fill="#5fb4ea"/>` +
        `<circle cx="18" cy="18" r="1.8" fill="#fff"/><circle cx="28" cy="12" r="1.4" fill="#fff"/>`),

    "season-laurel": badge("season-laurel", "#3a2f14", "#161106",
        `<path d="M20 50c-6-8-7-20-2-32l5 3c-4 10-3 19 2 26z" fill="#d9b24a"/>` +
        `<path d="M44 50c6-8 7-20 2-32l-5 3c4 10 3 19-2 26z" fill="#d9b24a"/>` +
        `<circle cx="32" cy="34" r="11" fill="#111"/><circle cx="32" cy="34" r="6" fill="#f6f2e6"/>` +
        `<text x="32" y="38.5" text-anchor="middle" font-family="'Barlow Condensed',sans-serif" font-style="normal" font-weight="800" font-size="10" fill="#111">8</text>`),

    // ---- mystery / weekly box ----
    "box-phoenix": badge("box-phoenix", "#4d1414", "#1c0606",
        `<path d="M32 10c3 8 12 10 14 20 1 8-4 14-10 17l4 7-8-4-8 4 4-7c-6-3-11-9-10-17 1-6 5-9 7-13 1 3 3 4 4 4-1-5 0-8 3-11z" fill="#f2702a"/>` +
        `<path d="M32 28c2 4 6 6 6 11a6 6 0 0 1-12 0c0-4 4-6 6-11z" fill="#f6d04a"/>`),

    "box-onyx": badge("box-onyx", "#23232b", "#0a0a0e",
        ball("#1a1a20", "8", false) +
        `<path d="M14 14l6 6M50 14l-6 6" stroke="#d9b24a" stroke-width="3" stroke-linecap="round"/>`),

    // ---- good shot ----
    "shot-sniper": badge("shot-sniper", "#123a2a", "#061a12",
        `<circle cx="32" cy="32" r="19" fill="none" stroke="#c6ff5a" stroke-width="3"/>` +
        `<circle cx="32" cy="32" r="10" fill="none" stroke="#c6ff5a" stroke-width="2"/>` +
        `<circle cx="32" cy="32" r="3.4" fill="#f6f2e6"/>` +
        `<path d="M32 6v12M32 46v12M6 32h12M46 32h12" stroke="#c6ff5a" stroke-width="3" stroke-linecap="round"/>`)

});

/**
 * id -> { name, tier, howToEarn, svg }. Name/tier/howToEarn
 * are the shared catalogue's; svg is this file's drawing.
 */
export const AVATARS = Object.freeze(Object.fromEntries(
    AVATAR_CATALOGUE_IDS.map((id) => [id, Object.freeze({
        name: AVATAR_CATALOGUE[id].name,
        tier: AVATAR_CATALOGUE[id].tier,
        howToEarn: AVATAR_CATALOGUE[id].howToEarn,
        svg: DRAWINGS[id]
    })])));

/** The ids a player may choose, in the order the picker shows them. */
export const AVATAR_IDS = Object.freeze(Object.keys(AVATARS));

/** Is this a drawn avatar? Anything else is shown as initials. */
export function isAvatar(id) {
    return typeof id === "string" &&
        Object.prototype.hasOwnProperty.call(AVATARS, id);
}

let painted = 0;

/**
 * The drawing with a ground colour of its own. Two copies of one avatar
 * used the same gradient name, and a browser takes the first it finds: when
 * that copy stood on a hidden page, the visible one had a black ground.
 */
function ownGround(svg) {

    painted += 1;

    return svg.replace(/(id="|url\(#)(av-[a-z-]+)/g, `$1$2-${painted}`);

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
 * Puts an avatar in an element: the drawn emblem for a known id,
 * or `fallback` (initials) as plain text for anything else.
 *
 * @param {HTMLElement} element
 * @param {string|null|undefined} avatarId
 * @param {string} [fallback]
 * @returns {boolean} whether an emblem was drawn
 */
/** Step464: earned avatars wear the ChatGPT season art
 * (shop tiles were flat SVG beside the 3D season strip);
 * default emblems keep their drawings, now glossed. */
const ART_AVATARS = Object.freeze({
    "season-comet": withBase("/assets/design/season-avatar-galaxy-cosmic.webp"),
    "season-laurel": withBase("/assets/design/season-avatar-royal-gold.webp"),
    "box-phoenix": withBase("/assets/design/season-avatar-dragon-fire.webp"),
    "box-onyx": withBase("/assets/design/season-avatar-void-dark-matter.webp"),
    "shot-sniper": withBase("/assets/design/season-avatar-neon-cyber.webp")
});
export function avatarArtSrc(id) {
    return Object.prototype.hasOwnProperty.call(ART_AVATARS, id)
        ? ART_AVATARS[id] : null;
}

export function paintAvatar(element, avatarId, fallback = "") {

    if (!element) {
        return false;
    }

    const known = isAvatar(avatarId);
    const classes = element.classList;

    if (known) {

        ensureStyle(element.ownerDocument ||
            (typeof document !== "undefined" ? document : null));

        // this file's own constant, never anything sent or typed
        element.textContent = "";
        const artSrc = avatarArtSrc(avatarId);
        const doc = element.ownerDocument ||
            (typeof document !== "undefined" ? document : null);
        if (artSrc && doc && doc.createElement &&
                element.appendChild) {
            element.innerHTML = "";
            const img = doc.createElement("img");
            img.setAttribute?.("src", artSrc);
            img.setAttribute?.("alt", "");
            img.setAttribute?.("loading", "lazy");
            img.setAttribute?.("decoding", "async");
            element.appendChild(img);
        } else {
            element.innerHTML = ownGround(AVATARS[avatarId].svg);
        }

        if (classes && typeof classes.add === "function") {
            classes.add("p3d-ava-art");
        }

        element.dataset && (element.dataset.avatar = avatarId);

        return true;

    }

    element.innerHTML = "";
    element.textContent = fallback;

    if (classes && typeof classes.remove === "function") {
        classes.remove("p3d-ava-art");
    }

    if (element.dataset) {
        delete element.dataset.avatar;
    }

    return false;

}
