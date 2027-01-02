// ============================================================
// THE BOTTOM BAR'S LOOK, WRITTEN ONCE (2 Jan 2027)
// ============================================================
//
// The app shows the same bar from three places: PageNav (every
// page), the lobby's own copy (.fh-tabs) and the Practice page's
// own copy (.mp-practice-nav). Each of them carried its own style
// rules, and they drifted apart more than once. This sheet is the
// last word for all three: one rule is written here and applied to
// every copy, so the bar cannot change from page to page.
//
//   upright phone   full width, 70 px plus the home indicator,
//                   PLAY stands 16 px above it
//   everything else one floating bar of 54 px, PLAY as tall as the
//                   others, so a phone on its side keeps the room
//                   for the page
//
// The page you are on is marked on the button itself. The sliding
// marker behind the buttons is switched off: with the button's own
// frame there is exactly one mark, and it can never stand in the
// wrong place after the phone is turned.
//
// The Profile button carries the player's own picture. setDockFace()
// is told once (main3d, whenever the profile is read or changed) and
// every copy of the bar shows it, also one that is built later.

import { isAvatar, paintAvatar } from "./avatars.js";
import { slotUrl, guardBrandImage } from "./branding.js";

// The three copies, part by part. (:is() gives every copy the same weight.)
const BAR = "html body :is(.p3d-pagenav, .fh .fh-tabs, .mp-practice-nav)";
const ITEM = "html body :is(.p3d-pagenav .p3d-pagenav__item, .fh .fh-tabs .fh-tab, .mp-practice-nav .mp-practice-nav__item)";
const PLAY = "html body :is(.p3d-pagenav .p3d-pagenav__item--play, .fh .fh-tabs .fh-tab-play, .mp-practice-nav .mp-practice-nav__item--play)";
const ICON = "html body :is(.p3d-pagenav .p3d-pagenav__icon, .fh .fh-tabs .fh-tabimg, .mp-practice-nav .mp-practice-nav__icon)";
const PLAY_ICON = "html body :is(.p3d-pagenav .p3d-pagenav__item--play .p3d-pagenav__icon, .fh .fh-tabs .fh-tab-play .fh-ic, .mp-practice-nav .mp-practice-nav__item--play .mp-practice-nav__icon)";
const LABEL = "html body :is(.p3d-pagenav .p3d-pagenav__label, .fh .fh-tabs .fh-tabtxt, .mp-practice-nav .mp-practice-nav__txt)";
const PLAY_LABEL = "html body :is(.p3d-pagenav .p3d-pagenav__item--play .p3d-pagenav__label, .fh .fh-tabs .fh-tab-play .fh-tabtxt, .mp-practice-nav .mp-practice-nav__item--play .mp-practice-nav__txt)";

/** Where the bar floats: a phone on its side, a tablet, a computer. */
const FLOATING = "(orientation: landscape), (min-width: 900px)";

/** What a page leaves free at its foot, upright and floating. */
export const DOCK_ROOM = Object.freeze({ uprightPx: 90, floatingPx: 69 });

export const DOCK_STYLE_CSS = `
:root { --p3d-pagenav-clear: 90px; }
${BAR} {
    grid-template-columns: repeat(2, minmax(0, 1fr)) 84px repeat(2, minmax(0, 1fr)) !important;
    align-items: start; gap: 4px !important;
    height: calc(70px + env(safe-area-inset-bottom, 0px)) !important;
    padding: 6px 8px calc(6px + env(safe-area-inset-bottom, 0px)) !important;
    border: 0 !important; border-top: 1px solid #2C3A22 !important;
    border-radius: 0 !important;
    background: linear-gradient(180deg, #131A11, #090D09);
    box-shadow: 0 -10px 26px rgba(0, 0, 0, .45);
}
${ITEM} {
    box-sizing: border-box; height: 58px !important; min-height: 0 !important;
    flex-direction: column !important; justify-content: center; gap: 4px !important;
    border: 1px solid transparent; border-radius: 13px;
    color: #B4BDAD; text-transform: none;
}
html body .p3d-pagenav .p3d-pagenav__item--current:not(.p3d-pagenav__item--play) {
    border-color: #6C8F36; color: #C6FF5A;
    background: linear-gradient(180deg, #26351A, #141C10);
}
${ICON} {
    width: var(--dock-icon); height: var(--dock-icon); margin: 0;
    object-fit: contain; filter: none;
}
${LABEL} {
    font: 600 var(--dock-label)/1.15 var(--dock-label-font) !important;
    letter-spacing: 0 !important; text-transform: none !important;
}
${PLAY} {
    align-self: start; height: 68px !important; min-height: 0 !important;
    margin-top: -16px !important; gap: 3px !important;
    border: 0; border-radius: 15px; color: #0B1405;
    background: linear-gradient(180deg, #E4FF9A, #B9F54A 55%, #9BE22D);
    box-shadow: 0 4px 0 #6FA81F, 0 8px 22px rgba(198, 255, 90, .25);
}
${PLAY_ICON} {
    width: var(--dock-play-icon) !important; height: var(--dock-play-icon) !important;
    margin: 0 !important;
}
${PLAY_LABEL} {
    font: italic 800 var(--dock-play-font)/1.1 var(--dock-font) !important;
    letter-spacing: 0 !important; text-transform: uppercase !important;
}
html body .p3d-pagenav .p3d-pagenav__item--current .p3d-pagenav__label {
    font-weight: 700 !important; }
html body .p3d-pagenav .p3d-pagenav__icon img,
html body .mp-practice-nav .mp-practice-nav__icon img { filter: none; }
html body .p3d-pagenav .p3d-pagenav__indicator { display: none; }
html body .fh .fh-tabs .fh-tabdot { top: 4px; left: calc(50% + 9px); }

/* the player's own picture on the Profile button */
html body .p3d-dockface-slot { display: grid; place-items: center; flex: none; }
html body .p3d-dockface-slot > img { width: 100%; height: 100%; object-fit: contain; }
.p3d-dockface {
    display: grid; place-items: center; overflow: hidden; box-sizing: border-box;
    width: calc(var(--dock-icon) - 2px); height: calc(var(--dock-icon) - 2px);
    border-radius: 50%; box-shadow: 0 0 0 2px #33432F;
    background: #0E140E; color: #C6FF5A;
    font: 800 14px/1 var(--dock-font);
}
.p3d-dockface > * { width: 100%; height: 100%; display: block; }
.p3d-pagenav__item--current .p3d-dockface { box-shadow: 0 0 0 2px #C6FF5A; }

@media ${FLOATING} {
    :root { --p3d-pagenav-clear: 69px; }
    ${BAR} {
        grid-template-columns: repeat(5, minmax(0, 1fr)) !important;
        left: 50% !important; right: auto !important;
        transform: translateX(-50%) !important;
        width: min(860px, calc(100% - 24px)) !important; margin: 0 !important;
        bottom: calc(7px + env(safe-area-inset-bottom, 0px)) !important;
        height: 54px !important; padding: 4px !important;
        border: 1px solid #283528 !important; border-radius: 15px !important;
        background: #0D130D; box-shadow: 0 12px 28px rgba(0, 0, 0, .5);
    }
    ${ITEM} {
        height: 44px !important; flex-direction: row !important;
        gap: 9px !important; border-radius: 11px;
    }
    ${PLAY} {
        height: 44px !important; margin-top: 0 !important; gap: 9px !important;
        flex-direction: row !important; border-radius: 12px;
        box-shadow: 0 3px 0 #6FA81F;
    }
    html body .fh .fh-tabs .fh-tabdot { top: 7px; left: calc(50% - 20px); }
}
`;

const FACE_SLOT = "avatar-player-you";
let me = { avatar: null, username: "" };

function paintFace(doc, holder) {

    const letter = me.username ? me.username.slice(0, 1).toUpperCase() : "";

    if (isAvatar(me.avatar) || me.avatar === "initials") {
        const face = doc.createElement("span");
        face.className = "p3d-dockface";
        paintAvatar(face, me.avatar === "initials" ? null : me.avatar, letter || "?");
        holder.replaceChildren(face);
        return;
    }

    // No picture chosen yet: the usual one, which the admin page can replace.
    const url = slotUrl(FACE_SLOT);

    if (!url) {
        return;
    }

    const image = doc.createElement("img");

    image.setAttribute?.("src", url);
    image.alt = "";
    image.setAttribute?.("decoding", "async");
    image.setAttribute?.("data-brand-slot", FACE_SLOT);
    guardBrandImage(image, FACE_SLOT, doc);
    holder.replaceChildren(image);

}

/** The picture for a copy's Profile button, in that copy's own icon class. */
export function dockFace(doc, className) {

    const holder = doc.createElement("span");

    holder.className = `${className} p3d-dockface-slot`;
    holder.setAttribute?.("aria-hidden", "true");

    if (typeof holder.replaceChildren === "function") {
        paintFace(doc, holder);
    }

    return holder;

}

/** Tells every copy of the bar who is signed in. Display only. */
export function setDockFace({ avatar = null, username = "" } = {}, doc = globalThis.document) {

    me = { avatar, username: typeof username === "string" ? username.trim() : "" };

    for (const holder of doc?.querySelectorAll?.(".p3d-dockface-slot") || []) {
        paintFace(doc, holder);
    }

}
