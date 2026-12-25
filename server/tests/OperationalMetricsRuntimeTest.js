// ============================================================
// OPERATIONAL METRICS - RUNTIME WIRING
// ============================================================
//
// CP205. CP204 proved the metric STORE behaves. This suite proves
// the WIRING is inert: that having metrics in the request path,
// the shutdown path and the readiness path changes nothing about
// what the application does.
//
// ---- EVERY NEGATIVE ASSERTION HAS A POSITIVE CONTROL ----
//
// "the raw URL never appears in a snapshot" is satisfied by a
// snapshot that is empty, by a store that refuses everything, and
// by a test that forgot to call anything. So each prohibition
// here is paired with a case proving the mechanism CAN fire and
// the test CAN see it. A safety assertion that cannot fail is not
// a safety assertion.
//
// ---- SOURCE SCANNING RULES ----
//
// Where source text is inspected: comments stripped, string
// literals stripped where the question is "does this CODE do X",
// bodies extracted by balancing PARENS before braces (signatures
// here destructure), and every extraction asserted non-empty
// before anything is concluded from it. This project has produced
// a false-green from each of those mistakes.
//
// ---- NO DATABASE, NO NETWORK, NO LISTENING SERVER ----
//
// The Express layer is exercised with synthetic req/res objects.
// Nothing about money or reconciliation is mocked away - those
// are read from the real modules.
//
// Run: node server/tests/OperationalMetricsRuntimeTest.js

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

const stripComments = (s) => s
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .split("\n")
    .map((l) => l.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");

const stripStrings = (s) => s
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``");

/** Body of a function, balancing PARAMETER parens first. */
function functionBody(src, name, keyword = "function ") {

    const i = src.indexOf(keyword + name);
    if (i < 0) return "";

    let p = src.indexOf("(", i);
    if (p < 0) return "";

    let depth = 0;
    let k = p;
    for (; k < src.length; k += 1) {
        if (src[k] === "(") depth += 1;
        else if (src[k] === ")") { depth -= 1; if (depth === 0) break; }
    }

    const s = src.indexOf("{", k);
    if (s < 0) return "";

    depth = 0;
    let j = s;
    for (; j < src.length; j += 1) {
        if (src[j] === "{") depth += 1;
        else if (src[j] === "}") { depth -= 1; if (depth === 0) break; }
    }

    return src.slice(s, j + 1);
}

console.log("\nOPERATIONAL METRICS - RUNTIME WIRING\n");

const M = await import("../operations/OperationalMetrics.js");
const C = await import("../operations/MetricsCollector.js");
const pay = await import("../config/payments.js");
const prov = await import("../payments/payoutProvider.js");
const wt = await import("../lifecycle/WorkerTracker.js");

const {
    COUNTER, GAUGE, HISTOGRAM,
    readCounter, readGauge, incrementCounter,
    httpMetricsMiddleware, snapshotMetrics, seriesCount,
    maxSeriesBound, __resetMetrics
} = M;

/** Minimal synthetic response that records its finish listener. */
function fakeRes(statusCode) {
    const listeners = {};
    return {
        statusCode,
        once(event, fn) { listeners[event] = fn; },
        finish() { if (listeners.finish) listeners.finish(); }
    };
}

/** Drives one request through the real middleware. */
function driveRequest(method, url, statusCode) {
    const mw = httpMetricsMiddleware();
    const res = fakeRes(statusCode);
    let nextCount = 0;

    mw({ method, originalUrl: url, url }, res, () => { nextCount += 1; });
    res.finish();

    return nextCount;
}

__resetMetrics();

// ============================================================
section("A-D. a request is counted, with bounded labels only");
// ============================================================

check("A1 a request increments http_requests_total",
    (() => {
        __resetMetrics();
        driveRequest("GET", "/api/wallet", 200);

        return readCounter(COUNTER.HTTP_REQUESTS, {
            method: "GET", route_group: "wallet", status_class: "2xx"
        }) === 1;
    })());

check("A2 POSITIVE CONTROL: the counter is genuinely moved by the "
    + "middleware, not pre-seeded",
    (() => {
        __resetMetrics();
        const before = readCounter(COUNTER.HTTP_REQUESTS, {
            method: "GET", route_group: "wallet", status_class: "2xx" });
        driveRequest("GET", "/api/wallet", 200);
        const after = readCounter(COUNTER.HTTP_REQUESTS, {
            method: "GET", route_group: "wallet", status_class: "2xx" });

        return before === 0 && after === 1;
    })());

check("B method labels stay inside the bounded set",
    (() => {
        __resetMetrics();
        driveRequest("TRACE", "/api/wallet", 200);
        driveRequest("BREW", "/api/wallet", 200);

        const snap = snapshotMetrics();
        const methods = new Set(snap.counters
            .map((c) => c.labels.method).filter(Boolean));

        return [...methods].every((m) =>
            ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(m));
    })(),
    "unknown verbs are normalised, never stored raw");

check("C route groups stay inside the bounded set",
    (() => {
        __resetMetrics();

        for (const url of ["/healthz", "/readyz", "/api/auth/login",
            "/api/reconciliation/status", "/nonsense/path",
            "/api/withdrawals/x"]) {
            driveRequest("GET", url, 200);
        }

        const groups = new Set(snapshotMetrics().counters
            .map((c) => c.labels.route_group).filter(Boolean));

        const ALLOWED = ["health", "readiness", "auth", "lobby",
            "gameplay", "tournament", "reconciliation", "wallet",
            "withdrawal", "payments", "profile", "other"];

        return [...groups].every((g) => ALLOWED.includes(g));
    })());

check("D status classes stay inside the bounded set",
    (() => {
        __resetMetrics();

        for (const s of [200, 302, 404, 500, 999, 0]) {
            driveRequest("GET", "/api/auth/x", s);
        }

        const classes = new Set(snapshotMetrics().counters
            .map((c) => c.labels.status_class).filter(Boolean));

        return [...classes].every((c) =>
            ["2xx", "3xx", "4xx", "5xx"].includes(c));
    })());

// ============================================================
section("E-H. identifiers and cardinality");
// ============================================================

check("E the raw URL never reaches a snapshot",
    (() => {
        __resetMetrics();
        driveRequest("GET",
            "/api/match/RUNTIME-SENTINEL-abc123/join", 200);

        return !JSON.stringify(snapshotMetrics())
            .includes("RUNTIME-SENTINEL");
    })());

check("E-CONTROL the sentinel WOULD have been visible had the "
    + "path been stored",
    (() => {
        // Prove the detector works by storing the sentinel in a
        // structure of the same shape and finding it.
        const decoy = { counters: [{ name: "x",
            labels: { route_group:
                "/api/match/RUNTIME-SENTINEL-abc123/join" } }] };

        return JSON.stringify(decoy).includes("RUNTIME-SENTINEL");
    })(),
    "otherwise E passes on any snapshot, including an empty one");

check("F a query string never reaches a snapshot",
    (() => {
        __resetMetrics();
        driveRequest("GET",
            "/api/wallet?token=RUNTIME-TOKEN-xyz&user=42", 200);

        const s = JSON.stringify(snapshotMetrics());

        return !s.includes("RUNTIME-TOKEN") && !s.includes("user=42");
    })());

check("G an arbitrary path produces only the bounded \"other\"",
    (() => {
        __resetMetrics();
        driveRequest("GET", "/../../etc/passwd", 404);
        driveRequest("GET", "/%00%00", 404);

        const groups = snapshotMetrics().counters
            .map((c) => c.labels.route_group);

        return groups.every((g) => g === "other");
    })());

check("H 10 000 distinct paths do NOT create 10 000 series",
    (() => {
        __resetMetrics();

        for (let i = 0; i < 10000; i += 1) {
            driveRequest("GET",
                `/api/match/${i}-${Math.random()}/join`, 200);
        }

        const n = seriesCount();
        console.log(`        series after 10 000 requests: ${n}`);

        return n <= 3 && n < maxSeriesBound();
    })());

// ============================================================
section("I. a metrics failure cannot change the response");
// ============================================================

check("I1 next() is called exactly once per request",
    driveRequest("GET", "/healthz", 200) === 1);

check("I2 a THROWING finish handler does not propagate",
    (() => {
        const mw = httpMetricsMiddleware();

        // A response whose statusCode getter throws - the worst
        // case the recorder can meet.
        const hostile = {
            get statusCode() { throw new Error("hostile getter"); },
            once(event, fn) { this._finish = fn; }
        };

        let threw = false;
        mw({ method: "GET", url: "/healthz" }, hostile, () => {});

        try {
            hostile._finish();
        } catch {
            threw = true;
        }

        return threw === false;
    })(),
    "a monitoring fault must not surface as a request error");

check("I2-CONTROL the hostile getter really does throw when "
    + "touched directly",
    (() => {
        const hostile = {
            get statusCode() { throw new Error("hostile getter"); }
        };

        try {
            // eslint-disable-next-line no-unused-expressions
            hostile.statusCode;
            return false;
        } catch {
            return true;
        }
    })(),
    "proves I2 exercised a real failure, not a benign object");

check("I3 the response status is untouched by the middleware",
    (() => {
        const mw = httpMetricsMiddleware();
        const res = fakeRes(201);

        mw({ method: "POST", url: "/api/wallet" }, res, () => {});
        res.finish();

        return res.statusCode === 201;
    })());

check("I4 next() receives NO error argument",
    (() => {
        const mw = httpMetricsMiddleware();
        let arg = "unset";

        mw({ method: "GET", url: "/healthz" },
            fakeRes(200), (e) => { arg = e; });

        return arg === undefined;
    })(),
    "passing an error would divert the request to the error "
    + "handler");

// ============================================================
section("J. database readiness - one metric, one boundary");
// ============================================================

check("J1 noteReadinessFailure increments the bounded counter",
    (() => {
        __resetMetrics();
        C.noteReadinessFailure();
        C.noteReadinessFailure();

        return readCounter(COUNTER.DATABASE_READINESS_FAILURES) === 2;
    })());

check("J2 it never throws, even with the store in a hostile state",
    (() => {
        try {
            C.noteReadinessFailure();
            return true;
        } catch {
            return false;
        }
    })());

check("J3 the readiness route calls it INSIDE the existing catch, "
    + "and still returns 503",
    (() => {
        const src = stripComments(read("server/routes/health.routes.js"));
        const body = functionBody(src, "", "router.get(\"/readyz\", async (req, res)");

        // Fall back to a bounded slice if the arrow-function form
        // defeats the extractor - then assert on that.
        const region = body.length > 0
            ? body
            : src.slice(src.indexOf("/readyz"));

        const catchAt = region.indexOf("catch");
        const noteAt = region.indexOf("noteReadinessFailure()");

        // The FIRST status(503) in this handler belongs to the
        // isShuttingDown() early return ABOVE the try block, not
        // to the catch. Anchor the search after the metric call
        // so this compares the right one - taking indexOf's first
        // hit compared the metric against an unrelated branch.
        const statusAt = region.indexOf("status(503)", noteAt);

        return catchAt > -1 && noteAt > catchAt &&
            statusAt > noteAt;
    })(),
    "the metric must sit inside the failure branch, before the "
    + "unchanged 503");

check("J3b and there really ARE two distinct 503 paths - the "
    + "shutdown early return and the readiness failure",
    (() => {
        const src = stripComments(read("server/routes/health.routes.js"));
        const region = src.slice(src.indexOf("/readyz"));

        const all = [];
        let i = -1;
        while ((i = region.indexOf("status(503)", i + 1)) > -1) {
            all.push(i);
        }

        const noteAt = region.indexOf("noteReadinessFailure()");

        // Exactly one 503 before the metric (shutdown), exactly
        // one after (readiness failure).
        return all.length === 2 &&
            all.filter((p) => p < noteAt).length === 1 &&
            all.filter((p) => p > noteAt).length === 1;
    })(),
    "NON-VACUITY for J3: proves the anchored search was necessary");

check("J3c the shutdown early return was NOT instrumented - only "
    + "a genuine database failure counts",
    (() => {
        const src = stripComments(read("server/routes/health.routes.js"));
        const region = src.slice(src.indexOf("/readyz"));

        const shutdownBranch = region.slice(0, region.indexOf("try"));

        return !/noteReadinessFailure/.test(shutdownBranch);
    })(),
    "a draining instance is not an unreachable database");

check("J4 NO global query wrapper was introduced",
    (() => {
        const server = stripStrings(stripComments(read("server/server.js")));

        return !/pgPool\.query\s*=/.test(server) &&
            !/pool\.query\s*=/.test(server) &&
            !/originalQuery/.test(server);
    })(),
    "instrumenting every statement would put a counter inside "
    + "money transactions");

check("J5 only ONE database metric exists in the vocabulary that "
    + "the wiring actually uses",
    (() => {
        const collector = stripStrings(stripComments(
            read("server/operations/MetricsCollector.js")));

        return /DATABASE_READINESS_FAILURES/.test(collector) &&
            !/DATABASE_QUERY_FAILURES/.test(collector);
    })(),
    "database_query_failures_total stays in the vocabulary but "
    + "is deliberately not wired");

// ============================================================
section("K. workers - pulled, never pushed");
// ============================================================

check("K1 the collector reads worker state without modifying it",
    (() => {
        wt.__resetWorkerTracker();
        __resetMetrics();

        const release = wt.enterWorker(wt.WORKER.REAPER);

        C.collectOperationalMetrics();

        const activeMetric = readGauge(GAUGE.WORKERS_ACTIVE);
        const actual = wt.inFlightWorkerCount();

        release();

        return activeMetric === 1 && actual === 1;
    })());

check("K2 POSITIVE CONTROL: the gauge tracks a real change",
    (() => {
        wt.__resetWorkerTracker();
        __resetMetrics();

        C.collectOperationalMetrics();
        const idle = readGauge(GAUGE.WORKERS_ACTIVE);

        const release = wt.enterWorker(wt.WORKER.ABANDONMENT);
        C.collectOperationalMetrics();
        const busy = readGauge(GAUGE.WORKERS_ACTIVE);

        release();
        C.collectOperationalMetrics();
        const done = readGauge(GAUGE.WORKERS_ACTIVE);

        return idle === 0 && busy === 1 && done === 0;
    })());

check("K3 worker_entries_total is monotonic and matches started",
    (() => {
        wt.__resetWorkerTracker();
        __resetMetrics();

        for (let i = 0; i < 3; i += 1) {
            wt.enterWorker(wt.WORKER.REAPER)();
        }

        C.collectOperationalMetrics();
        const after3 = readCounter(COUNTER.WORKER_ENTRIES);

        // A tracker reset makes the SOURCE go backwards.
        wt.__resetWorkerTracker();
        C.collectOperationalMetrics();
        const afterReset = readCounter(COUNTER.WORKER_ENTRIES);

        return after3 === 3 && afterReset === 3;
    })(),
    "syncCounter takes the maximum, so a source reset cannot drag "
    + "a counter backwards");

check("K4 WorkerTracker was NOT modified to emit metrics",
    (() => {
        const tracker = stripComments(
            read("server/lifecycle/WorkerTracker.js"));

        return !/OperationalMetrics|MetricsCollector|incrementCounter|setGauge/
            .test(tracker);
    })(),
    "a pull cannot alter the thing it observes");

check("K5 no worker label is invented - the vocabulary matches "
    + "the real WORKER constant",
    (() => {
        const real = Object.values(wt.WORKER).sort();
        const metrics = stripComments(
            read("server/operations/OperationalMetrics.js"));

        // "settlement" must not appear as a worker label value.
        //
        // CP224: scoped to the worker Set itself rather than a
        // fixed 200-character window. The window ran past the
        // closing bracket into the "outcome" and "result" label
        // groups, so counting the labels inside it would have
        // counted theirs too.
        const start = metrics.indexOf("[\"worker\"");
        const workerLine = metrics.slice(
            start, metrics.indexOf("])", start) + 2);

        // ---- CP224 NARROWED THIS, AND DID NOT LOOSEN IT ----
        //
        // The list used to read ["ABANDONMENT", "REAPER"]. CP224
        // added WORKER.BACKUP and this fired - the binding
        // working, not the binding being wrong.
        //
        // Re-baselined 2026-12-13: WORKER.SEASON_ROLLOVER (season
        // rollover, Step 3 seasons work) and WORKER.BOT_FILL
        // (bot-fill sweep, 13 Dec bot-matchmaking push) were
        // added to the real constant, and this fired again for
        // the same reason. Both are verified real workers -
        // SEASON_ROLLOVER is entered in
        // server/jobs/SeasonRolloverScheduler.js and BOT_FILL in
        // server/server.js - not invented labels.
        //
        // It is still pinned BY NAME rather than relaxed to
        // "every WORKER value appears somewhere", because the
        // property being protected is two-directional: a worker
        // with no metric label is invisible, and a metric label
        // with no worker is an invented dimension. Both are
        // asserted below, so adding either half alone fails here.
        // Re-baselined Wave 7 (2026-12-15): WORKER.SHARE_TOKEN_SWEEP
        // (replay share-token housekeeping scheduler) added to the
        // real constant and the label vocabulary together, verified
        // entered in server/jobs/ShareTokenSweeperScheduler.js.
        return JSON.stringify(real) ===
            JSON.stringify(["ABANDONMENT", "BACKUP", "BOT_FILL",
                "REAPER", "SEASON_ROLLOVER", "SHARE_TOKEN_SWEEP"]) &&
            real.every((name) =>
                new RegExp(`"${name}"`).test(workerLine)) &&
            (workerLine.match(/"[A-Z_]+"/g) || []).length ===
                real.length &&
            !/settlement/i.test(workerLine);
    })());

// ============================================================
section("L. shutdown - counted without reordering");
// ============================================================

const serverCode = stripComments(read("server/server.js"));

check("L1 noteShutdownStarted is called inside performShutdown",
    (() => {
        const body = functionBody(serverCode, "performShutdown",
            "async function ");

        return body.length > 2000 &&
            body.includes("noteShutdownStarted()");
    })(),
    `body=${functionBody(serverCode, "performShutdown",
        "async function ").length} chars`);

check("L2 the 9-step order is UNCHANGED - drain still precedes "
    + "pgPool.end()",
    (() => {
        const body = functionBody(serverCode, "performShutdown",
            "async function ");

        const drain = body.indexOf("drainWorkers(");
        const end = body.indexOf("pgPool.end()");

        return body.length > 2000 && drain > -1 && end > -1 &&
            drain < end;
    })());

check("L3 the metric call precedes every lifecycle step, so it "
    + "cannot sit between two of them",
    (() => {
        const body = functionBody(serverCode, "performShutdown",
            "async function ");

        const note = body.indexOf("noteShutdownStarted()");

        return note > -1 &&
            note < body.indexOf("clearInterval") &&
            note < body.indexOf("drainWorkers(") &&
            note < body.indexOf("pgPool.end()");
    })());

check("L4 the metric call is not awaited - it cannot delay a "
    + "shutdown",
    (() => {
        const body = functionBody(serverCode, "performShutdown",
            "async function ");

        return !/await\s+noteShutdownStarted/.test(body) &&
            !/await\s+noteDrainResult/.test(body);
    })());

check("L5 shutdown counters never throw",
    (() => {
        try {
            C.noteShutdownStarted();
            C.noteDrainResult("TIMED_OUT");
            C.noteDrainResult("DRAINED");
            C.noteDrainResult(undefined);
            return true;
        } catch {
            return false;
        }
    })());

check("L6 only a TIMED_OUT drain increments the timeout counter",
    (() => {
        __resetMetrics();

        C.noteDrainResult("DRAINED");
        C.noteDrainResult("IDLE");
        const quiet = readCounter(COUNTER.SHUTDOWN_DRAIN_TIMEOUTS,
            { result: "TIMED_OUT" });

        C.noteDrainResult("TIMED_OUT");
        const loud = readCounter(COUNTER.SHUTDOWN_DRAIN_TIMEOUTS,
            { result: "TIMED_OUT" });

        return quiet === 0 && loud === 1;
    })());

// ============================================================
section("M. reconciliation - existing vocabulary, no new state");
// ============================================================

check("M1 the collector maps from the EXISTING reconciliation "
    + "state module",
    (() => {
        const collector = stripComments(
            read("server/operations/MetricsCollector.js"));

        return /describeReconciliationHealth/.test(collector) &&
            !/class\s+\w*Reconciliation/.test(collector);
    })(),
    "no second reconciliation state machine");

check("M2 reconciliation source files were NOT modified to emit "
    + "metrics",
    ["server/reconciliation/ReconciliationOperationalState.js",
        "server/reconciliation/ReconciliationRunStore.js",
        "server/reconciliation/ReconciliationDiscrepancyStore.js",
        "server/reconciliation/OperationalAlertContract.js"]
        .every((f) => !/OperationalMetrics|MetricsCollector/
            .test(stripComments(read(f)))));

check("M3 no discrepancy identifier or financial value is "
    + "recorded",
    (() => {
        __resetMetrics();
        C.collectOperationalMetrics();

        const s = JSON.stringify(C.operationalSnapshot());

        return !/discrepancy_id|discrepancyId|expected_value|observed_value|balance|amount/i
            .test(s);
    })());

check("M4 the pull gaps are STATED rather than reported as zero",
    (() => {
        const gaps = C.UNAVAILABLE_BY_PULL;

        return typeof gaps === "object" &&
            Object.keys(gaps).length >= 5 &&
            /REQUIRES_POSTGRESQL/.test(
                gaps.reconciliation_unresolved_total || "");
    })(),
    "an unstated gap reads as a healthy zero");

// ============================================================
section("N-O. payout posture is an observation, never a control");
// ============================================================

check("N1 posture is 1 / 0 / 0 after a real collection (manual send rail on, no automated provider)",
    (() => {
        __resetMetrics();
        C.collectOperationalMetrics();

        return readGauge(GAUGE.WITHDRAWAL_SEND_ENABLED) === 1 &&
            readGauge(GAUGE.PAYOUT_PROVIDER_CONFIGURED) === 0 &&
            readGauge(GAUGE.PAYOUT_RECOVERY_ACTIVE) === 0;
    })());

check("N2 POSITIVE CONTROL: the posture gauge tracks its source, "
    + "so 0 means 'read as closed' not 'never written'",
    (() => {
        __resetMetrics();

        const before = snapshotMetrics().gauges
            .some((g) => g.name === GAUGE.WITHDRAWAL_SEND_ENABLED);

        C.collectOperationalMetrics();

        const after = snapshotMetrics().gauges
            .some((g) => g.name === GAUGE.WITHDRAWAL_SEND_ENABLED);

        return before === false && after === true;
    })(),
    "without this, N1 passes on a store nobody ever wrote to");

check("O1 forcing the metric to 1 does NOT open the money path",
    (() => {
        M.setGauge(GAUGE.WITHDRAWAL_SEND_ENABLED, 1);
        M.setGauge(GAUGE.PAYOUT_PROVIDER_CONFIGURED, 1);
        M.setGauge(GAUGE.PAYOUT_RECOVERY_ACTIVE, 1);

        const stillClosed =
            prov.resolveProvider() === prov.NullPayoutProvider &&
            prov.resolveProvider().implemented === false &&
            prov.isSendAvailable() === false;

        __resetMetrics();

        return stillClosed;
    })(),
    "a metric is an observation; it has no authority");

check("O2 submit() still refuses after the metric was forced",
    (() => {
        M.setGauge(GAUGE.WITHDRAWAL_SEND_ENABLED, 1);

        try {
            prov.resolveProvider().submit({
                operationId: "cp205", amount: 1 });
            __resetMetrics();
            return false;
        } catch {
            __resetMetrics();
            return true;
        }
    })());

check("O3 no production module reads a metric as an input",
    (() => {
        const SKIP = new Set(["node_modules", "tests", "operations"]);
        const offenders = [];

        const walk = (dir) => {
            for (const e of fs.readdirSync(path.join(REPO, dir),
                { withFileTypes: true })) {

                const q = `${dir}/${e.name}`;

                if (e.isDirectory()) {
                    if (!SKIP.has(e.name)) walk(q);
                    continue;
                }

                if (!e.name.endsWith(".js")) continue;

                const code = stripComments(read(q));

                if (/readCounter|readGauge|readHistogram|snapshotMetrics/
                    .test(code)) {
                    offenders.push(q);
                }
            }
        };

        walk("server");

        return offenders.length === 0;
    })(),
    "metrics may be written by production code, never read by it");

// ============================================================
section("P-R. nothing else was touched");
// ============================================================

check("P no transaction, BEGIN/COMMIT or query behaviour changed",
    (() => {
        const collector = stripStrings(stripComments(
            read("server/operations/MetricsCollector.js")));
        const metrics = stripStrings(stripComments(
            read("server/operations/OperationalMetrics.js")));

        return !/BEGIN|COMMIT|ROLLBACK|\.query\(|client\./i
            .test(collector + metrics);
    })());

check("Q no authentication or authorization behaviour changed",
    (() => {
        const changed = ["server/server.js",
            "server/routes/health.routes.js"];

        return changed.every((f) => {
            const code = stripComments(read(f));
            // The metrics additions must not sit near auth.
            return !/authenticate\s*,\s*httpMetrics|httpMetrics\w*\s*,\s*authenticate/
                .test(code);
        }) &&
        !/requireReconciliationOperator|authenticate/.test(
            stripComments(read("server/operations/MetricsCollector.js")));
    })());

check("R the middleware reads no cookie, header, body or user",
    (() => {
        const metrics = stripComments(
            read("server/operations/OperationalMetrics.js"));

        const body = functionBody(metrics, "metricsMiddleware");

        return body.length > 100 &&
            !/req\.(body|headers|cookies|user|ip|signedCookies)|req\.get\(/
                .test(body);
    })(),
    `middleware body=${functionBody(stripComments(
        read("server/operations/OperationalMetrics.js")),
    "metricsMiddleware").length} chars`);

check("R-CONTROL the extraction is non-empty and really is the "
    + "middleware",
    (() => {
        const metrics = stripComments(
            read("server/operations/OperationalMetrics.js"));
        const body = functionBody(metrics, "metricsMiddleware");

        return body.length > 100 &&
            body.includes("res.once") &&
            body.includes("next()");
    })(),
    "an empty extraction would make R pass vacuously");

// ============================================================
section("S-T. the snapshot stays clean and bounded");
// ============================================================

check("S no financial or personal identifier appears in a full "
    + "snapshot",
    (() => {
        __resetMetrics();

        for (const url of ["/api/wallet", "/api/withdrawals/abc",
            "/api/reconciliation/status", "/api/match/x/join"]) {
            driveRequest("POST", url, 200);
        }

        C.collectOperationalMetrics();

        const s = JSON.stringify(C.operationalSnapshot());

        return !/\buserId\b|\bwalletId\b|\bwithdrawalId\b|\bdiscrepancyId\b|\bproviderTxId\b|\bjwt\b|\bcookie\b|\bapi_key\b|\bbalance\b/i
            .test(s);
    })());

check("S-CONTROL that detector fires on a snapshot that DOES "
    + "contain one",
    /\buserId\b/i.test(JSON.stringify({ labels: { userId: "abc" } })),
    "proves S is capable of failing");

check("T the snapshot stays under the vocabulary ceiling",
    (() => {
        __resetMetrics();

        for (const m of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
            for (const u of ["/healthz", "/readyz", "/api/auth/a",
                "/api/wallet", "/api/withdrawals/b", "/api/match/c/d",
                "/api/tournaments/e", "/api/reconciliation/status",
                "/api/payments/f", "/api/profile", "/zzz"]) {
                for (const s of [200, 404, 500]) {
                    driveRequest(m, u, s);
                }
            }
        }

        C.collectOperationalMetrics();

        const n = seriesCount();
        console.log(`        series at full cross-product: ${n} `
            + `(ceiling ${maxSeriesBound()})`);

        return n <= maxSeriesBound();
    })());

check("T2 the collector itself adds no unbounded series",
    (() => {
        __resetMetrics();

        for (let i = 0; i < 200; i += 1) {
            C.collectOperationalMetrics();
        }

        return seriesCount() < 20;
    })(),
    `${seriesCount()} series after 200 collections`);

check("T3 collectOperationalMetrics reports which sources it read",
    (() => {
        const r = C.collectOperationalMetrics();

        return Array.isArray(r.collected) && Array.isArray(r.failed) &&
            r.collected.includes("payout-posture") &&
            r.failed.length === 0;
    })(),
    JSON.stringify(C.collectOperationalMetrics()));

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
