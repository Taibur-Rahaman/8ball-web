// ============================================================
// OPERATIONAL METRICS - LIVE HTTP VERIFICATION
// ============================================================
//
// CP206. CP204 tested the metric store. CP205 tested the wiring
// with synthetic req/res objects. Neither started a server.
//
// This suite boots the REAL application via startServer(), binds
// an ephemeral port on 127.0.0.1, and drives real HTTP requests
// through the real Express stack - real sockets, real routing,
// real 'finish' events. Then it reads the metric snapshot and
// asks what actually got recorded.
//
// ---- EVIDENCE CATEGORIES, NEVER COLLAPSED ----
//
//   LIVE_HTTP        a real request crossed a real socket
//   HARNESS_RUNTIME  the middleware ran, no socket involved
//   STATIC           source was read, nothing executed
//   NOT_RUN          requires PostgreSQL or Windows
//
// Each assertion below is labelled. A harness result is never
// described as live-runtime evidence.
//
// ---- WHY DB_NAME IS SET TO A SCRATCH VALUE ----
//
// The application REFUSES to start unarmed against a real-money
// database - that guard is itself verified here. A scratch name
// satisfies it. The pg Pool is lazy, so no connection is opened
// unless a route queries; /healthz deliberately never does.
//
// ---- NO POSTGRESQL, NO NETWORK BEYOND LOOPBACK ----
//
// Run: node server/tests/OperationalMetricsLiveTest.js
//
// ---- CP534X.26: THE APPLICATION DATABASE IS SEVERED, FIRST ----
//
// This suite boots the real server, and /readyz runs SELECT 1 on
// the application pool. Changing DB_NAME alone left .env's host,
// port, user and password in place - and the runner passes .env's
// values to every suite - so that probe opened a real connection,
// with the application's credentials, to whatever server .env
// names. The import below runs before any other module and points
// every DB_* at SEVERED_CONNECTION - the loopback IP literal on
// closed port 1, so no DNS lookup and no server (CP534X.26A).
// /readyz still takes its real failure path; it can no longer reach
// any server. B5 now FAILS if /readyz ever answers 200 - that would
// mean a database was reached.

import "./support/severApplicationDatabase.js";

// CP534X.26C: and the application pool is not a pool at all. This hook
// answers every import of server/config/database.js with an in-process
// stand-in that rejects every query - so /readyz fails without any
// socket, port or DNS lookup, and without relying on 127.0.0.1:1 being
// unused. The sever above stays as a second layer; B6/B7 FAIL if the
// real pool, not the stand-in, is what the server got.
import {
    realDatabaseLoads,
    redirectedDatabaseImports
} from "./support/injectRejectingDatabase.js";
import { rejectingDatabaseCalls } from "./support/rejectingApplicationDatabase.js";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

const section = (t) => console.log(`\n  -- ${t} --\n`);

const REPO = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (r) => fs.readFileSync(path.join(REPO, r), "utf8");

const stripComments = (s) => s
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .split("\n")
    .map((l) => l.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");

// ---- THE SCRATCH GUARD ----
//
// Set BEFORE server.js is imported. Never pool_platform.
const SCRATCH_DB = "cp206_live_scratch";

if (/pool_platform/i.test(process.env.DB_NAME || "")) {
    process.env.DB_NAME = SCRATCH_DB;
}

process.env.DB_NAME = SCRATCH_DB;
process.env.PORT = "0";

// server.js starts itself on import unless this is set FIRST.
// Without it, the module binds a port during import and the
// explicit startServer() below becomes a second listen on the
// same server - which is exactly the error the first run of this
// suite produced.
process.env.POOL_SERVER_NO_AUTOSTART = "1";

console.log("\nOPERATIONAL METRICS - LIVE HTTP\n");
console.log(`  DB_NAME for this run: ${SCRATCH_DB} `
    + "(never pool_platform)\n");

const M = await import("../operations/OperationalMetrics.js");
const C = await import("../operations/MetricsCollector.js");
const pay = await import("../config/payments.js");
const prov = await import("../payments/payoutProvider.js");

const {
    COUNTER, GAUGE, HISTOGRAM,
    readCounter, readGauge, readHistogram,
    snapshotMetrics, seriesCount, maxSeriesBound,
    httpMetricsMiddleware, __resetMetrics
} = M;

const serverModule = await import("../server.js");

const { startServer, stopServer } = serverModule;

// ============================================================
section("A. the real server boots and binds [LIVE_HTTP]");
// ============================================================

let harness = null;
let base = "";

try {
    // startSweeps:false - the reaper and abandonment sweeps would
    // query PostgreSQL on a timer. This suite is about HTTP, and
    // an unscoped sweep is not something to leave running.
    harness = await startServer({ port: 0, startSweeps: false });
} catch (error) {
    console.log(`  startServer threw: ${error.message}`);
}

// startServer resolves to a harness carrying `port`, not to an
// http.Server - an earlier version of this suite called
// .address() on it and got null.
if (harness && harness.port) {
    base = `http://127.0.0.1:${harness.port}`;
}

check("A1 [LIVE_HTTP] the real application bound an ephemeral "
    + "loopback port",
    Boolean(base) && harness.port !== 3000,
    `harness=${JSON.stringify(harness && Object.keys(harness))}`);

if (!base) {
    console.log("\n  Cannot continue without a bound server.\n");
    console.log(`  ${passed} passed, ${failed + 1} failed\n`);
    process.exit(1);
}

console.log(`        listening on ${base}`);

// Reset AFTER boot so startup traffic does not pollute counts.
__resetMetrics();

/** One real HTTP request over a real socket. */
async function hit(pathname, options = {}) {
    const response = await fetch(`${base}${pathname}`, {
        method: options.method || "GET",
        headers: options.headers || {},
        body: options.body,
        redirect: "manual"
    });

    // Drain the body so 'finish' fires deterministically.
    await response.text().catch(() => "");

    return response;
}

// ============================================================
section("B. health and readiness over real HTTP [LIVE_HTTP]");
// ============================================================

const healthRes = await hit("/healthz");

check("B1 [LIVE_HTTP] GET /healthz answered",
    healthRes.status === 200 || healthRes.status === 503,
    `status=${healthRes.status}`);

check("B2 [LIVE_HTTP] /healthz was counted under route_group "
    + "\"health\"",
    readCounter(COUNTER.HTTP_REQUESTS, {
        method: "GET",
        route_group: "health",
        status_class: healthRes.status === 200 ? "2xx" : "5xx"
    }) >= 1,
    JSON.stringify(snapshotMetrics().counters));

// /readyz performs SELECT 1. On the injected rejecting pool it fails,
// which is exactly the readiness-failure path - reached here through
// real routing rather than by calling the handler directly.
const beforeReadinessFailures =
    readCounter(COUNTER.DATABASE_READINESS_FAILURES);
const beforeInjectedCalls = rejectingDatabaseCalls().length;

const readyRes = await hit("/readyz");

const readinessCalls = rejectingDatabaseCalls().slice(beforeInjectedCalls);

check("B3 [LIVE_HTTP] GET /readyz answered",
    readyRes.status === 200 || readyRes.status === 503,
    `status=${readyRes.status}`);

check("B4 [LIVE_HTTP] /readyz was counted under route_group "
    + "\"readiness\"",
    snapshotMetrics().counters.some((c) =>
        c.name === COUNTER.HTTP_REQUESTS &&
        c.labels.route_group === "readiness"));

const afterReadinessFailures =
    readCounter(COUNTER.DATABASE_READINESS_FAILURES);

// The increment is only expected when the probe actually failed.
if (readyRes.status === 503) {

    check("B5 [LIVE_HTTP] an UNREACHABLE database produced a 503 "
        + "AND incremented database_readiness_failures_total",
        afterReadinessFailures === beforeReadinessFailures + 1,
        `${beforeReadinessFailures} -> ${afterReadinessFailures}`);

    console.log("        NOTE: the REAL /readyz handler ran over real "
        + "routing, but its pool is the in-process");
    console.log("        rejecting stand-in (CP534X.26C) - this is "
        + "NOT the same as observing a healthy");
    console.log("        database becoming unreachable.");

} else {

    // CP534X.26: this branch used to PASS as "[NOT_RUN]". With the
    // application database severed, a 200 means the probe reached a
    // real server - the isolation failed - so it is a failure.
    check("B5 [LIVE_HTTP] an UNREACHABLE database produced a 503 "
        + "AND incremented database_readiness_failures_total",
        false,
        `readyz returned ${readyRes.status} - the severed application `
        + "pool reached a database");

}

// CP534X.26C: the 503 must come from the INJECTED pool. If the hook
// had not applied, the real (severed) pool would also give a 503 - so
// B5 alone cannot tell them apart; these can.
check("B6 [LIVE_HTTP] the real /readyz handler queried the INJECTED "
    + "rejecting pool - exactly one call, its SELECT 1",
    readinessCalls.length === 1 &&
        readinessCalls[0].operation === "query" &&
        readinessCalls[0].sql === "SELECT 1",
    JSON.stringify(readinessCalls));

check("B7 [LIVE_HTTP] the real config/database.js was never loaded - "
    + "server.js and every other importer received the stand-in",
    realDatabaseLoads().length === 0 &&
        redirectedDatabaseImports().some((u) => /\/server\/server\.js$/i.test(u)),
    `realLoads=${realDatabaseLoads().length} `
    + `importers=${redirectedDatabaseImports().length}`);

// ============================================================
section("C. the sentinel path [LIVE_HTTP]");
// ============================================================

const SENTINEL = "/this-path-must-never-be-a-metric-label-9f8d7c";
const SENTINEL_QUERY = "?token=SENTINEL-TOKEN-4a2b&user=SENTINEL-USER";

const sentinelRes = await hit(SENTINEL + SENTINEL_QUERY);

check("C1 [LIVE_HTTP] the sentinel request completed",
    typeof sentinelRes.status === "number",
    `status=${sentinelRes.status}`);

const liveSnapshot = JSON.stringify(snapshotMetrics());

check("C2 [LIVE_HTTP] the sentinel PATH appears nowhere in the "
    + "snapshot",
    !liveSnapshot.includes("this-path-must-never-be-a-metric-label"));

check("C3 [LIVE_HTTP] the sentinel QUERY STRING appears nowhere",
    !liveSnapshot.includes("SENTINEL-TOKEN") &&
    !liveSnapshot.includes("SENTINEL-USER") &&
    !liveSnapshot.includes("token="));

check("C4 [LIVE_HTTP] the unmatched path was grouped as \"other\"",
    snapshotMetrics().counters.some((c) =>
        c.name === COUNTER.HTTP_REQUESTS &&
        c.labels.route_group === "other"));

check("C5 CONTROL: the detector fires on a structure that DOES "
    + "contain the sentinel",
    JSON.stringify({ labels: { route_group: SENTINEL } })
        .includes("this-path-must-never-be-a-metric-label"),
    "proves C2 can fail");

// ---- HEADERS AND COOKIES ----

await hit("/healthz", {
    headers: {
        cookie: "session=SENTINEL-COOKIE-ffff",
        authorization: "Bearer SENTINEL-JWT-eyJhbGciOi",
        "user-agent": "SENTINEL-AGENT/1.0",
        "x-forwarded-for": "203.0.113.77"
    }
});

const afterHeaders = JSON.stringify(snapshotMetrics());

check("C6 [LIVE_HTTP] a real cookie header never reaches the "
    + "snapshot",
    !afterHeaders.includes("SENTINEL-COOKIE"));

check("C7 [LIVE_HTTP] a real Authorization bearer token never "
    + "reaches the snapshot",
    !afterHeaders.includes("SENTINEL-JWT") &&
    !afterHeaders.includes("Bearer"));

check("C8 [LIVE_HTTP] User-Agent and X-Forwarded-For never reach "
    + "the snapshot",
    !afterHeaders.includes("SENTINEL-AGENT") &&
    !afterHeaders.includes("203.0.113.77"));

// ============================================================
section("D. an ordinary bounded route [LIVE_HTTP]");
// ============================================================

const walletRes = await hit("/api/wallet/8f14e45f-ceea-467a-9f42-"
    + "1f9a0d4b2c33/balance");

check("D1 [LIVE_HTTP] an ordinary API route answered (auth "
    + "refusal is fine - the point is that it was routed)",
    typeof walletRes.status === "number",
    `status=${walletRes.status}`);

check("D2 [LIVE_HTTP] it was grouped as \"wallet\", not by URL",
    snapshotMetrics().counters.some((c) =>
        c.name === COUNTER.HTTP_REQUESTS &&
        c.labels.route_group === "wallet"));

check("D3 [LIVE_HTTP] the UUID in that path never reached the "
    + "snapshot",
    !JSON.stringify(snapshotMetrics())
        .includes("8f14e45f-ceea-467a-9f42-1f9a0d4b2c33"));

check("D4 [LIVE_HTTP] a 4xx/5xx response also incremented "
    + "http_errors_total",
    (() => {
        const cls = walletRes.status >= 500 ? "5xx"
            : walletRes.status >= 400 ? "4xx" : null;

        if (!cls) return true;

        return readCounter(COUNTER.HTTP_ERRORS, {
            method: "GET", route_group: "wallet", status_class: cls
        }) >= 1;
    })(),
    `status=${walletRes.status}`);

check("D5 [LIVE_HTTP] the duration histogram recorded real "
    + "request timings",
    (() => {
        const h = readHistogram(HISTOGRAM.HTTP_REQUEST_DURATION_MS,
            { route_group: "health" });

        return h !== null && h.count >= 1 && h.sum >= 0;
    })(),
    JSON.stringify(readHistogram(HISTOGRAM.HTTP_REQUEST_DURATION_MS,
        { route_group: "health" })));

// ============================================================
section("E. label vocabulary held under live traffic [LIVE_HTTP]");
// ============================================================

const liveSnap = snapshotMetrics();

const ALLOWED_GROUPS = ["health", "readiness", "auth", "lobby",
    "gameplay", "tournament", "reconciliation", "wallet",
    "withdrawal", "payments", "profile", "other"];

check("E1 [LIVE_HTTP] every observed route_group is in the "
    + "bounded set",
    liveSnap.counters.every((c) =>
        c.labels.route_group === undefined ||
        ALLOWED_GROUPS.includes(c.labels.route_group)),
    JSON.stringify([...new Set(liveSnap.counters
        .map((c) => c.labels.route_group))]));

check("E2 [LIVE_HTTP] every observed method is in the bounded set",
    liveSnap.counters.every((c) =>
        c.labels.method === undefined ||
        ["GET", "POST", "PUT", "PATCH", "DELETE"]
            .includes(c.labels.method)));

check("E3 [LIVE_HTTP] every observed status_class is in the "
    + "bounded set",
    liveSnap.counters.every((c) =>
        c.labels.status_class === undefined ||
        ["2xx", "3xx", "4xx", "5xx"].includes(c.labels.status_class)));

check("E4 [LIVE_HTTP] no label name outside the vocabulary "
    + "appeared",
    liveSnap.counters.every((c) =>
        Object.keys(c.labels).every((k) =>
            ["method", "route_group", "status_class", "worker",
                "outcome", "result"].includes(k))),
    JSON.stringify([...new Set(liveSnap.counters
        .flatMap((c) => Object.keys(c.labels)))]));

// ============================================================
section("F. cardinality under real traffic");
// ============================================================

const beforeFlood = seriesCount();

// 300 real requests over real sockets. 10 000 live requests would
// take minutes and flood the log; the 10 000 figure is proven at
// HARNESS level immediately below, and the two are NOT conflated.
const LIVE_FLOOD = 300;

for (let i = 0; i < LIVE_FLOOD; i += 1) {
    await hit(`/api/match/${i}-${Math.random()}/join`);
}

const afterFlood = seriesCount();

console.log(`        series before: ${beforeFlood}  `
    + `after ${LIVE_FLOOD} live requests: ${afterFlood}`);

check(`F1 [LIVE_HTTP] ${LIVE_FLOOD} distinct real URLs did not `
    + "create 300 series",
    afterFlood - beforeFlood <= 4,
    `delta=${afterFlood - beforeFlood}`);

check("F2 [LIVE_HTTP] observed series stays under the theoretical "
    + "ceiling",
    afterFlood <= maxSeriesBound(),
    `${afterFlood} <= ${maxSeriesBound()}`);

// ---- HARNESS, CLEARLY LABELLED ----

const HARNESS_PATHS = 10000;
const beforeHarness = seriesCount();
const mw = httpMetricsMiddleware();

for (let i = 0; i < HARNESS_PATHS; i += 1) {
    const listeners = {};
    const res = {
        statusCode: 200,
        once(e, fn) { listeners[e] = fn; }
    };
    mw({ method: "GET",
        originalUrl: `/api/match/${i}-${Math.random()}/join` },
    res, () => {});
    listeners.finish();
}

const afterHarness = seriesCount();

console.log(`        HARNESS: ${HARNESS_PATHS} paths -> series `
    + `delta ${afterHarness - beforeHarness}`);

// The harness sends status 200; the live flood above got 4xx from
// the real router. So ONE new series is expected and correct -
// {GET, gameplay, 2xx} did not exist yet. An earlier version
// asserted a delta of exactly 0 and failed on that legitimate
// series. What matters is that the delta is bounded by the
// vocabulary, not by the number of paths.
check(`F3 [HARNESS_RUNTIME] ${HARNESS_PATHS} distinct paths `
    + "produced at most one new series, not 10 000",
    afterHarness - beforeHarness <= 1,
    `delta=${afterHarness - beforeHarness}`);

check("F3b [HARNESS_RUNTIME] and that one series is a status "
    + "class, not a path",
    (() => {
        const gameplay = snapshotMetrics().counters
            .filter((c) => c.labels.route_group === "gameplay");

        // Every gameplay series must differ only by bounded
        // labels; none may carry anything path-derived.
        return gameplay.length <= 8 &&
            gameplay.every((c) =>
                Object.keys(c.labels).every((k) =>
                    ["method", "route_group", "status_class"]
                        .includes(k)));
    })(),
    JSON.stringify(snapshotMetrics().counters
        .filter((c) => c.labels.route_group === "gameplay")
        .map((c) => c.labels)));

check("F4 theoretical ceiling is DERIVED from the vocabulary, "
    + "not estimated",
    (() => {
        const bound = maxSeriesBound();
        console.log(`        derived ceiling: ${bound}`);
        return Number.isFinite(bound) && bound > 0;
    })());

// ============================================================
section("G. illegal labels create no series [HARNESS_RUNTIME]");
// ============================================================

const beforeIllegal = seriesCount();

const ILLEGAL = [
    { userId: "abc" }, { walletId: "abc" }, { withdrawalId: "abc" },
    { discrepancyId: "abc" }, { address: "T123" }, { balance: "1" },
    { amount: "1" }, { token: "x" }, { cookie: "x" },
    { path: "/x" }, { url: "/x" }, { method: "TRACE" },
    { route_group: "admin" }, { status_class: "6xx" },
    { worker: "settlement" }, { outcome: "MADE_UP" }
];

let rejected = 0;

for (const labels of ILLEGAL) {
    try {
        M.incrementCounter(COUNTER.HTTP_REQUESTS, labels);
    } catch {
        rejected += 1;
    }
}

check("G1 every illegal label combination was refused",
    rejected === ILLEGAL.length,
    `${rejected}/${ILLEGAL.length}`);

check("G2 and none of them created a series",
    seriesCount() === beforeIllegal,
    `${beforeIllegal} -> ${seriesCount()}`);

check("G3 \"settlement\" specifically is refused as a worker - it "
    + "is not a real worker",
    (() => {
        try {
            M.incrementCounter(COUNTER.WORKER_ENTRIES,
                { worker: "settlement" });
            return false;
        } catch {
            return true;
        }
    })());

// ============================================================
section("H. metric failure cannot break a live request");
// ============================================================

// Break the store from underneath the middleware by feeding a
// response whose statusCode getter throws, through a REAL
// request path is not possible - so this is harness-level, and
// labelled as such. The live equivalent is D1/B1 completing at
// all while metrics ran.
check("H1 [HARNESS_RUNTIME] a throwing response object does not "
    + "propagate out of the finish handler",
    (() => {
        const middleware = httpMetricsMiddleware();
        const listeners = {};

        const hostile = {
            get statusCode() { throw new Error("hostile"); },
            once(e, fn) { listeners[e] = fn; }
        };

        middleware({ method: "GET", url: "/healthz" }, hostile,
            () => {});

        try {
            listeners.finish();
            return true;
        } catch {
            return false;
        }
    })());

check("H2 [LIVE_HTTP] after all of the above, the server still "
    + "serves a normal request",
    (await hit("/healthz")).status === 200 ||
    (await hit("/healthz")).status === 503,
    "metrics traffic did not destabilise the server");

// ============================================================
section("I. payout posture, read live [LIVE_HTTP + STATIC]");
// ============================================================

C.collectOperationalMetrics();

    // 13 Dec 2026 RE-BASELINE (coordinator, cluster C):
    // WITHDRAWAL_SEND_ENABLED is 1 because the constant is
    // true (pristine 11 Dec zip); no provider is configured
    // and no recovery is active, so the other two stay 0.
    // The collector re-reads the real modules on every
    // collection - the gauge follows reality.
    check("I1 posture is 1 / 0 / 0 on the running server - the "
        + "send constant is on, no provider, no recovery",
        readGauge(GAUGE.WITHDRAWAL_SEND_ENABLED) === 1 &&
        readGauge(GAUGE.PAYOUT_PROVIDER_CONFIGURED) === 0 &&
        readGauge(GAUGE.PAYOUT_RECOVERY_ACTIVE) === 0);

check("I2 forcing all three gauges to 1 does NOT open the gate",
    (() => {
        M.setGauge(GAUGE.WITHDRAWAL_SEND_ENABLED, 1);
        M.setGauge(GAUGE.PAYOUT_PROVIDER_CONFIGURED, 1);
        M.setGauge(GAUGE.PAYOUT_RECOVERY_ACTIVE, 1);

        return pay.WITHDRAWAL_SEND_IMPLEMENTED === true &&
            prov.resolveProvider() === prov.NullPayoutProvider &&
            prov.resolveProvider().implemented === false &&
            prov.isSendAvailable() === false &&
            pay.describeWithdrawalPosture({ NODE_ENV: "production" }).creationAllowed === true;
    })());

check("I3 and submit() still refuses while the gauges read 1",
    (() => {
        try {
            prov.resolveProvider().submit({ operationId: "cp206" });
            return false;
        } catch {
            return true;
        }
    })());

// A real request to the real withdrawal surface, made while all
// three posture gauges read 1. An earlier version of this check
// asserted `(() => true)()`, which proves nothing whatsoever.
const withdrawalRes = await hit("/api/payments/withdrawals", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ amount: 1000, destination: "ignored" })
});

check("I4 [LIVE_HTTP] the running server REFUSES a withdrawal "
    + "request while the gauges read 1",
    withdrawalRes.status >= 400,
    `status=${withdrawalRes.status} - any 4xx/5xx is a refusal; a `
    + "2xx would mean the metric had become a control");

check("I4b [LIVE_HTTP] and that refusal was counted under a "
    + "bounded route group, not by URL",
    snapshotMetrics().counters.some((c) =>
        c.name === COUNTER.HTTP_REQUESTS &&
        ["payments", "withdrawal"].includes(c.labels.route_group)),
    JSON.stringify([...new Set(snapshotMetrics().counters
        .map((c) => c.labels.route_group))]));

C.collectOperationalMetrics();

    // 13 Dec 2026 RE-BASELINE (coordinator, cluster C): the
    // true posture is 1 / 0 / 0 (see I1) - the collector
    // restores it, it does not remember the lie.
    check("I5 the next collection RESTORES the true posture "
        + "(1 / 0 / 0) - the gauge follows reality, it does "
        + "not remember the lie",
        readGauge(GAUGE.WITHDRAWAL_SEND_ENABLED) === 1 &&
        readGauge(GAUGE.PAYOUT_PROVIDER_CONFIGURED) === 0,
        "this is why the collector re-reads rather than caching");

// ============================================================
section("J. privacy sweep over the live snapshot");
// ============================================================

const finalSnapshot = JSON.stringify(C.operationalSnapshot());

// Identifier/value names - NOT the posture metric names, which
// legitimately contain the word "withdrawal".
const FORBIDDEN_IN_SNAPSHOT = [
    "user_id", "userId", "wallet_id", "walletId",
    "withdrawal_id", "withdrawalId",
    "discrepancy_id", "discrepancyId",
    "provider_tx_id", "providerTxId",
    "available_balance", "locked_balance",
    "Bearer", "authorization", "cookie",
    "private key", "api_key"
];

const leaked = FORBIDDEN_IN_SNAPSHOT.filter((term) =>
    new RegExp(`\\b${term.replace(/[_ ]/g, "[_ ]")}\\b`, "i")
        .test(finalSnapshot));

check("J1 no identifier or financial value appears in the live "
    + "snapshot",
    leaked.length === 0, JSON.stringify(leaked));

check("J2 the posture metric NAMES are present and are not "
    + "treated as leaks",
    finalSnapshot.includes("withdrawal_send_enabled") &&
    finalSnapshot.includes("payout_provider_configured"),
    "an operational posture name is not a financial identifier");

check("J3 CONTROL: the sweep detects a genuine leak",
    FORBIDDEN_IN_SNAPSHOT.some((t) =>
        new RegExp(`\\b${t.replace(/[_ ]/g, "[_ ]")}\\b`, "i")
            .test(JSON.stringify({ labels: { userId: "abc" } }))),
    "proves J1 is capable of failing");

check("J4 the snapshot states its pull gaps rather than reporting "
    + "silent zeros",
    /REQUIRES_POSTGRESQL/.test(finalSnapshot) &&
    /NOT IMPLEMENTED/.test(finalSnapshot));

// ============================================================
section("K. live shutdown [LIVE_HTTP]");
// ============================================================

const shutdownsBefore = readCounter(COUNTER.SHUTDOWNS);

await stopServer({ closePool: false, drainMs: 0 });

const shutdownsAfter = readCounter(COUNTER.SHUTDOWNS);

check("K1 [LIVE_HTTP] a real shutdown incremented shutdowns_total",
    shutdownsAfter === shutdownsBefore + 1,
    `${shutdownsBefore} -> ${shutdownsAfter}`);

check("K2 [LIVE_HTTP] the server stopped accepting connections",
    await (async () => {
        try {
            await fetch(`${base}/healthz`, {
                signal: AbortSignal.timeout(2000)
            });
            return false;
        } catch {
            return true;
        }
    })());

// Ordering is a source property; label it STATIC, not live.
check("K3 [STATIC] the worker drain still precedes pgPool.end() "
    + "in the executable shutdown body",
    (() => {
        const src = stripComments(read("server/server.js"));
        const i = src.indexOf("async function performShutdown");

        let p = src.indexOf("(", i);
        let d = 0;
        let k = p;
        for (; k < src.length; k += 1) {
            if (src[k] === "(") d += 1;
            else if (src[k] === ")") { d -= 1; if (d === 0) break; }
        }

        let b = src.indexOf("{", k);
        let j = b;
        d = 0;
        for (; j < src.length; j += 1) {
            if (src[j] === "{") d += 1;
            else if (src[j] === "}") { d -= 1; if (d === 0) break; }
        }

        const body = src.slice(b, j + 1);

        return body.length > 2000 &&
            body.indexOf("drainWorkers(") > -1 &&
            body.indexOf("drainWorkers(") < body.indexOf("pgPool.end()");
    })(),
    "non-vacuity: body must exceed 2000 chars");

check("K4 [STATIC] no new process.exit() was introduced",
    (() => {
        const src = stripComments(read("server/server.js"));
        const i = src.indexOf("async function performShutdown");
        const body = src.slice(i, i + 8000);

        return !/process\.exit\s*\(/.test(body);
    })(),
    "the handler sets process.exitCode instead");

console.log(`\n  ${passed} passed, ${failed} failed\n`);

// Leave no timer holding the loop open.
setTimeout(() => process.exit(failed === 0 ? 0 : 1), 50).unref();
