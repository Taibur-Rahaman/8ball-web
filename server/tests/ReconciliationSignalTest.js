// ============================================================
// RECONCILIATION OPERATIONAL SIGNAL
// ============================================================
//
// CP191. CP190 closed by recording RECONCILIATION_ALERTING =
// NOT IMPLEMENTED. This suite is the acceptance test for what
// replaced it - and, just as importantly, for what did NOT.
//
// ---- THE ASSERTION THIS FILE EXISTS FOR ----
//
// A reconciliation sweep that cannot store what it found must be
// distinguishable from one that found nothing. CP190 made the
// OUTCOME distinguishable; this makes it VISIBLE - as operational
// state an operator can read and a bounded event that does not
// storm.
//
// ---- AND FOR WHAT IT REFUSES TO CLAIM ----
//
// There is no alert transport in this repository. Eleven runtime
// dependencies, none of them monitoring. So the suite pins
// ALERT_TRANSPORT = NOT_CONFIGURED as a FACT under test rather
// than a caveat in a document, because "alerting implemented" is
// exactly the claim a console line is most likely to be mistaken
// for.
//
// ---- IT NEEDS NO POSTGRESQL, AND THAT IS THE POINT ----
//
// The interesting states are "the database is unreachable" and
// "the sink throws". Neither is a state a healthy scratch
// database can be asked to enter. The module takes COUNTS, so
// every case is reachable deterministically, offline, on any
// machine.
//
// Run: node server/tests/ReconciliationSignalTest.js

// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. This suite reaches
// server/config/database.js (through the modules it imports) and creates
// no scratch database, so its application pool was built from .env's
// DB_* - which the runner hands every suite. No current path queries it;
// severed, a future one fails locally instead of reaching that server.
import "./support/severApplicationDatabase.js";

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

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

const executable = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .split("\n")
    .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");

console.log("\nRECONCILIATION OPERATIONAL SIGNAL\n");

const {
    RECONCILIATION_SIGNAL,
    RECONCILIATION_HEALTH,
    FAILURE_CLASSIFICATION,
    ALERT_TRANSPORT,
    RECURRENCE_THRESHOLD,
    EVENT_FIELDS,
    SNAPSHOT_FIELDS,
    noteReconciliationStarted,
    noteReconciliationCompleted,
    describeReconciliationHealth,
    buildSignalEvent,
    classifyRun,
    isFailureReportable,
    emitSignal,
    consoleSink,
    __resetOperationalState
} = await import("../reconciliation/ReconciliationOperationalState.js");

const { WITHDRAWAL_SEND_IMPLEMENTED } =
    await import("../config/payments.js");

const { resolveProvider, NullPayoutProvider, isSendAvailable } =
    await import("../payments/payoutProvider.js");

const { PAYOUT_MAX_ATTEMPTS } =
    await import("../payments/PayoutRecoveryWorker.js");

const moduleSource =
    read("server/reconciliation/ReconciliationOperationalState.js");
const moduleCode = executable(moduleSource);

/** Collects events instead of printing them. */
const recorder = () => {
    const seen = [];
    return { seen, sink: (event) => seen.push(event) };
};

const run = (summary, sink) =>
    noteReconciliationCompleted(summary, { sink });

// ============================================================
section("S. the signal layer touches no money");
// ============================================================

check("S0 the extraction is not vacuous",
    moduleSource.length > 2000 &&
    moduleSource.length > moduleCode.length);

const MONEY_IMPORT =
    /from\s+"[^"]*(WalletService|EscrowService|MatchSettlement|MatchVoidService|WithdrawalSettlementService|WithdrawalService|payoutProvider|PayoutRecoveryWorker|LedgerReconciliation|config\/database)[^"]*"/;

check("S1 it imports NO wallet, escrow, settlement, payout "
    + "module - and no database pool",
    !MONEY_IMPORT.test(moduleSource),
    JSON.stringify(moduleSource.match(MONEY_IMPORT)));

check("S1b and S1 would catch one",
    MONEY_IMPORT.test(
        `${moduleSource}\nimport x from "../services/WalletService.js";`));

check("S2 it imports NOTHING AT ALL - a signal needs no "
    + "collaborator",
    (moduleSource.match(/^import [\s\S]*?;$/gm) || []).length === 0,
    JSON.stringify(moduleSource.match(/^import [\s\S]*?;$/gm)));

check("S3 it issues no SQL and opens no transaction",
    !/SELECT |INSERT |UPDATE |DELETE |BEGIN|COMMIT|ROLLBACK/
        .test(moduleCode));

check("S4 it makes no outbound request",
    !/fetch\(|axios|http\.request|https\.request|net\.|dgram/
        .test(moduleCode));

check("S5 it reads no credential",
    !/apiKey|api_key|privateKey|mnemonic|password|secret|token/i
        .test(moduleCode),
    JSON.stringify(
        moduleCode.match(/apiKey|privateKey|mnemonic|password/gi)));

// ---- process.env IS READ EXACTLY ONCE, FOR THE TEST GUARD ----
check("S6 the ONLY process.env read is the production refusal on "
    + "the test-only reset",
    (() => {
        const reads = moduleCode.match(/process\.env\.\w+/g) || [];

        return reads.length === 1 &&
            reads[0] === "process.env.NODE_ENV" &&
            /__resetOperationalState[\s\S]{0,300}NODE_ENV === "production"/
                .test(moduleCode);
    })(),
    JSON.stringify(moduleCode.match(/process\.env\.\w+/g)));

check("S7 the test-only reset REFUSES in production",
    (() => {
        const before = process.env.NODE_ENV;
        process.env.NODE_ENV = "production";

        let refused = false;
        try {
            __resetOperationalState();
        } catch {
            refused = true;
        }

        process.env.NODE_ENV = before;
        return refused;
    })(),
    "a hook reachable from a live process is not a test hook");

check("S8 (13) the automated payout gate is untouched",
    WITHDRAWAL_SEND_IMPLEMENTED === true &&
    resolveProvider() === NullPayoutProvider &&
    isSendAvailable() === false &&
    PAYOUT_MAX_ATTEMPTS === 12);

// ============================================================
section("T. the transport claim is honest");
// ============================================================
//
// The single most likely failure of a checkpoint like this is
// that "we log it" quietly becomes "alerting is done". These
// assertions make that claim falsifiable.

check("T1 ALERT_TRANSPORT is NOT_CONFIGURED",
    ALERT_TRANSPORT === "NOT_CONFIGURED");

check("T2 and the snapshot carries it, so an HTTP reader sees it "
    + "too - not only a checkpoint document",
    describeReconciliationHealth().alertTransport ===
        "NOT_CONFIGURED");

check("T3 no external transport was added - the module sends "
    + "nothing anywhere",
    !/nodemailer|@slack|pagerduty|opsgenie|twilio|sendgrid|webhook|smtp/i
        .test(moduleCode));

// ---- WAS: 15 dependencies and no mail package at all ----
//
// 2026-12-06 added nodemailer (16), for ACCOUNT emails only: password
// reset links and email verification codes (server/mail/Mailer.js,
// AccountRecoveryService). That is a dependency, a credential
// (SMTP_*) and an outbound call, and it was reviewed as one there.
// What this check still guards is that none of it became an ALERT
// transport: the package is imported by Mailer.js alone, and
// Mailer.js knows nothing of reconciliation or alerts. Any other
// transport package fails here exactly as before.
function serverSources(dir = "server") {
    const out = [];
    for (const entry of fs.readdirSync(path.join(REPO_ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) {
            if (rel !== "server/tests" && entry.name !== "node_modules") {
                out.push(...serverSources(rel));
            }
        } else if (/\.(m?js)$/.test(entry.name)) {
            out.push(rel);
        }
    }
    return out;
}

check("T4 and no dependency was added to carry one - the one mail " +
    "package carries account emails only",
    (() => {
        const pkg = JSON.parse(read("package.json"));
        const deps = Object.keys(pkg.dependencies || {});
        const importers = serverSources().filter((f) =>
            /from\s+["']nodemailer["']|import\(\s*["']nodemailer["']\s*\)/
                .test(read(f)));

        return deps.length === 17 /* +binary rapier3d, Wave 10 */ && deps.includes("nodemailer") &&
            !deps.some((d) =>
                /slack|pagerduty|opsgenie|twilio|sendgrid|prom|statsd|winston|pino/i
                    .test(d)) &&
            JSON.stringify(importers) ===
                JSON.stringify(["server/mail/Mailer.js"]) &&
            !/reconcil|alert/i.test(read("server/mail/Mailer.js"));
    })(),
    "an alert transport is a dependency, a credential and an "
    + "outbound call - all three need their own review");

// ============================================================
section("U. the recurrence threshold is ABSENT, not invented");
// ============================================================

check("U1 RECURRENCE_THRESHOLD is null",
    RECURRENCE_THRESHOLD === null);

check("U2 the recurrence signal is DEFINED but never emitted - "
    + "the vocabulary exists, the policy does not",
    RECONCILIATION_SIGNAL.RECONCILIATION_RECURRENCE ===
        "RECONCILIATION_RECURRENCE" &&
    !new RegExp(
        "emitSignal\\([\\s\\S]{0,200}RECONCILIATION_RECURRENCE")
        .test(moduleCode),
    "a threshold nobody agreed to is worse than none");

check("U3 no numeric threshold was smuggled in under another name",
    !/THRESHOLD\s*[:=]\s*\d+|ESCALATE_AFTER|ALERT_AFTER/
        .test(moduleCode));

// ============================================================
section("A-C. the four operational states");
// ============================================================

check("A0 (N) before any run the state is UNKNOWN, and says it "
    + "is not durable",
    (() => {
        __resetOperationalState();
        const s = describeReconciliationHealth();

        return s.health ===
            RECONCILIATION_HEALTH.RECONCILIATION_UNKNOWN &&
            s.durable === false &&
            s.lastCompletedAt === null;
    })(),
    "a restarted process has no history and must not imply one");

check("A1 (A) CLEAN -> RECONCILIATION_HEALTHY, and emits NOTHING",
    (() => {
        __resetOperationalState();
        const { seen, sink } = recorder();

        const s = run({ status: "CLEAN", attempted: 0, opened: 0,
            seen: 0, skipped: 0, failed: 0 }, sink);

        return s.health ===
            RECONCILIATION_HEALTH.RECONCILIATION_HEALTHY &&
            seen.length === 0;
    })(),
    "a clean sweep is not an event");

check("A2 (B) FINDINGS_PRESENT -> RECONCILIATION_FINDINGS and one "
    + "RECONCILIATION_UNRESOLVED event",
    (() => {
        __resetOperationalState();
        const { seen, sink } = recorder();

        const s = run({ status: "FINDINGS_PRESENT", attempted: 3,
            opened: 2, seen: 1, skipped: 0, failed: 0 }, sink);

        return s.health ===
            RECONCILIATION_HEALTH.RECONCILIATION_FINDINGS &&
            seen.length === 1 &&
            seen[0].event ===
                RECONCILIATION_SIGNAL.RECONCILIATION_UNRESOLVED &&
            seen[0].opened === 2;
    })());

check("A3 (C/D) PERSISTENCE_FAILURE -> a DISTINCT state and a "
    + "CRITICAL event",
    (() => {
        __resetOperationalState();
        const { seen, sink } = recorder();

        const s = run({ status: "PERSISTENCE_FAILURE", attempted: 3,
            opened: 0, seen: 0, skipped: 0, failed: 3 }, sink);

        return s.health === RECONCILIATION_HEALTH
            .RECONCILIATION_PERSISTENCE_FAILURE &&
            s.lastClassification ===
                FAILURE_CLASSIFICATION.TOTAL_PERSISTENCE_FAILURE &&
            seen.length === 1 &&
            seen[0].event === RECONCILIATION_SIGNAL
                .RECONCILIATION_PERSISTENCE_FAILURE &&
            seen[0].severity === "CRITICAL";
    })());

check("A4 the four states are four - a failure can never be "
    + "reported as healthy",
    new Set(Object.values(RECONCILIATION_HEALTH)).size === 4 &&
    RECONCILIATION_HEALTH.RECONCILIATION_PERSISTENCE_FAILURE !==
        RECONCILIATION_HEALTH.RECONCILIATION_HEALTHY);

check("A5 a PARTIALLY persisted run is still a failure, and is "
    + "classified as partial",
    (() => {
        __resetOperationalState();
        const { sink } = recorder();

        const s = run({ status: "PERSISTENCE_FAILURE", attempted: 3,
            opened: 1, seen: 0, skipped: 0, failed: 2 }, sink);

        return s.health === RECONCILIATION_HEALTH
            .RECONCILIATION_PERSISTENCE_FAILURE &&
            s.lastClassification === FAILURE_CLASSIFICATION
                .PARTIAL_PERSISTENCE_FAILURE;
    })(),
    "CP190: not a success with a footnote");

check("A6 classifyRun is derived from COUNTS, never an error",
    classifyRun({ opened: 0, failed: 0 }) ===
        FAILURE_CLASSIFICATION.NONE &&
    classifyRun({ opened: 0, failed: 2 }) ===
        FAILURE_CLASSIFICATION.TOTAL_PERSISTENCE_FAILURE &&
    classifyRun({ opened: 1, failed: 2 }) ===
        FAILURE_CLASSIFICATION.PARTIAL_PERSISTENCE_FAILURE &&
    Object.values(FAILURE_CLASSIFICATION).length === 3);

check("A7 (7) a run that STARTED and never finished is visible",
    (() => {
        __resetOperationalState();
        noteReconciliationStarted();
        const s = describeReconciliationHealth();

        return s.runsStarted === 1 && s.runsCompleted === 0 &&
            s.lastStartedAt !== null && s.lastCompletedAt === null;
    })(),
    "a crash mid-sweep is a state an operator must be able to see");

// ============================================================
section("E. deduplication - no alert storm");
// ============================================================

const storm = (() => {
    __resetOperationalState();
    const { seen, sink } = recorder();

    // A database down for a day. 96 sweeps at ~15 minutes.
    for (let i = 0; i < 96; i += 1) {
        run({ status: "PERSISTENCE_FAILURE", attempted: 1,
            opened: 0, seen: 0, skipped: 0, failed: 1 }, sink);
    }

    return { seen, snapshot: describeReconciliationHealth() };
})();

check("E1 (E) 96 consecutive failures emit 7 events, not 96",
    storm.seen.length === 7 &&
    storm.snapshot.consecutivePersistenceFailures === 96,
    `${storm.seen.length} emitted`);

check("E2 the FIRST failure is ALWAYS reported - the backoff "
    + "never delays the transition into failure",
    storm.seen[0].consecutiveFailures === 1);

check("E3 the backoff is powers of two, and never goes silent",
    JSON.stringify(
        storm.seen.map((e) => e.consecutiveFailures)) ===
        JSON.stringify([1, 2, 4, 8, 16, 32, 64]),
    JSON.stringify(storm.seen.map((e) => e.consecutiveFailures)));

check("E4 suppression is COUNTED, not silent",
    storm.snapshot.signalsSuppressed === 89 &&
    storm.snapshot.signalsEmitted === 7);

check("E5 isFailureReportable pins the shape independently",
    [1, 2, 4, 8, 16].every(isFailureReportable) &&
    ![0, 3, 5, 6, 7, 9, 15].some(isFailureReportable));

check("E6 a run that persists everything CLEARS the streak",
    (() => {
        __resetOperationalState();
        const { sink } = recorder();

        run({ status: "PERSISTENCE_FAILURE", attempted: 1,
            failed: 1 }, sink);
        const s = run({ status: "CLEAN", attempted: 0 }, sink);

        return s.consecutivePersistenceFailures === 0 &&
            s.health ===
                RECONCILIATION_HEALTH.RECONCILIATION_HEALTHY;
    })(),
    "a recovery must be able to re-arm the first-failure alert");

// ---- THE DEDUPLICATION THAT MATTERS ----
check("E7 (E) the SAME discrepancy observed ten times emits ONE "
    + "event - the database decided, not this process",
    (() => {
        __resetOperationalState();
        const { seen, sink } = recorder();

        // First sweep opens it. CP189's partial unique index
        // makes every later sweep a `seen`, not an `opened`.
        run({ status: "FINDINGS_PRESENT", attempted: 1, opened: 1,
            seen: 0 }, sink);

        for (let i = 0; i < 9; i += 1) {
            run({ status: "FINDINGS_PRESENT", attempted: 1,
                opened: 0, seen: 1 }, sink);
        }

        return seen.length === 1;
    })(),
    "opened counts rows the index agreed to create");

check("E7b and that is why it is multi-instance safe - `opened` "
    + "is decided by PostgreSQL, so only ONE process can report a "
    + "given discrepancy as new",
    /opened > 0/.test(moduleCode) &&
    !/global|sharedState|instanceId|leader|lease/i.test(moduleCode),
    "no leader election was invented");

// ============================================================
section("F-G. the alert mechanism itself failing");
// ============================================================

const exploding = () => {
    throw new Error("the sink is on fire");
};

check("F1 (F) a throwing sink does NOT throw out of the sweep",
    (() => {
        __resetOperationalState();

        try {
            run({ status: "PERSISTENCE_FAILURE", attempted: 2,
                opened: 0, failed: 2 }, exploding);
            return true;
        } catch {
            return false;
        }
    })(),
    "a diagnostic must never stop the sweeps that recover money");

check("F2 (F) and the run is STILL a failure - an unsendable "
    + "alert does not make the finding clean",
    (() => {
        __resetOperationalState();

        const s = run({ status: "PERSISTENCE_FAILURE", attempted: 2,
            opened: 0, failed: 2 }, exploding);

        return s.health === RECONCILIATION_HEALTH
            .RECONCILIATION_PERSISTENCE_FAILURE &&
            s.lastClassification === FAILURE_CLASSIFICATION
                .TOTAL_PERSISTENCE_FAILURE;
    })());

check("F3 (G) the emission failure is itself observable",
    (() => {
        __resetOperationalState();

        const s = run({ status: "PERSISTENCE_FAILURE", attempted: 1,
            failed: 1 }, exploding);

        return s.emissionFailures === 1 && s.signalsEmitted === 0;
    })());

check("G1 (G) NO RECURSIVE STORM - twenty failing runs call the "
    + "sink only as often as the backoff allows",
    (() => {
        __resetOperationalState();

        let calls = 0;
        const counting = () => {
            calls += 1;
            throw new Error("still on fire");
        };

        for (let i = 0; i < 20; i += 1) {
            run({ status: "PERSISTENCE_FAILURE", attempted: 1,
                failed: 1 }, counting);
        }

        const s = describeReconciliationHealth();

        // 1, 2, 4, 8, 16 -> five emissions across twenty runs,
        // and not one of them re-entered the emitter to report
        // its own failure.
        return calls === 5 && s.emissionFailures === 5;
    })(),
    "reporting an emitter failure THROUGH the emitter is an "
    + "infinite loop inside the money sweep's tick");

check("G2 the failure path does not call emitSignal - proven in "
    + "source, not only by counting",
    (() => {
        const start = moduleCode.indexOf("export function emitSignal");
        const body = moduleCode.slice(start,
            moduleCode.indexOf("export function noteReconciliationCompleted"));

        const catchBody = body.slice(body.indexOf("} catch"));

        return start !== -1 && catchBody.length > 50 &&
            !/emitSignal\(/.test(catchBody);
    })(),
    "the catch logs directly");

check("G3 emitSignal returns whether the sink accepted it",
    (() => {
        __resetOperationalState();
        const { sink } = recorder();
        const event = buildSignalEvent(
            RECONCILIATION_SIGNAL.RECONCILIATION_UNRESOLVED, {});

        return emitSignal(event, sink) === true &&
            emitSignal(event, exploding) === false;
    })());

// ============================================================
section("V. the event model is an allowlist");
// ============================================================

const sample = buildSignalEvent(
    RECONCILIATION_SIGNAL.RECONCILIATION_PERSISTENCE_FAILURE, {
        outcome: "PERSISTENCE_FAILURE",
        classification:
            FAILURE_CLASSIFICATION.TOTAL_PERSISTENCE_FAILURE,
        attempted: 3, opened: 0, seen: 0, skipped: 0, failed: 3,
        consecutiveFailures: 1
    });

check("V1 the event is EXACTLY the declared field list",
    JSON.stringify(Object.keys(sample).sort()) ===
        JSON.stringify([...EVENT_FIELDS].sort()),
    JSON.stringify(Object.keys(sample)));

check("V2 it is frozen",
    Object.isFrozen(sample));

// ---- WORD-AWARE, NOT SUBSTRING ----
//
// CP189.1's C4 failed because `subjectWithdrawalId` contains
// "raw". A field name is split on camelCase and each WORD is
// judged, so "withdrawal" is not "raw" and "rawPayload" still is.
const FORBIDDEN_WORDS = new Set([
    "address", "metadata", "payload", "raw", "token", "secret",
    "credential", "mnemonic", "password", "balance", "amount",
    "available", "locked", "wallet", "escrow", "withdrawal",
    "deposit", "body", "request"
]);

const wordsOf = (key) => key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .split(/\s+/);

const offenders = (keys) => keys.filter((key) =>
    wordsOf(key).some((word) => FORBIDDEN_WORDS.has(word)));

check("V3 no event field is a money, secret or payload field",
    offenders(Object.keys(sample)).length === 0,
    JSON.stringify(offenders(Object.keys(sample))));

check("V3b the detector BITES - it is not passing by matching "
    + "nothing",
    offenders([
        "walletBalance", "withdrawalAmount", "destinationAddress",
        "rawPayload", "metadata", "bearerToken", "apiCredential",
        "requestBody", "availableBalance"
    ]).length === 9 &&
    offenders(["consecutiveFailures", "occurredAt", "classification"])
        .length === 0,
    "nine caught, three legitimate fields untouched");

check("V4 the event is built field by field - there is no spread "
    + "a caller could smuggle a field through",
    !/\.\.\.\s*(summary|options|input|event|payload|opts)/
        .test(moduleCode) &&
    /event,\s*\n\s*severity,/.test(moduleCode));

check("V5 counts are coerced - a caller cannot put a string, an "
    + "object or NaN into an event",
    (() => {
        const hostile = buildSignalEvent("X", {
            attempted: "3; DROP TABLE users",
            opened: { toString: () => "boom" },
            seen: -5,
            skipped: NaN,
            failed: 1.5
        });

        return hostile.attempted === 0 && hostile.opened === 0 &&
            hostile.seen === 0 && hostile.skipped === 0 &&
            hostile.failed === 0;
    })());

check("V6 the snapshot is EXACTLY the declared field list",
    (() => {
        __resetOperationalState();
        const s = describeReconciliationHealth();

        return JSON.stringify(Object.keys(s).sort()) ===
            JSON.stringify([...SNAPSHOT_FIELDS].sort()) &&
            Object.isFrozen(s);
    })(),
    JSON.stringify(Object.keys(describeReconciliationHealth())));

check("V7 no snapshot field is a money, secret or payload field",
    offenders([...SNAPSHOT_FIELDS]).length === 0,
    JSON.stringify(offenders([...SNAPSHOT_FIELDS])));

check("V8 the state is BOUNDED - counters and timestamps, no "
    + "accumulating array of events",
    !/\.push\(|\[\]\s*;|new Map\(\)|new Set\(\)/.test(
        moduleCode.slice(
            moduleCode.indexOf("const initialState"),
            moduleCode.indexOf("export function noteReconciliationStarted"))),
    "an in-memory event buffer nobody drains kills a long process");

// ============================================================
section("W. the default sink leaks nothing");
// ============================================================

check("W1 the console sink prints a stable event code first",
    (() => {
        const printed = [];
        const original = console.error;
        console.error = (line) => printed.push(line);

        try {
            consoleSink(sample);
        } finally {
            console.error = original;
        }

        return printed.length === 1 &&
            printed[0].startsWith(
                "[reconciliation] RECONCILIATION_PERSISTENCE_FAILURE") &&
            /classification=TOTAL_PERSISTENCE_FAILURE/
                .test(printed[0]);
    })(),
    "a log search should be a string match, not a regex on prose");

check("W2 and the line carries no id, balance or amount VALUE",
    (() => {
        const printed = [];
        const original = console.error;
        console.error = (line) => printed.push(line);

        try {
            consoleSink(sample);
        } finally {
            console.error = original;
        }

        return !/\buserId\b|\buser_id\b|\bbalance\b|\bamount\b|available_balance/i
            .test(printed[0]);
    })());

check("W3 no raw error.message can reach a log line from this "
    + "module",
    !/error\.message|err\.message|\.stack/.test(moduleCode),
    "a pg error names hosts, roles and databases");

check("W4 no second logger was introduced - the repository's "
    + "console convention is reused",
    !/winston|pino|bunyan|log4js|createLogger/.test(moduleCode) &&
    /\[reconciliation\]/.test(moduleCode));

// ============================================================
section("X. readiness semantics are UNCHANGED");
// ============================================================
//
// The single most dangerous thing this checkpoint could have done
// is make a bookkeeping discrepancy pull instances out of
// rotation, turning an accounting incident into an outage.

const healthRoutes = read("server/routes/health.routes.js");
const healthCode = executable(healthRoutes);

check("X1 (M) health.routes.js does not mention reconciliation "
    + "AT ALL",
    !/reconcil/i.test(healthCode),
    JSON.stringify(healthCode.match(/reconcil\w*/gi)));

check("X2 (M) /readyz still checks exactly one thing - a "
    + "SELECT 1 round trip",
    /await db\.query\("SELECT 1"\)/.test(healthCode) &&
    (healthCode.match(/db\.query/g) || []).length === 1);

check("X3 (M) /healthz still touches no database",
    (() => {
        const live = healthCode.slice(
            healthCode.indexOf('"/healthz"'),
            healthCode.indexOf('"/readyz"'));

        return live.length > 50 && !/db\.|query/.test(live);
    })());

check("X4 the operational state module is not imported by the "
    + "health router",
    !/ReconciliationOperationalState/.test(healthRoutes));

check("X5 and the status endpoint is NOT on the health router",
    !/\/status/.test(healthCode));

check("X6 the snapshot never claims to be service health - the "
    + "field is `health` inside a `reconciliation` envelope",
    /reconciliation: body/.test(
        executable(read("server/routes/reconciliation.routes.js"))) &&
    !/serviceHealth|overallHealth/.test(moduleCode));

// ============================================================
section("Y. the HTTP surface, statically");
// ============================================================

const routeSource = read("server/routes/reconciliation.routes.js");
const routeCode = executable(routeSource);

const declared = [...routeCode.matchAll(
    /router\.(get|post|put|patch|delete)\(\s*"([^"]+)"/g)];

// CP189 four, CP191's status read, CP195's audit read. Both
// additions are GETs; the mutation surface is unchanged.
check("Y1 exactly SIX endpoints now - CP189's four plus two READS",
    declared.length === 6 &&
    declared.filter((d) => d[1] === "post").length === 2,
    JSON.stringify(declared.map((d) => `${d[1]} ${d[2]}`)));

check("Y2 (11) the status endpoint authenticates FIRST, then "
    + "requires the operator capability",
    (() => {
        const block = routeCode.slice(
            routeCode.indexOf('router.get(\n    "/status"'));

        return block.indexOf("authenticate") > 0 &&
            block.indexOf("requireReconciliationOperator") >
                block.indexOf("authenticate");
    })());

check("Y3 (11) it is a READ - no body, no params, no query is "
    + "consulted at all",
    (() => {
        const start = routeCode.indexOf('"/status"');
        const block = routeCode.slice(start, start + 900);

        return !/req\.(body|params|query)/.test(block);
    })(),
    "nothing a client sends can influence this response");

check("Y4 (11) the response is rebuilt from the allowlist, not "
    + "spread",
    /for \(const field of SNAPSHOT_FIELDS\)/.test(routeCode) &&
    !/\.\.\.snapshot/.test(routeCode));

check("Y5 (11) it is NOT under /api/admin, /admin, /api/ops or "
    + "/api/management",
    !/\/api\/admin|\/admin|\/api\/ops|\/api\/management/
        .test(routeCode) &&
    /app\.use\(\s*"\/api\/reconciliation"/.test(
        executable(read("server/server.js"))));

check("Y6 (11) no PUT or DELETE was introduced",
    !/router\.(put|delete)\(/.test(routeCode));

check("Y7 (11) the status handler issues no SQL",
    (() => {
        const start = routeCode.indexOf('"/status"');
        const block = routeCode.slice(start, start + 900);

        return !/SELECT |INSERT |UPDATE |DELETE /.test(block);
    })());

check("Y8 (11) its error path uses the shared sanitised helper - "
    + "no raw message reaches a client",
    /return failed\(res, "status", error\)/.test(routeCode) &&
    !/json\(\{[^}]*error:\s*\w*\.?message/.test(routeCode));

// ============================================================
section("Z. the wiring, and what it did not change");
// ============================================================

const serverCode = executable(read("server/server.js"));

check("Z1 the sweep records a START before scanning",
    /noteReconciliationStarted\(\)/.test(serverCode) &&
    serverCode.indexOf("noteReconciliationStarted()") <
        serverCode.indexOf("await reconcileWallets()"));

// CP209 added a second argument (the alerting sink). The call
// must still exist, still take `stored`, and still sit after the
// outcome is known - Z2b proves the check can still fail.
check("Z2 and a COMPLETION after the outcome is known",
    /noteReconciliationCompleted\(\s*stored\b/.test(serverCode) &&
    serverCode.indexOf("noteReconciliationCompleted(stored") >
        serverCode.indexOf("recordReconciliationFindings("));

check("Z3 the completion sits INSIDE CP189's storage guard",
    (() => {
        const block = serverCode.slice(
            serverCode.indexOf("reconciliationTick += 1"),
            serverCode.lastIndexOf("return summary;"));

        const call = block.indexOf("recordReconciliationFindings(");
        const note = block.indexOf("noteReconciliationCompleted(");
        const guard = call + block.slice(call).search(/\}\s*catch/);

        return call !== -1 && note > call && note < guard;
    })(),
    "a signal after the catch is unreachable when the call throws");

check("Z4 CP190's PERSISTENCE_FAILURE branch is still there",
    /RECONCILIATION_OUTCOME\.PERSISTENCE_FAILURE/.test(serverCode));

check("Z5 (13) the DETECTOR is still read-only - CP191 added "
    + "visibility, not a writer",
    !/INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM/i
        .test(executable(read("server/wallet/LedgerReconciliation.js"))));

check("Z6 (13) reconcileWallets is still called with no arguments "
    + "- the scan was not narrowed to make signalling cheaper",
    /await reconcileWallets\(\)/.test(serverCode));

// ---- NON-VACUITY ----
{
    // CP209 gave the call a second argument (the alerting sink),
    // so the strip pattern spans to the closing paren rather than
    // assuming a single-argument call.
    const stripped = serverCode
        .replace(
            /noteReconciliationCompleted\(\s*stored[\s\S]*?\}\s*\);/,
            "");

    check("Z7 Z2 would CATCH the wiring being removed",
        !/noteReconciliationCompleted\(\s*stored\b/.test(stripped) &&
        stripped.length < serverCode.length);
}

check("Z8 the extraction really read server.js",
    serverCode.length > 10000 &&
    /runReaperOnce/.test(serverCode));

// ============================================================
section("AA. CP193 - the hardened alert boundary");
// ============================================================
//
// ---- WHY THIS SECTION EXISTS ----
//
// CP192 built the alert interface. CP193 attacked it and found
// FIVE real defects in it. Each assertion below is one of them,
// kept as a regression test rather than a note in a report,
// because every one passed CP192's own test suite:
//
//   1. unknown fields were silently DROPPED, not refused -
//      CP192's test called the validator directly and never
//      exercised the real emit path
//   2. strings were unbounded; a 100,000-character severity
//      produced a 100,016-character alertId
//   3. INHERITED properties were read through the prototype chain
//   4. an event name containing "::" collided with the identity
//      namespace
//   5. there was NO TIMEOUT - a transport that never settled hung
//      the emitter forever, and the sweep that would call it
//      holds reaperRunning for its duration
//
// The fifth is the one that mattered most. Nothing called the
// emitter yet, so it was latent - but a permanently pending alert
// inside runReaperOnce would have wedged every later tick, and
// the three sweeps that RECOVER MONEY share that tick. A
// diagnostic that stops money recovery by hanging is worse than
// one that stops it by throwing, because nothing would ever say
// so in a log.

const alertSource =
    read("server/reconciliation/OperationalAlertContract.js");
const alertCode = executable(alertSource);

const {
    emitOperationalAlert,
    validateAlertRequest,
    toAlertEvent,
    isDeliverableEvent,
    alertIdFor,
    describeAlertPosture,
    NullAlertTransport,
    ALERT_DELIVERY,
    ALERT_REASON,
    ALERT_POSTURE,
    ALERT_FIELDS,
    ALERTABLE_SIGNALS,
    RECONCILIATION_ALERT_SIGNALS,
    BACKUP_ALERT_SIGNALS,
    DEPOSIT_ALERT_SIGNALS,
    POSTURE_FIELDS,
    FIELD_LIMITS,
    TRANSPORT_TIMEOUT_MS,
    __resetAlertCounters
} = await import("../reconciliation/OperationalAlertContract.js");

const { createRecordingAlertTransport } =
    await import("./support/RecordingAlertTransport.js");

const SIGNAL = "RECONCILIATION_PERSISTENCE_FAILURE";
const WHEN = "2026-09-17T08:00:00.000Z";

const validRequest = {
    event: SIGNAL,
    severity: "CRITICAL",
    outcome: "PERSISTENCE_FAILURE",
    classification: "TOTAL_PERSISTENCE_FAILURE",
    occurredAt: WHEN,
    attempted: 3, opened: 0, seen: 0, skipped: 0, failed: 3,
    consecutiveFailures: 1
};

__resetAlertCounters();

// ---- THE VOCABULARY CANNOT DRIFT ----
//
// CP224 NARROWED THIS, AND DID NOT LOOSEN IT.
//
// Until CP224 there was one producer of alertable signals, so
// this compared ALERTABLE_SIGNALS against CP191's
// RECONCILIATION_SIGNAL for exact equality. CP224 added backup
// signals, which made that false.
//
// The tempting repair was a subset check - "every reconciliation
// signal is alertable" - and it would have been wrong: it passes
// just as happily when a reconciliation signal is DELETED from
// the alert vocabulary, which is the drift this assertion exists
// to catch. So the comparison stays EXACT and moves to the
// reconciliation half of the split list, and AA0b/AA0c below pin
// the other half and the union by name.
check("AA0 the contract's reconciliation signal list is EXACTLY "
    + "CP191's - restated, not imported, and asserted equal",
    JSON.stringify([...RECONCILIATION_ALERT_SIGNALS].sort()) ===
        JSON.stringify(
            Object.values(RECONCILIATION_SIGNAL).sort()),
    JSON.stringify(RECONCILIATION_ALERT_SIGNALS));

check("AA0b the backup half is exactly the three CP224 signals, "
    + "pinned by name so widening it is visible here",
    JSON.stringify([...BACKUP_ALERT_SIGNALS]) ===
        JSON.stringify([
            "BACKUP_FAILED",
            "BACKUP_VERIFICATION_FAILED",
            "BACKUP_STORAGE_UNAVAILABLE"
        ]),
    JSON.stringify(BACKUP_ALERT_SIGNALS));

// ---- AA0c NARROWED IN CP256, THE SAME WAY AA0b WAS ----
//
// CP256 added a deposit producer and AA0c fired, which is the
// assertion working. The deposit half is pinned by name below
// exactly as the backup half is, so the union grows only by a
// deliberate edit here; the comparison stays EXACT in both
// directions, so a signal dropped from the vocabulary still
// fails just as loudly as one slipped in.
check("AA0b-2 the deposit half is exactly the one CP256 signal, "
    + "pinned by name so widening it is visible here",
    JSON.stringify([...DEPOSIT_ALERT_SIGNALS]) ===
        JSON.stringify(["DEPOSIT_RETRY_EXHAUSTED_BACKLOG"]),
    JSON.stringify(DEPOSIT_ALERT_SIGNALS));

check("AA0c the union is exactly the three halves and nothing "
    + "else - no fourth producer slipped in",
    JSON.stringify([...ALERTABLE_SIGNALS].sort()) ===
        JSON.stringify([
            ...RECONCILIATION_ALERT_SIGNALS,
            ...BACKUP_ALERT_SIGNALS,
            ...DEPOSIT_ALERT_SIGNALS
        ].sort()) &&
    ALERTABLE_SIGNALS.length ===
        RECONCILIATION_ALERT_SIGNALS.length +
        BACKUP_ALERT_SIGNALS.length +
        DEPOSIT_ALERT_SIGNALS.length,
    JSON.stringify(ALERTABLE_SIGNALS));

check("AA0d-2 the deposit half is disjoint from both others",
    DEPOSIT_ALERT_SIGNALS.every((s) =>
        !RECONCILIATION_ALERT_SIGNALS.includes(s) &&
        !BACKUP_ALERT_SIGNALS.includes(s)));

check("AA0d no reconciliation signal is also a backup signal - "
    + "the halves are disjoint",
    RECONCILIATION_ALERT_SIGNALS.every(
        (s) => !BACKUP_ALERT_SIGNALS.includes(s)));

// ---- DEFECT 1 ----
check("AA1 (E/G) an unknown field is REFUSED, not dropped - a "
    + "wallet balance or an api key cannot ride along",
    await (async () => {
        const spy = createRecordingAlertTransport();

        const out = await emitOperationalAlert({
            ...validRequest,
            walletBalance: "1000000",
            destinationAddress: "0xDEADBEEF",
            bearerToken: "eyJhbGciOi",
            apiKey: "sk_live_9999"
        }, { transport: spy });

        return out.status === ALERT_DELIVERY.FAILED &&
            out.reason === ALERT_REASON.UNKNOWN_FIELD &&
            // and the transport never even saw it
            spy.received.length === 0 &&
            !/1000000|DEADBEEF|eyJ|sk_live/
                .test(JSON.stringify(out));
    })(),
    "CP192 dropped these silently and reported SENT");

check("AA1b and a CLEAN request still succeeds - AA1 is not "
    + "passing because everything is refused",
    (await emitOperationalAlert(validRequest, {
        transport: createRecordingAlertTransport()
    })).status === ALERT_DELIVERY.SENT);

// ---- DEFECT 2 ----
check("AA2 (F) oversized fields are refused",
    await (async () => {
        const huge = "A".repeat(100000);

        const big = await emitOperationalAlert(
            { ...validRequest, severity: huge },
            { transport: createRecordingAlertTransport() });

        const bigSignal = await emitOperationalAlert(
            { event: huge, occurredAt: WHEN },
            { transport: createRecordingAlertTransport() });

        return big.reason === ALERT_REASON.FIELD_TOO_LONG &&
            bigSignal.reason === ALERT_REASON.FIELD_TOO_LONG;
    })());

check("AA2b the summary is GENERATED and bounded - it is never "
    + "caller text",
    (() => {
        const narrowed = toAlertEvent(validRequest);

        return narrowed.summary.length <=
                FIELD_LIMITS.SUMMARY &&
            narrowed.summary.includes(SIGNAL) &&
            // a caller trying to supply one is refused
            validateAlertRequest({
                ...validRequest, summary: "anything"
            }).reason === ALERT_REASON.UNKNOWN_FIELD;
    })(),
    "free text on an object headed for a third party is a leak "
    + "channel");

// ---- DEFECT 3 ----
check("AA3 (D) INHERITED properties are not read",
    toAlertEvent(Object.create({
        event: SIGNAL, occurredAt: WHEN })) === null,
    "a boundary that refuses unknown OWN fields while honouring "
    + "inherited ones is not a boundary");

check("AA3b prototype keys cannot become an identity, and no "
    + "pollution occurs",
    await (async () => {
        const before = ({}).injected;

        await emitOperationalAlert(
            JSON.parse(`{"event":"${SIGNAL}",` +
                `"__proto__":{"injected":true},` +
                `"occurredAt":"${WHEN}"}`),
            { transport: createRecordingAlertTransport() });

        return alertIdFor("__proto__", WHEN) === null &&
            alertIdFor("constructor", WHEN) === null &&
            alertIdFor("toString", WHEN) === null &&
            before === undefined && ({}).injected === undefined;
    })());

// ---- DEFECT 4 ----
check("AA4 (H/I) the identity is deterministic, bucketed and "
    + "collision-free",
    alertIdFor(SIGNAL, WHEN) ===
        alertIdFor(SIGNAL, "2026-09-17T08:14:59.000Z") &&
    alertIdFor(SIGNAL, WHEN) !==
        alertIdFor(SIGNAL, "2026-09-17T08:16:00.000Z") &&
    alertIdFor(SIGNAL, WHEN) !==
        alertIdFor("RECONCILIATION_UNRESOLVED", WHEN) &&
    // the separator hole: an event name carrying "::" is now
    // outside the vocabulary and refused rather than interpolated
    alertIdFor("RECONCILIATION_UNRESOLVED::1", WHEN) === null,
    alertIdFor(SIGNAL, WHEN));

check("AA4b the identity carries nothing sensitive, and no "
    + "other identity's namespace",
    /^alert::[A-Z_]+::\d+$/.test(alertIdFor(SIGNAL, WHEN)) &&
    !/discrepancy::|review::/.test(alertIdFor(SIGNAL, WHEN)) &&
    // a caller cannot supply one
    validateAlertRequest({
        event: SIGNAL, alertId: "alert::CHOSEN::0"
    }).ok === false);

// ---- DEFECT 5, THE DANGEROUS ONE ----
check("AA5 (K) a transport that NEVER SETTLES resolves as a "
    + "TIMEOUT instead of hanging the sweep",
    await (async () => {
        const began = Date.now();

        const out = await emitOperationalAlert(validRequest, {
            transport: createRecordingAlertTransport({
                mode: "hang" }),
            timeoutMs: 150
        });

        return out.status === ALERT_DELIVERY.FAILED &&
            out.reason === ALERT_REASON.TRANSPORT_TIMEOUT &&
            Date.now() - began < 2000;
    })(),
    "reaperRunning stays true for the sweep's duration - a "
    + "pending alert would wedge every later tick");

check("AA5b and the production timeout is bounded",
    Number.isInteger(TRANSPORT_TIMEOUT_MS) &&
    TRANSPORT_TIMEOUT_MS > 0 && TRANSPORT_TIMEOUT_MS <= 30_000,
    String(TRANSPORT_TIMEOUT_MS));

// ---- THE REMAINING FAILURE MODES ----
check("AA6 (J) a throwing transport is FAILED, and the URL, "
    + "token and key it threw appear NOWHERE",
    await (async () => {
        const out = await emitOperationalAlert(validRequest, {
            transport: createRecordingAlertTransport({
                mode: "throw" })
        });

        return out.status === ALERT_DELIVERY.FAILED &&
            out.reason === ALERT_REASON.TRANSPORT_THREW &&
            !/alerts\.invalid|T0K3N|sk_live|eyJ|api_key|hook/i
                .test(JSON.stringify(out));
    })(),
    "a transport's error text is not a vocabulary this module "
    + "controls");

check("AA7 (L) a rejecting transport is FAILED/TRANSPORT_REJECTED",
    (await emitOperationalAlert(validRequest, {
        transport: createRecordingAlertTransport({ mode: "reject" })
    })).reason === ALERT_REASON.TRANSPORT_REJECTED);

check("AA8 (M) a MALFORMED result cannot escape - a non-string "
    + "status is FAILED, not forwarded",
    await (async () => {
        const junk = await emitOperationalAlert(validRequest, {
            transport: createRecordingAlertTransport({
                mode: "malformed" })
        });

        const absent = await emitOperationalAlert(validRequest, {
            transport: createRecordingAlertTransport({
                mode: "undefined" })
        });

        return junk.status === ALERT_DELIVERY.FAILED &&
            junk.reason === ALERT_REASON.MALFORMED_RESULT &&
            typeof junk.status === "string" &&
            absent.reason === ALERT_REASON.MALFORMED_RESULT;
    })(),
    "CP192 let { status: { toString() {} } } through as the "
    + "status");

// ---- ACTIVATION IS NOT CONFIGURATION ----
check("AA9 (A/B/C/O) a CONFIGURED transport does NOT send until "
    + "activation is explicitly granted",
    await (async () => {
        const disabled = createRecordingAlertTransport({
            configured: true, activated: false });

        const out = await emitOperationalAlert(validRequest, {
            transport: disabled });

        return out.status === ALERT_DELIVERY.NOT_CONFIGURED &&
            out.reason === ALERT_REASON.NOT_ACTIVATED &&
            disabled.received.length === 0 &&
            describeAlertPosture({ transport: disabled })
                .posture === ALERT_POSTURE.CONFIGURED_DISABLED;
    })(),
    "presence is not permission - one env var must not flip a "
    + "deployment into paging people");

check("AA10 (B/C) a missing, empty or garbage transport refuses "
    + "safely rather than throwing",
    (await emitOperationalAlert(validRequest)).status ===
        ALERT_DELIVERY.NOT_CONFIGURED &&
    (await emitOperationalAlert(validRequest, { transport: {} }))
        .status === ALERT_DELIVERY.NOT_CONFIGURED &&
    (await emitOperationalAlert(validRequest, { transport: null }))
        .status === ALERT_DELIVERY.NOT_CONFIGURED);

// ---- PHASE 6: THE PRODUCTION DEFAULT IS TRUTHFUL ----
check("AA11 (O) production default: NOT_IMPLEMENTED / "
    + "NOT_CONFIGURED, and NEVER SENT",
    (() => {
        const posture = describeAlertPosture();

        return posture.externalAlertDelivery === "NOT_IMPLEMENTED" &&
            posture.alertTransport === "NOT_CONFIGURED" &&
            posture.posture === ALERT_POSTURE.NOT_CONFIGURED &&
            posture.deliveryStatus ===
                ALERT_DELIVERY.NOT_CONFIGURED &&
            posture.durable === false &&
            NullAlertTransport.isConfigured() === false &&
            NullAlertTransport.isActivated() === false;
    })());

check("AA11b the null transport NEVER reports SENT",
    (await NullAlertTransport.send({})).status ===
        ALERT_DELIVERY.NOT_CONFIGURED,
    "a no-op reporting success is how 'alerting is done' gets "
    + "believed");

// ---- PHASE 4: RECONCILIATION REMAINS AUTHORITATIVE ----
check("AA12 (S) an alert outcome cannot change a reconciliation "
    + "outcome - the contract holds no reconciliation state and "
    + "is not wired into the sweep",
    !/noteReconciliationCompleted|recordReconciliationFindings|reconcileWallets|completeRun|beginRun/
        .test(alertCode) &&
    !/emitOperationalAlert/.test(serverCode),
    "alert delivery is a side effect of REPORTING an outcome, "
    + "never an input to deciding one");

// ---- PHASE 2/10: THE OUTPUT ALLOWLIST ----
const narrowedEvent = toAlertEvent(validRequest);

check("AA13 (E) the emitted event is EXACTLY the declared "
    + "allowlist, and frozen",
    JSON.stringify(Object.keys(narrowedEvent).sort()) ===
        JSON.stringify([...ALERT_FIELDS].sort()) &&
    Object.isFrozen(narrowedEvent) &&
    isDeliverableEvent(narrowedEvent) === true,
    JSON.stringify(Object.keys(narrowedEvent)));

check("AA13b the CP191 COUNTS did not survive the narrowing - a "
    + "transport is told less, not more",
    narrowedEvent.attempted === undefined &&
    narrowedEvent.failed === undefined &&
    narrowedEvent.consecutiveFailures === undefined);

check("AA14 (G) no emitted or posture field is a money, secret "
    + "or payload field",
    (() => {
        const FORBIDDEN = new Set([
            "address", "metadata", "payload", "raw", "token",
            "secret", "credential", "mnemonic", "password",
            "balance", "amount", "available", "locked", "wallet",
            "escrow", "withdrawal", "deposit", "body", "url",
            "endpoint", "destination"
        ]);

        const offends = (keys) => keys.filter((key) => key
            .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
            .toLowerCase().split(/\s+/)
            .some((word) => FORBIDDEN.has(word)));

        return offends([...ALERT_FIELDS]).length === 0 &&
            offends([...POSTURE_FIELDS]).length === 0 &&
            // and the detector bites
            offends(["walletBalance", "webhookUrl", "apiToken"])
                .length === 3;
    })());

// ---- PHASE 9 / 10 P,Q,R: THE STATIC GUARANTEES ----
check("AA15 (P) the contract makes NO outbound request and "
    + "imports NOTHING",
    (alertSource.match(/^import [\s\S]*?;$/gm) || []).length === 0 &&
    !/fetch\(|axios|https?\.request|net\.|dgram|undici|got\(/
        .test(alertCode));

check("AA16 (Q) it reads NO credential - the only process.env "
    + "read is the production refusal on the test-only reset",
    (() => {
        const reads = alertCode.match(/process\.env\.\w+/g) || [];

        return reads.length === 1 &&
            reads[0] === "process.env.NODE_ENV" &&
            !/apiKey|api_key|privateKey|mnemonic|webhook|bearer|secret/i
                .test(alertCode);
    })(),
    JSON.stringify(alertCode.match(/process\.env\.\w+/g)));

check("AA17 (R) it imports no payout provider, wallet, escrow "
    + "or settlement module",
    !/WalletService|EscrowService|MatchSettlement|MatchVoidService|payoutProvider|WithdrawalService/
        .test(alertSource));

check("AA18 (O) the TEST transport is unreachable from "
    + "production - nothing outside server/tests references it",
    (() => {
        const referrers = [];

        const walk = (dir) => {
            for (const entry of fs.readdirSync(
                path.join(REPO_ROOT, dir), { withFileTypes: true })) {

                const rel = `${dir}/${entry.name}`;

                if (entry.isDirectory()) {
                    if (entry.name !== "tests" &&
                        entry.name !== "node_modules") {
                        walk(rel);
                    }
                    continue;
                }

                if (entry.name.endsWith(".js") &&
                    /RecordingAlertTransport/
                        .test(executable(read(rel)))) {
                    referrers.push(rel);
                }

            }
        };

        walk("server");

        return referrers.length === 0;
    })(),
    "and there is no registry or env var that could name one");

check("AA18b there is no transport REGISTRY or name lookup a "
    + "string could select",
    !/TRANSPORTS\s*[=[{]|registry|resolveTransport|transportByName/i
        .test(alertCode),
    "a transport is passed as an argument or it is the null one");

// ---- NON-VACUITY ----
check("AA19 the scanners would CATCH an injected outbound call, "
    + "credential read and payout import",
    /fetch\(/.test(`${alertCode}\nawait fetch("https://x");`) &&
    /process\.env\.ALERT_TOKEN/
        .test(`${alertCode}\nprocess.env.ALERT_TOKEN;`) &&
    /payoutProvider/.test(
        `${alertSource}\nimport p from "../payments/payoutProvider.js";`) &&
    !/fetch\(/.test(alertCode));

check("AA20 (T) the automated payout gate is untouched by all of it",
    WITHDRAWAL_SEND_IMPLEMENTED === true &&
    resolveProvider() === NullPayoutProvider &&
    isSendAvailable() === false &&
    PAYOUT_MAX_ATTEMPTS === 12);

console.log(`\n  ${passed} passed, ${failed} failed\n`);

if (failed > 0) {
    console.log(
        "  CP191's claim is that a reconciliation failure is\n" +
        "  VISIBLE and BOUNDED. A failure above means it is not.\n");
}

process.exit(failed === 0 ? 0 : 1);
