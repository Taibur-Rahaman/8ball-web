// ============================================================
// FORCED PRESENTATION ORIENTATION (client changes 14 Dec §2,
// 2026-12-15, Wave 3)
// ============================================================
//
// A browser page cannot rotate the phone. What it can do, in
// order of honesty about the limits:
//
//   1. Render the table in the chosen presentation whatever
//      way the device is held. That is the mechanism: the
//      GameplayCamera branch is forced (isPortrait follows the
//      setting, not the aspect), the fit letterboxes or
//      pillarboxes the table into the viewport, and the HUD
//      safe area follows the same case (hudSafeArea.js).
//      Input needs no transform - the ray is built from the
//      camera, which already carries the forced yaw.
//   2. Attempt screen.orientation.lock() opportunistically,
//      so on Android Chrome in fullscreen / installed, the
//      device itself turns and the letterbox disappears.
//      iOS Safari has no lock; a refusal is swallowed and the
//      render branch still honours the choice. Fullscreen is
//      never forced on the player for this.
//
// This module owns the DOM half: the classes on #app that the
// forced-combination CSS keys off, and the lock attempt. The
// pure decisions (defaults, read order, layout case) live in
// shared/preferences/preferences.js.
//
// ---- THE FORCED COMBINATIONS, CHECKED (§2) ----
//
// Letterbox (landscape table, tall viewport): the portrait
// HUD media block still applies, which is mostly right -
// cards/clock/EXIT/sound in the top bar, spin/shoot/fine-aim
// in the bottom bar. What was wrong: the power bar ran the
// full height of the right edge, across the table band, and
// the prize card hung over the band. Both are pulled into
// the bars below. Pocket-call is a centred prompt card at
// this width (max-width 900px) and sits over the band, which
// is where the pockets are - correct. Quick-chat (emote)
// sits top-left under EXIT - in the top bar, correct. The
// aim guide is 3D and follows the camera. The result card is
// a centred overlay - correct in either case.
//
// Pillarbox (portrait table, wide viewport): the desktop HUD
// applies - cards top-centre over the table column, clock
// top-right, EXIT top-left, sound under it, power/spin at
// the table ends. What was wrong: nothing overlapped, but the
// strip (status line) and banner could run wider than the
// table column; both are capped below. Pocket-call pockets
// are positioned from the projected table, so they follow
// the column. Chat/emote top-right sits in the side room,
// clear of the table. Result card centred - correct.

import {
    isOrientation,
    presentationLayout
} from "../../../shared/preferences/preferences.js";

const STYLE_ID = "pool3d-presentation-style";

export const PRESENTATION_CLASSES = Object.freeze([
    "p3d-present-portrait",
    "p3d-present-landscape",
    "p3d-present-native",
    "p3d-present-letterbox",
    "p3d-present-pillarbox"
]);

const CSS = `
/* Forced presentation (§2): the letterbox/pillarbox room is
   the app background, so the bars read as part of the room,
   not as a broken page. */
#app.p3d-present-letterbox,
#app.p3d-present-pillarbox { background: #070906; }

/* ---- LETTERBOX: landscape table in a tall viewport ---- */
/* The power bar leaves the table band: it stands in the
   bottom bar, beside the spin control, at a height a thumb
   can still work. The label follows it. */
#app.p3d-present-letterbox .p3d-power {
    top: auto;
    bottom: calc(max(26px, env(safe-area-inset-bottom)) + 8px);
    height: 150px;
    max-height: 150px;
}
#app.p3d-present-letterbox .p3d-power__label {
    top: auto;
    bottom: calc(max(26px, env(safe-area-inset-bottom)) + 164px);
}
/* The prize card hung from the match line over the band; in
   the letterbox it stays in the top bar, right of the line. */
#app.p3d-present-letterbox .p3d-hud__prize { top: 0; }
/* The banner sits over the table band, not at 34% of a tall
   screen (which is inside the top bar). */
#app.p3d-present-letterbox .p3d-banner { top: 50%; transform: translate(-50%, -50%); }

/* ---- PILLARBOX: portrait table in a wide viewport ---- */
/* Status strip and banner never run wider than the table
   column they describe. */
#app.p3d-present-pillarbox .p3d-strip,
#app.p3d-present-pillarbox .p3d-banner {
    max-width: min(92vw, 560px);
}
`;

function ensureStyle(doc) {

    if (!doc || typeof doc.getElementById !== "function" ||
        doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.body).appendChild(style);

}

/**
 * Marks #app with the presentation case and returns it.
 * Classes only - the camera and safe area are applied by the
 * caller, so this stays testable without WebGL.
 *
 * @returns {{orientation: string, viewport: string, mode: string}}
 */
export function applyPresentationClasses(app, orientation,
    width, height, doc = null) {

    const layout = presentationLayout(orientation, width, height);

    if (doc) {
        ensureStyle(doc);
    }

    if (app && app.classList) {
        for (const name of PRESENTATION_CLASSES) {
            app.classList.remove(name);
        }
        app.classList.add(`p3d-present-${layout.orientation}`);
        app.classList.add(`p3d-present-${layout.mode}`);
    }

    return layout;

}

/**
 * Attempts the device lock, opportunistically. Resolves true
 * only when the lock actually took; every refusal (no API,
 * not fullscreen, iOS) resolves false and the forced render
 * branch carries the choice on its own. Never throws, never
 * requests fullscreen.
 */
export async function attemptOrientationLock(orientation,
    nav = (typeof navigator !== "undefined" ? navigator : null)) {

    if (!isOrientation(orientation) || !nav || !nav.screen ||
        !nav.screen.orientation ||
        typeof nav.screen.orientation.lock !== "function") {
        return false;
    }

    try {
        await nav.screen.orientation.lock(orientation);
        return true;
    } catch {
        return false;
    }

}

/** Releases a device lock taken above. Never throws. */
export function releaseOrientationLock(
    nav = (typeof navigator !== "undefined" ? navigator : null)) {

    try {
        if (nav && nav.screen && nav.screen.orientation &&
            typeof nav.screen.orientation.unlock === "function") {
            nav.screen.orientation.unlock();
            return true;
        }
    } catch {
        return false;
    }

    return false;

}

/**
 * Whether a presentation switch must wait. Between shots and
 * between turns it applies at once; while a shot is in
 * flight (stroke, balls moving) it is held, because rotating
 * the presentation under moving balls reads as the table
 * jumping and the aim guide would swing with it. The caller
 * re-checks on a short timer and on view changes.
 *
 * @param {object} state
 * @param {string} [state.view] - current VIEW name
 * @param {string} [state.shotState] - TurnController state
 */
export function presentationSwitchDeferred(state = {}) {

    if (state.view !== "MATCH") {
        return false;
    }

    return state.shotState === "SHOOTING" ||
        state.shotState === "BALLS_MOVING" ||
        state.shotState === "POWERING";

}

/**
 * The device facts the default orientation reads: touch, and
 * the viewport size. Coarse pointer or touch points count as
 * touch; the size decides phone versus desktop downstream.
 */
export function readDeviceFacts(win = (typeof window !== "undefined"
    ? window : null)) {

    if (!win) {
        return { touch: false, width: 0, height: 0 };
    }

    let touch = false;

    try {
        touch = (win.navigator &&
            Number(win.navigator.maxTouchPoints) > 0) ||
            (typeof win.matchMedia === "function" &&
                win.matchMedia("(pointer: coarse)").matches);
    } catch {
        touch = false;
    }

    return {
        touch: Boolean(touch),
        width: Number(win.innerWidth) || 0,
        height: Number(win.innerHeight) || 0
    };

}
