// ============================================================
// TAP FEEDBACK (2026-12-07)
// ============================================================
//
// A soft click and a light tick for every button the player presses
// in the lobby, the menus and the table screen. One listener on the
// document, in the capture phase, so every screen gets it without
// each one wiring it up - and nothing any screen does changes.
//
// What counts as a button: <button>, anything with role="button",
// links, and the few clickable things that are styled divs (the
// lobby's nav entries, rooms and mode cards). Not: disabled or
// aria-disabled controls, the section already on screen, and the
// game canvas (aiming and shooting have their own sounds).

export const TAP_SELECTOR = [
    "button",
    "[role=\"button\"]",
    "a[href]",
    ".p3d-lobby__nav-item",
    ".p3d-room",
    ".p3d-lobby__mode",
    ".p3d-lobby__friend",
    "[data-tap]"
].join(", ");

/** The control a click landed on, or null when it should be silent. */
export function tapTarget(target) {

    if (!target || typeof target.closest !== "function") {
        return null;
    }

    const el = target.closest(TAP_SELECTOR);

    if (!el) {
        return null;
    }

    const attr = (name) => (typeof el.getAttribute === "function" ? el.getAttribute(name) : null);
    const cls = String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className || "");

    if (el.disabled === true || attr("aria-disabled") === "true" ||
        /--current\b|--disabled\b/.test(cls)) {
        return null;
    }

    return el;

}

/**
 * @param {Document} doc
 * @param {{sound?: object, haptics?: object}} feedback
 * @returns {Function} removes the listener
 */
export function installTapFeedback(doc, { sound = null, haptics = null } = {}) {

    if (!doc || typeof doc.addEventListener !== "function") {
        return () => {};
    }

    const onClick = (event) => {
        if (!tapTarget(event && event.target)) {
            return;
        }
        if (sound && typeof sound.tap === "function") {
            sound.tap();
        }
        if (haptics && typeof haptics.tap === "function") {
            haptics.tap();
        }
    };

    doc.addEventListener("click", onClick, true);

    return () => doc.removeEventListener("click", onClick, true);

}
