import { readFile, readdir } from "node:fs/promises";

import {
    securityHeaders,
    securityHeaderValues,
    CONTENT_SECURITY_POLICY,
    HSTS_MAX_AGE_SECONDS
} from "../middleware/securityHeaders.js";

import {
    rateLimit,
    rateLimitConfig,
    createRateLimitStore,
    clientKey,
    userWriteLimiter,
    DEFAULT_MAX,
    DEFAULT_WINDOW_MS
} from "../middleware/rateLimit.js";

import {
    resolveDatabaseSsl,
    resolveTrustProxy,
    isTrustProxyConfigured
} from "../config/deployment.js";

// ============================================================
// PRODUCTION SECURITY HARDENING
// ============================================================
//
// Phase 6M. The audit's HIGH-RISK list, closed and pinned:
// security headers, auth rate limiting, database TLS, trust
// proxy, an explicit migration step, and a guard against stale
// secret files.
//
// Sections A-E run the real middleware and the real config
// functions against injected environments and fake request
// objects - no server, no socket, no database. Sections F-H are
// structural, over the real sources, for the wiring that lives
// inside server.js and cannot be imported (it binds a port at
// module scope).
//
// Run: node server/tests/SecurityHardeningTest.js

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (relative) => readFile(
    new URL(relative, import.meta.url), "utf8");

// CP353: "//" lines are removed BEFORE "/* */" blocks, not after.
// Reversed, a glob path inside a line comment - server.js:3002 has
// "// server/game/* is inside PHYSICS-TEXT-DIGEST scope" - opens a
// false block comment and deletes 837 lines of server.js before any
// assertion reads it. See CP352 for the proof.
// Caveat: this does not handle a "/*" inside a string literal.
const executable = (source) => source
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");

/** A minimal Express-like response that records what was set. */
function fakeRes() {

    const headers = {};

    return {
        headers,
        statusCode: 200,
        body: null,
        removed: [],
        setHeader(k, v) { headers[k] = v; },
        getHeader(k) { return headers[k]; },
        removeHeader(k) {
            this.removed.push(k);
            delete headers[k];
        },
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; }
    };

}

const fakeReq = (over = {}) => ({
    method: "POST",
    path: "/login",
    ip: "203.0.113.7",
    secure: false,
    headers: {},
    socket: { remoteAddress: "203.0.113.7" },
    get: () => null,
    ...over
});

const prod = (extra = {}) =>
    ({ NODE_ENV: "production", ...extra });

console.log("\nPRODUCTION SECURITY HARDENING\n");

// ============================================================
section("A. security headers");
// ============================================================

{
    const dev = securityHeaderValues({
        env: { NODE_ENV: "development" }, secure: false });

    check("A1 sniffing is refused",
        dev["X-Content-Type-Options"] === "nosniff");

    check("A2 framing is refused",
        dev["X-Frame-Options"] === "DENY");

    check("A3 the referrer never leaks",
        dev["Referrer-Policy"] === "no-referrer");

    check("A4 powerful features are denied",
        /geolocation=\(\)/.test(dev["Permissions-Policy"]) &&
        /camera=\(\)/.test(dev["Permissions-Policy"]) &&
        /payment=\(\)/.test(dev["Permissions-Policy"]));

    check("A5 the browsing context is isolated",
        dev["Cross-Origin-Opener-Policy"] === "same-origin");

    check("A6 cross-origin embedding is refused",
        dev["Cross-Origin-Resource-Policy"] === "same-site");

    check("A7 DNS prefetch is off",
        dev["X-DNS-Prefetch-Control"] === "off");

    check("A8 a CSP is set",
        dev["Content-Security-Policy"] ===
        CONTENT_SECURITY_POLICY);

    check("A9 the CSP forbids everything by default",
        /default-src 'none'/.test(CONTENT_SECURITY_POLICY));

    check("A10 and forbids framing there too",
        /frame-ancestors 'none'/.test(CONTENT_SECURITY_POLICY));

    // ---- HSTS ----
    check("A11 HSTS is NOT sent in development",
        dev["Strict-Transport-Security"] === undefined,
        "it would pin http://localhost in the dev browser");

    check("A12 HSTS is NOT sent over plain HTTP in production",
        securityHeaderValues({ env: prod(), secure: false })
            ["Strict-Transport-Security"] === undefined);

    const secure = securityHeaderValues({
        env: prod(), secure: true });

    check("A13 HSTS IS sent over TLS in production",
        typeof secure["Strict-Transport-Security"] === "string");

    check("A14 with a two-year max-age",
        secure["Strict-Transport-Security"].includes(
            `max-age=${HSTS_MAX_AGE_SECONDS}`) &&
        HSTS_MAX_AGE_SECONDS === 63_072_000);

    check("A15 covering subdomains, preload-ready",
        /includeSubDomains/.test(
            secure["Strict-Transport-Security"]) &&
        /preload/.test(secure["Strict-Transport-Security"]));
}

{
    // The middleware itself.
    const res = fakeRes();

    let nexted = false;

    securityHeaders({ env: prod() })(
        fakeReq({ secure: true }), res, () => { nexted = true; });

    check("A16 the middleware calls next()", nexted === true);

    check("A17 it removes X-Powered-By",
        res.removed.includes("X-Powered-By"));

    check("A18 it applies every header",
        Object.keys(securityHeaderValues({
            env: prod(), secure: true
        })).every((h) => res.headers[h] !== undefined),
        JSON.stringify(Object.keys(res.headers)));

    check("A19 it reads TLS from req.secure, not a header",
        (() => {
            const spoofed = fakeRes();
            securityHeaders({ env: prod() })(
                fakeReq({
                    secure: false,
                    headers: { "x-forwarded-proto": "https" }
                }), spoofed, () => {});
            return spoofed.headers[
                "Strict-Transport-Security"] === undefined;
        })(),
        "Express decides req.secure from trust proxy; a raw " +
        "header must not");
}

// ============================================================
section("B. auth rate limiting");
// ============================================================

{
    check("B1 the defaults are generous but finite",
        DEFAULT_MAX === 20 &&
        DEFAULT_WINDOW_MS === 15 * 60 * 1000);

    const cfg = rateLimitConfig({});

    check("B2 it is ON by default",
        cfg.enabled === true,
        "opt-out, not opt-in");

    check("B3 it can be switched off explicitly",
        rateLimitConfig({ RATE_LIMIT_DISABLED: "1" })
            .enabled === false);

    check("B4 limits are configurable",
        rateLimitConfig({
            AUTH_RATE_LIMIT_MAX: "5",
            AUTH_RATE_LIMIT_WINDOW_MS: "1000"
        }).max === 5);

    check("B5 a malformed limit falls back to the default",
        rateLimitConfig({ AUTH_RATE_LIMIT_MAX: "lots" }).max ===
        DEFAULT_MAX &&
        rateLimitConfig({ AUTH_RATE_LIMIT_MAX: "0" }).max ===
        DEFAULT_MAX);
}

{
    // The counter, with an injected clock.
    let now = 1_000_000;

    const store = createRateLimitStore({
        windowMs: 1000, max: 3, now: () => now });

    const first = store.consume("a");

    check("B6 the first request is allowed",
        first.allowed === true && first.count === 1);

    check("B7 remaining counts down",
        first.remaining === 2 &&
        store.consume("a").remaining === 1 &&
        store.consume("a").remaining === 0);

    const over = store.consume("a");

    check("B8 the fourth request is REFUSED",
        over.allowed === false, JSON.stringify(over));

    check("B9 and it reports when to retry",
        over.retryAfterMs > 0 && over.retryAfterMs <= 1000);

    check("B10 a different client is unaffected",
        store.consume("b").allowed === true,
        "the key is per-client, not global");

    // Window rollover.
    now += 1001;

    check("B11 the window resets",
        store.consume("a").allowed === true);

    check("B12 expired windows are pruned",
        (() => {
            now += 5000;
            const before = store.size();
            store.prune();
            return before > 0 && store.size() === 0;
        })(),
        "otherwise the Map grows once per IP forever");
}

{
    // The middleware, end to end.
    const limiter = rateLimit({
        env: {
            AUTH_RATE_LIMIT_MAX: "2",
            AUTH_RATE_LIMIT_WINDOW_MS: "60000"
        }
    });

    const run = () => {

        const res = fakeRes();

        let nexted = false;

        limiter(fakeReq(), res, () => { nexted = true; });

        return { res, nexted };

    };

    const a = run();
    const b = run();
    const c = run();

    check("B13 requests within the limit pass through",
        a.nexted === true && b.nexted === true);

    check("B14 the request over the limit does NOT",
        c.nexted === false);

    check("B15 it answers 429",
        c.res.statusCode === 429);

    check("B16 with a stable machine-readable code",
        c.res.body &&
        c.res.body.error &&
        c.res.body.error.code === "TOO_MANY_REQUESTS",
        JSON.stringify(c.res.body));

    check("B17 and a Retry-After header",
        Number(c.res.headers["Retry-After"]) > 0);

    check("B18 limit headers are always present",
        a.res.headers["X-RateLimit-Limit"] === "2" &&
        a.res.headers["X-RateLimit-Remaining"] === "1");

    check("B19 the refusal names no account",
        !/user|email|password|account/i.test(
            JSON.stringify(c.res.body)),
        "a 429 must not become an oracle");

    limiter.stop();
}

{
    const disabled = rateLimit({
        env: { RATE_LIMIT_DISABLED: "1",
            AUTH_RATE_LIMIT_MAX: "1" } });

    let nexted = 0;

    for (let i = 0; i < 5; i += 1) {
        disabled(fakeReq(), fakeRes(), () => { nexted += 1; });
    }

    check("B20 a disabled limiter never blocks",
        nexted === 5);

    disabled.stop();

    check("B21 the client key comes from req.ip",
        clientKey(fakeReq({ ip: "198.51.100.4" })) ===
        "198.51.100.4");

    check("B22 it falls back to the socket, never to a header",
        clientKey({
            ip: undefined,
            socket: { remoteAddress: "192.0.2.9" },
            headers: { "x-forwarded-for": "1.2.3.4" }
        }) === "192.0.2.9",
        "trusting XFF directly would let a client pick its own " +
        "bucket");
}

// ============================================================
section("C. database TLS");
// ============================================================

{
    check("C1 unset means no TLS",
        resolveDatabaseSsl({}) === false &&
        resolveDatabaseSsl({ DB_SSL: "" }) === false);

    for (const off of ["0", "false", "off", "no", "disable"]) {
        check(`C2 DB_SSL=${off} means no TLS`,
            resolveDatabaseSsl({ DB_SSL: off }) === false);
    }

    for (const on of ["1", "true", "on", "yes", "require"]) {

        const value = resolveDatabaseSsl({ DB_SSL: on });

        check(`C3 DB_SSL=${on} verifies the certificate`,
            value && value.rejectUnauthorized === true,
            JSON.stringify(value));

    }

    for (const lax of ["no-verify", "noverify", "allow"]) {

        const value = resolveDatabaseSsl({ DB_SSL: lax });

        check(`C4 DB_SSL=${lax} encrypts without verifying`,
            value && value.rejectUnauthorized === false);

    }

    check("C5 verification is the default when TLS is on",
        resolveDatabaseSsl({ DB_SSL: "true" })
            .rejectUnauthorized === true,
        "no-verify must be asked for by name");

    // A typo must not silently downgrade to plaintext.
    for (const bad of ["ture", "yes-please", "ssl", "verify"]) {

        let threw = false;

        try {
            resolveDatabaseSsl({ DB_SSL: bad });
        } catch {
            threw = true;
        }

        check(`C6 DB_SSL=${JSON.stringify(bad)} is FATAL`,
            threw === true,
            "falling back to plaintext would be silent");

    }

    const dbSrc = executable(await read("../config/database.js"));

    check("C7 the pool actually uses it",
        /ssl = resolveDatabaseSsl\(process\.env\)/.test(dbSrc) &&
        /\bssl\b/.test(dbSrc));

    check("C8 no second pool was introduced",
        (dbSrc.match(/new Pool\(/g) || []).length === 1);
}

// ============================================================
section("D. trust proxy");
// ============================================================

{
    check("D1 unset means do not trust",
        resolveTrustProxy({}) === false &&
        resolveTrustProxy({ TRUST_PROXY: "" }) === false);

    check("D2 explicit false means do not trust",
        resolveTrustProxy({ TRUST_PROXY: "false" }) === false &&
        resolveTrustProxy({ TRUST_PROXY: "0" }) === false);

    check("D3 \"1\" is one hop, not blanket trust",
        resolveTrustProxy({ TRUST_PROXY: "1" }) === 1,
        "the safer reading of a bare 1");

    check("D4 a hop count is a number",
        resolveTrustProxy({ TRUST_PROXY: "2" }) === 2);

    check("D5 \"true\" is blanket trust",
        resolveTrustProxy({ TRUST_PROXY: "true" }) === true);

    check("D6 a preset passes through",
        resolveTrustProxy({ TRUST_PROXY: "loopback" }) ===
        "loopback");

    check("D7 a subnet list passes through",
        resolveTrustProxy({ TRUST_PROXY: "10.0.0.0/8,192.168.0.1" })
            === "10.0.0.0/8,192.168.0.1");

    check("D8 configuration is detectable",
        isTrustProxyConfigured({}) === false &&
        isTrustProxyConfigured({ TRUST_PROXY: "1" }) === true);
}

// ============================================================
section("E. wiring inside server.js");
// ============================================================

{
    const server = executable(await read("../server.js"));

    check("E1 trust proxy is applied from config",
        /app\.set\("trust proxy", resolveTrustProxy\(process\.env\)\)/
            .test(server));

    check("E2 x-powered-by is disabled",
        /app\.disable\("x-powered-by"\)/.test(server));

    check("E3 security headers are mounted",
        /app\.use\(securityHeaders\(\{ env: process\.env \}\)\)/
            .test(server));

    const headersAt = server.indexOf("app.use(securityHeaders");
    const corsAt = server.indexOf("app.use(\n    cors(");
    // Step407: explicit 100kb limit pinned in server.js.
    const jsonAt = server.indexOf("app.use(express.json({");

    check("E4 headers are mounted BEFORE cors and the body parser",
        headersAt > -1 && headersAt < corsAt &&
        headersAt < jsonAt,
        `headers@${headersAt} cors@${corsAt} json@${jsonAt}`);

    check("E5 the rate limiter is built once at module scope",
        /const authRateLimit = rateLimit\(\{/.test(server));

    check("E6 it guards the auth router",
        /"\/api\/auth",\s*\n\s*authRateLimit,\s*\n\s*authRoutes/
            .test(server));

    check("E7 no other router is rate limited",
        (server.match(/authRateLimit,/g) || []).length === 1,
        "gameplay and wallet traffic must not be throttled");

    check("E8 its timer is stopped on shutdown",
        /authRateLimit\.stop\(\)/.test(server));

    check("E9 the schema status is reported at boot",
        /reportSchemaStatus\(\);/.test(server));

    check("E10 migrations are NOT applied automatically",
        !/await run\(\)|applyMigrations|migrate\(\)/.test(server),
        "N instances would race the same DDL on startup");

    check("E11 a missing migration is loud",
        /have NOT been applied/.test(
            await read("../server.js")));

    check("E12 an unreachable database does not stop the boot",
        /catch \(error\)[\s\S]{0,200}could not determine migration status/
            .test(await read("../server.js")));

    check("E13 the schema check uses the EXISTING pool",
        /pendingMigrations\(\{ db: pgPool \}\)/.test(server));
}

// ============================================================
section("F. the migration status query is read-only");
// ============================================================

{
    const migrate = executable(await read("../../database/migrate.js"));

    const start = migrate.indexOf(
        "export async function pendingMigrations");

    const body = migrate.slice(start, migrate.indexOf(
        "async function run()", start));

    check("F1 pendingMigrations is exported",
        start > -1);

    check("F2 it writes nothing",
        !/INSERT|UPDATE|DELETE|CREATE|ALTER|DROP/i.test(body),
        "asking must not be answering");

    check("F3 it tolerates a database with no migrations table",
        /to_regclass/.test(body));

    check("F4 an unmigrated database reports everything pending",
        /if \(!exists\.rows\[0\]\.t\)[\s\S]{0,60}return files/
            .test(body));

    check("F5 it takes an injectable client",
        /\{ db = pool \} = \{\}/.test(body));

    check("F6 the existing runner still works",
        /npm run migrate/.test(
            await read("../../database/migrate.js")));
}

// ============================================================
section("G. stale secret files");
// ============================================================

{
    const root = new URL("../../", import.meta.url);

    const entries = await readdir(root);

    const envFiles = entries.filter(
        (name) => name === ".env" || name.startsWith(".env."));

    const gitignore = await read("../../.gitignore");

    check("G1 .gitignore covers every .env variant",
        /^\.env$/m.test(gitignore) && /^\.env\.\*/m.test(gitignore));

    check("G2 .env.example is the only tracked exception",
        /^!\.env\.example$/m.test(gitignore));

    check("G3 the negation sits BELOW the wildcard",
        gitignore.indexOf(".env.*") <
        gitignore.indexOf("!.env.example"),
        "git applies the last matching rule");

    // The guard. Anything beyond .env and .env.example is a
    // leftover copy of real credentials sitting in the working
    // tree - gitignored, so it will never be noticed by a diff.
    const strays = envFiles.filter(
        (name) => name !== ".env" && name !== ".env.example");

    check("G4 no stale secret file is left in the working tree",
        strays.length === 0,
        `found ${JSON.stringify(strays)} - these are ignored by ` +
        "git and therefore invisible to review. Confirm the " +
        "credentials in them are rotated or dead, then delete " +
        "them. This test is the only thing that will ever " +
        "mention them.");

    check("G5 .env.example carries no secret values",
        /^ACCESS_TOKEN_SECRET=\s*$/m.test(
            await read("../../.env.example")) &&
        /^REFRESH_TOKEN_SECRET=\s*$/m.test(
            await read("../../.env.example")) &&
        /^DB_PASSWORD=\s*$/m.test(
            await read("../../.env.example")));
}

// ============================================================
section("H. .env.example documents the live keys");
// ============================================================

{
    const example = await read("../../.env.example");

    for (const key of [
        "DB_SSL", "TRUST_PROXY", "AUTH_RATE_LIMIT_MAX",
        "AUTH_RATE_LIMIT_WINDOW_MS", "RATE_LIMIT_DISABLED"
    ]) {

        check(`H1 ${key} is documented and empty`,
            new RegExp(`^${key}=\\s*$`, "m").test(example));

    }

    check("H2 DB_SSL is no longer described as inert",
        !/DB_SSL[\s\S]{0,200}read by NOTHING/.test(example));

    check("H3 the no-verify caveat is documented",
        /machine-in-the-middle/.test(example));

    check("H4 the in-process rate limit caveat is documented",
        /per-instance|in-process/.test(example));
}

// ============================================================
section("I. nothing outside this phase moved");
// ============================================================

{
    const pkg = JSON.parse(await read("../../package.json"));

    check("I1 no new dependency was added",
        !pkg.dependencies.helmet &&
        !pkg.dependencies["express-rate-limit"] &&
        !pkg.dependencies["cross-env"],
        JSON.stringify(Object.keys(pkg.dependencies)));

    // nodemailer (2026-12-06): account emails only, loaded by
    // server/mail/Mailer.js when MAIL_TRANSPORT=smtp.
    // @dimforge/rapier3d (Wave 10): binary-WASM client twin of
    // rapier3d-compat, version-locked (RapierVersionLockTest).
    check("I2 the dependency list is the reviewed 17 (baseline, qrcode, three self-hosted font packages, nodemailer, binary rapier3d)",
        Object.keys(pkg.dependencies).length === 17 &&
        typeof pkg.dependencies.nodemailer === "string",
        JSON.stringify(Object.keys(pkg.dependencies).length));

    const server = executable(await read("../server.js"));

    check("I3 refresh-token storage was NOT changed",
        !/httpOnly|res\.cookie|sameSite/.test(server),
        "assessed and deferred - see the report");

    check("I4 the settlement drain from 6L is intact",
        /while \(inFlightSettlements > 0/.test(server));

    check("I5 the origin policy from 6L is intact",
        /return isOriginAllowed\(origin\)/.test(server));

    check("I6 the error handler from 6L is intact",
        /error: \{ code: "INTERNAL_ERROR" \}/.test(server));
}


// ============================================================
section("K. authenticated write limits, JWT pin, static headers (2026-12-15)");
// ============================================================
//
// Defect sweep agent D. The cue/reward routers had a limiter
// seam that defaulted to null and server.js injected nothing,
// so their writes were unlimited; JWT verification did not pin
// the algorithm; and the reference nginx served the SPA shell
// with HSTS only (and lost even that on /assets/ and
// /index.html, whose own add_header blocks suppress
// inheritance).

{
    let nowMs = 1_000_000;
    const limiter = userWriteLimiter({
        max: 2, windowMs: 60_000, now: () => nowMs
    });
    const attempt = (userId) => {
        const res = fakeRes();
        let nexted = false;
        limiter({ userId, ip: "203.0.113.7",
            socket: { remoteAddress: "203.0.113.7" } },
            res, () => { nexted = true; });
        return { nexted, res };
    };

    check("K1 writes within the limit pass",
        attempt("u1").nexted && attempt("u1").nexted);
    const refused = attempt("u1");
    check("K2 the write over the limit is refused 429 RATE_LIMITED",
        !refused.nexted && refused.res.statusCode === 429 &&
        refused.res.body.error === "RATE_LIMITED" &&
        Number(refused.res.headers["Retry-After"]) > 0);
    check("K3 a different user is unaffected (keyed by subject, not IP)",
        attempt("u2").nexted);
    nowMs += 60_001;
    check("K4 the window resets",
        attempt("u1").nexted);

    const cues = await read("../routes/cues.routes.js");
    const rewards = await read("../routes/rewards.routes.js");
    check("K5 cue and reward writes get the default limiter, not none",
        cues.includes("userWriteLimiter({ ...writeRateLimit, now })") &&
        rewards.includes("userWriteLimiter({ ...writeRateLimit, now })") &&
        !cues.includes("limiter ? [limiter] : []") &&
        !rewards.includes("limiter ? [limiter] : []"),
        "a seam defaulting to no limit is no limit");

    const auth = await read("../services/AuthService.js");
    check("K6 every JWT verify pins HS256",
        (auth.match(/jwt\.verify\(/g) || []).length ===
            (auth.match(/algorithms: \["HS256"\]/g) || []).length &&
        (auth.match(/jwt\.verify\(/g) || []).length >= 3);

    const nginx = await read("../../deploy/nginx.conf.example");
    const headerCount = (name) =>
        (nginx.match(new RegExp(`add_header ${name}`, "g")) || []).length;
    check("K7 static responses carry the security headers in all scopes",
        // server level + /assets/ + = /index.html + Step 413's
        // five cache locations (/assets/design/, /sounds/,
        // /icons/, = /sw.js, = /manifest.webmanifest): a
        // location with its own add_header inherits none of
        // the server's, so every scope repeats the block.
        // Re-baselined 3 -> 8 in Step 413 with the new scopes.
        headerCount("Strict-Transport-Security") === 8 &&
        headerCount("X-Content-Type-Options") === 8 &&
        headerCount("X-Frame-Options") === 8 &&
        headerCount("Referrer-Policy") === 8);
    check("K8 dotfiles are refused by the reference proxy",
        /location ~ \/\\\.\(\?!well-known\/\) \{\s*return 404;/.test(nginx),
        "/.env and /.git must not depend on the root staying dist/");
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
