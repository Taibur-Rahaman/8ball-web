// ============================================================
// PLAYER PREFERENCES - one vocabulary, client and server
// (client changes 14 Dec §2 + §9, built 2026-12-15, Wave 3)
// ============================================================
//
// The Settings screen owns four player choices:
//
//   orientation  "portrait" | "landscape" - the PRESENTATION
//                orientation the table is rendered in, forced
//                whatever way the device is held (§2).
//   sound        boolean - the table sounds.
//   soundVolume  integer 0-100 - table-sound volume percent
//                (Wave 26 settings-pop slider; default 90,
//                matching SoundEngine's built-in 0.9).
//   haptics      boolean - the vibration buzzes.
//   allowWatch   boolean - friends may watch my live matches
//                (§9 opt-out; default ON for friends).
//
// Every field is nullable in storage: null means "never chosen",
// which is what lets the read order work per field -
//
//   account (users.preferences, migration 063)
//     -> this device (localStorage)
//       -> the default below
//
// so a player who chose landscape on one phone keeps it on the
// next, a player who only ever toggled sound on this device
// keeps that, and a brand-new player gets the defaults.
//
// DEFAULTS (flagged for Sir, 2026-12-15): orientation defaults
// to PORTRAIT on touch/phone viewports (the client word) and
// LANDSCAPE on desktop, where a portrait table on first open
// would look broken; sound and haptics ON (as they already
// were); allowWatch ON for friends (§9).
//
// Pure: no DOM, no storage, no database. The client stores the
// local copy, PreferencesService stores the account copy, and
// both validate through here so the two can never drift into
// different vocabularies.

// Which pages count as a phone's: one rule for the table and the
// buttons. It needs no browser; without one, a tablet counts as a
// computer.
import { isPhonePage } from "../../src/game3d/camera/phoneFit.js";

export const ORIENTATIONS = Object.freeze(
    ["auto", "portrait", "landscape"]);

/** Shot-celebration sizes (Step420B issue 11). */
export const CELEBRATION_MODES = Object.freeze(
    ["full", "small", "off"]);

export const PREFERENCE_KEYS = Object.freeze([
    "orientation", "sound", "soundVolume", "haptics",
    "allowWatch", "leftHanded",
    // Step420B issue 11: the design Settings controls, now
    // with real backing preferences (were disabled SOON).
    "bigBallNumbers", "shotCelebrations", "clockTick",
    "alertChallenges", "alertKnockout",
    // Step427 deep-QA: equipped board design id. Ownership is
    // NOT decided here - BoardDesignService.equip checks the
    // purchase/contest rows and list() falls back to the free
    // design for a stored id the player does not own, so a
    // hand-patched preference can never grant a board.
    "boardDesign"
]);

/** Volume a player who never chose gets (percent). */
export const DEFAULT_SOUND_VOLUME = 90;

/** localStorage key for the device copy (one JSON object). */
export const PREFERENCES_STORAGE_KEY = "arena.preferences";

/** True for a value that is a presentation orientation. */
export function isOrientation(value) {
    return value === "auto" || value === "portrait" ||
        value === "landscape";
}

/**
 * The presentation an orientation choice resolves to in a
 * viewport of this shape: "auto" follows the phone (the
 * design default), portrait/landscape force their branch.
 */
export function resolvedOrientation(orientation, width, height) {
    // Step460A FINAL ratio (Sir, 29 Dec): PC all landscape;
    // phone portrait all portrait; phone auto-rotate
    // landscape all landscape; phone desktop-site landscape.
    // Device class + held shape decide, never a stored
    // manual toggle: PC/desktop-site (short edge > 520) is
    // landscape in any window; a phone follows how it is
    // held (auto-rotate), portrait upright, landscape
    // sideways. Tall PC window = landscape letterbox,
    // upright, never whole-screen rotation.
    void orientation;
    const w = Number(width) || 0, h = Number(height) || 0;
    // 31 Dec: an opened folding phone or a tablet held upright
    // counts as a phone, so it gets the upright table.
    if (!isPhonePage(w, h)) return "landscape";
    return w >= h ? "landscape" : "portrait";
}

function cleanField(key, value) {

    if (key === "orientation") {
        return isOrientation(value) ? value : null;
    }

    if (key === "shotCelebrations") {
        return CELEBRATION_MODES.includes(value) ? value : null;
    }

    if (key === "boardDesign") {
        return typeof value === "string" &&
            /^[a-z0-9-]{1,24}$/.test(value) ? value : null;
    }

    if (key === "soundVolume") {
        return Number.isInteger(value) &&
            value >= 0 && value <= 100 ? value : null;
    }

    return typeof value === "boolean" ? value : null;

}

/**
 * The stored shape: every known key, null where never chosen
 * or not a valid value, unknown keys dropped. Anything that is
 * not a plain object normalises to all-null.
 */
export function normalizePreferences(input) {

    const source = input && typeof input === "object" &&
        !Array.isArray(input) ? input : {};

    const out = {};

    for (const key of PREFERENCE_KEYS) {
        out[key] = cleanField(key, source[key]);
    }

    return out;

}

/**
 * Validates a PATCH body strictly, for the server: unknown keys
 * and wrong-typed values are refused by name rather than
 * silently dropped, so a client bug is loud. A field set to
 * null is a deliberate clear back to "never chosen".
 *
 * @returns {{ok: boolean, patch: object, errors: string[]}}
 */
export function validatePreferencePatch(input) {

    if (!input || typeof input !== "object" ||
        Array.isArray(input)) {
        return { ok: false, patch: {}, errors: ["NOT_AN_OBJECT"] };
    }

    const patch = {};
    const errors = [];

    for (const [key, value] of Object.entries(input)) {

        if (!PREFERENCE_KEYS.includes(key)) {
            errors.push(`UNKNOWN_KEY:${key}`);
            continue;
        }

        if (value === null) {
            patch[key] = null;
            continue;
        }

        const cleaned = cleanField(key, value);

        if (cleaned === null) {
            errors.push(`INVALID_VALUE:${key}`);
            continue;
        }

        patch[key] = cleaned;

    }

    if (!errors.length && !Object.keys(patch).length) {
        errors.push("EMPTY_PATCH");
    }

    return { ok: errors.length === 0, patch, errors };

}

/** Merges a validated patch over stored preferences. */
export function mergePreferences(stored, patch) {

    const base = normalizePreferences(stored);
    const over = patch && typeof patch === "object" ? patch : {};

    for (const key of PREFERENCE_KEYS) {
        if (Object.prototype.hasOwnProperty.call(over, key)) {
            base[key] = cleanField(key, over[key]);
        }
    }

    return base;

}

/**
 * The orientation a player who never chose gets on this
 * device. Touch/phone -> portrait (the client default);
 * desktop -> landscape. A touch laptop with a large screen is
 * a desktop here: the smaller screen edge decides, so a phone
 * or small tablet (min edge <= 820 CSS px) is the phone case.
 *
 * @param {{touch?: boolean, width?: number, height?: number}} device
 */
export function defaultOrientation(device = {}) {

    const width = Number(device.width) || 0;
    const height = Number(device.height) || 0;
    const minEdge = Math.min(width, height);

    if (device.touch === true && minEdge > 0 && minEdge <= 820) {
        return "portrait";
    }

    // No measurement at all: a touch device is assumed a phone.
    if (device.touch === true && minEdge === 0) {
        return "portrait";
    }

    return "landscape";

}

/**
 * The effective preferences, per field: account, then device,
 * then default. `sources` names where each field came from,
 * for the Settings screen and for tests.
 *
 * @param {object} [input]
 * @param {object} [input.account] - users.preferences
 * @param {object} [input.local] - this device copy
 * @param {object} [input.device] - {touch, width, height}
 */
export function resolvePreferences(input = {}) {

    const account = normalizePreferences(input.account);
    const local = normalizePreferences(input.local);
    const device = input.device || {};

    const defaults = {
        // Step420B: design default is Auto (follows the
        // phone); an explicit earlier choice still wins via
        // the account/local read order above.
        orientation: "auto",
        sound: true,
        soundVolume: DEFAULT_SOUND_VOLUME,
        haptics: true,
        allowWatch: true,
        // Step 214 (21/22): mirror the thumb controls.
        leftHanded: false,
        // Step420B design defaults: every design toggle ON,
        // celebrations Full.
        bigBallNumbers: true,
        shotCelebrations: "full",
        clockTick: true,
        alertChallenges: true,
        alertKnockout: true
    };

    const effective = {};
    const sources = {};

    for (const key of PREFERENCE_KEYS) {

        if (account[key] !== null) {
            effective[key] = account[key];
            sources[key] = "account";
        } else if (local[key] !== null) {
            effective[key] = local[key];
            sources[key] = "local";
        } else {
            effective[key] = defaults[key];
            sources[key] = "default";
        }

    }

    return { ...effective, sources };

}

/**
 * How a forced presentation sits in a viewport of this shape.
 *
 *   native     presentation matches the viewport shape; the
 *              table fills the screen as it always has.
 *   pillarbox  portrait table in a wide viewport (desktop, or
 *              a phone held sideways with portrait chosen):
 *              the table stands in a centred column and the
 *              empty room is at the sides.
 *   letterbox  landscape table in a tall viewport (a phone
 *              held upright with landscape chosen): the table
 *              lies in a centred band and the empty room is
 *              above and below, where the HUD bars live.
 *
 * The camera fit does the centring; this names the case so
 * the safe area and the HUD overrides can follow it.
 */
export function presentationLayout(orientation, width, height) {

    const w = Number(width) || 0;
    const h = Number(height) || 0;
    const viewport = w >= h ? "landscape" : "portrait";
    // Step460A FINAL ratio: PC/desktop-site landscape,
    // phone follows held shape - whatever was stored.
    void orientation;
    const forced = isPhonePage(w, h)
        ? viewport : "landscape";

    const mode = forced === viewport
        ? "native"
        : (forced === "portrait" ? "pillarbox" : "letterbox");

    return { orientation: forced, viewport, mode };

}
