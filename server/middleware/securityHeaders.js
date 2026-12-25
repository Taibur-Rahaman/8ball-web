// ============================================================
// SECURITY HEADERS
// ============================================================
//
// The response headers a browser needs in order to defend the
// user, on an API that handles real money.
//
// ---- WHY NOT HELMET ----
// Helmet is the usual answer and it is a good library. It is not
// used here for the same reason start-production.js does not use
// cross-env: this is a handful of static header values, and a
// dependency that ships dozens of sub-policies to set them would
// be a larger surface than the thing it replaces. Every header
// below is one line, is visible in this file, and is asserted in
// SecurityHardeningTest against the actual values - which is not
// true of a library default that can change on a minor bump.
//
// If the surface ever grows beyond this - per-route CSP, report
// endpoints, nonce generation - that trade flips and Helmet
// becomes the right call.
//
// ---- WHAT THIS SERVER ACTUALLY SERVES ----
// JSON, and nothing else. There is no express.static and no
// sendFile anywhere: the frontend is built by Vite and served
// elsewhere. That shapes the policy below - a `default-src
// 'none'` CSP is safe here precisely because no HTML, script or
// style is ever returned from this origin. It would be wrong on
// a server that served the client bundle, and the comment on
// CONTENT_SECURITY_POLICY says so, because that is exactly the
// change that would silently break it.

/**
 * How long a browser should remember to use HTTPS.
 *
 * Two years, the value HSTS preload requires. Deliberately NOT
 * emitted outside production - sending HSTS from a development
 * server pins http://localhost to HTTPS in the developer's
 * browser, which is both confusing and irritating to undo.
 */
export const HSTS_MAX_AGE_SECONDS = 63_072_000;

/**
 * A Content-Security-Policy for a pure JSON API.
 *
 * `default-src 'none'` forbids the browser from loading anything
 * at all on the basis of a response from this origin, and
 * `frame-ancestors 'none'` stops it being framed. Both are safe
 * ONLY while this server returns JSON exclusively.
 *
 * If this server ever starts serving the client bundle, this
 * value must change or the application will not load: the bundle
 * needs script-src, and Rapier's WASM additionally needs
 * 'wasm-unsafe-eval'.
 */
export const CONTENT_SECURITY_POLICY =
    "default-src 'none'; frame-ancestors 'none'; " +
    "base-uri 'none'; form-action 'none'";

/**
 * The headers to set, for a given environment and connection.
 *
 * Pure, so the whole policy can be asserted without a server.
 *
 * @param {object} [options]
 * @param {object} [options.env]
 * @param {boolean} [options.secure] - the request arrived over
 *   TLS (directly, or per X-Forwarded-Proto when trust proxy is
 *   configured).
 * @returns {Record<string, string>}
 */
export function securityHeaderValues({
    env = process.env,
    secure = false
} = {}) {

    const headers = {

        // Stops a browser second-guessing Content-Type. Without
        // it, a JSON response containing attacker-controlled text
        // can be sniffed as HTML and executed.
        "X-Content-Type-Options": "nosniff",

        // Belt and braces with frame-ancestors above, for
        // browsers that honour only one of them.
        "X-Frame-Options": "DENY",

        // Never leak a path or query string to a third party.
        "Referrer-Policy": "no-referrer",

        // This API needs none of these, so none are granted.
        "Permissions-Policy":
            "geolocation=(), microphone=(), camera=(), " +
            "payment=(), usb=(), interest-cohort=()",

        // Isolates this origin's browsing context group.
        "Cross-Origin-Opener-Policy": "same-origin",

        // A cross-origin reader gets nothing by embedding us.
        "Cross-Origin-Resource-Policy": "same-site",

        "Content-Security-Policy": CONTENT_SECURITY_POLICY,

        // Off by default in Express, but stated rather than
        // assumed.
        "X-DNS-Prefetch-Control": "off"

    };

    // ---- HSTS ----
    //
    // Only in production, and only on a connection that already
    // arrived over TLS. Sending it over plain HTTP is ignored by
    // browsers anyway, and sending it in development poisons
    // localhost.
    if (env.NODE_ENV === "production" && secure) {

        headers["Strict-Transport-Security"] =
            `max-age=${HSTS_MAX_AGE_SECONDS}; ` +
            "includeSubDomains; preload";

    }

    return headers;

}

/**
 * Express middleware applying the headers above.
 *
 * Also removes X-Powered-By, which advertises the framework and
 * its presence is a free hint to an attacker. `app.disable(
 * "x-powered-by")` does the same thing; this makes it hold even
 * if that call is ever lost.
 *
 * @param {object} [options]
 * @param {object} [options.env]
 * @returns {Function}
 */
export function securityHeaders({ env = process.env } = {}) {

    return function securityHeadersMiddleware(req, res, next) {

        res.removeHeader("X-Powered-By");

        // req.secure is true for a direct TLS connection, and -
        // once `trust proxy` is configured - for a request whose
        // X-Forwarded-Proto says https. Without trust proxy it
        // stays false behind a terminating load balancer, which
        // is the safe direction: no HSTS rather than a wrong one.
        const headers = securityHeaderValues({
            env,
            secure: req.secure === true
        });

        for (const [name, value] of Object.entries(headers)) {
            res.setHeader(name, value);
        }

        // Step407: API/auth JSON is per-player (wallet, admin,
        // session status). Without this, only some routers set
        // no-store, so a browser/private cache could retain the
        // rest. Set here as the default; a route that is truly
        // public (branding assets) overrides it after this runs.
        const path = req.path || req.url || "";
        if (path.startsWith("/api/") || path.startsWith("/auth/")) {
            res.setHeader("Cache-Control", "no-store");
        }

        return next();

    };

}

export default securityHeaders;
