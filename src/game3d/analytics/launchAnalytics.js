// ============================================================
// LAUNCH ANALYTICS HOOKS (Lane6, 2026-12-25) - privacy-safe,
// OFF by default, no fake numbers.
// ============================================================
//
// Why this exists: launch day needs funnel counts (landed ->
// signed in -> first match -> returned) without bolting a
// third-party tracker onto a money-adjacent product, and
// without inventing numbers before real players exist.
//
// Rules baked in, not just documented:
//   - No endpoint configured = no-op. Nothing is sent, queued
//     or stored. Configure via
//     window.__8BALLX_ANALYTICS_ENDPOINT__ (same-origin path
//     recommended, e.g. "/api/analytics/events") only after
//     Sir approves a collector and privacy.html names it.
//   - Event names are an allowlist; anything else is dropped.
//   - Props are an allowlist of coarse, non-identifying keys
//     with short string/number/boolean values. No usernames,
//     emails, user ids, wallet addresses, balances, IPs (the
//     client never adds them), chat text or free text.
//   - Respects Do Not Track and an explicit opt-out flag
//     (localStorage "8ballx-analytics-optout" = "1").
//   - sendBeacon/fetch keepalive, fire-and-forget: analytics
//     can never block or break gameplay; every failure is
//     swallowed.
//   - No cookies, no fingerprinting, no cross-site ids. A
//     per-page-load random session tag only, never persisted.
//
// Wiring (merge agent, 3 lines in main3d.js - deliberately
// NOT wired by Lane6 to avoid main3d merge conflicts):
//   import { trackLaunch } from "./analytics/launchAnalytics.js";
//   trackLaunch("page_view", { surface: "landing" });
//   ... trackLaunch("sign_in", { method: "google" });
//   ... trackLaunch("match_start", { mode: "practice" });

export const LAUNCH_EVENTS = Object.freeze([
    "page_view",        // landing / lobby first paint
    "sign_in_start",    // method: google|facebook|email
    "sign_in",          // method
    "register",         // method
    "install_prompt",   // outcome: shown|accepted|dismissed|ios_how
    "match_start",      // mode: practice|1v1|knockout|challenge
    "match_finish",     // mode, outcome: win|loss|abandoned
    "deposit_soon_tap", // money-off honesty funnel (today)
    "deposit_start",    // only once rails are really on
    "withdraw_start",   // only once rails are really on
    "support_tap"       // surface
]);

const PROP_KEYS = Object.freeze([
    "surface", "method", "mode", "outcome", "source"
]);

const sessionTag = Math.random().toString(36).slice(2, 10);

function endpoint(win) {
    const v = win && win.__8BALLX_ANALYTICS_ENDPOINT__;
    return typeof v === "string" && v.length > 0 ? v : null;
}

function optedOut(win) {
    try {
        if (win && win.navigator &&
            win.navigator.doNotTrack === "1") return true;
        return Boolean(win && win.localStorage &&
            win.localStorage.getItem(
                "8ballx-analytics-optout") === "1");
    } catch {
        return true; // storage throwing = treat as no consent
    }
}

/** Clean props: allowlisted keys, short primitive values only. */
export function cleanProps(props) {
    const out = {};
    if (!props || typeof props !== "object") return out;
    for (const key of PROP_KEYS) {
        const v = props[key];
        if (typeof v === "string" && v.length <= 32 &&
            /^[a-z0-9_+-]+$/i.test(v)) out[key] = v;
        else if (typeof v === "boolean") out[key] = v;
    }
    return out;
}

/**
 * Track one allowlisted launch event. Returns true only if a
 * beacon was actually handed to the browser; false = dropped
 * (no endpoint, opt-out, unknown event). Never throws.
 * `win` is injectable for tests.
 */
export function trackLaunch(event, props = {}, win = globalThis) {
    try {
        if (!LAUNCH_EVENTS.includes(event)) return false;
        const url = endpoint(win);
        if (!url || optedOut(win)) return false;
        const body = JSON.stringify({
            event,
            props: cleanProps(props),
            session: sessionTag,
            ts: Date.now()
        });
        const nav = win.navigator;
        if (nav && typeof nav.sendBeacon === "function") {
            return nav.sendBeacon(url,
                new Blob([body], { type: "application/json" }));
        }
        if (typeof win.fetch === "function") {
            win.fetch(url, {
                method: "POST", body, keepalive: true,
                headers: { "content-type": "application/json" }
            }).catch(() => {});
            return true;
        }
        return false;
    } catch {
        return false;
    }
}

export default trackLaunch;
