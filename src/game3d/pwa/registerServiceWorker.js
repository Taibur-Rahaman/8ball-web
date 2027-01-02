// ============================================================
// REGISTERING THE SERVICE WORKER (2026-12-07)
// ============================================================
//
// public/sw.js is what makes the site installable as an app and
// quicker to open again; its header says what it does and does not
// touch. This only registers it - in a production build, in a
// browser that has service workers, after the page has loaded so it
// never competes with the first paint.
//
// updateViaCache "none": the browser checks sw.js itself on every
// visit rather than trusting its HTTP cache, so a deploy reaches
// every installed app on its next start.

import { BASE_PATH, withBase } from "../../basePath.js";

/**
 * @param {object} [env]
 * @param {Navigator} [env.navigator]
 * @param {Window} [env.window]
 * @param {boolean} [env.production] - defaults to the Vite build flag
 * @returns {Promise<boolean>} whether a registration was made
 */
export async function registerServiceWorker({
    navigator: nav = typeof navigator !== "undefined" ? navigator : null,
    window: win = typeof window !== "undefined" ? window : null,
    production = Boolean(import.meta.env && import.meta.env.PROD)
} = {}) {

    if (!production || !nav || !nav.serviceWorker || !win) {
        return false;
    }

    if (win.document && win.document.readyState !== "complete") {
        await new Promise((resolve) => {
            win.addEventListener("load", resolve, { once: true });
        });
    }

    try {
        await nav.serviceWorker.register(withBase("/sw.js"), {
            scope: BASE_PATH,
            updateViaCache: "none"
        });
        return true;
    } catch (error) {
        // An app that cannot install is still a working site.
        console.warn("[app] service worker not registered:", error && error.message);
        return false;
    }

}
