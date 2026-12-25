import "./support/severApplicationDatabase.js"; // Step410: sever before any pool-reaching import
import { readFile } from "node:fs/promises";

import {
    evaluateHttps,
    requireHttps,
    EXEMPT_PATHS
} from "../middleware/requireHttps.js";

import { createHealthRouter } from "../routes/health.routes.js";

import {
    isOriginAllowed,
    isTrustProxyConfigured,
    resolveTrustProxy,
    resolveDatabaseSsl,
    resolvePort,
    resolveShutdownDrainMs
} from "../config/deployment.js";

import {
    refreshCookieOptions,
    useSecureCookies
} from "../config/cookies.js";

import { evaluateCsrf } from "../middleware/csrf.js";

// ============================================================
// PRODUCTION DEPLOYMENT READINESS
// ============================================================
//
// Phase 6O. The topology is now decided and written down:
//
//   Browser --HTTPS--> reverse proxy --> dist/         (static)
//                                    --> /api          (Node)
//                                    --> /socket.io    (Node)
//
// One origin, TLS terminated at the proxy, Node on loopback.
//
// This file checks the parts of that arrangement the CODE is
// responsible for. It cannot check nginx, so where a guarantee
// depends on proxy configuration the test asserts that the
// requirement is DOCUMENTED - because an undocumented
// infrastructure dependency is the one nobody configures.
//
// Run: node server/tests/DeploymentReadinessTest.js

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

/**
 * Source with comments stripped and line endings normalised.
 *
 * The \r\n normalisation is not cosmetic. This repository is
 * developed on Windows, so several files are CRLF - and a
 * pattern anchored on "\n" then silently fails to match a line
 * that actually ends "\r\n". That produced a false failure on
 * F3 below, reporting that the database pool did not consume
 * the ssl option when it plainly did.
 */
// CP353: "//" lines are removed BEFORE "/* */" blocks, not after.
// Reversed, a glob path inside a line comment - server.js:3002 has
// "// server/game/* is inside PHYSICS-TEXT-DIGEST scope" - opens a
// false block comment and deletes 837 lines of server.js before any
// assertion reads it. See CP352 for the proof.
// Caveat: this does not handle a "/*" inside a string literal.
const executable = (source) => source
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");

const SITE = "https://example.com";

/** A production environment configured the documented way. */
const deployed = (extra = {}) => ({
    NODE_ENV: "production",
    ALLOWED_ORIGINS: SITE,
    TRUST_PROXY: "1",
    ...extra
});

function fakeRes() {

    const headers = {};

    return {
        headers,
        statusCode: 200,
        body: null,
        setHeader(k, v) { headers[k] = v; },
        removeHeader() {},
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; }
    };

}

/** Drives an Express router without an HTTP server. */
async function callRouter(router, method, path) {

    const req = { method, url: path, path, headers: {} };
    const res = fakeRes();

    await new Promise((resolve) => {
        router(req, res, resolve);
        // Handlers that answer synchronously have already run;
        // async ones resolve on their own microtask.
        setTimeout(resolve, 20);
    });

    return res;

}

console.log("\nPRODUCTION DEPLOYMENT READINESS\n");

// ============================================================
section("A. the health endpoints");
// ============================================================

{
    let shuttingDown = false;
    let queries = 0;

    const router = createHealthRouter({
        isShuttingDown: () => shuttingDown,
        db: {
            query: async () => {
                queries += 1;
                return { rows: [{ "?column?": 1 }] };
            }
        }
    });

    const live = await callRouter(router, "GET", "/healthz");

    check("A1 liveness answers 200 when healthy",
        live.statusCode === 200 &&
        live.body.status === "ok",
        JSON.stringify(live.body));

    check("A2 liveness touches NO database",
        queries === 0,
        "a probe that fails on a DB blip kills the container " +
        "and destroys in-flight settlements");

    const ready = await callRouter(router, "GET", "/readyz");

    check("A3 readiness answers 200 and checks the database",
        ready.statusCode === 200 && queries === 1,
        `status=${ready.statusCode} queries=${queries}`);

    // ---- shutting down ----
    shuttingDown = true;

    const drainingLive =
        await callRouter(router, "GET", "/healthz");

    check("A4 liveness reports 503 the moment SIGTERM lands",
        drainingLive.statusCode === 503 &&
        drainingLive.body.status === "shutting_down",
        "so the balancer deregisters while the drain finishes");

    const drainingReady =
        await callRouter(router, "GET", "/readyz");

    check("A5 readiness reports 503 too",
        drainingReady.statusCode === 503);

    check("A6 and stops querying once draining",
        queries === 1,
        "no point probing a database we are leaving");
}

{
    // A failing database must degrade readiness, not liveness.
    const router = createHealthRouter({
        isShuttingDown: () => false,
        db: {
            query: async () => {
                throw new Error(
                    'connection to server at "db.internal" ' +
                    "(10.0.0.5), port 5432 failed");
            }
        }
    });

    const live = await callRouter(router, "GET", "/healthz");

    check("A7 a dead database leaves LIVENESS healthy",
        live.statusCode === 200,
        "restarting the app does not fix the database");

    const ready = await callRouter(router, "GET", "/readyz");

    check("A8 but READINESS goes 503",
        ready.statusCode === 503 &&
        ready.body.status === "degraded");

    check("A9 the database error is not returned",
        !/db\.internal|10\.0\.0\.5|5432/.test(
            JSON.stringify(ready.body)),
        JSON.stringify(ready.body));
}

{
    const src = executable(await read("../routes/health.routes.js"));

    check("A10 no version, host or schema detail is exposed",
        !/version|hostname|commit|uptime|DB_NAME|process\.env/
            .test(src),
        "these are unauthenticated endpoints");

    const server = executable(await read("../server.js"));

    const healthAt = server.indexOf("createHealthRouter({");
    const corsAt = server.indexOf("app.use(\n    cors(");
    const httpsAt = server.indexOf("app.use(requireHttps(");
    const jsonAt = server.indexOf("app.use(express.json("); // Step407 explicit limit

    check("A11 health is mounted before CORS, HTTPS and the parser",
        healthAt > -1 && healthAt < corsAt &&
        healthAt < httpsAt && healthAt < jsonAt,
        `health@${healthAt} cors@${corsAt} https@${httpsAt} ` +
        `json@${jsonAt}`);

    check("A12 it reads the CURRENT shutdown state",
        /isShuttingDown: \(\) => isShuttingDown\(\)/.test(server),
        "a captured boolean would never flip");

    check("A13 it uses the EXISTING pool",
        /createHealthRouter\(\{[\s\S]{0,120}db: pgPool/
            .test(server));
}

// ============================================================
section("B. HTTPS is required in production");
// ============================================================

{
    check("B1 a plain-HTTP API request is REFUSED in production",
        evaluateHttps({ path: "/api/auth/login", secure: false },
            deployed()).refuse === true);

    check("B2 an HTTPS request passes",
        evaluateHttps({ path: "/api/auth/login", secure: true },
            deployed()).refuse === false);

    check("B3 development is never refused",
        evaluateHttps({ path: "/api/auth/login", secure: false },
            { NODE_ENV: "development" }).refuse === false);

    // The gate that prevents a self-inflicted outage.
    check("B4 without TRUST_PROXY nothing is refused",
        evaluateHttps({ path: "/api/x", secure: false },
            { NODE_ENV: "production", ALLOWED_ORIGINS: SITE })
            .refuse === false,
        "req.secure is always false there; refusing would " +
        "reject correct TLS traffic too");

    check("B4a and the reason says why",
        evaluateHttps({ path: "/api/x", secure: false },
            { NODE_ENV: "production" }).reason === "SCHEME_UNKNOWN");

    for (const path of EXEMPT_PATHS) {

        check(`B5 ${path} is exempt from the HTTPS gate`,
            evaluateHttps({ path, secure: false }, deployed())
                .refuse === false,
            "probes arrive over plain HTTP on the pod network");

    }

    check("B6 the exemption is exactly the health paths",
        JSON.stringify([...EXEMPT_PATHS]) ===
        JSON.stringify(["/healthz", "/readyz"]));

    // The middleware.
    const res = fakeRes();

    let nexted = false;

    requireHttps({ env: deployed() })(
        { method: "POST", path: "/api/auth/login", secure: false },
        res, () => { nexted = true; });

    check("B7 the middleware refuses rather than redirecting",
        nexted === false && res.statusCode === 403,
        "a 301 loses a POST body and breaks a socket handshake");

    check("B8 it returns a stable code",
        res.body.error.code === "HTTPS_REQUIRED");
}

// ============================================================
section("C. the production origin, end to end");
// ============================================================

{
    const env = deployed();

    check("C1 the deployed origin is accepted",
        isOriginAllowed(SITE, env) === true);

    check("C2 any other origin is refused",
        isOriginAllowed("https://evil.example", env) === false);

    check("C3 localhost is refused in production",
        isOriginAllowed("http://localhost:5173", env) === false);

    // Same-origin browsers send Origin on POST, so the CSRF
    // layer sees the real production origin.
    const token = "c".repeat(64);

    check("C4 a same-origin CSRF request passes",
        evaluateCsrf({
            method: "POST",
            origin: SITE,
            cookieHeader: `csrfToken=${token}`,
            headerToken: token
        }, env).ok === true);

    check("C5 a cross-site CSRF request is refused",
        evaluateCsrf({
            method: "POST",
            origin: "https://evil.example",
            cookieHeader: `csrfToken=${token}`,
            headerToken: token
        }, env).ok === false);

    check("C6 a forged request without the header is refused",
        evaluateCsrf({
            method: "POST",
            origin: SITE,
            cookieHeader: `csrfToken=${token}`
        }, env).ok === false,
        "the layer that survives if SameSite is ever relaxed");
}

// ============================================================
section("D. cookies over the real deployment");
// ============================================================

{
    const options = refreshCookieOptions({ env: deployed() });

    check("D1 the refresh cookie is Secure in production",
        options.secure === true && useSecureCookies(deployed()));

    check("D2 it is HttpOnly",
        options.httpOnly === true);

    check("D3 SameSite=Strict is correct for ONE origin",
        options.sameSite === "Strict",
        "the proxy serves frontend and API on the same origin");

    check("D4 its Path stays narrow",
        options.path === "/api/auth");

    // The interaction that would silently break the deployment.
    check("D5 Secure cookies depend on X-Forwarded-Proto",
        isTrustProxyConfigured(deployed()) === true &&
        evaluateHttps({ path: "/api/auth/refresh", secure: false },
            deployed()).refuse === true,
        "without the header the server believes it is plaintext");
}

// ============================================================
section("E. proxy and IP behaviour");
// ============================================================

{
    check("E1 TRUST_PROXY=1 means one hop, not blanket trust",
        resolveTrustProxy(deployed()) === 1);

    check("E2 it is detected as configured",
        isTrustProxyConfigured(deployed()) === true);

    check("E3 an unset TRUST_PROXY is detected as unconfigured",
        isTrustProxyConfigured({ NODE_ENV: "production" })
            === false);

    const server = executable(await read("../server.js"));

    check("E4 production warns when TRUST_PROXY is missing",
        /!isTrustProxyConfigured\(process\.env\)/.test(server) &&
        /TRUST_PROXY is unset/.test(await read("../server.js")),
        "three things degrade silently without it");

    check("E5 the warning names the real consequences",
        /rate-limit bucket[\s\S]{0,200}audit[\s\S]{0,200}HTTPS/
            .test(await read("../server.js")));

    check("E6 trust proxy is applied to Express",
        /app\.set\("trust proxy", resolveTrustProxy/.test(server));
}

// ============================================================
section("F. database TLS and port");
// ============================================================

{
    check("F1 DB_SSL=true verifies the certificate",
        resolveDatabaseSsl(deployed({ DB_SSL: "true" }))
            .rejectUnauthorized === true);

    check("F2 an unset DB_SSL means no TLS",
        resolveDatabaseSsl(deployed()) === false,
        "correct for a loopback socket, wrong for a remote DB");

    const dbSrc = executable(await read("../config/database.js"));

    check("F3 the pool consumes it",
        /resolveDatabaseSsl\(process\.env\)/.test(dbSrc) &&
        /\n\s+ssl\n/.test(dbSrc));

    check("F4 PORT is honoured",
        resolvePort({ PORT: "8080" }) === 8080 &&
        resolvePort({}) === 3000);

    check("F5 the drain budget is honoured",
        resolveShutdownDrainMs({ SHUTDOWN_DRAIN_MS: "20000" })
            === 20000);
}

// ============================================================
section("G. the production startup path");
// ============================================================

{
    const start = executable(
        await read("../start-production.js"));

    const server = executable(await read("../server.js"));

    check("G1 npm start arms production BEFORE loading the server",
        start.indexOf("armProduction()") <
        start.indexOf('await import("./server.js")'),
        "a static import would load the routers first");

    check("G2 it refuses to start if arming failed",
        /if \(!posture\.armed\)[\s\S]{0,200}process\.exit\(1\)/
            .test(start));

    check("G3 the autostart opt-out is ignored in production",
        /POOL_SERVER_NO_AUTOSTART[\s\S]{0,400}NODE_ENV === "production"/
            .test(server));

    check("G4 sweeps default ON",
        /startSweeps = true/.test(server));

    check("G5 the schema status is reported at boot",
        /reportSchemaStatus\(\)/.test(server));

    check("G6 migrations are NOT applied automatically",
        !/await run\(\)|applyMigrations\(/.test(server),
        "N instances would race the same DDL");

    check("G7 the misconfiguration warnings run before listen",
        server.indexOf("isMisconfiguredForProduction") <
        server.indexOf("server.listen("));
}

// ============================================================
section("H. shutdown, through the production path");
// ============================================================

{
    const server = executable(await read("../server.js"));

    check("H1 SIGTERM and SIGINT are both handled",
        /\["SIGTERM", "SIGINT"\]/.test(server));

    check("H2 shutdown is idempotent",
        /if \(shutdownPromise\)[\s\S]{0,80}return shutdownPromise/
            .test(server));

    check("H3 health flips to 503 via the same flag",
        /export function isShuttingDown\(\)/.test(server) &&
        /return shutdownPromise !== null/.test(server));

    check("H4 the listener closes before the drain waits",
        /if \(drainMs > 0\)[\s\S]{0,200}server\.close\(\)/
            .test(server));

    check("H5 settlements are awaited",
        /while \(inFlightSettlements > 0/.test(server));

    check("H6 the pool is ended last",
        server.indexOf("while (inFlightSettlements > 0") <
        server.indexOf("pgPool.end()"));

    check("H7 process.exit is not called before cleanup",
        !/process\.exit\(/.test(
            server.slice(server.indexOf("installSignalHandlers"))));
}

// ============================================================
section("I. what the code cannot enforce is documented");
// ============================================================

{
    const doc = await read("../../DEPLOYMENT.md");

    const nginx = await read("../../deploy/nginx.conf.example");

    check("I1 the topology is drawn",
        /Reverse proxy/i.test(doc) &&
        /socket\.io/.test(doc) && /dist/.test(doc));

    check("I2 the deploy ORDER puts migrations before the server",
        doc.indexOf("npm run migrate") <
        doc.indexOf("npm start"));

    check("I3 X-Forwarded-Proto is called out as required",
        /X-Forwarded-Proto/.test(doc) &&
        /X-Forwarded-Proto/.test(nginx));

    check("I4 X-Forwarded-For is called out as required",
        /X-Forwarded-For/.test(doc) &&
        /X-Forwarded-For/.test(nginx));

    check("I5 the WebSocket upgrade headers are called out",
        /Upgrade/.test(nginx) &&
        /proxy_set_header Connection "upgrade"/.test(nginx));

    check("I6 the silent polling-fallback failure is explained",
        /long-polling|long polling/i.test(nginx) ||
        /polling forever/i.test(doc));

    check("I7 the proxy read timeout is addressed",
        /proxy_read_timeout 7d/.test(nginx) &&
        /proxy_read_timeout/.test(doc));

    check("I8 VITE_API_ORIGIN is documented as EMPTY",
        /VITE_API_ORIGIN/.test(doc) &&
        /leave it empty|LEAVE IT EMPTY/i.test(doc));

    check("I9 and the reason is stated",
        /same-origin[\s\S]{0,400}SameSite/i.test(doc));

    check("I10 the grace period must exceed the drain",
        /grace period[\s\S]{0,200}SHUTDOWN_DRAIN_MS|SHUTDOWN_DRAIN_MS[\s\S]{0,200}grace/i
            .test(doc));

    check("I11 liveness vs readiness is explained",
        /healthz/.test(doc) && /readyz/.test(doc) &&
        /liveness/i.test(doc) && /readiness/i.test(doc));

    check("I12 the per-instance rate limit is still flagged",
        /per-instance/i.test(doc));

    check("I13 why Node does not serve dist is recorded",
        /does not serve/i.test(doc) &&
        /default-src 'none'|CSP/.test(doc));

    check("I14 index.html is not cached by the proxy",
        /index\.html[\s\S]{0,120}no-cache/.test(nginx),
        "otherwise a deploy leaves browsers on the old bundle");

    check("I15 hashed assets are cached immutably",
        /immutable/.test(nginx));
}

// ============================================================
section("J. nothing outside this phase moved");
// ============================================================

{
    const pkg = JSON.parse(await read("../../package.json"));

    // nodemailer (2026-12-06): account emails - reset links and
    // verification codes - through server/mail/Mailer.js only.
    // @dimforge/rapier3d (Wave 10): binary-WASM client twin of
    // rapier3d-compat, version-locked (RapierVersionLockTest).
    check("J1 the only dependencies added since the baseline are qrcode (deposit view), the three self-hosted Arena font packages, nodemailer (account emails) and binary rapier3d (client WASM)",
        Object.keys(pkg.dependencies).length === 17 &&
        typeof pkg.dependencies.qrcode === "string" &&
        typeof pkg.dependencies.nodemailer === "string" &&
        ["@fontsource/barlow-condensed", "@fontsource/barlow", "@fontsource/jetbrains-mono"]
            .every((name) => typeof pkg.dependencies[name] === "string"),
        JSON.stringify(Object.keys(pkg.dependencies).length));

    check("J2 the start script is unchanged",
        pkg.scripts.start === "node server/start-production.js");

    check("J3 the migrate script is unchanged",
        pkg.scripts.migrate === "node database/migrate.js");

    const server = executable(await read("../server.js"));

    check("J4 the server still serves no static files",
        !/express\.static|sendFile/.test(server),
        "the proxy owns dist/ - see DEPLOYMENT.md");

    check("J5 the 6N cookie policy is intact",
        /sendSession/.test(
            executable(await read("../controllers/AuthController.js"))));

    check("J6 the 6L origin policy is intact",
        /return isOriginAllowed\(origin\)/.test(server));

    check("J7 the socket still authenticates on the access token",
        /socket\.handshake\.auth\?\.token/.test(server));

    const client = executable(
        await read("../../src/network/NetworkManager.js"));

    // Re-baselined 2026-12-14: websocket-first so shot
    // acceptance does not pay polling latency; polling remains
    // the fallback, so this is still not websocket-only.
    check("J8 the client starts on websocket, polling fallback",
        /transports: \["websocket", "polling"\]/.test(client),
        "websocket-only fails opaquely behind a proxy");
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
