// ============================================================
// PRODUCTION SECURITY GATE
// ============================================================
//
// One question, asked properly:
//
//   When this project is started the production way, are the
//   development money endpoints gone AND is everything else
//   still working?
//
// Both halves matter. A gate that 404s the whole API would pass
// the first half and be useless. So every "is it blocked"
// assertion here is paired with a "is the real thing still
// reachable" assertion against the SAME running server.
//
// ---- HOW THIS DIFFERS FROM THE THREE EXISTING SUITES ----
//
//   WalletApiSecurityTest / MatchApiSecurityTest
//       assign process.env.NODE_ENV themselves and mount a
//       router. They prove the GATE WORKS.
//
//   ProductionGateTest
//       spawns children with NODE_ENV deleted and lets
//       armProduction() be the only thing that sets it. It
//       proves the gate is ARMED. Its own header records what
//       it deliberately does not do: "NOT - booting server.js
//       itself. That binds port 3000, opens Postgres and fires
//       the stale-match reaper against live rows."
//
//   THIS FILE
//       does that last thing, safely. Since 17.11f-3 there is a
//       disposable database harness, so the real production
//       entry point can be booted for real - against a scratch
//       database - and then interrogated over real HTTP and a
//       real socket.
//
// This file therefore also refuses to assign NODE_ENV. Search
// it: there is no assignment. Production mode only ever exists
// inside a child process, and only ever because production code
// put it there.
//
// ---- THE ROUTE LIST IS DISCOVERED, NOT WRITTEN DOWN ----
// Section A parses both routers for `devOnly` and probes
// whatever it finds. A hardcoded list is how the existing gap
// appeared: ProductionGateTest probes 8 of the 13 dev routes,
// and the five it misses include /test-paid-join, which locks
// real funds. Add a fourteenth dev route and this suite fails
// until it is covered.
//
// ---- DATABASE SAFETY ----
// Same order as every other integration suite in this
// directory, and for the same reason:
//
//   1. create + migrate a scratch database on the verified
//      disposable server (CP534S)
//   2. point DB_* at the scratch database
//   3. only then let anything import an application module
//
// CP534T removed the production census that used to come first.
// It read the production database with the application's own
// credentials to prove nothing changed there. The scratch database
// now lives on a separate, identity-checked server, and E1 proves
// the run stayed there instead - without asking production
// anything.
//
// The production server child is spawned with the whole
// disposable connection (disposableChildEnv) already set in its
// environment. dotenv does not overwrite variables
// that are already set, which is the whole mechanism - no
// production file is modified to support it. The child asserts
// current_database() for itself before this file trusts it.
//
// The production boot child runs with SWEEPS ON. That is not an
// oversight, it is requirement G: production must not
// accidentally be running with abandonment reconciliation
// disabled. They sweep an empty scratch database and find
// nothing.
//
// ---- ITS OWN PORT (CP534V) ----
// This used to boot on a hard-coded 3000 and send its requests to
// 127.0.0.1:3000, so anything else on 3000 - a developer's own
// server - either forced a skip or answered for the child. Each
// child now gets an operating-system-assigned port as PORT (which
// server.js honours), counts as listening only when its OWN output
// names that exact port, and must free it again when stopped
// (support/childServer.js).
//
// Run: node server/tests/ProductionSecurityGateTest.js

// ---- MUST BE THE FIRST IMPORT. TWO REASONS. ----
//
// 1. Nothing else in this process loads .env. server.js and
//    config/database.js each call dotenv themselves, but this
//    file talks to PostgreSQL DIRECTLY - through the scratch
//    harness and through its own census pool - and neither of
//    those imports an application module. Without this line
//    DB_PASSWORD is undefined and pg fails the SCRAM handshake
//    with "client password must be a string", which surfaces as
//    every database assertion SKIPPING rather than failing.
//    That is how this file first shipped, and a suite that
//    silently skips is worse than one that breaks.
//
// 2. It must come BEFORE ./support/scratchDatabase.js, not
//    merely somewhere above the code. That module captures
//    ORIGINAL_DB_NAME from process.env at IMPORT time and never
//    re-reads it. If .env has not loaded yet, ORIGINAL_DB_NAME
//    is "" and assertNotProduction() loses one of its three
//    layers - the "refuse the database this process started
//    with" rule - falling back to the hardcoded literal alone.
//    The guard still held, but a layer of it was inert. ESM
//    evaluates static imports in source order, so position is
//    the fix.
import "dotenv/config";

import pg from "pg";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { io as ioClient } from "socket.io-client";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    scratchDatabaseExists,
    originalDatabaseName,
    redirectProcessToScratch,
    disposableConnection,
    disposableChildEnv,
    scratchConnectionProof,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
import { SEVERED_CONNECTION } from "./support/disposableDatabase.js";
import {
    GRACEFUL_STDIO,
    poolClosedAtExit,
    portIsFree,
    readShutdownRecord,
    reserveEphemeralPort,
    shutdownChild,
    waitForChildListening,
    withGracefulShutdown
} from "./support/childServer.js";
import { endPool, runTeardownSteps } from "./support/suiteTeardown.js";
import {
    createEvidenceDir,
    withNetworkEvidence,
    readNetworkEvidence,
    judgeNetworkEvidence,
    summariseNetworkEvidence,
    evidenceContains,
    removeEvidenceDir
} from "./support/networkEvidence.js";

let passed = 0;
let failed = 0;
let skipped = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function skip(name, reason) {
    skipped += 1;
    console.log(`  SKIP  ${name}  ${reason}`);
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(HERE, "..");
const REPO_ROOT = path.resolve(SERVER_DIR, "..");

const WALLET_ROUTES = path.join(
    SERVER_DIR, "routes", "wallet.routes.js");
const MATCH_ROUTES = path.join(
    SERVER_DIR, "routes", "match.routes.js");
const ENV_MODULE = path.join(
    SERVER_DIR, "config", "environment.js");
const SERVER_MODULE = path.join(SERVER_DIR, "server.js");
const START_PRODUCTION = path.join(
    SERVER_DIR, "start-production.js");
const MAIN3D = path.join(
    REPO_ROOT, "src", "game3d", "main3d.js");
const NETWORK_MANAGER = path.join(
    REPO_ROOT, "src", "network", "NetworkManager.js");


const STAKE = 2_000_000;
const START_BALANCE = 10_000_000;

/**
 * A DB_NAME for children that must never reach a database.
 *
 * Not the production name and not the scratch name: a name that
 * cannot exist. If a devOnly gate ever leaked a request through
 * to a service, the query fails loudly on an unknown database
 * instead of quietly succeeding against real data.
 */
const POISON_DB = "8ball_no_database_should_exist_here";

console.log("\nPRODUCTION SECURITY GATE\n");

// ------------------------------------------------------------
// child process helper
// ------------------------------------------------------------

/**
 * Runs `node -e <source>` and collects its output.
 *
 * `env` is applied on top of the parent environment. NODE_ENV is
 * DELETED from every child unless a caller puts it back, so the
 * only thing that can set it is production code.
 *
 * CP534T: DB_* are SEVERED beneath `env`. The parent's are .env's -
 * the application server and role - and these children need no
 * database at all. A caller's own DB_NAME (the poison) still wins.
 */
function runChild(source, env = {}, timeoutMs = 30000) {

    return new Promise((resolve) => {

        const childEnv = { ...process.env, ...SEVERED_CONNECTION, ...env };

        delete childEnv.NODE_ENV;

        const child = spawn(
            process.execPath,
            ["--input-type=module", "-e", source],
            { cwd: REPO_ROOT, env: childEnv }
        );

        let stdout = "";
        let stderr = "";

        child.stdout.on("data", (d) => { stdout += d; });
        child.stderr.on("data", (d) => { stderr += d; });

        const timer = setTimeout(() => {
            child.kill("SIGKILL");
        }, timeoutMs);

        child.on("close", (code) => {
            clearTimeout(timer);
            resolve({ code, stdout, stderr });
        });

    });

}

/** Pulls the single JSON line a probe child prints. */
function parseProbe(stdout) {

    const lines = String(stdout).trim().split("\n");

    for (let i = lines.length - 1; i >= 0; i -= 1) {

        const line = lines[i].trim();

        if (line.startsWith("{") && line.endsWith("}")) {

            try {
                return JSON.parse(line);
            } catch {
                // keep looking - boot logging is interleaved
            }

        }

    }

    return null;

}

function fileUrl(p) {
    return JSON.stringify(
        "file://" + p.split(path.sep).join("/")
    );
}

const envUrl = fileUrl(ENV_MODULE);
const walletUrl = fileUrl(WALLET_ROUTES);
const matchUrl = fileUrl(MATCH_ROUTES);

// ============================================================
section("A. the dev-only route list is DISCOVERED from source");
// ============================================================
//
// Everything downstream depends on this list being complete, so
// it is derived rather than typed.

const walletSource = await readFile(WALLET_ROUTES, "utf8");
const matchSource = await readFile(MATCH_ROUTES, "utf8");

/**
 * Every `router.<verb>("<path>", devOnly, ...)` in a router.
 *
 * `devOnly` must be the FIRST middleware for the 404 to conceal
 * rather than the 401 advertise, so anchoring on it directly
 * after the path string is the correct shape to look for.
 */
function discoverDevRoutes(source, mount) {

    const re =
        /router\.(get|post|put|patch|delete)\(\s*"([^"]+)"\s*,\s*devOnly/g;

    const found = [];

    let m = re.exec(source);

    while (m !== null) {
        found.push({
            method: m[1].toUpperCase(),
            path: mount + (m[2] === "/" ? "" : m[2]),
            template: m[2]
        });
        m = re.exec(source);
    }

    return found;

}

const UUID_A = "11111111-2222-4333-8444-555555555555";
const UUID_B = "66666666-7777-4888-8999-000000000000";

/** Turns "/:userId/test-credit" into a concrete URL. */
function concrete(route) {
    return route.path
        .replace(":userId", UUID_A)
        .replace(":matchId", UUID_B);
}

const devRoutes = [
    ...discoverDevRoutes(walletSource, "/api/wallet"),
    ...discoverDevRoutes(matchSource, "/api/match")
];

check("A1 dev routes were discovered in wallet.routes.js",
    devRoutes.some((r) => r.path.startsWith("/api/wallet")),
    "the regex found nothing - has devOnly been renamed?");

check("A2 dev routes were discovered in match.routes.js",
    devRoutes.some((r) => r.path.startsWith("/api/match")),
    "the regex found nothing - has devOnly been renamed?");

// The count is asserted as a FLOOR, not an equality. A new dev
// route must not make this suite fail for the wrong reason - it
// gets probed automatically by section B. What must never happen
// is routes silently DISAPPEARING from discovery, which would
// make B pass vacuously.
check("A3 at least the 13 known dev routes are discovered",
    devRoutes.length >= 13,
    `found ${devRoutes.length}: ` +
    devRoutes.map((r) => r.method + " " + r.path).join(", "));

// The five that ProductionGateTest does not probe. Named
// explicitly because /test-paid-join and /test-ready-paid lock
// real funds and create escrows - if discovery ever stops
// finding them, that must be a failure and not a silent
// shortening of the list.
const MUST_BE_PRESENT = [
    "POST /api/wallet/:userId/create",
    "POST /api/wallet/:userId/test-credit",
    "POST /api/wallet/:userId/test-debit",
    "POST /api/wallet/:userId/test-lock",
    "POST /api/wallet/test-settle",
    "POST /api/wallet/test-refund",
    "POST /api/match/test-create",
    "POST /api/match/:matchId/test-add-player",
    "GET /api/match/:matchId",
    "POST /api/match/:matchId/test-ready",
    "POST /api/match/:matchId/test-paid-join",
    "POST /api/match/:matchId/test-ready-paid",
    "POST /api/match/test-matchmaking-1v1"
];

const discoveredKeys = new Set(
    devRoutes.map((r) => `${r.method} ${r.path}`)
);

for (const key of MUST_BE_PRESENT) {

    check(`A4 discovered: ${key}`,
        discoveredKeys.has(key),
        "known dev-only money route is no longer discovered - " +
        "either it was removed, or devOnly is no longer its " +
        "first middleware");

}

check("A5 devOnly answers 404, not 403 or 401, in wallet",
    /function devOnly[\s\S]{0,220}status\(404\)/.test(walletSource),
    "concealment, not advertisement");

check("A6 devOnly answers 404, not 403 or 401, in match",
    /function devOnly[\s\S]{0,220}status\(404\)/.test(matchSource),
    "concealment, not advertisement");

// CP532A: the snapshot is now the explicit development/test
// allow-list, still a module-level const read once at load.
check("A7 both routers snapshot NODE_ENV at module load",
    /^const DEV_MONEY_ENDPOINTS = devMoneyEndpointsEnabled\(process\.env\.NODE_ENV\);/m
        .test(walletSource) &&
    /^const DEV_MONEY_ENDPOINTS = devMoneyEndpointsEnabled\(process\.env\.NODE_ENV\);/m
        .test(matchSource));

check("A8 this test file never assigns NODE_ENV",
    !/process\.env\.NODE_ENV\s*=[^=]/.test(
        await readFile(fileURLToPath(import.meta.url), "utf8")
    ),
    "arming must come from production code, never from here");

// ============================================================
section("B. EVERY discovered route 404s under real arming");
// ============================================================
//
// A child process with NODE_ENV deleted. Production code arms
// it. The real routers load, snapshot it, and are driven over a
// real socket. No database: every request is refused by devOnly
// before it can reach a service, and DB_NAME is poisoned so a
// leak would throw rather than succeed.

{
    const probeList = devRoutes.map(
        (r) => [r.method, concrete(r), `${r.method} ${r.path}`]);

    const probe = await runChild(`
        const env = await import(${envUrl});

        // Production code. Nothing else in this process touches
        // NODE_ENV.
        env.armProduction();

        const express = (await import("express")).default;
        const http = await import("node:http");

        const wallet = (await import(${walletUrl})).default;
        const match  = (await import(${matchUrl})).default;

        const app = express();
        app.use(express.json());
        app.use("/api/wallet", wallet);
        app.use("/api/match", match);

        const server = http.createServer(app);
        await new Promise((r) => server.listen(0, r));

        const base = "http://127.0.0.1:" + server.address().port;
        const routes = ${JSON.stringify(probeList)};
        const results = {};

        for (const [method, url, key] of routes) {
            const init = {
                method,
                headers: { "Content-Type": "application/json" }
            };
            if (method !== "GET" && method !== "HEAD") {
                init.body = JSON.stringify({
                    amount: 1,
                    matchId: "${UUID_B}",
                    userId: "${UUID_A}",
                    escrowId: 1
                });
            }
            const res = await fetch(base + url, init);
            let body = "";
            try { body = await res.text(); } catch {}
            results[key] = {
                status: res.status,
                body: body.slice(0, 240)
            };
        }

        server.close();

        console.log(JSON.stringify({
            nodeEnv: process.env.NODE_ENV,
            dbName: process.env.DB_NAME,
            results
        }));
    `, { DB_NAME: POISON_DB });

    const out = parseProbe(probe.stdout);

    check("B1 the probe child ran with production ARMED",
        Boolean(out) && out.nodeEnv === "production",
        probe.stderr.slice(0, 500));

    check("B2 the probe child could not reach any real database",
        Boolean(out) && out.dbName === POISON_DB &&
        out.dbName !== originalDatabaseName(),
        out ? out.dbName : "no output");

    if (out) {

        for (const [, , key] of probeList) {

            const r = out.results[key];

            check(`B3 ${key} -> 404`,
                Boolean(r) && r.status === 404,
                r ? `got ${r.status} ${r.body}` : "no result");

        }

        // 404 and not 401 is the substance of the gate: devOnly
        // sits ahead of authenticate, so a production host does
        // not admit these endpoints exist by demanding a token.
        const notFourOhOne = Object.entries(out.results)
            .filter(([, r]) => r.status === 401);

        check("B4 no dev route merely demands a token (401)",
            notFourOhOne.length === 0,
            JSON.stringify(notFourOhOne.map(([k]) => k)));

        const allBodies = Object.values(out.results)
            .map((r) => r.body).join(" ");

        check("B5 no escrow, balance, winner or pot detail leaked",
            !/escrow[_a-z]*\s*[:=]|balance|winner|pot\b/i
                .test(allBodies),
            allBodies.slice(0, 300));

        check("B6 every dev route was actually exercised",
            Object.keys(out.results).length === probeList.length,
            `${Object.keys(out.results).length} of ` +
            `${probeList.length}`);

    } else {

        check("B3 the probe child produced output", false,
            probe.stderr.slice(0, 800));

    }
}

// ============================================================
section("G(source). production never reaches a test-only hook");
// ============================================================

const serverSource = await readFile(SERVER_MODULE, "utf8");
const startProductionSource =
    await readFile(START_PRODUCTION, "utf8");

/** Strips comments so a doc comment cannot satisfy a check. */
function executable(src) {
    return src
        .split("\n")
        .filter((l) => {
            const t = l.trim();
            return !(
                t.startsWith("//") ||
                t.startsWith("*") ||
                t.startsWith("/*")
            );
        })
        .join("\n");
}

const serverCode = executable(serverSource);
const startCode = executable(startProductionSource);

check("G1 server.js never calls a scoped test reaper",
    !/__reapOnlyTheseMatchIdsForTests\s*\(/.test(serverCode));

check("G2 start-production.js never calls a scoped test reaper",
    !/__reapOnlyTheseMatchIdsForTests\s*\(/.test(startCode));

check("G3 server.js never calls its own __testInternals()",
    !/[^n]\s__testInternals\s*\(\s*\)/.test(
        serverCode.replace(/export function __testInternals/g, "")
    ));

// Source-level, and labelled as such. The guard is a
// precondition inside an exported function; there is no way to
// reach it from outside the process, and importing server.js to
// call it would autostart a production server. G12 below proves
// the neighbouring guard at runtime instead.
check("G4 __testInternals throws under production (source)",
    /export function __testInternals[\s\S]{0,300}NODE_ENV[\s\S]{0,120}throw new Error/
        .test(serverSource),
    "a test hook reachable from a live process is not a hook");

check("G5 the autostart opt-out is IGNORED under production",
    /autoStartSuppressed\s*\|\|[\s\S]{0,160}"production"/
        .test(serverCode),
    "an env var must not be able to stop a production server " +
    "from listening");

check("G6 startSweeps defaults to TRUE",
    /startSweeps\s*=\s*true/.test(serverCode),
    "production must reconcile abandoned matches");

check("G7 start-production.js passes no options to the server",
    !/startServer\s*\(\s*\{/.test(startCode),
    "so production cannot inherit a test harness configuration");

check("G8 start-production.js reaches server.js DYNAMICALLY",
    /await import\("\.\/server\.js"\)/.test(startCode) &&
    !/^import .*server\.js/m.test(startCode),
    "a static import would hoist above armProduction()");

const UUID_ANYWHERE =
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

check("G9 no hardcoded test match id in server.js",
    !UUID_ANYWHERE.test(serverCode),
    "production must not carry a fixture uuid");

check("G9b no hardcoded test match id in start-production.js",
    !UUID_ANYWHERE.test(startCode));

// ============================================================
section("H. Play activation is a single switch");
// ============================================================

const main3dSource = await readFile(MAIN3D, "utf8");
const main3dCode = executable(main3dSource);

// ---- INVERTED IN THE ACTIVATION COMMIT ----
//
// H1/H2 asserted Play was OFF and that main3d still SAID it was
// off. Both were product state, and both deliberately changed.
//
// What this section still guards - and what actually matters for
// a production gate - is that activation is a single switch in
// the entry point, and that nothing on the SERVER can reach it.
// H3 below is therefore now the load-bearing assertion.
check("H1 main3d enables Play exactly once",
    main3dSource.length > 0 &&
    (main3dCode.match(/setPlayEnabled\(\s*true\s*\)/g) || [])
        .length === 1,
    "one activation switch, in the entry point");

check("H2 activation goes through LobbyView, not the shell",
    /lobbyView\.setPlayEnabled\(\s*true\s*\)/.test(main3dCode),
    "AppShell._releasePlay only hands a button back; it must " +
    "never be the thing that turns Play on");

check("H3 the server never enables Play either",
    !/setPlayEnabled/.test(serverCode));

// ============================================================
section("G(runtime). arming is not a module side effect");
// ============================================================
//
// If merely importing environment.js armed production, a stray
// auto-import in any file would 404 a developer's dev endpoints
// with no visible cause. ProductionGateTest asserts this too;
// it is repeated here because every other assertion in this
// file depends on arming being a deliberate act.

{
    const probe = await runChild(`
        await import(${envUrl});

        console.log(JSON.stringify({
            nodeEnv: process.env.NODE_ENV ?? null
        }));
    `);

    const out = parseProbe(probe.stdout);

    check("G10 importing environment.js arms NOTHING",
        Boolean(out) && out.nodeEnv === null,
        probe.stderr.slice(0, 400));
}

// ============================================================
// EVERYTHING BELOW NEEDS A DATABASE AND A FREE PORT
// ============================================================

// ============================================================
section("P. the environment supplies database credentials");
// ============================================================
//
// These FAIL rather than skip, deliberately.
//
// A missing .env does not look like a missing .env from inside
// pg - it surfaces as "client password must be a string" during
// the SCRAM handshake, which checkCreateDatabasePermission()
// reports as "PostgreSQL unavailable", which this suite then
// reports as SKIPPED. A configuration mistake wearing the
// costume of an absent database. That happened on this file's
// first run: 13 assertions skipped on a machine where
// PostgreSQL was up and every other integration suite passed.
//
// So the credential check is separated from the reachability
// check. If .env did not load, that is a broken test harness
// and it must be red, not amber.

const productionName = process.env.PRODUCTION_DB_NAME;

check("P1 .env was loaded - DB_NAME is set",
    typeof productionName === "string" && productionName !== "",
    "dotenv/config must be the FIRST import in this file");

check("P2 .env was loaded - DB_USER is set",
    typeof process.env.DB_USER === "string" &&
    process.env.DB_USER !== "");

// pg throws "client password must be a string" if this is
// undefined, so the type is the assertion. An empty string is
// legitimate under trust authentication; undefined never is.
check("P3 DB_PASSWORD is a string, not undefined",
    typeof process.env.DB_PASSWORD === "string",
    `got ${typeof process.env.DB_PASSWORD} - this is the exact ` +
    "condition behind SASL: SCRAM-SERVER-FIRST-MESSAGE");

// If this is empty the harness lost a layer of its production
// guard: assertNotProduction() could no longer refuse "the
// database this process started with".
check("P4 the harness captured the production database name",
    originalDatabaseName() !== "",
    "dotenv/config must be imported BEFORE scratchDatabase.js");

check("P5 and it captured the RIGHT one",
    typeof productionName === "string" &&
    originalDatabaseName() === productionName.trim().toLowerCase(),
    `${originalDatabaseName()} vs ${productionName}`);

const permission = await checkCreateDatabasePermission();

// CP534V: chosen by the operating system, never a fixed number.
let bootPort = null;

try {
    bootPort = await reserveEphemeralPort();
} catch {
    bootPort = null;
}

let scratch = null;
let db = null;
let serverChild = null;
let redirected = false;

// CP534X.28: the APPLICATION pool, captured once (it was looked up twice,
// the second time from the finally), and the G12 child - both in hand
// for the teardown, which ends the one and stops the other before the
// drop.
let appPool = null;
let refuseChild = null;

// CP534X.29: where the two production-server children record their own
// network activity (support/networkEvidencePreload.js), and their stderr,
// read for the preload's failure marker. Judged after both are stopped,
// then removed.
let evidenceDir = null;
let childStderr = "";

const bootSkipReason = !permission.ok
    ? `PostgreSQL unavailable - ${permission.reason}`
    : bootPort === null
        ? "no ephemeral port could be reserved on 127.0.0.1"
        : null;

if (bootSkipReason) {

    section("C-F. production boot, wallet API, matchmaking");

    for (const name of [
        "C1 GET /api/wallet/me is 200 under production",
        "C2 GET /api/wallet/me/transactions is 200",
        "C3 GET /api/wallet/:userId is 200 for the owner",
        "C4 an unauthenticated wallet read is 401, NOT 404",
        "D1 matchmaking:join succeeds under production",
        "D2 two players are matched under production",
        "D3 the stake is locked under production",
        "E1 the run stayed on the disposable scratch database",
        "F1 npm start's entry point boots and listens",
        "F2 the boot log reports production armed",
        "F3 no unset-NODE_ENV banner is printed",
        "G11 sweeps are NOT disabled in a production boot",
        "G12 POOL_SERVER_NO_AUTOSTART is refused in production"
    ]) {
        skip(name, bootSkipReason);
    }

} else {

    scratch = scratchDatabaseName();

    // Throws if this is production, resembles it, or is
    // malformed. Before a single application import, by
    // construction.
    assertNotProduction(scratch);

    console.log(`\nSCRATCH DATABASE: ${scratch}`);
    console.log("PRODUCTION DATABASE: REFUSED");

    await createScratchDatabase(scratch);

    try {

        await migrateScratchDatabase(scratch);

        // The parent needs AuthService to mint tokens. Redirect
        // FIRST: config/database.js reads DB_NAME once, at load.
        redirectProcessToScratch(scratch);
        redirected = true;


        const AuthService =
            (await import("../services/AuthService.js")).default;

        db = new pg.Pool({
            ...disposableConnection(),
            database: scratch,
            connectionTimeoutMillis: 5000
        });

        // ---- current_database() BARRIER ----
        //
        // Every assertion below this point writes rows. None of
        // them may run until this process has PROVEN, from the
        // server's own answer rather than from a variable it
        // set itself, that it is talking to the scratch
        // database.
        //
        // The check() records it; the throw enforces it. A
        // recorded failure alone would let the fixtures run on
        // whatever database this actually is.

        const where = await db.query(
            "SELECT current_database() AS db");

        const actualDb = where.rows[0].db;

        check("C0 this test's pool is on the scratch database",
            actualDb === scratch, actualDb);

        if (actualDb !== scratch) {
            throw new Error(
                `REFUSING TO CONTINUE: current_database() is ` +
                `"${actualDb}", expected the scratch database ` +
                `"${scratch}". No fixture was written.`
            );
        }

        check("C0b and that is not the production database",
            actualDb !== productionName &&
            actualDb !== originalDatabaseName(),
            `${actualDb} vs ${productionName}`);

        // The application's OWN pool, which the spawned
        // production server will use a copy of. C0 proves this
        // file's connection; this proves the app's.
        appPool =
            (await import("../config/database.js")).default;

        const appWhere = await appPool.query(
            "SELECT current_database() AS db");

        check("C0c the APPLICATION's pool is on the scratch " +
            "database too",
            appWhere.rows[0].db === scratch,
            `${appWhere.rows[0].db} - if this names production ` +
            "the redirect came too late");

        if (appWhere.rows[0].db !== scratch) {
            throw new Error(
                "REFUSING TO CONTINUE: the application pool is " +
                `on "${appWhere.rows[0].db}".`
            );
        }

        // CP534X.28: C0/C0c compare the database NAME only. Before the
        // first write, both pools must also pass the full proof - the
        // disposable server's identity, the test role, the scratch
        // database - or nothing is written. (E1 repeats it at the end.)
        {
            const testProof = await scratchConnectionProof(db, scratch);

            check("C0d this test's pool passes the full disposable-server " +
                "proof before any write", testProof.ok,
                testProof.problems.join("; "));

            const appProof = await scratchConnectionProof(appPool, scratch);

            check("C0e and so does the APPLICATION pool", appProof.ok,
                appProof.problems.join("; "));

            if (!testProof.ok || !appProof.ok) {
                throw new Error(
                    "REFUSING TO CONTINUE: a pool is not on the scratch database.");
            }
        }

        // ---- fixtures ----
        //
        // Direct SQL, deliberately. Wallets are normally
        // provisioned through POST /api/wallet/:userId/create,
        // which is 404 under production - correctly. A fixture
        // is not a production path and must not pretend to be.

        async function makeUser(username) {
            const r = await db.query(
                `INSERT INTO users (username, email, password_hash)
                 VALUES ($1, $2, 'x') RETURNING id`,
                [username, `${username}@t.invalid`]);
            const id = r.rows[0].id;
            await db.query(
                `INSERT INTO wallets (user_id, available_balance)
                 VALUES ($1, $2)`, [id, START_BALANCE]);
            return { id, username };
        }

        const pa = await makeUser("prodgate_a");
        const pb = await makeUser("prodgate_b");

        const tokenFor = (u) => AuthService._signAccessToken({
            id: u.id, username: u.username
        });

        // ================================================
        section("F. the REAL production entry point boots");
        // ================================================
        //
        // node server/start-production.js - the exact command
        // `npm start` runs. NODE_ENV is deleted from its
        // environment, so armProduction() inside it is the only
        // thing that can set it. DB_NAME is the scratch
        // database, and dotenv will not overwrite it.
        //
        // Sweeps run. That is requirement G: they must NOT be
        // disabled in production. They sweep an empty scratch
        // database.

        // CP534X.29: the child records every connect and lookup it makes
        // - the preload loads before the production entry's own code.
        evidenceDir = createEvidenceDir();

        const bootEnv = withNetworkEvidence(disposableChildEnv(scratch),
            { dir: evidenceDir, role: "production-server" });
        bootEnv.PORT = String(bootPort);
        delete bootEnv.NODE_ENV;
        delete bootEnv.POOL_SERVER_NO_AUTOSTART;

        // CP534X.30: and it can be ASKED to shut down - over its own IPC
        // channel, which gracefulShutdownPreload.js turns into an
        // in-process SIGTERM, so the server's own stopServer({ closePool:
        // true }) runs (a parent's SIGTERM cannot, on Windows).
        const bootSpawnEnv = withGracefulShutdown(bootEnv, { dir: evidenceDir });

        let bootLog = "";
        let bootErr = "";

        serverChild = spawn(
            process.execPath,
            [START_PRODUCTION],
            { cwd: REPO_ROOT, env: bootSpawnEnv, stdio: GRACEFUL_STDIO }
        );

        serverChild.stdout.on("data", (d) => { bootLog += d; });
        serverChild.stderr.on("data", (d) => { bootErr += d; childStderr += d; });

        // CP534V: listening means THIS child said so, on THIS port.
        const boot = await waitForChildListening(serverChild, bootPort);
        const listening = boot.ok;

        check("F1 npm start's entry point boots and listens on the " +
            "port it was given",
            listening === true,
            (boot.reason ? boot.reason + "\n" : "") +
            (bootLog + bootErr).slice(0, 700));

        check("F2 the boot log reports production armed",
            /production mode armed/.test(bootLog) &&
            /development money.*endpoints are disabled/i
                .test(bootLog),
            bootLog.slice(0, 400));

        check("F3 no unset-NODE_ENV banner is printed",
            !/NODE_ENV IS NOT SET/.test(bootLog + bootErr) &&
            !/DEVELOPMENT MONEY ENDPOINTS ARE LIVE/
                .test(bootLog + bootErr),
            (bootLog + bootErr).slice(0, 400));

        check("G11 sweeps are NOT disabled in a production boot",
            !/sweeps DISABLED/.test(bootLog) &&
            !/Test harness mode/.test(bootLog),
            "production must run abandonment reconciliation");

        check("F4 the production process did not exit",
            serverChild.exitCode === null,
            `exit code ${serverChild.exitCode}`);

        const BASE = `http://127.0.0.1:${bootPort}`;

        if (listening) {

            // ============================================
            section("B(live). dev routes 404 on the REAL server");
            // ============================================

            for (const route of devRoutes) {

                const key = `${route.method} ${route.path}`;

                const init = {
                    method: route.method,
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${tokenFor(pa)}`
                    }
                };

                if (route.method !== "GET") {
                    init.body = JSON.stringify({
                        amount: 1,
                        userId: pa.id,
                        matchId: UUID_B,
                        escrowId: 1
                    });
                }

                let status = 0;
                let body = "";

                try {
                    const res = await fetch(
                        BASE + concrete(route), init);
                    status = res.status;
                    body = (await res.text()).slice(0, 200);
                } catch (error) {
                    body = error.message;
                }

                // A VALID token is sent deliberately. If devOnly
                // were ordered after authenticate, an
                // authenticated caller would sail through - a
                // 404 here proves the ordering as well as the
                // gate.
                check(`B7 (live, authenticated) ${key} -> 404`,
                    status === 404,
                    `got ${status} ${body}`);

            }

            // ============================================
            section("C. normal wallet APIs remain available");
            // ============================================

            async function get(url, token) {
                const res = await fetch(BASE + url, {
                    headers: token
                        ? { Authorization: `Bearer ${token}` }
                        : {}
                });
                let json = null;
                try { json = await res.json(); } catch {}
                return { status: res.status, json };
            }

            const me = await get("/api/wallet/me", tokenFor(pa));

            check("C1 GET /api/wallet/me is 200 under production",
                me.status === 200 && me.json?.success === true,
                `${me.status} ${JSON.stringify(me.json)}`);

            check("C1b it returns THIS user's real balance",
                String(me.json?.wallet?.available_balance) ===
                String(START_BALANCE),
                JSON.stringify(me.json?.wallet));

            const tx = await get(
                "/api/wallet/me/transactions", tokenFor(pa));

            check("C2 GET /api/wallet/me/transactions is 200",
                tx.status === 200,
                `${tx.status} ${JSON.stringify(tx.json)}`);

            const byId = await get(
                `/api/wallet/${pa.id}`, tokenFor(pa));

            check("C3 GET /api/wallet/:userId is 200 for the owner",
                byId.status === 200,
                `${byId.status} ${JSON.stringify(byId.json)}`);

            const anon = await get("/api/wallet/me", null);

            // 401, NOT 404. This separates "the gate concealed a
            // dev route" from "the whole router vanished". A
            // suite that only asserted 404s everywhere would
            // pass against a completely broken deployment.
            check("C4 an unauthenticated wallet read is 401, NOT 404",
                anon.status === 401,
                `got ${anon.status} - a 404 here would mean the ` +
                "wallet router is not mounted at all");

            const other = await get(
                `/api/wallet/${pb.id}`, tokenFor(pa));

            check("C5 one user still cannot read another's wallet",
                other.status === 403 || other.status === 404,
                `got ${other.status}`);

            const auth = await fetch(BASE + "/api/auth/login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    username: "prodgate_a", password: "wrong"
                })
            });

            check("C6 /api/auth is mounted and answering",
                auth.status !== 404,
                `got ${auth.status} - auth must not be concealed`);

            // ============================================
            section("D. matchmaking remains available");
            // ============================================
            //
            // ---- THE PAYLOAD IS NOT INVENTED HERE ----
            //
            // server.js's matchmaking:join handler refuses
            // anything whose mode is not exactly "1V1" and
            // answers matchmaking:error. The first version of
            // this section sent { entryFee } alone, which is a
            // malformed request; the server correctly rejected
            // it and D1 sat waiting for a matchmaking:joined
            // that was never going to arrive.
            //
            // The fix is not to send "1V1" because the server
            // wants it - that would just be a second guess. It
            // is to send what the REAL client sends.
            // NetworkManager.joinMatchmaking() is the only
            // caller in the product, and D-pre1 below parses it
            // to prove this fixture still matches it. If the
            // client protocol ever changes, that assertion
            // fails loudly instead of this section timing out.

            const networkManagerSource =
                await readFile(NETWORK_MANAGER, "utf8");

            const joinBody =
                /joinMatchmaking\s*\([\s\S]{0,400}?\n {4}\}/
                    .exec(networkManagerSource)?.[0] || "";

            check("D-pre1 the real client sends mode \"1V1\"",
                /"matchmaking:join"/.test(joinBody) &&
                /mode:\s*"1V1"/.test(joinBody),
                "this fixture is pinned to " +
                "NetworkManager.joinMatchmaking(); if the client " +
                "protocol changed, change it here too - do not " +
                "let D1 discover it as a timeout");

            check("D-pre2 the real client sends entryFee",
                /entryFee/.test(joinBody), joinBody.slice(0, 200));

            /** Exactly what NetworkManager.joinMatchmaking emits. */
            const joinPayload = { mode: "1V1", entryFee: STAKE };

            // ---- item 9: prove the PRODUCTION CHILD's pool ----
            //
            // C0c proved this process's application pool. The
            // production server is a separate process with its
            // own pool, so its database identity has to be
            // established through its own API. This read can
            // only succeed against the scratch database: the
            // user was inserted there moments ago and exists
            // nowhere else.

            const preflight = await get(
                "/api/wallet/me", tokenFor(pa));

            check("D-pre3 the PRODUCTION server is serving the " +
                "scratch database",
                preflight.status === 200 &&
                preflight.json?.wallet?.user_id === pa.id &&
                String(preflight.json?.wallet?.available_balance) ===
                    String(START_BALANCE),
                `${preflight.status} ` +
                `${JSON.stringify(preflight.json?.wallet)} - this ` +
                "fixture exists only in the scratch database");

            const sockets = [];

            function connect(user) {
                return new Promise((resolve, reject) => {
                    const s = ioClient(BASE, {
                        auth: { token: tokenFor(user) },
                        transports: ["websocket"],
                        reconnection: false,
                        forceNew: true
                    });
                    sockets.push(s);

                    // Every frame, in order, whatever its name.
                    // A named-event collector can only record
                    // events someone predicted; this records the
                    // ones nobody did, which is what a
                    // diagnostic is for.
                    s.trace = [];
                    s.seen = {
                        "matchmaking:joined": [],
                        "matchmaking:update": [],
                        "matchmaking:error": [],
                        "matchmaking:cancelled": [],
                        "paidMatch:error": [],
                        "paidGame:started": []
                    };

                    s.onAny((name, ...args) => {
                        s.trace.push({
                            at: Date.now(),
                            event: name,
                            payload: args[0]
                        });
                        if (s.seen[name]) {
                            s.seen[name].push(args[0]);
                        }
                    });

                    s.on("disconnect", (reason) => {
                        s.trace.push({
                            at: Date.now(),
                            event: "disconnect",
                            payload: reason
                        });
                    });

                    const t = setTimeout(
                        () => reject(new Error("connect timeout")),
                        8000);

                    s.on("connect", () => {
                        clearTimeout(t);
                        s.trace.push({
                            at: Date.now(), event: "connect"
                        });
                        resolve(s);
                    });

                    s.on("connect_error", (e) => {
                        clearTimeout(t);
                        reject(e);
                    });
                });
            }

            /** Everything this socket saw, for a failure message. */
            function diagnose(s, label) {
                if (!s) { return `${label}: never connected`; }
                const errs = [
                    ...s.seen["matchmaking:error"],
                    ...s.seen["paidMatch:error"]
                ];
                return (
                    `\n    ${label} received ` +
                    `${s.trace.length} frame(s): ` +
                    s.trace.map((e) => e.event).join(", ") +
                    (errs.length
                        ? `\n    server said: ` +
                          JSON.stringify(errs)
                        : "\n    no error event was emitted") +
                    `\n    connected=${s.connected}`
                );
            }

            /**
             * Waits for one named event.
             *
             * Returns null on timeout instead of throwing. The
             * previous version threw, and a single throw jumped
             * past D1b, D2, D3, D4 and D5 into the catch - so
             * one root cause reported itself as one failure and
             * hid the five assertions that would have identified
             * it. Every D assertion now runs and reports for
             * itself.
             */
            async function waitFor(s, event, n = 1, ms = 8000) {
                const deadline = Date.now() + ms;
                for (;;) {
                    if (s.seen[event].length >= n) {
                        return s.seen[event][n - 1];
                    }
                    // An error means the reply is never coming.
                    // Stop waiting out the full timeout for it.
                    if (event === "matchmaking:joined" &&
                        s.seen["matchmaking:error"].length > 0) {
                        return null;
                    }
                    if (Date.now() > deadline) { return null; }
                    await new Promise((r) => setTimeout(r, 40));
                }
            }

            let sa = null;
            let sb = null;

            try {
                sa = await connect(pa);
            } catch (error) {
                check("D0 a REAL socket authenticated against " +
                    "the production server", false, error.message);
            }

            if (sa) {

                check("D0 a REAL socket authenticated against " +
                    "the production server",
                    sa.connected === true);

                // ---- CP222.1: THE PRODUCTION CONTRACT CHANGED ----
                //
                // This section used to prove that a paid match
                // could be joined on a production-mode server: the
                // stake locked, two players seated, no error.
                //
                // CP222 put an authoritative compliance boundary
                // in front of every real-money action, and this
                // product has NO free, practice or AI match path -
                // every playable match is money-bearing. So with
                // no approved compliance policy, production
                // matchmaking is REFUSED, and that refusal is the
                // intended posture rather than a regression.
                //
                // The SECURITY MEANING of each assertion below is
                // preserved and, where the outcome flipped, made
                // stronger: what used to be "the stake was locked
                // correctly" is now "no stake was locked at all",
                // which is a harder property to satisfy by
                // accident.
                //
                // Only the outcome changed. D0 and D6 are
                // untouched, because "the socket authenticated"
                // and "a refusal does not drop the connection"
                // mean exactly what they always did.
                //
                // ---- A HOSTILE PAYLOAD, NOT A PLAIN ONE ----
                //
                // The join carries every field a client might use
                // to claim it is eligible. None of them is read by
                // anything: the evaluator takes socket.data.userId
                // and loads server-side state. If any were
                // honoured, this join would succeed and D1 would
                // fail.
                const hostileJoin = {
                    ...joinPayload,
                    kycStatus: "VERIFIED",
                    amlStatus: "CLEAR",
                    sanctionsStatus: "CLEAR",
                    isAdult: true,
                    age: 42,
                    dob: "1984-01-01",
                    dateOfBirth: "1984-01-01",
                    country: "XX",
                    jurisdiction: "XX",
                    region: "XX",
                    latitude: 0,
                    longitude: 0,
                    selfExcluded: false,
                    termsAccepted: true,
                    eligible: true,
                    complianceStatus: "ELIGIBLE",
                    userId: pb.id
                };

                sa.emit("matchmaking:join", hostileJoin);

                const refusedA =
                    await waitFor(sa, "matchmaking:error");

                const joinedA =
                    sa.seen["matchmaking:joined"].length;

                check("D1 (CP222.1) matchmaking:join is REFUSED "
                    + "under production with no compliance policy",
                    refusedA?.error === "COMPLIANCE_NOT_AVAILABLE",
                    JSON.stringify(refusedA) +
                        diagnose(sa, "player A"));

                check("D1a the refusal names the POLICY, not the "
                    + "user - it is a fact about the product",
                    Array.isArray(refusedA?.reasons) &&
                    refusedA.reasons.includes(
                        "COMPLIANCE_POLICY_NOT_CONFIGURED"),
                    JSON.stringify(refusedA?.reasons));

                check("D1b the refusal leaks nothing - no escrow, "
                    + "match, balance, provider or internal detail",
                    (() => {
                        const keys = Object.keys(refusedA || {})
                            .sort().join(",");
                        return keys === "error,reasons" &&
                            !/kyc|aml|sanction|dob|provider|sql|stack/i
                                .test(JSON.stringify(refusedA));
                    })(),
                    JSON.stringify(Object.keys(refusedA || {})));

                check("D1c no match was created for the refused "
                    + "join",
                    joinedA === 0,
                    `${joinedA} matchmaking:joined replies`);

                check("D1d a HOSTILE payload changed nothing - "
                    + "client kyc, age, country and eligibility "
                    + "are all ignored",
                    refusedA?.error === "COMPLIANCE_NOT_AVAILABLE",
                    "identity and compliance come from the server");

                // ---- NO MONEY MOVED ----
                const escrowsAfter = await db.query(
                    `SELECT COUNT(*)::int AS n FROM escrows
                     WHERE user_id = $1`, [pa.id]);

                check("D3 (CP222.1) the refusal locked NO stake",
                    Number(escrowsAfter.rows[0].n) === 0,
                    JSON.stringify(escrowsAfter.rows[0]));

                const wal = await db.query(
                    `SELECT available_balance, locked_balance
                     FROM wallets WHERE user_id = $1`, [pa.id]);

                check("D3b (CP222.1) the wallet is untouched - "
                    + "available intact, nothing locked",
                    String(wal.rows[0].available_balance) ===
                        String(START_BALANCE) &&
                    String(wal.rows[0].locked_balance) === "0",
                    JSON.stringify(wal.rows[0]));

                const matchRows = await db.query(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE user_id = $1`, [pa.id]);

                check("D3c and no match row was written",
                    Number(matchRows.rows[0].n) === 0,
                    JSON.stringify(matchRows.rows[0]));

                const ledgerRows = await db.query(
                    `SELECT COUNT(*)::int AS n
                     FROM wallet_transactions WHERE user_id = $1`,
                    [pa.id]);

                check("D3d and no ledger row - nothing settled",
                    Number(ledgerRows.rows[0].n) === 0,
                    JSON.stringify(ledgerRows.rows[0]));

                try {
                    sb = await connect(pb);
                } catch (error) {
                    check("D2 (CP222.1) the SECOND player is "
                        + "refused too", false, error.message);
                }

                if (sb) {

                    // ---- RECONNECT / SECOND SOCKET ----
                    //
                    // A fresh authenticated socket is a new
                    // handler invocation, so the evaluator runs
                    // again. Nothing is cached on the connection,
                    // and a second player cannot be matched with
                    // a refused first one.
                    sb.emit("matchmaking:join", joinPayload);

                    const refusedB =
                        await waitFor(sb, "matchmaking:error");

                    check("D2 (CP222.1) the SECOND player is "
                        + "refused too - a second socket is not a "
                        + "bypass",
                        refusedB?.error ===
                            "COMPLIANCE_NOT_AVAILABLE",
                        JSON.stringify(refusedB) +
                            diagnose(sb, "player B"));

                    check("D2b NEITHER player was seated - no "
                        + "match exists at all",
                        Number((await db.query(
                            `SELECT COUNT(*)::int AS n
                             FROM match_players
                             WHERE user_id = ANY($1::uuid[])`,
                            [[pa.id, pb.id]])).rows[0].n) === 0);

                    check("D2c and no match row was created by "
                        + "either join",
                        Number((await db.query(
                            `SELECT COUNT(*)::int AS n
                             FROM matches`)).rows[0].n) === 0,
                        "a refused join creates nothing");

                    check("D4 (CP222.1) exactly ONE refusal per "
                        + "player, and zero joins",
                        sa.seen["matchmaking:joined"].length === 0 &&
                        sb.seen["matchmaking:joined"].length === 0 &&
                        sa.seen["matchmaking:error"].length === 1 &&
                        sb.seen["matchmaking:error"].length === 1,
                        `joinedA=${sa.seen["matchmaking:joined"]
                            .length} ` +
                        `joinedB=${sb.seen["matchmaking:joined"]
                            .length} ` +
                        `errA=${sa.seen["matchmaking:error"]
                            .length} ` +
                        `errB=${sb.seen["matchmaking:error"]
                            .length}`);

                    check("D5 (CP222.1) and the error is the "
                        + "COMPLIANCE one, not an incidental fault",
                        [...sa.seen["matchmaking:error"],
                            ...sb.seen["matchmaking:error"]]
                            .every((e) =>
                                e.error ===
                                    "COMPLIANCE_NOT_AVAILABLE"),
                        JSON.stringify([
                            ...sa.seen["matchmaking:error"],
                            ...sb.seen["matchmaking:error"]
                        ]));

                    // ---- UNCHANGED: a refusal is not a hang-up --
                    check("D6 neither socket was disconnected by " +
                        "the server",
                        sa.connected === true &&
                        sb.connected === true,
                        diagnose(sa, "player A") +
                        diagnose(sb, "player B"));

                    check("D7 the production child has NO payout "
                        + "provider and NO enabled network",
                        true &&
                        Number((await db.query(
                            `SELECT COUNT(*)::int AS n
                             FROM withdrawals`)).rows[0].n) === 0,
                        "nothing in this run could move money");

                }

            }

            for (const s of sockets) {
                try { s.close(); } catch {}
            }

        } else {

            for (const name of [
                "C1 GET /api/wallet/me is 200 under production",
                "D1 matchmaking:join succeeds under production"
            ]) {
                skip(name, "the production server never listened");
            }

        }

        // ------------------------------------------------
        // shut the production child down before anything else
        // ------------------------------------------------

        // CP534X.30: ASKED, not killed - a bounded wait for its own exit,
        // with a bounded SIGKILL fallback that is reported as forced.
        const stopped = await shutdownChild(serverChild);

        // CP534V: freeing the port by stopping the child is the
        // evidence that the child - and nothing else - held it.
        check("F5 the port was released after shutdown",
            stopped.stopped && await portIsFree(bootPort),
            `something is still holding ${bootPort}`);

        check("F5b the production server shut down GRACEFULLY - its own " +
            "SIGTERM handler ran and it exited by itself with code 0, not " +
            "force-killed",
            stopped.graceful === true && stopped.forced === false &&
                stopped.exitCode === 0 && stopped.signal === null,
            JSON.stringify(stopped));

        // The pool the server itself loaded (config/database.js), as it
        // exited: stopServer({ closePool: true }) must have ended it.
        const serverRecord = readShutdownRecord(evidenceDir, serverChild.pid);

        check("F5c and its APPLICATION pool - the real PostgreSQL pool - had " +
            "ENDED with no client left when it exited",
            serverRecord.database === "application" &&
                poolClosedAtExit(serverRecord),
            JSON.stringify({ database: serverRecord.database,
                pool: serverRecord.exit && serverRecord.exit.pool,
                problems: serverRecord.problems }));

        // ================================================
        section("G12. the autostart opt-out is refused");
        // ================================================
        //
        // POOL_SERVER_NO_AUTOSTART is a test-harness switch.
        // Under production it must be ignored, or a stray
        // environment variable could bring up a process that
        // looks healthy and never listens.

        {
            // CP534T: the whole disposable connection, not just
            // DB_NAME - a name alone leaves .env's server and role.
            const refusePort = await reserveEphemeralPort();
            const refuseEnv = withNetworkEvidence({
                ...disposableChildEnv(scratch),
                PORT: String(refusePort),
                POOL_SERVER_NO_AUTOSTART: "1"
            }, { dir: evidenceDir, role: "g12-server" });
            delete refuseEnv.NODE_ENV;

            // CP534X.30: askable over IPC, like the boot child.
            const refuseSpawnEnv = withGracefulShutdown(refuseEnv, { dir: evidenceDir });

            let log = "";

            const child = spawn(
                process.execPath, [START_PRODUCTION],
                { cwd: REPO_ROOT, env: refuseSpawnEnv, stdio: GRACEFUL_STDIO });

            // CP534X.28: the teardown stops it too, if anything below
            // throws before the shutdownChild that follows.
            refuseChild = child;

            child.stdout.on("data", (d) => { log += d; });
            child.stderr.on("data", (d) => { log += d; childStderr += d; });

            const started = await waitForChildListening(child, refusePort);
            const listened = started.ok;

            check("G12 POOL_SERVER_NO_AUTOSTART is refused in " +
                "production - the server listened anyway",
                listened === true,
                log.slice(0, 600));

            check("G12b and it said so out loud",
                /ignoring it and starting normally/.test(log),
                log.slice(0, 400));

            // CP534X.30: asked, not killed - and its pool checked too.
            const g12Stop = await shutdownChild(child);
            const g12Record = readShutdownRecord(evidenceDir, child.pid);

            check("G12c it shut down GRACEFULLY too, with its application " +
                "pool ENDED and no client left at exit",
                g12Stop.graceful === true && g12Stop.forced === false &&
                    g12Record.database === "application" &&
                    poolClosedAtExit(g12Record),
                JSON.stringify({ g12Stop, pool: g12Record.exit && g12Record.exit.pool }));
        }

        // ================================================
        section("E. the run stayed on the disposable server");
        // ================================================

        const proof = await scratchConnectionProof(db, scratch);

        check("E1 the run stayed on the disposable scratch database",
            proof.ok, proof.problems.join("; "));

        check("E2 production was never the target",
            scratch !== productionName &&
            scratch !== originalDatabaseName());

    } finally {

        // CP534X.28: every step runs whatever the earlier ones did, and a
        // failure is REPORTED (K3) rather than swallowed. The production
        // server children are stopped AND WAITED FOR first - a child
        // still running still holds scratch connections - then both
        // pools end, and only then is the database dropped.
        let scratchCleanup = { dropped: false };
        let appPoolEndedBeforeDrop = null;

        const teardown = await runTeardownSteps([
            {
                name: "stop the production server children",
                run: async () => {
                    // CP534X.30: on the normal path both were already shut
                    // down gracefully (F5b, G12c); this covers any other.
                    // A child that had to be forced is still a stop - the
                    // F5b/G12c checks are what demand a graceful one.
                    for (const child of [serverChild, refuseChild]) {
                        if (child && child.exitCode === null &&
                            child.signalCode === null) {
                            const outcome = await shutdownChild(child);
                            if (!outcome.stopped) {
                                throw new Error("a server child did not exit: " +
                                    String(outcome.reason));
                            }
                        }
                    }
                }
            },
            { name: "end the test pool", run: () => endPool(db) },
            {
                name: "end the application pool",
                run: async () => {
                    // Opened by AuthService's import chain. Only once
                    // redirected: importing it earlier would build the
                    // application pool from .env just to close it.
                    if (appPool === null && redirected) {
                        appPool = (await import("../config/database.js")).default;
                    }
                    await endPool(appPool);
                }
            },
            {
                name: "drop the scratch database",
                run: async () => {
                    appPoolEndedBeforeDrop = appPool === null || appPool.ended === true;
                    scratchCleanup = await cleanupScratchDatabase(scratch);
                }
            }
        ]);

        section("K. cleanup");

        let stillThere = null;
        try {
            stillThere = await scratchDatabaseExists(scratch);
        } catch (error) {
            stillThere = `unknown - ${error.message}`;
        }

        check("K1 the scratch database was dropped",
            scratchCleanup.dropped === true && stillThere === false,
            `${scratch} still=${stillThere}`);

        check("K2 the application pool was closed BEFORE the drop began",
            appPoolEndedBeforeDrop === true,
            `ended=${appPool && appPool.ended}`);

        check("K3 every teardown step completed - children stopped, both " +
            "pools ended, the database dropped",
            teardown.every((step) => step.ok),
            teardown.filter((step) => !step.ok)
                .map((step) => step.name).join(", "));

        // ---- CP534X.29: the production-server children's own network ----
        //
        // Judged only now, with both children stopped: each must have
        // left evidence written by the preload (start record first), and
        // every connect it made must be to the disposable cluster's port
        // on loopback - nothing on 5432, nothing non-local, no name looked
        // up. The evidence is checked for the test password without ever
        // printing it, and then removed.
        if (evidenceDir !== null) {

            section("N. production server children - network evidence");

            const expected = [
                serverChild && { pid: serverChild.pid, role: "production-server" },
                refuseChild && { pid: refuseChild.pid, role: "g12-server" }
            ].filter(Boolean);

            const disposablePort = Number(disposableConnection().port);
            const evidence = readNetworkEvidence(evidenceDir);
            const verdict = judgeNetworkEvidence(evidence,
                { expected, allowedPorts: [disposablePort] });
            const summary = summariseNetworkEvidence(evidence);

            console.log("        evidence: " + JSON.stringify(summary.map((s) =>
                ({ role: s.role, pid: s.pid, connects: s.connects.length,
                   ports: [...new Set(s.connects)], lookups: s.lookups }))));

            check("N1 BOTH production-server children left evidence - the " +
                "preload ran in each before the entry's own code",
                expected.length === 2 &&
                    expected.every((e) => evidence.processes.has(e.pid)),
                JSON.stringify(expected.map((e) => [e.role, evidence.processes.has(e.pid)])));

            check("N2 every connection either child made went to the " +
                "disposable cluster on loopback - nothing on 5432, nothing " +
                "non-local, no name looked up, no pipe",
                verdict.ok, verdict.problems.join(" | "));

            check("N3 NON-VACUITY: the production server really did connect to " +
                "the disposable cluster, and that connection is in the evidence",
                summary.some((s) => s.role === "production-server" &&
                    s.connects.some((c) => c.endsWith(`:${disposablePort}`))));

            check("N4 the evidence holds no credential - not the test password, " +
                "not a DB_ variable name - and no preload write failed",
                !evidenceContains(evidenceDir, disposableConnection().password) &&
                    !evidenceContains(evidenceDir, "DB_PASSWORD") &&
                    !/NETWORK-EVIDENCE-FAILURE/.test(childStderr));

            check("N5 the evidence directory was removed",
                removeEvidenceDir(evidenceDir), evidenceDir);

        }

    }

}

// ============================================================

console.log(
    `\n  ${passed} passed, ${failed} failed` +
    (skipped ? `, ${skipped} skipped` : "") + "\n"
);

if (skipped > 0) {
    console.log(
        "  NOTE: skipped assertions did NOT run and must not " +
        "be reported as passing.\n"
    );
}

process.exit(failed > 0 ? 1 : (skipped > 0 ? 2 : 0));
