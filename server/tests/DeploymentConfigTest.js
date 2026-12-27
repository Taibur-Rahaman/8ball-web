import { readFile } from "node:fs/promises";

import {
    DEV_ORIGINS,
    DEFAULT_PORT,
    DEFAULT_SHUTDOWN_DRAIN_MS,
    parseAllowedOrigins,
    effectiveOrigins,
    isMisconfiguredForProduction,
    isOriginAllowed,
    resolvePort,
    resolveShutdownDrainMs
} from "../config/deployment.js";

// ============================================================
// DEPLOYMENT CONFIGURATION
// ============================================================
//
// Phase 6L. Four things stood between this application and a
// server it could actually be deployed to, and every one of them
// is the kind of failure that only appears in production:
//
//   - CORS admitted two loopback origins and nothing else, so a
//     deployed frontend was refused by both the REST API and the
//     socket handshake.
//   - The listen port was hardcoded 3000; PORT was never read.
//   - There was no SIGTERM handling, so a deploy could cut a
//     settlement off between its wallet UPDATE and its COMMIT.
//   - There was no error handler, so Express's default served a
//     stack trace whenever NODE_ENV was not exactly "production".
//
// Sections A-D exercise the real policy functions with injected
// environments - no server, no socket, no database. Sections E-G
// are structural, over the real sources, for the parts that live
// inside server.js and cannot be imported (it binds a port at
// module scope).
//
// Run: node server/tests/DeploymentConfigTest.js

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

/** Source with comments stripped - this file's subject is
 *  discussed in prose in the files it inspects. */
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

/** A production environment with the given origins. */
const prod = (origins) => ({
    NODE_ENV: "production",
    ...(origins === undefined ? {} : { ALLOWED_ORIGINS: origins })
});

/** A development environment. */
const dev = (origins) => ({
    NODE_ENV: "development",
    ...(origins === undefined ? {} : { ALLOWED_ORIGINS: origins })
});

const SITE = "https://example.com";
const WWW = "https://www.example.com";

console.log("\nDEPLOYMENT CONFIGURATION\n");

// ============================================================
section("A. ALLOWED_ORIGINS parsing");
// ============================================================

{
    check("A1 a single origin is parsed",
        JSON.stringify(parseAllowedOrigins(prod(SITE))) ===
        JSON.stringify([SITE]));

    check("A2 several origins are parsed",
        JSON.stringify(
            parseAllowedOrigins(prod(`${SITE},${WWW}`))) ===
        JSON.stringify([SITE, WWW]));

    check("A3 whitespace is trimmed",
        JSON.stringify(
            parseAllowedOrigins(prod(`  ${SITE} ,\t${WWW}  `))) ===
        JSON.stringify([SITE, WWW]));

    check("A4 empty entries are dropped",
        JSON.stringify(
            parseAllowedOrigins(prod(`${SITE},,,${WWW},`))) ===
        JSON.stringify([SITE, WWW]));

    check("A5 trailing slashes are normalised away",
        JSON.stringify(
            parseAllowedOrigins(prod(`${SITE}/`))) ===
        JSON.stringify([SITE]));

    check("A6 duplicates collapse",
        JSON.stringify(
            parseAllowedOrigins(prod(`${SITE},${SITE}/`))) ===
        JSON.stringify([SITE]));

    check("A7 an unset variable yields nothing",
        parseAllowedOrigins(prod()).length === 0);

    check("A8 an empty string yields nothing",
        parseAllowedOrigins(prod("")).length === 0 &&
        parseAllowedOrigins(prod("   ")).length === 0);

    // The wildcard cases. Discarded, never honoured.
    check("A9 a bare wildcard is discarded",
        parseAllowedOrigins(prod("*")).length === 0);

    check("A10 a wildcard among real origins is discarded",
        JSON.stringify(
            parseAllowedOrigins(prod(`${SITE},*`))) ===
        JSON.stringify([SITE]));

    check("A11 a wildcard subdomain pattern is discarded",
        parseAllowedOrigins(
            prod("https://*.example.com")).length === 0);

    check("A12 a non-string is refused",
        parseAllowedOrigins({ ALLOWED_ORIGINS: 42 }).length === 0);
}

// ============================================================
section("B. the origin decision");
// ============================================================

{
    // ---- PRODUCTION ----
    const configured = prod(`${SITE},${WWW}`);

    check("B1 a configured production origin is ACCEPTED",
        isOriginAllowed(SITE, configured) === true);

    check("B2 the second configured origin is ACCEPTED",
        isOriginAllowed(WWW, configured) === true);

    check("B3 an unknown origin is REJECTED",
        isOriginAllowed("https://evil.example", configured)
            === false);

    check("B4 a lookalike origin is REJECTED",
        isOriginAllowed("https://example.com.evil.test",
            configured) === false);

    check("B5 a wildcard is never accepted as an origin",
        isOriginAllowed("*", configured) === false);

    check("B6 localhost is REJECTED in production",
        isOriginAllowed(DEV_ORIGINS[0], configured) === false,
        "a deployed server has no reason to trust loopback");

    check("B7 a LAN origin is REJECTED in production",
        isOriginAllowed("http://192.168.0.186:5173", configured)
            === false);

    check("B8 a trailing slash still matches",
        isOriginAllowed(`${SITE}/`, configured) === true);

    // ---- FAILING SAFE ----
    check("B9 production with NO allowlist refuses every origin",
        isOriginAllowed(SITE, prod()) === false &&
        isOriginAllowed(DEV_ORIGINS[0], prod()) === false,
        "an unreachable server beats an open one");

    check("B10 and that state is detectable at boot",
        isMisconfiguredForProduction(prod()) === true);

    check("B11 a configured production is not flagged",
        isMisconfiguredForProduction(configured) === false);

    check("B12 development is never flagged",
        isMisconfiguredForProduction(dev()) === false);

    // ---- NON-BROWSER CALLERS ----
    check("B13 a missing Origin header is allowed",
        isOriginAllowed(undefined, configured) === true &&
        isOriginAllowed("", configured) === true,
        "curl, native apps and same-origin send none");

    // ---- DEVELOPMENT, UNCHANGED ----
    check("B14 localhost:5173 still works in development",
        isOriginAllowed("http://localhost:5173", dev()) === true);

    check("B15 127.0.0.1:5173 still works in development",
        isOriginAllowed("http://127.0.0.1:5173", dev()) === true);

    check("B16 a LAN phone still works in development",
        isOriginAllowed("http://192.168.0.186:5173", dev())
            === true);

    check("B17 a LAN address on a NON-dev port is refused",
        isOriginAllowed("http://192.168.0.186:8080", dev())
            === false);

    check("B18 a public origin is still refused in development",
        isOriginAllowed("https://evil.example", dev()) === false);

    check("B19 development also honours ALLOWED_ORIGINS",
        isOriginAllowed(SITE, dev(SITE)) === true);

    check("B20 the dev allowlist keeps the loopback pair",
        DEV_ORIGINS.every(
            (o) => effectiveOrigins(dev()).includes(o)));

    check("B21 the production allowlist drops them",
        DEV_ORIGINS.every(
            (o) => !effectiveOrigins(configured).includes(o)));
}

// ============================================================
section("C. PORT");
// ============================================================

{
    check("C1 PORT=4000 is respected",
        resolvePort({ PORT: "4000" }) === 4000);

    check("C2 a missing PORT defaults to 3000",
        resolvePort({}) === DEFAULT_PORT &&
        DEFAULT_PORT === 3000);

    check("C3 an empty PORT defaults to 3000",
        resolvePort({ PORT: "" }) === DEFAULT_PORT &&
        resolvePort({ PORT: "   " }) === DEFAULT_PORT);

    check("C4 whitespace around a real value is tolerated",
        resolvePort({ PORT: " 8080 " }) === 8080);

    // Invalid values must be FATAL, not silently 3000.
    for (const bad of [
        "tree", "80a", "-1", "1.5", "0x50", "99999", "8 0"
    ]) {

        let threw = false;

        try {
            resolvePort({ PORT: bad });
        } catch {
            threw = true;
        }

        check(`C5 PORT=${JSON.stringify(bad)} fails safely`,
            threw === true,
            "a silent fallback hides a wrong-port deploy");

    }

    // The harness contract.
    check("C6 an explicit port still wins over PORT",
        resolvePort({ PORT: "4000" }, 5555) === 5555);

    check("C7 explicit 0 is honoured for ephemeral ports",
        resolvePort({ PORT: "4000" }, 0) === 0,
        "startServer({port: 0}) is how every socket test runs");

    check("C8 an explicit invalid port throws",
        (() => {
            try {
                resolvePort({}, -3);
                return false;
            } catch {
                return true;
            }
        })());

    check("C9 the drain budget defaults to 10s",
        resolveShutdownDrainMs({}) ===
        DEFAULT_SHUTDOWN_DRAIN_MS &&
        DEFAULT_SHUTDOWN_DRAIN_MS === 10_000);

    check("C10 the drain budget is configurable",
        resolveShutdownDrainMs({ SHUTDOWN_DRAIN_MS: "2500" })
            === 2500);

    check("C11 a malformed drain budget falls back",
        resolveShutdownDrainMs({ SHUTDOWN_DRAIN_MS: "soon" })
            === DEFAULT_SHUTDOWN_DRAIN_MS);
}

// ============================================================
section("D. one policy, both transports");
// ============================================================

{
    const server = executable(await read("../server.js"));

    check("D1 Express CORS uses the shared check",
        /origin: corsOriginCheck/.test(server));

    check("D2 Socket.IO CORS uses the SAME check",
        (server.match(/origin: corsOriginCheck/g) || [])
            .length === 2,
        "one for cors(), one for the Server() handshake");

    check("D3 the check delegates to the tested module",
        /function isAllowedOrigin\(origin\) \{[\s\S]{0,200}return isOriginAllowed\(origin\)/
            .test(server));

    check("D4 server.js declares no allowlist of its own",
        !/ALLOWED_ORIGINS = \[/.test(server),
        "it must come from config/deployment.js");

    check("D5 no wildcard origin appears anywhere",
        !/origin:\s*["']\*["']/.test(server));

    check("D6 the misconfiguration warning is wired to boot",
        /isMisconfiguredForProduction\(process\.env\)/
            .test(server));

    check("D7 the port comes from resolvePort",
        /resolvePort\(process\.env, explicitPort\)/.test(server));

    check("D8 3000 is no longer hardcoded in the signature",
        !/port = 3000/.test(server));
}

// ============================================================
section("E. graceful shutdown");
// ============================================================

{
    const server = executable(await read("../server.js"));

    check("E1 both signals are handled",
        /for \(const signal of \["SIGTERM", "SIGINT"\]\)/
            .test(server));

    check("E2 handlers are installed from startServer, not at " +
        "module scope",
        /installSignalHandlers\(\);/.test(server) &&
        !/^process\.on\("SIGTERM"/m.test(server),
        "importing this file must not hijack a test runner");

    check("E3 installation is itself idempotent",
        /if \(signalHandlersInstalled\)[\s\S]{0,60}return false/
            .test(server));

    check("E4 shutdown is idempotent",
        /if \(shutdownPromise\)[\s\S]{0,80}return shutdownPromise/
            .test(server),
        "a second signal joins the first, it does not race it");

    check("E5 a repeated signal is ignored, not re-run",
        /if \(isShuttingDown\(\)\)[\s\S]{0,220}return;/
            .test(server));

    check("E6 the sweeps are stopped",
        /clearInterval\(reaperTimer\)/.test(server) &&
        /clearInterval\(abandonmentTimer\)/.test(server) &&
        /clearTimeout\(abandonmentBootTimer\)/.test(server));

    check("E7 the listener stops accepting BEFORE the drain",
        /if \(drainMs > 0\)[\s\S]{0,200}server\.close\(\)/
            .test(server));

    check("E8 settlements are drained",
        /while \(inFlightSettlements > 0 && Date\.now\(\) < deadline\)/
            .test(server));

    check("E9 the drain is bounded",
        /const deadline = Date\.now\(\) \+ drainMs/.test(server),
        "a wedged settlement must not outlive SIGKILL");

    check("E10 Socket.IO is closed",
        /io\.close\(\(\) => resolve\(\)\)/.test(server));

    check("E11 the HTTP server is closed",
        /server\.close\(\(\) => resolve\(\)\)/.test(server));

    check("E12 the database pool is ended",
        /pgPool\.end\(\)/.test(server));

    check("E13 the EXISTING pool is used, not a new one",
        (server.match(/new pg\.Pool|new Pool\(/g) || [])
            .length === 0,
        "server.js must not construct a second pool");

    check("E14 process.exit is NOT called before cleanup",
        !/process\.exit\(/.test(
            server.slice(server.indexOf("installSignalHandlers"))),
        "exitCode is set after the await, never exit() before it");

    check("E15 the exit code is set only after shutdown resolves",
        /stopServer\(\{[\s\S]{0,140}\}\)\s*\n\s*\.then\(\(\) => \{[\s\S]{0,220}process\.exitCode = 0/
            .test(server));

    // 2026-12-12 (ShotStatsFeed): the call now passes the merged
    // options object - { ...(options || {}), shotFeed } - rather
    // than the bare `options` name, so the shape accepts either.
    check("E16 settlements are counted around the transaction",
        /inFlightSettlements \+= 1;[\s\S]{0,200}settleMatch\(matchId, winnerId(?:, options|, \{[^}]*\})?\)[\s\S]{0,120}inFlightSettlements -= 1/
            .test(server));

    check("E17 the count is decremented in a finally",
        /\.finally\(\(\) => \{[\s\S]{0,80}inFlightSettlements -= 1/
            .test(server),
        "a failed settlement must not leak the counter");

    check("E18 the drain default preserves test teardown",
        /drainMs = 0/.test(server),
        "existing harnesses call close() and expect it prompt");

    check("E19 lifecycle state is observable without signalling",
        /export function isShuttingDown\(\)/.test(server) &&
        /export function inFlightSettlementCount\(\)/.test(server));
}

// ============================================================
section("F. the production error handler");
// ============================================================

{
    const server = executable(await read("../server.js"));

    check("F1 a four-argument error handler exists",
        /app\.use\(\(error, req, res, next\) => \{/.test(server));

    const handlerAt = server.indexOf(
        "app.use((error, req, res, next)");

    const lastRoute = server.lastIndexOf('app.use(\n    "/api/');

    check("F2 it is registered AFTER every route",
        handlerAt > lastRoute && lastRoute > -1,
        `handler@${handlerAt} lastRoute@${lastRoute}`);

    const body = server.slice(handlerAt, handlerAt + 1800);

    check("F3 it never returns error.message",
        !/message: error\.message|error\.message\s*\}/.test(body),
        "a pg error names tables, columns and constraints");

    check("F4 it never returns a stack",
        !/error\.stack\s*\}|stack: /.test(
            body.replace(/console\.error\([\s\S]*?\);/g, "")),
        "logged server-side only");

    check("F5 it returns a stable code",
        /code: "INTERNAL_ERROR"/.test(body));

    check("F6 the shape is the agreed one",
        /error: \{ code: "INTERNAL_ERROR" \}/.test(body));

    check("F7 a CORS refusal reports its own code",
        /code: "ORIGIN_NOT_ALLOWED"/.test(body));

    check("F8 and a CORS refusal is a 403, not a 500",
        /status\(403\)[\s\S]{0,120}ORIGIN_NOT_ALLOWED/.test(body));

    check("F9 the full detail IS logged",
        /console\.error\([\s\S]{0,160}error\.stack/.test(body));

    check("F10 a route-chosen status is honoured",
        /error\.status >= 400 && error\.status <= 599/.test(body));

    check("F11 anything else is a 500",
        /: 500/.test(body));
}

// ============================================================
section("G. match routes leak nothing");
// ============================================================

{
    const raw = await read("../routes/match.routes.js");
    const routes = executable(raw);

    check("G1 no raw error.message is returned",
        !/message: error\.message/.test(routes),
        "six sites did this before 6L");

    check("G2 no error.message reaches a response at all",
        !/res[\s\S]{0,120}error\.message/.test(routes));

    check("G3 the replacement returns a machine-readable code",
        /code: "MATCH_REQUEST_FAILED"/.test(routes));

    const catches =
        (routes.match(/\} catch \(error\) \{/g) || []).length;

    const codes =
        (routes.match(/code: "MATCH_REQUEST_FAILED"/g) || [])
            .length;

    // Seven catch blocks, six converted. The seventh already
    // returned a fixed string ("Failed to get match.") on a 500
    // and never touched error.message, so it was already safe and
    // is deliberately left as it was. G1/G2 are what actually
    // guarantee the file leaks nothing; this counts the shape.
    check("G4 every leaking catch block was converted",
        codes === 6 && catches === 7,
        `${catches} catch blocks, ${codes} coded responses`);

    check("G4a the remaining catch returns a fixed string",
        /res\.status\(500\)\.json\(\{[\s\S]{0,120}message: "Failed to get match\."/
            .test(routes),
        "static text, not an exception message");

    check("G5 the 400 status is preserved",
        (routes.match(/res\.status\(400\)\.json\(\{/g) || [])
            .length >= 6,
        "no client behaviour depends on the difference");

    check("G6 logging is preserved and enriched",
        (routes.match(/console\.error\(`\[match\]/g) || [])
            .length === 6);

    check("G7 success responses are untouched",
        /success: true/.test(routes));

    // CP532A: the guard is now an explicit allow-list (development
    // or test) snapshotted at load; anything else 404s.
    check("G8 the dev-only guard is the explicit-environment gate",
        /const DEV_MONEY_ENDPOINTS = devMoneyEndpointsEnabled\(process\.env\.NODE_ENV\)/
            .test(routes) &&
        /if \(!DEV_MONEY_ENDPOINTS\)[\s\S]{0,140}status\(404\)/
            .test(routes));

    // The other production routers already followed this
    // convention; they must not have regressed.
    for (const file of [
        "../routes/profile.routes.js",
        "../routes/tournament.routes.js",
        "../routes/auth.routes.js"
    ]) {

        const src = executable(await read(file));

        const name = file.split("/").pop();

        check(`G9 ${name} returns no raw error.message`,
            !/message: error\.message/.test(src));

    }

    // ---- wallet.routes.js: KNOWN, SCOPED OUT, NOT FORGOTTEN ----
    //
    // It still returns error.message from five catch blocks.
    // Phase 6L named match.routes.js and only match.routes.js, so
    // widening the change here would be scope creep in a
    // deployment-hardening phase that has to stay reviewable.
    //
    // It is safe to defer, and this asserts WHY rather than
    // taking it on trust: all three sit on `devOnly` routes,
    // which return 404 before the handler runs once
    // NODE_ENV=production. They cannot leak in production.
    //
    // If that ever stops being true - if one of these routes
    // loses its devOnly guard - this test fails and the leak
    // becomes visible again.
    {
        const wallet = executable(
            await read("../routes/wallet.routes.js"));

        const leaks = [...wallet.matchAll(
            /message: error\.message/g)].length;

        check("G10 wallet.routes.js still has its known leaks",
            leaks === 5, String(leaks));

        // Every route that can reach a leak must be devOnly.
        const leakyRoutes = [...wallet.matchAll(
            /^router\.(get|post)\("([^"]+)",\s*([a-zA-Z]+)/gm)]
            .map((m) => ({ path: m[2], first: m[3] }));

        const suspects = [
            "/:userId/test-credit", "/:userId/test-debit",
            "/:userId/test-lock", "/test-settle", "/test-refund"
        ];

        check("G11 every leaking route is devOnly-guarded",
            suspects.every((p) => {
                const route = leakyRoutes.find(
                    (r) => r.path === p);
                return route && route.first === "devOnly";
            }),
            JSON.stringify(leakyRoutes.filter(
                (r) => suspects.includes(r.path))));

        // CP532A: 404 everywhere except an explicit development or
        // test environment - production, unset and unexpected alike.
        check("G12 devOnly 404s outside development/test",
            /const DEV_MONEY_ENDPOINTS = devMoneyEndpointsEnabled\(process\.env\.NODE_ENV\)/
                .test(wallet) &&
            /if \(!DEV_MONEY_ENDPOINTS\)[\s\S]{0,160}status\(404\)/
                .test(wallet));
    }
}

// ============================================================
section("H. .env.example documents the new keys");
// ============================================================

{
    const example = await read("../../.env.example");

    for (const key of [
        "PORT=", "ALLOWED_ORIGINS=", "DB_SSL=", "TRUST_PROXY="
    ]) {

        check(`H1 ${key.replace("=", "")} is documented`,
            example.includes(`\n${key}`),
            JSON.stringify(key));

    }

    check("H2 no secret value was written into the example",
        /ACCESS_TOKEN_SECRET=\s*$/m.test(example) &&
        /REFRESH_TOKEN_SECRET=\s*$/m.test(example) &&
        /DB_PASSWORD=\s*$/m.test(example));

    check("H3 the new deployment keys are left empty",
        /^PORT=\s*$/m.test(example) &&
        /^ALLOWED_ORIGINS=\s*$/m.test(example) &&
        /^DB_SSL=\s*$/m.test(example) &&
        /^TRUST_PROXY=\s*$/m.test(example));

    check("H4 the wildcard prohibition is documented",
        /"\*" is not a valid value/.test(example));

    // 6L documented DB_SSL and TRUST_PROXY as reserved names
    // that were read by nothing, and asserted that the file said
    // so - listing a key must not imply it works.
    //
    // Phase 6M made both live. The assertion is inverted rather
    // than deleted: the file must no longer claim they are inert,
    // and must describe what they actually do. SecurityHardening
    // Test proves the behaviour; this proves the documentation
    // kept up with it.
    check("H5 DB_SSL and TRUST_PROXY are no longer marked inert",
        !/read by NOTHING yet/i.test(example),
        "6M made them live");

    // Two sections, each announcing itself as live. Counted
    // rather than matched by proximity: the TRUST_PROXY section
    // opens with the prose name ("Express trust-proxy setting")
    // and only reaches the literal key at the end, so an
    // order-based regex measures the layout rather than the
    // documentation.
    check("H5a both settings are announced as live",
        (example.match(/Live since Phase 6M/g) || []).length === 2,
        String((example.match(/Live since Phase 6M/g) || []).length));

    check("H5a2 one of them is the database TLS section",
        /TLS for the PostgreSQL connection\. Live since Phase 6M/
            .test(example));

    check("H5a3 the other is the trust-proxy section",
        /Express trust-proxy setting\. Live since Phase 6M/
            .test(example));

    check("H5b DB_SSL documents its three states",
        /no TLS/.test(example) &&
        /verification/i.test(example) &&
        /no-verify/.test(example));

    check("H5c TRUST_PROXY documents why it is off by default",
        /choose its own identity/.test(example));
}

// ============================================================
section("I. robots.txt is production-safe (2026-12-18 Step 166)");
// ============================================================

{
    // Before Step 166 there was no public/robots.txt, so the SPA
    // fallback served index.html for /robots.txt. Vite copies
    // public/ into dist/, which nginx serves. The same build will
    // serve the production domain later, so the file must allow
    // the site generally and disallow only /admin/ and /api/ - a
    // blanket disallow baked in for staging would ship to
    // production and deindex it. Staging-wide noindex, if wanted,
    // needs a host-aware/nginx change, not this file.
    let robots = null;

    try {
        robots = await read("../../public/robots.txt");
    } catch {
        robots = null;
    }

    check("I1 public/robots.txt exists",
        typeof robots === "string" && robots.length > 0);

    const body = robots ?? "";

    check("I2 it addresses every crawler",
        /^User-agent:\s*\*\s*$/m.test(body));

    check("I3 it disallows the admin panel",
        /^Disallow:\s*\/admin\/\s*$/m.test(body));

    check("I4 it disallows the API",
        /^Disallow:\s*\/api\/\s*$/m.test(body));

    check("I5 it has NO blanket disallow of the whole site",
        !/^\s*Disallow:\s*\/\s*$/m.test(body),
        "disallow-all here would deindex production");
}

// ============================================================
section("J. terms.html is a staging-accurate terms page (2026-12-18 Step 167)");
// ============================================================

{
    // Before Step 167 there was no public/terms.html, so the SPA
    // fallback served index.html for /terms.html. The page mirrors
    // public/privacy.html (same inline style, no external
    // resources, so it is CSP-safe) and must state ONLY the
    // current staging/demo reality: deposits and payouts OFF, no
    // real-money play, demo balances with no cash value. It must
    // not invent governing law, fees, prize/payout promises, a
    // refund policy, or paid-play terms.
    let terms = null;

    try {
        terms = await read("../../public/terms.html");
    } catch {
        terms = null;
    }

    check("J1 public/terms.html exists",
        typeof terms === "string" && terms.length > 0);

    const body = terms ?? "";

    check("J2 it is titled Terms of Use for the staging app",
        /<title>Terms of Use — 8Ball Pool Staging<\/title>/.test(body));

    check("J3 staging host + in-app support, no mailbox (445C)",
        body.includes("https://staging.8ballx.site") &&
        body.includes("Message support in the app") &&
        !body.includes("mailto:"));

    check("J4 it states deposits and payouts are OFF",
        /Deposits are OFF and payouts are OFF/.test(body));

    check("J5 it states no real-money play is offered",
        /No real-money play is offered/.test(body));

    check("J6 it states demo balances have no cash value and cannot be withdrawn",
        /has no cash value/.test(body) &&
        /cannot be withdrawn/.test(body));

    check("J7 it links the privacy policy",
        /href="\/privacy\.html"/.test(body));

    // No external resources or scripts: every href/src must be
    // the staging host, the contact mailto, or the privacy page.
    const refs = [...body.matchAll(/(?:href|src)="([^"]+)"/g)]
        .map((m) => m[1]);
    const allowed = (ref) =>
        ref === "https://staging.8ballx.site" ||
        ref === "/" ||
        ref === "/privacy.html";

    check("J8 no external src/href beyond staging + privacy",
        refs.length > 0 && refs.every(allowed) &&
        !/<script/i.test(body),
        refs.filter((r) => !allowed(r)).join(", "));

    // The deploy guard that already requires dist/privacy.html
    // must require dist/terms.html too, so a build that drops
    // the terms page fails the deploy instead of shipping the
    // SPA fallback at /terms.html.
    let deploy = "";

    try {
        deploy = await read("../../deploy/deploy.sh");
    } catch {
        deploy = "";
    }

    check("J9 deploy.sh guards dist/terms.html like dist/privacy.html",
        /^test -f dist\/privacy\.html$/m.test(deploy) &&
        /^test -f dist\/terms\.html$/m.test(deploy));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
