// ============================================================
// BRANDING - ADMIN OVERRIDES, CONSUMED AT BOOT
// ============================================================
//
// Step 214B. The platform admin can replace every design image
// (logo included) and the theme colours from /admin; this module
// is how the game picks those choices up:
//
//   loadBranding()   fetch GET /api/branding once at boot, apply
//                    the colours as CSS variables, remember the
//                    slot URLs. Fire-and-forget from main3d - it
//                    never throws and never blocks first paint.
//   slotUrl(key)     the URL a screen should load for a slot:
//                    the admin override when one exists, else the
//                    shipped /assets/design/... default, else
//                    null (logo with no upload = text wordmark).
//   brandingColour() the effective hex for a theme token.
//   refreshBrandingImages(doc)
//                    re-point every [data-brand-slot] image in
//                    the document at its effective URL and swap
//                    [data-brand-logo] wordmarks for an uploaded
//                    logo (or back). applyBranding calls it, so
//                    a payload landing after first paint still
//                    swaps images already on screen.
//
// ---- ZERO-UPLOAD = UNCHANGED ----
//
// Before the fetch lands (and forever, if it fails) slotUrl
// answers from the registry defaults and no CSS variable is
// touched, so the shipped design renders exactly as before. When
// the payload arrives with no overrides, the applied colour
// values are the Arena defaults byte-for-byte. Only an actual
// admin change moves a pixel.
//
// ---- TRUST ----
//
// The payload is same-origin API data, but it is still checked
// like input: a colour is applied only when its token is in the
// shared allowlist and its value is a hex colour, and a slot URL
// only when it is a same-origin path under /api/branding/assets/
// or /assets/. A compromised or buggy payload can at worst point
// a slot at another shipped asset - never at javascript:, a data:
// document, or an off-site tracker.

import { API_BASE } from "../../network/apiConfig.js";
import {
    BRANDING_SLOT_BY_KEY,
    THEME_TOKEN_BY_KEY,
    normaliseHexColour
} from "../../../shared/branding/brandingSlots.js";

let current = null; // last applied payload, or null = defaults

function safeSlotUrl(url) {
    return typeof url === "string" &&
        (url.startsWith("/api/branding/assets/") ||
         url.startsWith("/assets/"))
        ? url
        : null;
}

/**
 * The effective image URL for a slot key. Unknown keys answer
 * null rather than throwing - a screen asking for a slot a
 * future registry removed should render its fallback, not crash.
 */
export function slotUrl(key) {
    const slot = BRANDING_SLOT_BY_KEY[key];
    if (!slot) return null;
    const override = current && current.slots
        ? safeSlotUrl(current.slots[key] && current.slots[key].url)
        : null;
    return override || slot.defaultPath;
}

/**
 * Broken-image fallback for a branded <img> (Step 223E).
 *
 * An admin override can 404 after the payload lands (file
 * removed, stale version, half-finished upload). Without a
 * guard the screen kept the broken-image box forever: the
 * refresh swap had no error path, and several screens built
 * their image with no onerror at all. The guard reverts once
 * to the shipped defaultPath; if that also fails (or the slot
 * has no default, i.e. the logo) the image hides itself, and
 * a failed logo also restores the text wordmark it replaced.
 * Idempotent per element; safe on fake DOMs without listeners.
 */
export function guardBrandImage(node, key, doc) {
    if (!node || typeof node.addEventListener !== "function") {
        return node;
    }
    if (node.dataset && node.dataset.brandGuarded) return node;
    if (node.dataset) node.dataset.brandGuarded = "1";
    node.addEventListener("error", () => {
        const slot = BRANDING_SLOT_BY_KEY[key];
        const fallback = slot ? slot.defaultPath : null;
        const src = node.getAttribute
            ? node.getAttribute("src") : null;
        if (fallback && src !== fallback) {
            node.setAttribute?.("src", fallback);
            if (node.style) node.style.display = "";
            return;
        }
        if (node.style) node.style.display = "none";
        if (key === "logo") {
            const scope = doc ||
                (typeof document !== "undefined" ? document : null);
            if (scope && typeof scope.querySelectorAll === "function") {
                for (const text of scope.querySelectorAll(
                        "[data-brand-logo-text]")) {
                    if (text.style) text.style.display = "";
                }
            }
        }
    });
    return node;
}

/** The effective hex colour for a theme token, or null. */
export function brandingColour(key) {
    const token = THEME_TOKEN_BY_KEY[key];
    if (!token) return null;
    const value = current && current.colours && current.colours[key]
        ? normaliseHexColour(current.colours[key].value)
        : null;
    return value || token.defaultValue;
}

/** The branding version last applied (0 = defaults only). */
export function brandingVersion() {
    return current && Number.isFinite(Number(current.version))
        ? Number(current.version)
        : 0;
}


/**
 * Re-point branded images already in the document. Screens tag
 * design images data-brand-slot="<key>" and set src from
 * slotUrl at build time; when the boot payload lands later this
 * swaps them to the admin override in place. Logo containers
 * carry data-brand-logo, their text data-brand-logo-text and
 * the (initially hidden) image data-brand-slot="logo": an
 * uploaded logo replaces the wordmark, no upload keeps it.
 * Zero-upload: every src is rewritten to the identical shipped
 * default and the wordmark stays - no pixel moves.
 */
export function refreshBrandingImages(doc) {
    if (!doc || typeof doc.querySelectorAll !== "function") {
        return 0;
    }
    let swapped = 0;
    for (const node of doc.querySelectorAll(
            "[data-brand-slot]")) {
        const key = node.getAttribute
            ? node.getAttribute("data-brand-slot") : null;
        if (key) guardBrandImage(node, key, doc);
        const url = key ? slotUrl(key) : null;
        // Step 235 (F1): a deferred image (venue far card,
        // src withheld until first carousel interaction)
        // must not be given a src here - that would fetch
        // exactly what the deferral exists to save. The
        // owner hydrates it from slotUrl at interaction
        // time, so overrides still apply.
        if (node.getAttribute &&
            node.getAttribute("data-brand-deferred")) {
            continue;
        }
        // Step 235 (F2): the splash landscape art is a
        // <picture> <source>; re-point its srcset, not src.
        if (node.tagName === "SOURCE") {
            if (url && node.getAttribute?.("srcset") !== url) {
                node.setAttribute?.("srcset", url);
                swapped += 1;
            }
            continue;
        }
        if (key === "logo") {
            node.style.display = url ? "" : "none";
            if (url && node.getAttribute?.("src") !== url) {
                node.setAttribute?.("src", url);
                swapped += 1;
            }
            continue;
        }
        if (url && node.getAttribute?.("src") !== url) {
            node.setAttribute?.("src", url);
            node.style.display = "";
            swapped += 1;
        }
    }
    const hasLogo = Boolean(slotUrl("logo"));
    for (const node of doc.querySelectorAll(
            "[data-brand-logo-text]")) {
        node.style.display = hasLogo ? "none" : "";
    }
    return swapped;
}

/**
 * Build the hidden logo image for a wordmark container. The
 * caller appends it beside its text nodes (tagged
 * data-brand-logo-text); refreshBrandingImages shows exactly
 * one of the two. Height-constrained so an uploaded logo sits
 * where the wordmark sat.
 */
export function brandLogoImage(doc, className = "") {
    const img = doc.createElement("img");
    img.className = className;
    img.alt = "";
    img.setAttribute?.("aria-hidden", "true");
    img.setAttribute?.("data-brand-slot", "logo");
    img.setAttribute?.("decoding", "async");
    guardBrandImage(img, "logo", doc);
    const url = slotUrl("logo");
    if (url) {
        img.setAttribute?.("src", url);
    } else {
        img.style.display = "none";
    }
    return img;
}

/**
 * Apply a /api/branding payload: remember it for slotUrl and set
 * the theme CSS variables on :root. Exported for tests; boot
 * goes through loadBranding. Returns true when a payload was
 * applied. A malformed payload applies nothing.
 */
export function applyBranding(payload, doc) {
    if (!payload || typeof payload !== "object" ||
        !payload.slots || typeof payload.slots !== "object") {
        return false;
    }
    current = payload;
    const root = doc && doc.documentElement;
    if (root && root.style &&
        typeof root.style.setProperty === "function" &&
        payload.colours && typeof payload.colours === "object") {
        for (const [key, entry] of Object.entries(payload.colours)) {
            const token = THEME_TOKEN_BY_KEY[key];
            const value = entry
                ? normaliseHexColour(entry.value) : null;
            if (!token || !value) continue;
            for (const cssVar of token.cssVars) {
                root.style.setProperty(cssVar, value);
            }
        }
    }
    refreshBrandingImages(doc);
    return true;
}

/** Forget any applied payload (tests; sign-out does not need it). */
export function resetBranding() {
    current = null;
}

/**
 * Fetch and apply the branding payload. Never throws: any
 * failure (offline, 404 on an older server, bad JSON) leaves
 * the shipped defaults in place and resolves false.
 */
export async function loadBranding({
    fetchFn = typeof fetch === "function" ? fetch : null,
    doc = typeof document !== "undefined" ? document : null,
    apiBase = API_BASE
} = {}) {
    if (!fetchFn) return false;
    try {
        const response = await fetchFn(`${apiBase}/branding`, {
            headers: { Accept: "application/json" }
        });
        if (!response || !response.ok) return false;
        const payload = await response.json();
        return applyBranding(payload, doc);
    } catch {
        return false;
    }
}

export default loadBranding;
