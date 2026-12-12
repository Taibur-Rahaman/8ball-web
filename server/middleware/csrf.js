import crypto from "crypto";

import {
    CSRF_COOKIE,
    CSRF_HEADER,
    parseCookies
} from "../config/cookies.js";

import { isOriginAllowed } from "../config/deployment.js";

// ============================================================
// CSRF - double submit, plus an origin check
// ============================================================
//
// Moving the refresh token into a cookie fixed an XSS problem and
// created a CSRF one: cookies are attached by the browser
// automatically, so any site could previously have POSTed to
// /api/auth/refresh and had the victim's refresh cookie ride
// along.
//
// ---- THREE LAYERS, AND WHY NONE IS REDUNDANT ----
//
// 1. SameSite=Strict on the cookie itself. The browser refuses to
//    attach it to a cross-site request at all, so the forged
//    request arrives with no credential. This is the strongest
//    layer and it needs no code.
//
// 2. Origin allowlist. SameSite is enforced by the BROWSER; a
//    non-browser client, an old browser, or a bug does not get
//    that protection. The Origin header is checked against the
//    same Phase 6L allowlist the CORS layer uses, so there is one
//    definition of "who may talk to us" rather than two that can
//    drift.
//
// 3. Double submit. The value in a readable cookie must be
//    echoed in a header. A cross-site attacker can cause the
//    cookie to be SENT but cannot READ it (that is what the
//    same-origin policy protects) and cannot set a custom header
//    on a simple cross-site form post. This is the layer that
//    still works if the topology ever changes to cross-origin,
//    where SameSite would have to become None.
//
// Layer 1 alone would arguably do for the confirmed same-origin
// deployment. It is not left alone because the brief asked for a
// real CSRF defence, and because "we are same-origin" is a
// deployment fact that a future change could quietly invalidate -
// at which point layers 2 and 3 are what is left standing.

/** Methods that cannot change state and are therefore exempt. */
export const SAFE_METHODS = Object.freeze([
    "GET", "HEAD", "OPTIONS"
]);

/**
 * A fresh CSRF token.
 *
 * 32 random bytes, hex. Not a secret in the cryptographic sense -
 * it authenticates nothing on its own - but it must be
 * unguessable, so it comes from crypto.randomBytes rather than
 * Math.random.
 *
 * @returns {string}
 */
export function generateCsrfToken() {
    return crypto.randomBytes(32).toString("hex");
}

/**
 * Constant-time string comparison.
 *
 * timingSafeEqual throws on a length mismatch, so the lengths are
 * compared first - and that comparison is deliberately allowed to
 * short-circuit, because the LENGTH of a CSRF token is not
 * secret. The contents are.
 *
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function safeEqual(a, b) {

    if (typeof a !== "string" || typeof b !== "string") {
        return false;
    }

    if (a.length !== b.length || a.length === 0) {
        return false;
    }

    return crypto.timingSafeEqual(
        Buffer.from(a, "utf8"),
        Buffer.from(b, "utf8")
    );

}

/**
 * Decides whether a request passes CSRF checks.
 *
 * Pure, so every branch is testable without an HTTP server.
 *
 * @param {object} request
 * @param {string} request.method
 * @param {string} [request.origin] - the Origin header
 * @param {string} [request.referer] - the Referer header
 * @param {string} [request.cookieHeader]
 * @param {string} [request.headerToken] - the echoed token
 * @param {object} [env]
 * @returns {{ok: boolean, reason?: string}}
 */
export function evaluateCsrf(request, env = process.env) {

    const method = String(request.method || "").toUpperCase();

    if (SAFE_METHODS.includes(method)) {
        return { ok: true, reason: "SAFE_METHOD" };
    }

    // ---- LAYER 2: origin ----
    //
    // Origin is sent by every browser on a state-changing
    // cross-origin request, and on same-origin POSTs too. When it
    // is absent the request did not come from a browser page -
    // curl, a native client, a server - and those cannot be
    // CSRF'd, because CSRF requires a victim's browser to hold
    // the cookie. Referer is consulted as a fallback for the rare
    // browser that suppresses Origin.
    const origin = request.origin ||
        (request.referer
            ? originOf(request.referer)
            : null);

    if (origin && !isOriginAllowed(origin, env)) {
        return { ok: false, reason: "ORIGIN_NOT_ALLOWED" };
    }

    // ---- LAYER 3: double submit ----
    const cookies = parseCookies(request.cookieHeader);

    const cookieToken = cookies[CSRF_COOKIE];

    if (!cookieToken) {
        return { ok: false, reason: "CSRF_COOKIE_MISSING" };
    }

    if (!request.headerToken) {
        return { ok: false, reason: "CSRF_HEADER_MISSING" };
    }

    if (!safeEqual(cookieToken, request.headerToken)) {
        return { ok: false, reason: "CSRF_TOKEN_MISMATCH" };
    }

    return { ok: true };

}

/** The origin part of a URL, or null. */
export function originOf(url) {

    try {
        return new URL(url).origin;
    } catch {
        return null;
    }

}

/**
 * Express middleware enforcing the above.
 *
 * @param {object} [options]
 * @param {object} [options.env]
 * @returns {Function}
 */
export function requireCsrf({ env = process.env } = {}) {

    return function csrfMiddleware(req, res, next) {

        const outcome = evaluateCsrf({
            method: req.method,
            origin: req.get ? req.get("origin") : undefined,
            referer: req.get ? req.get("referer") : undefined,
            cookieHeader: req.get ? req.get("cookie") : undefined,
            headerToken: req.get
                ? req.get(CSRF_HEADER)
                : undefined
        }, env);

        if (outcome.ok) {
            return next();
        }

        // The reason is logged but NOT returned. Telling a
        // caller which of the three layers refused them is a free
        // hint for probing the defence.
        console.warn(
            `[csrf] refused ${req.method} ${req.path}: ` +
            outcome.reason
        );

        return res.status(403).json({
            success: false,
            error: { code: "CSRF_FAILED" }
        });

    };

}

export default requireCsrf;
