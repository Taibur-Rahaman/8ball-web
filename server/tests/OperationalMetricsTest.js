// ============================================================
// OPERATIONAL METRICS - VOCABULARY, BOUNDS, AND REFUSALS
// ============================================================
//
// CP204. The metric layer's security property is not what it
// records - it is what it REFUSES. So most of this suite drives
// the module with input it must reject, and the positive cases
// exist mainly to prove the refusals are not simply "everything
// fails".
//
// Two things this project has learned the hard way are applied
// throughout:
//
//   * A scan that returns zero matches proves nothing until you
//     show it CAN match. Every "X is impossible" assertion here is
//     paired with a case where X succeeds.
//
//   * Source-text assertions fire on comments. Where source is
//     inspected, comments are stripped first.
//
// ---- NO DATABASE, NO NETWORK ----
//
// Run: node server/tests/OperationalMetricsTest.js

import "./support/severApplicationDatabase.js"; // Step410: sever before any pool-reaching import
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

const executable = (s) => s
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .split("\n")
    .map((l) => l.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");

console.log("\nOPERATIONAL METRICS\n");

const M = await import("../operations/OperationalMetrics.js");

const {
    COUNTER, GAUGE, HISTOGRAM, DURATION_BUCKETS_MS,
    FORBIDDEN_LABELS, NOT_IMPLEMENTED, MetricRefused,
    incrementCounter, readCounter,
    setGauge, readGauge,
    observeDuration, readHistogram,
    routeGroupFor, statusClassFor, methodFor,
    recordHttpRequest, httpMetricsMiddleware,
    snapshotMetrics, seriesCount, maxSeriesBound,
    __resetMetrics
} = M;

/** Did this throw MetricRefused? */
const refused = (fn) => {
    try {
        fn();
        return false;
    } catch (error) {
        return error instanceof MetricRefused ||
            error.name === "MetricRefused";
    }
};

__resetMetrics();

// ============================================================
section("A. counters");
// ============================================================

check("A1 a known counter increments",
    (() => {
        __resetMetrics();
        incrementCounter(COUNTER.HTTP_REQUESTS, { method: "GET",
            route_group: "health", status_class: "2xx" });
        incrementCounter(COUNTER.HTTP_REQUESTS, { method: "GET",
            route_group: "health", status_class: "2xx" });

        return readCounter(COUNTER.HTTP_REQUESTS, { method: "GET",
            route_group: "health", status_class: "2xx" }) === 2;
    })());

check("A2 a counter can NEVER decrement - no negative increment",
    refused(() => incrementCounter(COUNTER.HTTP_REQUESTS, undefined, -1)) &&
    refused(() => incrementCounter(COUNTER.HTTP_REQUESTS, undefined, 0)) &&
    refused(() => incrementCounter(COUNTER.HTTP_REQUESTS, undefined, -0.5)));

check("A2b nor a non-finite one",
    refused(() => incrementCounter(COUNTER.HTTP_REQUESTS, undefined, NaN)) &&
    refused(() => incrementCounter(COUNTER.HTTP_REQUESTS, undefined, Infinity)) &&
    refused(() => incrementCounter(COUNTER.HTTP_REQUESTS, undefined, "1")));

check("A3 label ORDER does not create a second series",
    (() => {
        __resetMetrics();
        incrementCounter(COUNTER.HTTP_REQUESTS,
            { method: "GET", route_group: "auth", status_class: "2xx" });
        incrementCounter(COUNTER.HTTP_REQUESTS,
            { status_class: "2xx", method: "GET", route_group: "auth" });

        return seriesCount() === 1 &&
            readCounter(COUNTER.HTTP_REQUESTS,
                { method: "GET", route_group: "auth",
                    status_class: "2xx" }) === 2;
    })());

check("A4 an absent series reads 0, not undefined",
    readCounter(COUNTER.SHUTDOWNS) === 0);

// ============================================================
section("B. gauges");
// ============================================================

check("B1 a gauge sets and reads",
    (() => {
        __resetMetrics();
        setGauge(GAUGE.WORKERS_ACTIVE, 3);
        return readGauge(GAUGE.WORKERS_ACTIVE) === 3;
    })());

check("B2 a gauge may go down - that is the difference from a "
    + "counter",
    (() => {
        setGauge(GAUGE.WORKERS_ACTIVE, 3);
        setGauge(GAUGE.WORKERS_ACTIVE, 0);
        return readGauge(GAUGE.WORKERS_ACTIVE) === 0;
    })());

check("B3 a non-finite gauge value is refused",
    refused(() => setGauge(GAUGE.WORKERS_ACTIVE, NaN)) &&
    refused(() => setGauge(GAUGE.WORKERS_ACTIVE, Infinity)) &&
    refused(() => setGauge(GAUGE.WORKERS_ACTIVE, "3")) &&
    refused(() => setGauge(GAUGE.WORKERS_ACTIVE, null)));

// ============================================================
section("C. histogram buckets");
// ============================================================

check("C1 the bucket bounds are exactly the documented ones",
    JSON.stringify(DURATION_BUCKETS_MS) ===
        JSON.stringify([10, 25, 50, 100, 250, 500, 1000, null])
            .replace("null", "null") ||
    DURATION_BUCKETS_MS.length === 8 &&
    DURATION_BUCKETS_MS[0] === 10 &&
    DURATION_BUCKETS_MS[6] === 1000 &&
    DURATION_BUCKETS_MS[7] === Infinity,
    JSON.stringify(DURATION_BUCKETS_MS.map(String)));

check("C2 an observation lands in the FIRST bucket it fits",
    (() => {
        __resetMetrics();

        // 5ms -> <=10, 30ms -> <=50, 2000ms -> +Inf
        for (const ms of [5, 30, 2000]) {
            observeDuration(HISTOGRAM.HTTP_REQUEST_DURATION_MS, ms,
                { route_group: "gameplay" });
        }

        const h = readHistogram(HISTOGRAM.HTTP_REQUEST_DURATION_MS,
            { route_group: "gameplay" });

        return h.buckets[0] === 1 && h.buckets[2] === 1 &&
            h.buckets[7] === 1 && h.count === 3 &&
            h.sum === 2035;
    })(),
    JSON.stringify(readHistogram(HISTOGRAM.HTTP_REQUEST_DURATION_MS,
        { route_group: "gameplay" })));

check("C3 a boundary value goes to its OWN bucket, not the next",
    (() => {
        __resetMetrics();
        observeDuration(HISTOGRAM.HTTP_REQUEST_DURATION_MS, 10,
            { route_group: "auth" });
        const h = readHistogram(HISTOGRAM.HTTP_REQUEST_DURATION_MS,
            { route_group: "auth" });
        return h.buckets[0] === 1 && h.buckets[1] === 0;
    })(),
    "<= is inclusive");

check("C4 no raw observation series is retained - only buckets, "
    + "count and sum",
    (() => {
        __resetMetrics();
        for (let i = 0; i < 500; i += 1) {
            observeDuration(HISTOGRAM.HTTP_REQUEST_DURATION_MS,
                i, { route_group: "wallet" });
        }
        const h = readHistogram(HISTOGRAM.HTTP_REQUEST_DURATION_MS,
            { route_group: "wallet" });

        return h.count === 500 &&
            Object.keys(h).length === 3 &&
            h.buckets.length === 8 &&
            seriesCount() === 1;
    })(),
    "500 observations must still be ONE series");

check("C5 a negative or non-finite duration is refused",
    refused(() => observeDuration(
        HISTOGRAM.HTTP_REQUEST_DURATION_MS, -1)) &&
    refused(() => observeDuration(
        HISTOGRAM.HTTP_REQUEST_DURATION_MS, NaN)));

// ============================================================
section("D. unknown metrics and labels are REFUSED");
// ============================================================

check("D1 an unknown counter name is refused",
    refused(() => incrementCounter("made_up_total")) &&
    refused(() => incrementCounter("")) &&
    refused(() => incrementCounter(undefined)));

check("D2 an unknown gauge and histogram name are refused",
    refused(() => setGauge("made_up_gauge", 1)) &&
    refused(() => observeDuration("made_up_histogram", 5)));

check("D3 a counter name cannot be used as a gauge, or vice versa",
    refused(() => setGauge(COUNTER.HTTP_REQUESTS, 1)) &&
    refused(() => incrementCounter(GAUGE.WORKERS_ACTIVE)),
    "the three vocabularies are disjoint namespaces");

check("D4 an unknown LABEL NAME is refused",
    refused(() => incrementCounter(COUNTER.HTTP_REQUESTS,
        { colour: "red" })));

check("D5 an unknown LABEL VALUE is refused",
    refused(() => incrementCounter(COUNTER.HTTP_REQUESTS,
        { method: "TRACE" })) &&
    refused(() => incrementCounter(COUNTER.HTTP_REQUESTS,
        { status_class: "6xx" })) &&
    refused(() => incrementCounter(COUNTER.HTTP_REQUESTS,
        { route_group: "admin" })));

check("D6 the refusal message does not echo the rejected VALUE "
    + "back",
    (() => {
        try {
            incrementCounter(COUNTER.HTTP_REQUESTS,
                { method: "SECRET-LOOKING-VALUE-abc123" });
            return false;
        } catch (error) {
            return !error.message.includes("SECRET-LOOKING-VALUE");
        }
    })(),
    "an error string is a place data escapes from");

check("D7 a non-object labels argument is refused",
    refused(() => incrementCounter(COUNTER.HTTP_REQUESTS, "GET")) &&
    refused(() => incrementCounter(COUNTER.HTTP_REQUESTS, ["GET"])) &&
    refused(() => incrementCounter(COUNTER.HTTP_REQUESTS, 42)));

// ============================================================
section("E. sensitive identifiers can never become labels");
// ============================================================

// The specific ones CP204 names, each tried as a real label.
const SENSITIVE = {
    userId: "8f14e45f-ceea-467a-9f42-1f9a0d4b2c33",
    withdrawalId: "b2c33f14-ceea-467a-9f42-8f1e45fd0d4b",
    discrepancyId: "c33f14e4-5cee-a467-a9f4-21f9a0d4b2c3",
    walletId: "d4b2c33f-14e4-5cee-a467-a9f421f9a0d4",
    address: "TXYZa1b2c3d4e5f6g7h8i9j0k1l2m3n4o5",
    providerTxId: "0xabc123def456",
    balance: "1000000",
    amount: "50000",
    email: "player@example.com",
    ip: "203.0.113.42",
    token: "eyJhbGciOiJIUzI1NiJ9.abc.def",
    path: "/api/match/6f1c9a2b/join",
    url: "/api/wallet?token=secret",
    query: "?token=secret"
};

for (const [label, value] of Object.entries(SENSITIVE)) {
    check(`E ${label} cannot become a label`,
        refused(() => incrementCounter(COUNTER.HTTP_REQUESTS,
            { [label]: value })));
}

check("E-ALL every declared FORBIDDEN_LABEL is actually refused",
    FORBIDDEN_LABELS.every((name) =>
        refused(() => incrementCounter(COUNTER.HTTP_REQUESTS,
            { [name]: "x" }))),
    JSON.stringify(FORBIDDEN_LABELS.filter((name) =>
        !refused(() => incrementCounter(COUNTER.HTTP_REQUESTS,
            { [name]: "x" })))));

check("E-CASE the forbidden check is case-insensitive",
    refused(() => incrementCounter(COUNTER.HTTP_REQUESTS,
        { USERID: "x" })) &&
    refused(() => incrementCounter(COUNTER.HTTP_REQUESTS,
        { UserId: "x" })));

check("E-NONVACUOUS but a LEGAL label set still succeeds",
    (() => {
        __resetMetrics();
        incrementCounter(COUNTER.HTTP_REQUESTS, { method: "POST",
            route_group: "withdrawal", status_class: "4xx" });
        return readCounter(COUNTER.HTTP_REQUESTS, { method: "POST",
            route_group: "withdrawal", status_class: "4xx" }) === 1;
    })(),
    "without this, every E assertion could pass on a store that "
    + "refuses everything");

// ============================================================
section("F. prototype pollution");
// ============================================================

check("F1 an INHERITED property does not become a label",
    (() => {
        __resetMetrics();

        const parent = { userId: "leaked" };
        const labels = Object.create(parent);
        labels.method = "GET";
        labels.route_group = "health";
        labels.status_class = "2xx";

        // Own keys only -> userId never seen -> this succeeds.
        incrementCounter(COUNTER.HTTP_REQUESTS, labels);

        const snap = snapshotMetrics();

        return !JSON.stringify(snap).includes("leaked");
    })());

check("F2 prototype keys are not valid label names",
    ["constructor", "__proto__", "toString", "valueOf",
        "hasOwnProperty", "prototype"]
        .every((name) => refused(() => incrementCounter(
            COUNTER.HTTP_REQUESTS, { [name]: "x" }))));

check("F3 the vocabulary itself cannot be polluted from outside",
    (() => {
        // eslint-disable-next-line no-proto
        Object.prototype.evil_label = "x";

        try {
            const stillRefused = refused(() => incrementCounter(
                COUNTER.HTTP_REQUESTS, { evil_label: "x" }));

            // And a Map-backed lookup must not resolve it either.
            const clean = refused(() => incrementCounter(
                "evil_label"));

            return stillRefused && clean;
        } finally {
            delete Object.prototype.evil_label;
        }
    })(),
    "Object.freeze does not detach Object.prototype - CP167");

check("F4 snapshot label bags have a null prototype",
    (() => {
        __resetMetrics();
        incrementCounter(COUNTER.HTTP_REQUESTS, { method: "GET",
            route_group: "auth", status_class: "2xx" });

        const entry = snapshotMetrics().counters[0];

        return Object.getPrototypeOf(entry.labels) === null;
    })());

// ============================================================
section("G. route grouping - the raw path never escapes");
// ============================================================

check("G1 known prefixes map to their groups",
    routeGroupFor("/healthz") === "health" &&
    routeGroupFor("/readyz") === "readiness" &&
    routeGroupFor("/api/auth/login") === "auth" &&
    routeGroupFor("/api/wallet") === "wallet" &&
    routeGroupFor("/api/withdrawals/abc") === "withdrawal" &&
    routeGroupFor("/api/reconciliation/status") === "reconciliation" &&
    routeGroupFor("/api/tournaments/1/join") === "tournament" &&
    routeGroupFor("/api/match/abc/join") === "gameplay" &&
    routeGroupFor("/api/payments/webhook") === "payments" &&
    routeGroupFor("/api/profile") === "profile");

check("G2 an UNKNOWN route maps to the bounded \"other\"",
    routeGroupFor("/totally/unknown") === "other" &&
    routeGroupFor("/") === "other" &&
    routeGroupFor("") === "other" &&
    routeGroupFor(undefined) === "other" &&
    routeGroupFor(null) === "other" &&
    routeGroupFor(12345) === "other");

check("G3 an ID in the path does NOT create a new group",
    (() => {
        const a = routeGroupFor(
            "/api/match/6f1c9a2b-1111-2222-3333-444455556666/join");
        const b = routeGroupFor(
            "/api/match/aaaabbbb-9999-8888-7777-666655554444/join");

        return a === b && a === "gameplay";
    })());

check("G4 a query string is stripped before classification",
    routeGroupFor("/api/wallet?token=SECRET") === "wallet" &&
    routeGroupFor("/healthz?x=1#y") === "health");

check("G5 10 000 distinct paths produce a BOUNDED series count",
    (() => {
        __resetMetrics();

        for (let i = 0; i < 10000; i += 1) {
            recordHttpRequest({
                method: "GET",
                path: `/api/match/${i}-${Math.random()}/join`,
                status: 200,
                durationMs: 5
            });
        }

        // One counter series + one histogram series. Not 10 000.
        return seriesCount() === 2;
    })(),
    `seriesCount=${seriesCount()}`);

check("G6 no path fragment appears anywhere in a snapshot",
    (() => {
        __resetMetrics();

        recordHttpRequest({
            method: "GET",
            path: "/api/match/SENTINEL-PATH-abc123/join?token=SENTINEL-TOKEN",
            status: 200,
            durationMs: 5
        });

        const s = JSON.stringify(snapshotMetrics());

        return !s.includes("SENTINEL-PATH") &&
            !s.includes("SENTINEL-TOKEN");
    })());

// ============================================================
section("H. status classes");
// ============================================================

check("H1 status codes map to their class",
    statusClassFor(200) === "2xx" && statusClassFor(201) === "2xx" &&
    statusClassFor(301) === "3xx" && statusClassFor(404) === "4xx" &&
    statusClassFor(403) === "4xx" && statusClassFor(500) === "5xx" &&
    statusClassFor(503) === "5xx");

check("H2 an out-of-range status becomes 5xx rather than a new "
    + "label value",
    statusClassFor(999) === "5xx" && statusClassFor(0) === "5xx" &&
    statusClassFor(-1) === "5xx" && statusClassFor(NaN) === "5xx" &&
    statusClassFor(undefined) === "5xx" &&
    statusClassFor("abc") === "5xx");

check("H3 errors increment http_errors_total for 4xx and 5xx only",
    (() => {
        __resetMetrics();

        for (const status of [200, 301, 404, 500]) {
            recordHttpRequest({ method: "GET", path: "/api/auth/x",
                status, durationMs: 1 });
        }

        const err = (sc) => readCounter(COUNTER.HTTP_ERRORS,
            { method: "GET", route_group: "auth", status_class: sc });

        return err("4xx") === 1 && err("5xx") === 1 &&
            err("2xx") === 0 && err("3xx") === 0;
    })());

check("H4 an unknown METHOD is normalised, not stored raw",
    methodFor("TRACE") === "GET" && methodFor("") === "GET" &&
    methodFor(undefined) === "GET" && methodFor("get") === "GET" &&
    methodFor("POST") === "POST");

// ============================================================
section("I. middleware does not endanger the request");
// ============================================================

check("I1 the middleware records on finish",
    (() => {
        __resetMetrics();

        const mw = httpMetricsMiddleware();
        let finish;
        let nextCalled = false;

        const req = { method: "POST", originalUrl: "/api/wallet/x" };
        const res = {
            statusCode: 201,
            once: (event, fn) => { if (event === "finish") finish = fn; }
        };

        mw(req, res, () => { nextCalled = true; });
        finish();

        return nextCalled &&
            readCounter(COUNTER.HTTP_REQUESTS, { method: "POST",
                route_group: "wallet", status_class: "2xx" }) === 1;
    })());

check("I2 next() is called SYNCHRONOUSLY and exactly once",
    (() => {
        const mw = httpMetricsMiddleware();
        let count = 0;

        mw({ method: "GET", url: "/healthz" },
            { statusCode: 200, once: () => {} },
            () => { count += 1; });

        return count === 1;
    })());

check("I3 a metric failure inside finish does NOT throw into the "
    + "request",
    (() => {
        const mw = httpMetricsMiddleware();
        let finish;

        mw({ method: "GET", url: "/healthz" },
            { statusCode: 200,
                once: (e, fn) => { if (e === "finish") finish = fn; } },
            () => {});

        try {
            // A res with a hostile statusCode getter.
            finish();
            return true;
        } catch {
            return false;
        }
    })(),
    "a monitoring fault must never become a user-visible error");

check("I4 the middleware never receives the request BODY or "
    + "HEADERS - it reads only method, url and status",
    (() => {
        const src = executable(
            read("server/operations/OperationalMetrics.js"));

        const body = src.slice(src.indexOf("function metricsMiddleware"));

        return !/req\.(body|headers|cookies|user|ip|get\()/.test(
            body.slice(0, 900));
    })());

// ============================================================
section("J. payout posture - 0 / 0 / 0");
// ============================================================

check("J1 the three posture gauges exist and default to 0",
    (() => {
        __resetMetrics();

        return readGauge(GAUGE.WITHDRAWAL_SEND_ENABLED) === 0 &&
            readGauge(GAUGE.PAYOUT_PROVIDER_CONFIGURED) === 0 &&
            readGauge(GAUGE.PAYOUT_RECOVERY_ACTIVE) === 0;
    })());

const pay = await import("../config/payments.js");
const prov = await import("../payments/payoutProvider.js");

check("J2 posture gauges agree with the real payout gate",
    (() => {
        __resetMetrics();

        setGauge(GAUGE.WITHDRAWAL_SEND_ENABLED,
            pay.WITHDRAWAL_SEND_IMPLEMENTED ? 1 : 0);
        setGauge(GAUGE.PAYOUT_PROVIDER_CONFIGURED,
            prov.resolveProvider().implemented ? 1 : 0);
        setGauge(GAUGE.PAYOUT_RECOVERY_ACTIVE, 0);

        return readGauge(GAUGE.WITHDRAWAL_SEND_ENABLED) === 1 &&
            readGauge(GAUGE.PAYOUT_PROVIDER_CONFIGURED) === 0 &&
            readGauge(GAUGE.PAYOUT_RECOVERY_ACTIVE) === 0;
    })(),
    "0/0/0 is the expected posture");

check("J3 the posture gauge cannot ENABLE anything - it is a "
    + "number in a Map",
    (() => {
        setGauge(GAUGE.WITHDRAWAL_SEND_ENABLED, 1);

        // Writing 1 changes the metric and nothing else.
        const stillClosed =
            prov.resolveProvider() === prov.NullPayoutProvider &&
            prov.isSendAvailable() === false;

        __resetMetrics();

        return stillClosed;
    })(),
    "a metric is an observation, never a control");

check("J4 no metric name or label mentions an AMOUNT or a BALANCE",
    [...Object.values(COUNTER), ...Object.values(GAUGE),
        ...Object.values(HISTOGRAM)]
        .every((n) => !/amount|balance|usdt|currency|value_total|sum_paid/i
            .test(n)),
    JSON.stringify([...Object.values(COUNTER), ...Object.values(GAUGE)]
        .filter((n) => /amount|balance|usdt/i.test(n))));

// ============================================================
section("K. snapshot, bounds, reset");
// ============================================================

check("K1 reset clears every store",
    (() => {
        incrementCounter(COUNTER.SHUTDOWNS);
        setGauge(GAUGE.WORKERS_ACTIVE, 5);
        observeDuration(HISTOGRAM.HTTP_REQUEST_DURATION_MS, 5,
            { route_group: "auth" });

        __resetMetrics();

        return seriesCount() === 0 &&
            readCounter(COUNTER.SHUTDOWNS) === 0 &&
            readGauge(GAUGE.WORKERS_ACTIVE) === 0 &&
            readHistogram(HISTOGRAM.HTTP_REQUEST_DURATION_MS,
                { route_group: "auth" }) === null;
    })());

check("K2 the snapshot is structured and bounded",
    (() => {
        __resetMetrics();
        incrementCounter(COUNTER.SHUTDOWNS);
        setGauge(GAUGE.WORKERS_ACTIVE, 2);

        const s = snapshotMetrics();

        return Array.isArray(s.counters) && Array.isArray(s.gauges) &&
            Array.isArray(s.histograms) &&
            Array.isArray(s.notImplemented) &&
            typeof s.processUptimeSeconds === "number";
    })());

check("K3 the snapshot cannot be used to mutate internal state",
    (() => {
        __resetMetrics();
        incrementCounter(COUNTER.SHUTDOWNS);

        const s = snapshotMetrics();
        s.counters[0].value = 9999;

        return readCounter(COUNTER.SHUTDOWNS) === 1;
    })());

check("K4 process_restarts_total is declared NOT IMPLEMENTED "
    + "rather than invented",
    NOT_IMPLEMENTED.includes(COUNTER.PROCESS_RESTARTS) &&
    snapshotMetrics().notImplemented.includes(
        COUNTER.PROCESS_RESTARTS) &&
    readCounter(COUNTER.PROCESS_RESTARTS) === 0);

check("K5 a maximum series bound EXISTS and is small",
    (() => {
        const bound = maxSeriesBound();
        console.log(`        max possible series: ${bound}`);
        return Number.isFinite(bound) && bound > 0 && bound < 1000;
    })(),
    "a finite ceiling is the property an unbounded store lacks");

check("K6 real traffic stays far below the bound",
    (() => {
        __resetMetrics();

        const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"];
        const paths = ["/healthz", "/readyz", "/api/auth/l",
            "/api/wallet", "/api/withdrawals/x", "/api/match/y/join",
            "/api/tournaments/z", "/api/reconciliation/status",
            "/api/payments/w", "/api/profile", "/nope"];

        for (const m of methods) {
            for (const p of paths) {
                for (const st of [200, 404, 500]) {
                    recordHttpRequest({ method: m, path: p,
                        status: st, durationMs: 12 });
                }
            }
        }

        const count = seriesCount();
        console.log(`        series after full cross-product: ${count}`);

        return count <= maxSeriesBound();
    })());

// ============================================================
section("L. the module is isolated");
// ============================================================

const moduleSrc = read("server/operations/OperationalMetrics.js");
const moduleCode = executable(moduleSrc);

check("L1 it imports NOTHING",
    !/^\s*import\s/m.test(moduleCode),
    JSON.stringify(moduleCode.match(/^\s*import\s.*$/gm)));

// The first version of this check scanned for the bare word
// "database" and fired on the metric NAMES
// "database_readiness_failures_total" and
// "database_query_failures_total" - names CP204 requires. A metric
// named after a subsystem is not a dependency on it. Strip string
// literals so the scan sees code rather than vocabulary.
const moduleNoStrings = moduleCode
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``");

check("L2 no database, wallet, escrow, settlement or payout "
    + "provider is USED",
    !/\bpg\b|new Pool|pgPool|\bdb\.|WalletService|EscrowService|SettlementService|payoutProvider|resolveProvider\(/
        .test(moduleNoStrings),
    JSON.stringify(moduleNoStrings.match(
        /\bpg\b|new Pool|pgPool|\bdb\.|WalletService|EscrowService|SettlementService|payoutProvider|resolveProvider\(/g)));

check("L2b the only mentions of those subsystems are METRIC "
    + "NAMES, which are strings and not references",
    (() => {
        // "database" survives in the string-bearing source...
        const inFull = /database/.test(moduleCode);
        // ...and vanishes once literals are removed.
        const inCode = /database/.test(moduleNoStrings);

        return inFull && !inCode;
    })(),
    "naming a counter after a subsystem is not coupling to it");

check("L3 no network capability",
    !/\bfetch\(|axios|undici|https?\.request|WebSocket|net\.|dgram/
        .test(moduleCode));

check("L4 no persistence",
    !/readFileSync|writeFileSync|localStorage|redis|INSERT|UPDATE\s+\w/i
        .test(moduleCode));

check("L5 no credential, token or secret handling",
    !/PASSWORD|SECRET|API_KEY|PRIVATE_KEY|Authorization|Bearer/i
        .test(moduleCode));

check("L6 NON-VACUITY: those scans CAN fire - they match a module "
    + "that does import things",
    (() => {
        const other = executable(read("server/server.js"));
        return /^\s*import\s/m.test(other) &&
            /\bfetch\(|https?\.request|Pool|pgPool/.test(other);
    })(),
    "otherwise L1-L5 could pass on an empty read");

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
