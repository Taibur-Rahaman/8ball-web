import { isTrustProxyConfigured } from "../config/deployment.js";

// ============================================================
// REQUIRE HTTPS
// ============================================================
//
// The deployment terminates TLS at a reverse proxy and forwards
// plain HTTP to Node on the loopback interface. So Node cannot
// see TLS directly - it can only see what the proxy tells it via
// X-Forwarded-Proto, which Express surfaces as req.secure once
// `trust proxy` is configured.
//
// ---- WHY THIS IS GATED ON TRUST PROXY ----
// Without `trust proxy`, req.secure is ALWAYS false. Enforcing
// HTTPS in that state would reject every request including the
// ones arriving correctly over TLS - a total outage caused by a
// security control. So enforcement switches on only when the
// deployment has said how to detect the scheme.
//
// That makes TRUST_PROXY load-bearing for HTTPS enforcement, not
// just for req.ip. server.js warns loudly at boot when
// production is missing it, because the silent failure mode here
// is "HTTPS is not actually enforced" rather than anything
// visible.
//
// ---- WHY REJECT RATHER THAN REDIRECT ----
// This origin serves an API and a WebSocket, not pages. A 301 to
// https:// only helps a GET; a POST redirected across schemes
// loses its body in most clients, and a redirected socket
// handshake simply fails. A plain-HTTP request here means the
// proxy is misconfigured, and answering 403 makes that obvious
// immediately instead of producing a confusing partial failure.
//
// ---- WHAT IS EXEMPT ----
// The health endpoints. Orchestrators and load balancers probe
// them over plain HTTP on the pod network, and a probe that 403s
// gets the container killed.

/** Paths that must answer regardless of scheme. */
export const EXEMPT_PATHS = Object.freeze([
    "/healthz",
    "/readyz"
]);

/**
 * Should this request be refused for not being HTTPS?
 *
 * Pure, so every branch is testable without a server.
 *
 * @param {object} request
 * @param {string} request.path
 * @param {boolean} request.secure - Express's req.secure
 * @param {object} [env]
 * @returns {{refuse: boolean, reason?: string}}
 */
export function evaluateHttps(request, env = process.env) {

    if (env.NODE_ENV !== "production") {
        return { refuse: false, reason: "NOT_PRODUCTION" };
    }

    if (!isTrustProxyConfigured(env)) {

        // Cannot tell. Refusing everything would be an outage;
        // the boot warning covers the operator error.
        return { refuse: false, reason: "SCHEME_UNKNOWN" };

    }

    if (EXEMPT_PATHS.includes(request.path)) {
        return { refuse: false, reason: "HEALTH_PROBE" };
    }

    if (request.secure === true) {
        return { refuse: false, reason: "SECURE" };
    }

    return { refuse: true, reason: "HTTPS_REQUIRED" };

}

/**
 * Express middleware enforcing the above.
 *
 * @param {object} [options]
 * @param {object} [options.env]
 * @returns {Function}
 */
export function requireHttps({ env = process.env } = {}) {

    return function requireHttpsMiddleware(req, res, next) {

        const outcome = evaluateHttps({
            path: req.path,
            secure: req.secure === true
        }, env);

        if (!outcome.refuse) {
            return next();
        }

        console.warn(
            `[https] refused ${req.method} ${req.path}: the ` +
            "request reached the server over plain HTTP. Check " +
            "that the reverse proxy sets X-Forwarded-Proto."
        );

        return res.status(403).json({
            success: false,
            error: { code: "HTTPS_REQUIRED" }
        });

    };

}

export default requireHttps;
