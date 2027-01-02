// ============================================================
// STATIC PAGE ROUTES - /privacy and /terms (Step424B)
// ============================================================
//
// public/privacy.html and public/terms.html are real static
// pages, but the bare spellings /privacy and /terms match no
// file and no directory, so every SPA fallback in the stack
// (nginx `try_files $uri $uri/ /index.html`, Vite dev/preview)
// served the game shell and the player landed on Home.
//
// The fix is layered, because no single layer owns every host:
//   - deploy/nginx.conf.example: exact locations for the bare
//     spellings (production, once the conf is applied);
//   - vite.config.js: the same rewrite for dev/preview;
//   - this module: the client belt. If a fallback still hands
//     the shell a bare /privacy or /terms URL, main3d sends the
//     browser to the real .html page before building any view,
//     so Home can never render under a legal-page URL.
//
// Pure and DOM-free so the mapping is pinned by Step424BTest.

import { BASE_PATH, withBase } from "../basePath.js";

const STATIC_PAGES = Object.freeze({
    "/privacy": "/privacy.html",
    "/privacy/": "/privacy.html",
    "/terms": "/terms.html",
    "/terms/": "/terms.html"
});

/**
 * The static page a pathname names, or null when the SPA owns
 * the path. Exact spellings only: /privacy.html itself, deeper
 * paths and lookalikes (/privacyx) are not rewritten.
 *
 * @param {string} pathname
 * @returns {string|null}
 */
export function staticPageFor(pathname) {

    if (typeof pathname !== "string") {
        return null;
    }

    const bare = BASE_PATH !== "/" &&
            pathname.startsWith(BASE_PATH)
        ? "/" + pathname.slice(BASE_PATH.length)
        : pathname;
    return Object.prototype.hasOwnProperty.call(
        STATIC_PAGES, bare)
        ? withBase(STATIC_PAGES[bare])
        : null;

}

/**
 * Full redirect target for a location-like object, keeping the
 * query and hash, or null when no redirect is owed.
 *
 * @param {{pathname?: string, search?: string, hash?: string}} loc
 * @returns {string|null}
 */
export function staticPageRedirect(loc) {

    if (!loc || typeof loc !== "object") {
        return null;
    }

    const page = staticPageFor(loc.pathname);

    if (!page) {
        return null;
    }

    const search = typeof loc.search === "string" ? loc.search : "";
    const hash = typeof loc.hash === "string" ? loc.hash : "";

    return page + search + hash;

}
