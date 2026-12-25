import { createHash } from "node:crypto";

// ============================================================
// RATE LIMITING - authentication endpoints
// ============================================================
//
// /api/auth/login, /register and /refresh were unthrottled. Every
// account on this platform holds a real USDT balance, so an
// unthrottled login is an offer to credential-stuff wallets.
//
// ---- WHY NOT express-rate-limit ----
// Same reasoning as securityHeaders.js: this is a counter and a
// window. The library's value is its store adapters, and this
// deployment has one process and no Redis - see the honest
// limitation below.
//
// ---- LIMITATION, STATED PLAINLY ----
// The counter lives in THIS PROCESS's memory. It is therefore:
//
//   - reset by a restart or a deploy
//   - per-instance, so N instances behind a load balancer allow
//     roughly N times the configured rate
//
// That is a real weakness and it is not hidden. It is still a
// large improvement on no limit at all, and the fix - a shared
// store - is a deployment decision (Redis) rather than a code
// one. When this runs on more than one instance, replace the
// store below; the middleware contract does not change.
//
// ---- WHAT IS COUNTED ----
// Requests per client key per window, where the key is the
// client IP. Behind a proxy that means TRUST_PROXY must be
// configured or every request keys to the load balancer and the
// limit becomes global - which is why isTrustProxyConfigured()
// is asserted alongside this in the tests.

/** Requests allowed per window, per key, by default. */
export const DEFAULT_MAX = 20;

/** The window length, in milliseconds. */
export const DEFAULT_WINDOW_MS = 15 * 60 * 1000;

/**
 * Reads the limiter's configuration.
 *
 * Generous by default: a real person mistyping a password a few
 * times must never be locked out, while a script trying
 * thousands of passwords is stopped. 20 per 15 minutes per IP
 * sits comfortably between the two.
 *
 * @param {object} [env]
 * @returns {{max: number, windowMs: number, enabled: boolean}}
 */
export function rateLimitConfig(env = process.env) {

    const num = (raw, fallback) => {

        if (raw === undefined || String(raw).trim() === "") {
            return fallback;
        }

        const text = String(raw).trim();

        if (!/^\d+$/.test(text)) {
            return fallback;
        }

        const value = Number(text);

        return value > 0 ? value : fallback;

    };

    // Opt-OUT, not opt-in. A limiter that has to be switched on
    // is a limiter that is off in the deployment nobody
    // remembered to configure.
    const disabled =
        String(env.RATE_LIMIT_DISABLED || "").trim() === "1";

    return {
        max: num(env.AUTH_RATE_LIMIT_MAX, DEFAULT_MAX),
        windowMs: num(
            env.AUTH_RATE_LIMIT_WINDOW_MS, DEFAULT_WINDOW_MS),
        enabled: !disabled
    };

}

/**
 * A fixed-window counter.
 *
 * Exposed separately from the middleware so the whole algorithm -
 * counting, window rollover, pruning - is testable with an
 * injected clock and no HTTP at all.
 */
export function createRateLimitStore({
    windowMs = DEFAULT_WINDOW_MS,
    max = DEFAULT_MAX,
    now = () => Date.now(),
    maxKeys = Infinity
} = {}) {

    const hits = new Map();

    /**
     * Records a request and reports whether it is allowed.
     *
     * @param {string} key
     * @returns {{allowed: boolean, remaining: number,
     *            retryAfterMs: number, count: number}}
     */
    function consume(key) {

        const time = now();

        const existing = hits.get(key);

        // Step407: bounded store. A limiter keyed on something an
        // attacker can mint (tokens, IPs) must not be a memory
        // tap. At capacity, expired windows are pruned first; if
        // still full, a NEW key is refused (fail closed) rather
        // than growing without limit. Existing keys unaffected.
        if (!existing && hits.size >= maxKeys) {
            prune();
            if (hits.size >= maxKeys) {
                return {
                    allowed: false, remaining: 0,
                    retryAfterMs: windowMs, count: max + 1
                };
            }
        }

        // No window yet, or the previous one has expired.
        if (!existing || time >= existing.resetAt) {

            hits.set(key, { count: 1, resetAt: time + windowMs });

            return {
                allowed: true,
                remaining: max - 1,
                retryAfterMs: windowMs,
                count: 1
            };

        }

        existing.count += 1;

        const allowed = existing.count <= max;

        return {
            allowed,
            remaining: Math.max(0, max - existing.count),
            retryAfterMs: Math.max(0, existing.resetAt - time),
            count: existing.count
        };

    }

    /**
     * Drops expired windows.
     *
     * Without this the Map grows once per distinct IP forever,
     * which on a public endpoint is a slow memory leak with an
     * attacker holding the tap.
     */
    function prune() {

        const time = now();

        let removed = 0;

        for (const [key, value] of hits) {

            if (time >= value.resetAt) {
                hits.delete(key);
                removed += 1;
            }

        }

        return removed;

    }

    return {
        consume,
        prune,
        size: () => hits.size,
        reset: () => hits.clear()
    };

}

/**
 * The client key for a request.
 *
 * req.ip, which Express derives from the socket unless `trust
 * proxy` is set, in which case it derives it from
 * X-Forwarded-For. Nothing here reads that header directly:
 * trusting it without Express's trust-proxy configuration would
 * let any client spoof its own identity and bypass the limit
 * entirely by sending a different value each request.
 *
 * @param {object} req
 * @returns {string}
 */
export function clientKey(req) {

    return req.ip ||
        (req.socket && req.socket.remoteAddress) ||
        "unknown";

}

/**
 * Builds the middleware.
 *
 * @param {object} [options]
 * @param {object} [options.env]
 * @param {Function} [options.now] - injectable clock
 * @param {string} [options.code] - error code returned on 429
 * @returns {Function}
 */
export function rateLimit({
    env = process.env,
    now = () => Date.now(),
    code = "TOO_MANY_REQUESTS"
} = {}) {

    const { max, windowMs, enabled } = rateLimitConfig(env);

    const store = createRateLimitStore({ windowMs, max, now });

    // Step413 launch fix: session-keeping calls (refresh, me,
    // logout, status) are not credential guesses, and counting
    // them against the strict per-IP credential budget locks
    // out whole carrier-NAT crowds at launch (20 users behind
    // one CGNAT address refreshing inside 15 minutes exhaust
    // it). They get their own bucket at 10x, still bounded;
    // login/register/reset/start/callback stay strict.
    const sessionStore = createRateLimitStore({
        windowMs, max: max * 10, now
    });
    const SESSION_PATHS = new Set([
        "/refresh", "/me", "/logout", "/status"
    ]);

    // Pruned on a timer rather than on every request so a burst
    // does not pay for the cleanup. unref'd: this must never hold
    // the process open, which matters for the graceful shutdown
    // added in 6L.
    const pruneTimer = setInterval(() => {
        store.prune();
        sessionStore.prune();
    }, windowMs);

    if (typeof pruneTimer.unref === "function") {
        pruneTimer.unref();
    }

    function middleware(req, res, next) {

        if (!enabled) {
            return next();
        }

        const isSession = SESSION_PATHS.has(req.path || "");
        const outcome = (isSession ? sessionStore : store)
            .consume(clientKey(req));

        res.setHeader("X-RateLimit-Limit",
            String(isSession ? max * 10 : max));
        res.setHeader(
            "X-RateLimit-Remaining", String(outcome.remaining));

        if (outcome.allowed) {
            return next();
        }

        const retryAfterSeconds =
            Math.ceil(outcome.retryAfterMs / 1000);

        res.setHeader("Retry-After", String(retryAfterSeconds));

        // No username, no email, no attempt count. A 429 must not
        // become an oracle telling an attacker which accounts
        // they are getting close on.
        console.warn(
            `[ratelimit] ${req.method} ${req.path} refused for a ` +
            `client that exceeded ${max} requests in ` +
            `${windowMs}ms.`
        );

        return res.status(429).json({
            success: false,
            error: { code }
        });

    }

    // Exposed for tests and for the shutdown path.
    middleware.store = store;
    middleware.stop = () => clearInterval(pruneTimer);
    middleware.config = { max, windowMs, enabled };

    return middleware;

}

export default rateLimit;

/**
 * A per-user limiter for authenticated write routes.
 *
 * The auth limiter above keys on IP because its callers are
 * anonymous. Behind authenticate the subject is known, and an
 * IP key would punish everyone behind one NAT for one
 * account's script (the replays/paymentIntents precedent).
 * Falls back to the client key only if a route mounts this
 * ahead of authenticate, so it still limits rather than
 * silently passing.
 *
 * Error shape matches the routers that use it
 * ({ success: false, error: "RATE_LIMITED" }), not the auth
 * limiter's nested code. Same in-process limitation as above:
 * reset by a restart, per instance.
 *
 * @param {object} [options]
 * @param {number} [options.max] - writes per window, per user
 * @param {number} [options.windowMs]
 * @param {Function} [options.now] - injectable clock (tests)
 * @returns {Function} Express middleware, with .store exposed
 */
export function userWriteLimiter({
    max = 30,
    windowMs = 60 * 1000,
    now = () => Date.now()
} = {}) {

    const store = createRateLimitStore({ max, windowMs, now });

    function middleware(req, res, next) {

        const key = req.userId
            ? `user:${req.userId}`
            : `ip:${clientKey(req)}`;

        const outcome = store.consume(key);

        if (outcome.allowed) {
            return next();
        }

        const retryAfterSeconds = Math.max(
            1, Math.ceil(outcome.retryAfterMs / 1000));

        res.setHeader("Retry-After", String(retryAfterSeconds));

        return res.status(429).json({
            success: false,
            error: "RATE_LIMITED",
            retryAfterSeconds
        });

    }

    middleware.store = store;
    middleware.config = { max, windowMs };

    return middleware;

}

/**
 * Step407 global API limiter. Only /api/auth (20/15min/IP) and a
 * few write routes were throttled; every other router (chat, DM,
 * friends, clubs, support, admin reads...) could be scripted at
 * full speed against the database. This is a generous ceiling,
 * not a product limit: 300 requests/minute.
 *
 * Keying: authenticated callers key on a SHA-256 prefix of their
 * bearer token (never the token itself, never stored raw), so
 * players behind one mobile CGNAT address do not share a bucket.
 * Anonymous callers key on IP. Auth routes keep their stricter
 * limiter on top. Same in-process limitation as above.
 */
export const API_RATE_LIMIT_MAX = 300;
export const API_RATE_LIMIT_WINDOW_MS = 60 * 1000;
export const API_RATE_LIMIT_MAX_KEYS = 50_000;

export function apiClientKey(req) {
    const header = (req.get && req.get("authorization")) ||
        (req.headers && req.headers.authorization) || "";
    const [scheme, token] = String(header).split(" ");
    if (scheme === "Bearer" && token) {
        return "tok:" + createHash("sha256")
            .update(token).digest("hex").slice(0, 32);
    }
    return "ip:" + clientKey(req);
}

export function apiRateLimit({
    env = process.env,
    now = () => Date.now()
} = {}) {
    const num = (raw, fallback) => {
        const text = String(raw ?? "").trim();
        return /^\d+$/.test(text) && Number(text) > 0
            ? Number(text) : fallback;
    };
    const max = num(env.API_RATE_LIMIT_MAX, API_RATE_LIMIT_MAX);
    const windowMs = num(
        env.API_RATE_LIMIT_WINDOW_MS, API_RATE_LIMIT_WINDOW_MS);
    const enabled =
        String(env.RATE_LIMIT_DISABLED || "").trim() !== "1";
    const store = createRateLimitStore({
        max, windowMs, now, maxKeys: API_RATE_LIMIT_MAX_KEYS
    });
    const pruneTimer = setInterval(() => store.prune(), windowMs);
    if (typeof pruneTimer.unref === "function") pruneTimer.unref();

    function middleware(req, res, next) {
        if (!enabled) return next();
        const outcome = store.consume(apiClientKey(req));
        if (outcome.allowed) return next();
        const retryAfterSeconds = Math.max(
            1, Math.ceil(outcome.retryAfterMs / 1000));
        res.setHeader("Retry-After", String(retryAfterSeconds));
        console.warn(
            `[ratelimit] api ${req.method} ${req.path} refused ` +
            `(>${max}/${windowMs}ms).`);
        return res.status(429).json({
            success: false,
            error: { code: "TOO_MANY_REQUESTS" },
            retryAfterSeconds
        });
    }
    middleware.store = store;
    middleware.stop = () => clearInterval(pruneTimer);
    middleware.config = { max, windowMs, enabled };
    return middleware;
}
