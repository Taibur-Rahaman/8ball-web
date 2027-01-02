// ============================================================
// AUTHENTICATION COOKIES
// ============================================================
//
// The refresh token used to live in localStorage, where any
// script on the page could read it. A long-lived credential that
// mints access tokens, readable by an XSS, is the single worst
// thing this codebase stored - so it moves into a cookie the
// browser will not hand to JavaScript at all.
//
// ---- TOPOLOGY, CONFIRMED NOT GUESSED ----
// The deployment is SAME-ORIGIN: a reverse proxy serves the built
// frontend and proxies /api and /socket.io on one origin. That is
// what apiConfig.js's deployment branch already resolves to, and
// it is what makes SameSite=Strict correct here rather than
// merely desirable.
//
// Development is localhost:5173 -> localhost:3000. Different
// ORIGIN, but the same SITE - SameSite ignores the port - so a
// Strict cookie is still sent, and only CORS has to be told about
// the port difference. The policy is therefore identical in both
// environments, which is worth more than a slightly tighter
// production value: a cookie rule that only applies in
// production is a rule nobody exercises until it breaks.
//
// ---- NO DEPENDENCY ----
// cookie-parser and the `cookie` package do two things this file
// does in forty lines: split a header on ";" and join some
// attributes with "; ". Adding a dependency to a real-money auth
// path that I cannot install and verify on the target platform
// is a worse trade than writing it here, where every attribute
// is visible and asserted.

/** The HttpOnly cookie holding the refresh token. */
export const REFRESH_COOKIE = "refreshToken";

/**
 * The double-submit CSRF cookie.
 *
 * Deliberately NOT HttpOnly: the client has to read it in order
 * to echo it back in a header, and that is the whole mechanism.
 * It is not a credential - on its own it authenticates nothing,
 * and knowing it is useless without also being able to send the
 * refresh cookie, which a cross-site attacker cannot do.
 */
export const CSRF_COOKIE = "csrfToken";

/** The header the client echoes the CSRF value in. */
export const CSRF_HEADER = "x-csrf-token";

/**
 * Path the refresh cookie is scoped to.
 *
 * Every route that needs it - refresh, logout, logout-all - is
 * mounted under /api/auth, so the browser never attaches a
 * long-lived credential to a wallet call, a match request or a
 * tournament read. Narrowing this is free defence in depth: it
 * shrinks the set of endpoints where a bug could reflect it.
 */
export const REFRESH_COOKIE_PATH = "/api/auth";

/** Step508: browser-visible base ("/play" behind a stripping proxy). */
export function appBasePath(env = process.env) {
    const v = String(env.APP_BASE_PATH || "").trim();
    if (!v || v === "/") return "";
    return (v.startsWith("/") ? v : "/" + v).replace(/\/+$/, "");
}
export function cookiePath(path, env = process.env) {
    return appBasePath(env) + path;
}

/**
 * Is this environment serving over HTTPS?
 *
 * Secure is set in production, where the reverse proxy
 * terminates TLS. It is NOT set in development, because the dev
 * server is plain http and a Secure cookie would simply never be
 * stored - producing a "login does nothing" bug that looks like
 * a server fault.
 *
 * COOKIE_SECURE overrides both ways for a staging box that does
 * not match its NODE_ENV.
 *
 * @param {object} [env]
 * @returns {boolean}
 */
export function useSecureCookies(env = process.env) {

    const raw = env.COOKIE_SECURE;

    if (typeof raw === "string" && raw.trim() !== "") {

        return ["1", "true", "on", "yes"]
            .includes(raw.trim().toLowerCase());

    }

    return env.NODE_ENV === "production";

}

/**
 * The SameSite policy.
 *
 * Strict, because the topology is same-origin. Strict means the
 * browser refuses to attach this cookie to ANY cross-site
 * request, which kills CSRF against the refresh endpoint at the
 * browser level before the double-submit token is even
 * consulted.
 *
 * COOKIE_SAMESITE exists for a future cross-origin split, where
 * "none" would be required - and "none" without Secure is
 * refused outright below, because browsers reject that
 * combination and a silently-dropped session cookie is a
 * miserable thing to debug.
 *
 * @param {object} [env]
 * @returns {"Strict"|"Lax"|"None"}
 */
export function sameSitePolicy(env = process.env) {

    const raw = String(env.COOKIE_SAMESITE || "").trim()
        .toLowerCase();

    if (raw === "lax") {
        return "Lax";
    }

    if (raw === "none") {

        if (!useSecureCookies(env)) {

            throw new Error(
                "COOKIE_SAMESITE=none requires Secure cookies. " +
                "Browsers reject SameSite=None without Secure, " +
                "so the session cookie would be silently " +
                "dropped. Set COOKIE_SECURE=1 (and serve over " +
                "HTTPS) or use SameSite=Strict."
            );

        }

        return "None";

    }

    return "Strict";

}

/**
 * Attributes for the refresh cookie.
 *
 * maxAge mirrors REFRESH_TOKEN_TTL_DAYS so the cookie and the
 * database row expire together. The server row remains the
 * authority - a cookie that outlived its row would simply fail
 * the next refresh - but leaving a dead cookie in the browser
 * for weeks is untidy and confuses "am I logged in?".
 *
 * @param {object} [options]
 * @param {object} [options.env]
 * @param {number} [options.ttlDays]
 * @returns {object}
 */
export function refreshCookieOptions({
    env = process.env,
    ttlDays = Number(env.REFRESH_TOKEN_TTL_DAYS || 365)
} = {}) {

    return {
        httpOnly: true,
        secure: useSecureCookies(env),
        sameSite: sameSitePolicy(env),
        path: cookiePath(REFRESH_COOKIE_PATH, env),
        maxAge: ttlDays * 24 * 60 * 60
    };

}

/**
 * Attributes for the CSRF cookie.
 *
 * Same lifetime and same SameSite as the refresh cookie, but
 * readable by script and scoped to "/" so the client can read it
 * from any page before calling /api/auth.
 */
export function csrfCookieOptions({
    env = process.env,
    ttlDays = Number(env.REFRESH_TOKEN_TTL_DAYS || 365)
} = {}) {

    return {
        httpOnly: false,
        secure: useSecureCookies(env),
        sameSite: sameSitePolicy(env),
        path: appBasePath(env) + "/",
        maxAge: ttlDays * 24 * 60 * 60
    };

}

/**
 * Builds a Set-Cookie value.
 *
 * @param {string} name
 * @param {string} value
 * @param {object} [options]
 * @returns {string}
 */
export function serializeCookie(name, value, options = {}) {

    if (!/^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/.test(name)) {
        throw new Error(`Unsafe cookie name: ${name}`);
    }

    const parts = [`${name}=${encodeURIComponent(value)}`];

    if (options.path) {
        parts.push(`Path=${options.path}`);
    }

    // maxAge 0 is meaningful - it is how a cookie is deleted -
    // so the check is for a number, not for truthiness.
    if (typeof options.maxAge === "number") {
        parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
    }

    if (options.domain) {
        parts.push(`Domain=${options.domain}`);
    }

    if (options.httpOnly) {
        parts.push("HttpOnly");
    }

    if (options.secure) {
        parts.push("Secure");
    }

    if (options.sameSite) {
        parts.push(`SameSite=${options.sameSite}`);
    }

    return parts.join("; ");

}

/**
 * Parses a Cookie request header.
 *
 * Tolerant by design: a malformed pair is skipped rather than
 * throwing, because a browser sending one unrelated broken
 * cookie must not break authentication.
 *
 * @param {string|undefined} header
 * @returns {Record<string, string>}
 */
export function parseCookies(header) {

    const out = {};

    if (typeof header !== "string" || header === "") {
        return out;
    }

    for (const piece of header.split(";")) {

        const index = piece.indexOf("=");

        if (index < 1) {
            continue;
        }

        const name = piece.slice(0, index).trim();

        if (name === "") {
            continue;
        }

        const raw = piece.slice(index + 1).trim();

        try {
            out[name] = decodeURIComponent(raw);
        } catch {
            // A value that is not valid percent-encoding is kept
            // verbatim rather than dropped.
            out[name] = raw;
        }

    }

    return out;

}

/**
 * The Set-Cookie values that establish a session.
 *
 * @param {object} options
 * @param {string} options.refreshToken
 * @param {string} options.csrfToken
 * @param {object} [options.env]
 * @returns {string[]}
 */
export function sessionCookies({
    refreshToken,
    csrfToken,
    env = process.env
}) {

    return [
        serializeCookie(
            REFRESH_COOKIE, refreshToken,
            refreshCookieOptions({ env })),
        serializeCookie(
            CSRF_COOKIE, csrfToken,
            csrfCookieOptions({ env }))
    ];

}

/**
 * The Set-Cookie values that destroy a session.
 *
 * Empty value plus Max-Age=0, with the SAME path and attributes
 * as the cookie being replaced - a browser matches on name and
 * path, so a clear that omits Path=/api/auth silently leaves the
 * original cookie in place and the user stays logged in.
 *
 * @param {object} [options]
 * @returns {string[]}
 */
export function clearSessionCookies({ env = process.env } = {}) {

    return [
        serializeCookie(REFRESH_COOKIE, "", {
            ...refreshCookieOptions({ env }),
            maxAge: 0
        }),
        serializeCookie(CSRF_COOKIE, "", {
            ...csrfCookieOptions({ env }),
            maxAge: 0
        })
    ];

}
