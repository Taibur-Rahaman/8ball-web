// ============================================================
// DEPLOYMENT CONFIGURATION
// ============================================================
//
// The three things a deployment must be told and the code could
// not previously be told: which origins may talk to it, which
// port to bind, and how long to keep serving after it is asked
// to stop.
//
// ---- WHY THIS IS A MODULE AND NOT INLINE IN server.js ----
// server.js binds a port and starts money-moving sweeps at
// module scope, so no test can import it. Origin admission is an
// authorization decision guarding a real-money API; a rule that
// cannot be imported is a rule nobody has checked. Everything
// here is pure and takes its environment as an argument, so the
// whole policy is exercised in DeploymentConfigTest without a
// server, a socket or a database.
//
// Nothing in this file reads a secret, and nothing in it logs.

/**
 * Development origins that are always permitted.
 *
 * Unchanged from what server.js hardcoded before this module
 * existed. They stay because `npm run dev` must keep working;
 * they are not a production concession, since a deployed
 * frontend is never served from a loopback address.
 */
export const DEV_ORIGINS = Object.freeze([
    "http://localhost:5173",
    "http://127.0.0.1:5173"
]);

/**
 * Private address space on the Vite dev ports.
 *
 * Development only - isOriginAllowed refuses it outright when
 * NODE_ENV is production. Kept verbatim from server.js.
 */
export const PRIVATE_LAN_ORIGIN =
    /^http:\/\/(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3}):(?:5173|4173)$/;

/** The port used when PORT is not set. */
export const DEFAULT_PORT = 3000;

/**
 * How long a shutdown keeps serving before forcing sockets shut.
 *
 * Long enough for an in-flight settlement transaction to commit,
 * short enough to stay well inside the ~30s grace an orchestrator
 * gives between SIGTERM and SIGKILL. Overridable for a platform
 * with a different budget.
 */
export const DEFAULT_SHUTDOWN_DRAIN_MS = 10_000;

/**
 * Parses ALLOWED_ORIGINS into a list.
 *
 * Comma separated, whitespace trimmed, empties dropped, trailing
 * slashes removed so "https://x.com/" and "https://x.com" are the
 * same origin. Duplicates collapse.
 *
 * ---- "*" IS NOT A VALUE ----
 * Refused explicitly rather than merely unmatched. The socket
 * handshake carries a bearer token and both CORS layers run with
 * credentials, where a wildcard is unsafe and rejected by
 * browsers anyway. Somebody setting ALLOWED_ORIGINS=* is trying
 * to disable a security control, and the right answer is to
 * ignore it, not to honour it.
 *
 * @param {object} [env]
 * @returns {string[]} configured origins, never including "*"
 */
export function parseAllowedOrigins(env = process.env) {

    const raw = env.ALLOWED_ORIGINS;

    if (typeof raw !== "string" || raw.trim() === "") {
        return [];
    }

    const seen = new Set();

    for (const piece of raw.split(",")) {

        const origin = piece.trim().replace(/\/+$/, "");

        if (origin === "") {
            continue;
        }

        // A wildcard, anywhere in the list, is discarded.
        if (origin === "*" || origin.includes("*")) {
            continue;
        }

        seen.add(origin);

    }

    return [...seen];

}

/**
 * Every origin this process will admit.
 *
 * In production that is ONLY what ALLOWED_ORIGINS names - the
 * loopback development entries are dropped, because a deployed
 * server has no legitimate reason to trust a browser claiming to
 * be localhost.
 *
 * @param {object} [env]
 * @returns {string[]}
 */
export function effectiveOrigins(env = process.env) {

    const configured = parseAllowedOrigins(env);

    if (env.NODE_ENV === "production") {
        return configured;
    }

    return [...new Set([...DEV_ORIGINS, ...configured])];

}

/**
 * Is production missing its origin configuration?
 *
 * Not fatal by itself - the caller decides - but it means the
 * server will refuse every browser, which is a failure that
 * should be announced at boot rather than discovered as an
 * opaque CORS error by the first user.
 *
 * @param {object} [env]
 * @returns {boolean}
 */
export function isMisconfiguredForProduction(env = process.env) {

    return env.NODE_ENV === "production" &&
        effectiveOrigins(env).length === 0;

}

/**
 * The single origin decision, used by BOTH Express CORS and the
 * Socket.IO handshake.
 *
 * ---- FAILING SAFE ----
 * With no ALLOWED_ORIGINS in production the allowlist is empty,
 * so every browser origin is refused. That is the safe direction:
 * a server nobody can reach is recoverable by setting one
 * environment variable, whereas a server that fell back to
 * accepting anything would be a silent hole in front of real
 * wallets.
 *
 * @param {string|undefined} origin
 * @param {object} [env]
 * @returns {boolean}
 */
export function isOriginAllowed(origin, env = process.env) {

    // Same-origin requests, curl and native apps send no Origin
    // header. Express CORS passes undefined here; refusing it
    // would break the REST API for every non-browser caller.
    // Unchanged from the previous implementation.
    if (!origin) {
        return true;
    }

    const normalised = String(origin).trim().replace(/\/+$/, "");

    if (effectiveOrigins(env).includes(normalised)) {
        return true;
    }

    // LAN origins are a phone-testing convenience and are refused
    // outright once production is armed.
    if (env.NODE_ENV === "production") {
        return false;
    }

    return PRIVATE_LAN_ORIGIN.test(normalised);

}

/**
 * The port to bind.
 *
 * An explicit argument wins, so startServer({port: 0}) keeps
 * working for the test harness and its ephemeral ports. PORT
 * comes next - that is what a platform injects. DEFAULT_PORT
 * last.
 *
 * ---- A BAD PORT IS FATAL, NOT IGNORED ----
 * PORT="tree" silently falling back to 3000 is how a service
 * comes up on the wrong port and fails its health check with
 * nothing in the logs explaining why. It throws instead.
 *
 * 0 is valid and means "any free port" - the harness relies on
 * it - so the check is for a non-negative integer below 65536,
 * not a positive one.
 *
 * @param {object} [env]
 * @param {number} [explicit] - from startServer(options)
 * @returns {number}
 */
export function resolvePort(env = process.env, explicit) {

    if (explicit !== undefined && explicit !== null) {

        if (!Number.isInteger(explicit) ||
            explicit < 0 || explicit > 65535) {

            throw new Error(
                `Invalid port ${JSON.stringify(explicit)} passed ` +
                "to startServer(). Expected an integer 0-65535."
            );

        }

        return explicit;

    }

    const raw = env.PORT;

    if (raw === undefined || raw === null ||
        String(raw).trim() === "") {

        return DEFAULT_PORT;

    }

    const text = String(raw).trim();

    // Number("") is 0 and Number(" 12 ") is 12, so the shape is
    // checked before the value.
    if (!/^\d+$/.test(text)) {

        throw new Error(
            `Invalid PORT "${text}". Expected an integer 0-65535.`
        );

    }

    const value = Number(text);

    if (!Number.isInteger(value) || value > 65535) {

        throw new Error(
            `Invalid PORT "${text}". Expected an integer 0-65535.`
        );

    }

    return value;

}

/**
 * The PostgreSQL TLS setting, in the shape `pg` expects.
 *
 * ---- THE VALUES ----
 *   unset / "0" / "false"  -> false  (no TLS; correct for a
 *                             local socket or 127.0.0.1)
 *   "1" / "true"           -> { rejectUnauthorized: true }
 *   "no-verify"            -> { rejectUnauthorized: false }
 *
 * ---- WHY "no-verify" EXISTS AND WHY IT IS NOT THE DEFAULT ----
 * Several managed providers (Heroku, some RDS configurations)
 * present a certificate signed by a root the Node bundle does not
 * carry, and the documented workaround is to disable verification.
 * That is encryption without authentication: it stops passive
 * sniffing but not an active machine-in-the-middle.
 *
 * So it is available, it is spelled out rather than implied by a
 * bare "true", and it is never what you get by accident. An
 * unrecognised value THROWS rather than silently falling back to
 * no TLS - a typo in DB_SSL must not quietly downgrade the
 * database connection to plaintext.
 *
 * @param {object} [env]
 * @returns {false | {rejectUnauthorized: boolean}}
 */
export function resolveDatabaseSsl(env = process.env) {

    const raw = env.DB_SSL;

    if (raw === undefined || raw === null ||
        String(raw).trim() === "") {

        return false;

    }

    const value = String(raw).trim().toLowerCase();

    if (["0", "false", "off", "no", "disable"].includes(value)) {
        return false;
    }

    if (["1", "true", "on", "yes", "require"].includes(value)) {
        return { rejectUnauthorized: true };
    }

    if (["no-verify", "noverify", "allow"].includes(value)) {
        return { rejectUnauthorized: false };
    }

    throw new Error(
        `Invalid DB_SSL "${raw}". Expected one of: ` +
        "unset/false (no TLS), true (TLS, verified), " +
        "no-verify (TLS, unverified)."
    );

}

/**
 * The Express `trust proxy` setting.
 *
 * ---- WHY THIS MATTERS MORE THAN IT LOOKS ----
 * req.ip feeds two things that are not cosmetic: the rate-limit
 * key, and the ip_address recorded against every refresh token.
 * Behind a load balancer with no trust-proxy setting, both become
 * the balancer's address - so the audit trail is wrong for every
 * session, and the auth rate limit becomes one global counter
 * that every legitimate user shares with every attacker.
 *
 * ---- WHY IT IS NOT SIMPLY ON ----
 * `trust proxy` tells Express to believe X-Forwarded-For. If
 * nothing strips that header before it reaches the app, a client
 * can set it themselves and choose its own rate-limit identity.
 * So it stays OFF unless a deployment states otherwise, and the
 * value should name the proxy rather than being a blanket true
 * where the platform allows it.
 *
 * Accepted: unset/false -> false; true -> true; a hop count
 * ("1", "2"); or a comma-separated list of trusted addresses /
 * subnets, which Express understands directly.
 *
 * @param {object} [env]
 * @returns {boolean | number | string}
 */
export function resolveTrustProxy(env = process.env) {

    const raw = env.TRUST_PROXY;

    if (raw === undefined || raw === null ||
        String(raw).trim() === "") {

        return false;

    }

    const value = String(raw).trim();

    if (["0", "false", "off", "no"].includes(value.toLowerCase())) {
        return false;
    }

    if (["1", "true", "on", "yes"].includes(value.toLowerCase())) {

        // "1" is ambiguous between the boolean and a hop count.
        // Express treats a NUMBER as a hop count and a boolean as
        // "trust everything", and the hop count is the safer
        // reading of a bare 1 - it trusts exactly one proxy.
        return value === "1" ? 1 : true;

    }

    if (/^\d+$/.test(value)) {
        return Number(value);
    }

    // An address, a subnet, a named preset ("loopback"), or a
    // comma-separated list. Handed to Express verbatim.
    return value;

}

/** True when a deployment has actually configured trust proxy. */
export function isTrustProxyConfigured(env = process.env) {
    return resolveTrustProxy(env) !== false;
}

/**
 * The graceful drain budget, in milliseconds.
 *
 * @param {object} [env]
 * @returns {number}
 */
export function resolveShutdownDrainMs(env = process.env) {

    const raw = env.SHUTDOWN_DRAIN_MS;

    if (raw === undefined || String(raw).trim() === "") {
        return DEFAULT_SHUTDOWN_DRAIN_MS;
    }

    const text = String(raw).trim();

    if (!/^\d+$/.test(text)) {
        return DEFAULT_SHUTDOWN_DRAIN_MS;
    }

    return Number(text);

}
