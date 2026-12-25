// ============================================================
// OPERATIONAL ALERT CONTRACT - PRIVACY, IDENTITY, ISOLATION
// ============================================================
//
// CP209. CP193 built this contract and hardened it against five
// defects it found in CP192. What it never got was a suite of its
// own: the contract was exercised incidentally by the signal,
// HTTP and run-history suites, and its privacy boundary,
// identity determinism, timeout and failure isolation were never
// asserted directly.
//
// This is that suite. It VERIFIES the existing contract - it does
// not redefine it. Where a vocabulary is checked, the check reads
// the contract's own exported constant rather than a copy, so a
// future change to the contract fails this suite instead of
// silently disagreeing with it.
//
// ---- WHAT THIS SUITE IS NOT EVIDENCE OF ----
//
// RecordingAlertTransport is a TEST SINK. Nothing here sends an
// external notification, reaches a real service, or proves an
// alert arrived anywhere. External delivery remains
// NOT_IMPLEMENTED, and the posture assertions below are written
// to fail if that ever stops being true by accident.
//
// ---- NO DATABASE, NO NETWORK ----
//
// Run: node server/tests/OperationalAlertContractTest.js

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

console.log("\nOPERATIONAL ALERT CONTRACT\n");

const A = await import("../reconciliation/OperationalAlertContract.js");
const S = await import("../reconciliation/AlertSink.js");
const OS = await import("../reconciliation/ReconciliationOperationalState.js");
const { createRecordingAlertTransport } =
    await import("./support/RecordingAlertTransport.js");

const {
    ALERT_DELIVERY, ALERT_REASON, ALERT_POSTURE, ALERTABLE_SIGNALS,
    ALERT_FIELDS, ACCEPTED_REQUEST_FIELDS, FIELD_LIMITS,
    TRANSPORT_TIMEOUT_MS, POSTURE_FIELDS,
    validateAlertRequest, alertIdFor, toAlertEvent,
    isDeliverableEvent, emitOperationalAlert, describeAlertPosture,
    NullAlertTransport, __resetAlertCounters
} = A;

const SIGNAL = ALERTABLE_SIGNALS[0];

const valid = () => ({
    event: SIGNAL,
    severity: "CRITICAL",
    health: "RECONCILIATION_PERSISTENCE_FAILURE",
    outcome: "PERSISTENCE_FAILURE",
    classification: "PERSISTENCE",
    runId: "11111111-2222-4333-8444-555555555555",
    occurredAt: new Date().toISOString()
});

__resetAlertCounters();

// ============================================================
section("A. posture - production must remain unarmed");
// ============================================================

check("A1 external delivery is NOT_IMPLEMENTED",
    describeAlertPosture({}).externalAlertDelivery ===
        ALERT_POSTURE.NOT_IMPLEMENTED,
    JSON.stringify(describeAlertPosture({})));

check("A2 transport is NOT_CONFIGURED",
    describeAlertPosture({}).alertTransport ===
        ALERT_POSTURE.NOT_CONFIGURED);

check("A3 nothing in the repository produces CONFIGURED",
    (() => {
        // A registered+configured transport that was never
        // ACTIVATED must land in CONFIGURED_DISABLED, not
        // CONFIGURED. Presence is not permission.
        const t = createRecordingAlertTransport({ mode: "success" });

        const posture = describeAlertPosture({
            transport: { ...t, isConfigured: () => true,
                isActivated: () => false }
        });

        return posture.posture === ALERT_POSTURE.CONFIGURED_DISABLED;
    })(),
    JSON.stringify(describeAlertPosture({})));

check("A4 the posture envelope is a closed field list",
    (() => {
        const posture = describeAlertPosture({});
        return Object.keys(posture)
            .every((k) => POSTURE_FIELDS.includes(k));
    })(),
    JSON.stringify(Object.keys(describeAlertPosture({}))));

check("A5 the posture carries no URL, token, secret or "
    + "destination",
    !/https?:\/\/|token|secret|webhook|url|credential|destination/i
        .test(JSON.stringify(describeAlertPosture({}))));

check("A6 NullAlertTransport is neither configured nor activated",
    NullAlertTransport.isConfigured() === false &&
    NullAlertTransport.isActivated() === false);

// ============================================================
section("B. deterministic identity");
// ============================================================

// alertIdFor uses Date.parse(occurredAt), so it takes an ISO
// STRING. An earlier version passed epoch milliseconds: every
// call returned null, and "same bucket -> same id" passed as
// null === null while proving nothing.
const iso = (ms) => new Date(ms).toISOString();
const BASE = Date.parse("2026-09-17T12:00:00.000Z");
const T0 = iso(BASE);

check("B0 NON-VACUITY: alertIdFor returns a real id, not null",
    typeof alertIdFor(SIGNAL, T0) === "string" &&
    alertIdFor(SIGNAL, T0).startsWith("alert::"),
    String(alertIdFor(SIGNAL, T0)));

check("B1 the same signal in the same 15-minute bucket yields the "
    + "same id",
    alertIdFor(SIGNAL, T0) === alertIdFor(SIGNAL, iso(BASE + 60_000)) &&
    alertIdFor(SIGNAL, T0) !== null);

check("B2 a different bucket yields a different id",
    alertIdFor(SIGNAL, T0) !== alertIdFor(SIGNAL, iso(BASE + 900_000)));

check("B3 a different signal yields a different id",
    alertIdFor(ALERTABLE_SIGNALS[0], T0) !==
        alertIdFor(ALERTABLE_SIGNALS[1], T0));

check("B4 every alertable signal produces a distinct id in one "
    + "bucket",
    new Set(ALERTABLE_SIGNALS.map((s) => alertIdFor(s, T0))).size ===
        ALERTABLE_SIGNALS.length);

check("B5 a separator-bearing signal cannot forge another id",
    (() => {
        // alertIdFor("A::1") used to interpolate into
        // alert::A::1::<bucket>, ambiguous with signal "A" in
        // bucket 1. The closed vocabulary is what shuts this.
        const forged = alertIdFor("A::1", T0);
        const real = ALERTABLE_SIGNALS.map((s) => alertIdFor(s, T0));

        return forged === null || !real.includes(forged);
    })(),
    String(alertIdFor("A::1", T0)));

check("B6 an unknown signal is refused, not interpolated",
    alertIdFor("MADE_UP_SIGNAL", T0) === null ||
    validateAlertRequest({ ...valid(), event: "MADE_UP_SIGNAL" })
        .ok === false);

check("B7 the CALLER cannot supply alertId",
    (() => {
        const r = validateAlertRequest({
            ...valid(), alertId: "alert::FORGED::1" });

        // alertId is not an accepted request field, so the
        // request must be refused outright.
        return r.ok === false &&
            r.reason === ALERT_REASON.UNKNOWN_FIELD;
    })(),
    JSON.stringify(validateAlertRequest({
        ...valid(), alertId: "x" })));

check("B8 the id produced by toAlertEvent matches alertIdFor",
    (() => {
        const req = { ...valid(), occurredAt: T0 };
        const e = toAlertEvent(req);
        return e !== null && e.alertId === alertIdFor(SIGNAL, T0);
    })(),
    JSON.stringify(toAlertEvent({ ...valid(), occurredAt: T0 })));

// ============================================================
section("C. privacy - the boundary refuses, it does not drop");
// ============================================================

const LEAKY = {
    apiKey: "sk_live_abcdefghijklmnop",
    password: "hunter2",
    token: "eyJhbGciOiJIUzI1NiJ9.a.b",
    bearer: "Bearer abc",
    privateKey: "-----BEGIN PRIVATE KEY-----",
    webhookSecret: "whsec_abcdefghijklmnop",
    walletAddress: "TXYZa1b2c3d4e5f6g7h8i9j0k1l2m3n4o5",
    evmAddress: "0x1234567890abcdef1234567890abcdef12345678",
    seedPhrase: "abandon ability able about above absent",
    DATABASE_URL: "postgres://u:p@h/db",
    authorization: "Bearer abc",
    cookie: "session=abc",
    url: "https://example.com/hook",
    query: "?token=abc",
    body: "{\"secret\":1}",
    metadata: { anything: true },
    walletBalance: 1000,
    amount: 5000,
    userId: "8f14e45f-ceea-467a-9f42-1f9a0d4b2c33",
    withdrawalId: "b2c33f14-ceea-467a-9f42-8f1e45fd0d4b"
};

for (const [field, value] of Object.entries(LEAKY)) {
    check(`C ${field} is REFUSED as an unknown field`,
        (() => {
            const r = validateAlertRequest({ ...valid(),
                [field]: value });
            return r.ok === false &&
                r.reason === ALERT_REASON.UNKNOWN_FIELD;
        })(),
        JSON.stringify(validateAlertRequest({ ...valid(),
            [field]: value })));
}

check("C-NONVACUOUS a clean request is ACCEPTED",
    validateAlertRequest(valid()).ok === true,
    JSON.stringify(validateAlertRequest(valid())));

check("C-REASON the refusal names a CATEGORY, never the value",
    (() => {
        const r = validateAlertRequest({ ...valid(),
            apiKey: "sk_live_SENTINEL_VALUE" });

        return JSON.stringify(r).includes("SENTINEL_VALUE") === false;
    })(),
    "an error that echoed the field would itself be the leak");

check("C-OUT the emitted event carries ONLY ALERT_FIELDS",
    (() => {
        const e = toAlertEvent(valid());
        return e && Object.keys(e)
            .every((k) => ALERT_FIELDS.includes(k));
    })(),
    JSON.stringify(Object.keys(toAlertEvent(valid()) || {})));

check("C-SUMMARY summary is GENERATED, never caller text",
    !ACCEPTED_REQUEST_FIELDS.includes("summary") &&
    ALERT_FIELDS.includes("summary"),
    "a free-text field headed for a third party is a leak channel");

check("C-KNOWN known-but-not-forwarded fields are accepted and "
    + "still not emitted",
    (() => {
        const r = validateAlertRequest({ ...valid(),
            attempted: 3, opened: 1, failed: 2 });

        const e = toAlertEvent({ ...valid(),
            attempted: 3, opened: 1, failed: 2 });

        return r.ok === true &&
            e.attempted === undefined &&
            e.opened === undefined &&
            e.failed === undefined;
    })());

// ============================================================
section("D. bounded strings");
// ============================================================

check("D1 an over-long field is refused",
    (() => {
        const r = validateAlertRequest({ ...valid(),
            severity: "X".repeat(FIELD_LIMITS.SEVERITY + 1) });

        return r.ok === false &&
            r.reason === ALERT_REASON.FIELD_TOO_LONG;
    })());

check("D2 a 100 000-character field cannot reach an alertId",
    (() => {
        const huge = "X".repeat(100_000);
        const e = toAlertEvent({ ...valid(), severity: huge });

        return e === null ||
            (e.alertId.length < 200 && !e.alertId.includes(huge));
    })());

check("D3 every limit is enforced, not merely declared",
    Object.entries({
        severity: FIELD_LIMITS.SEVERITY,
        health: FIELD_LIMITS.HEALTH,
        outcome: FIELD_LIMITS.OUTCOME,
        classification: FIELD_LIMITS.CLASSIFICATION
    }).every(([field, limit]) =>
        validateAlertRequest({ ...valid(),
            [field]: "X".repeat(limit + 1) }).ok === false));

// ============================================================
section("E. prototype safety");
// ============================================================

check("E1 an INHERITED field is not read",
    (() => {
        const parent = { event: ALERTABLE_SIGNALS[1] };
        const child = Object.create(parent);
        child.event = SIGNAL;
        child.severity = "CRITICAL";

        const e = toAlertEvent(child);

        return e === null || e.signal === SIGNAL;
    })(),
    "reading through the prototype chain is the CP167 hazard");

check("E2 an inherited LEAKY field cannot smuggle a value out",
    (() => {
        const parent = { apiKey: "sk_live_INHERITED_SENTINEL" };
        const child = Object.create(parent);
        Object.assign(child, valid());

        const e = toAlertEvent(child);

        return !JSON.stringify(e || {}).includes("INHERITED_SENTINEL");
    })());

check("E3 prototype keys are not accepted request fields",
    ["__proto__", "constructor", "prototype", "toString"]
        .every((k) => !ACCEPTED_REQUEST_FIELDS.includes(k)));

check("E4 a polluted Object.prototype does not open a field",
    (() => {
        Object.prototype.injectedField = "POLLUTION_SENTINEL";

        try {
            const e = toAlertEvent(valid());
            return !JSON.stringify(e || {})
                .includes("POLLUTION_SENTINEL");
        } finally {
            delete Object.prototype.injectedField;
        }
    })());

// ============================================================
section("F. delivery outcomes through the real emit path");
// ============================================================

const emit = async (mode, extra = {}) => {
    __resetAlertCounters();
    const transport = createRecordingAlertTransport({ mode, ...extra });
    const result = await emitOperationalAlert(valid(), { transport });
    return { result, transport };
};

check("F1 no transport -> NOT_CONFIGURED / NO_TRANSPORT",
    (() => {
        __resetAlertCounters();
        return true;
    })() && (await (async () => {
        const r = await emitOperationalAlert(valid());
        return r.status === ALERT_DELIVERY.NOT_CONFIGURED &&
            r.reason === ALERT_REASON.NO_TRANSPORT &&
            r.delivered === false;
    })()));

check("F2 a successful transport -> SENT",
    (await (async () => {
        const { result, transport } = await emit("success");
        return result.status === ALERT_DELIVERY.SENT &&
            result.delivered === true &&
            transport.received.length === 1;
    })()));

check("F3 rejection -> FAILED / TRANSPORT_REJECTED",
    (await (async () => {
        const { result } = await emit("reject");
        return result.status === ALERT_DELIVERY.FAILED &&
            result.reason === ALERT_REASON.TRANSPORT_REJECTED &&
            result.delivered === false;
    })()));

check("F4 a throwing transport -> FAILED / TRANSPORT_THREW",
    (await (async () => {
        const { result } = await emit("throw");
        return result.status === ALERT_DELIVERY.FAILED &&
            result.reason === ALERT_REASON.TRANSPORT_THREW;
    })()));

// The recording transport's "throw" mode deliberately puts a
// webhook URL, a bearer token and an api_key into its error
// message - because a transport's error text is the most likely
// place a real credential ends up, and the contract must not
// carry it outward.
check("F4b a THROWING transport's error text does not reach the "
    + "result",
    (await (async () => {
        const { result } = await emit("throw");
        const s = JSON.stringify(result);

        return !s.includes("T0K3N_abc123") &&
            !s.includes("sk_live_9999") &&
            !s.includes("eyJhbGciOiJIUzI1NiJ9") &&
            !s.includes("alerts.invalid");
    })()),
    "a transport error message is not a vocabulary this contract "
    + "controls");

check("F4c CONTROL: those sentinels really are in the thrown "
    + "error",
    (await (async () => {
        const t = createRecordingAlertTransport({ mode: "throw" });
        try {
            await t.send({ alertId: "x" });
            return false;
        } catch (error) {
            return error.message.includes("sk_live_9999") &&
                error.message.includes("T0K3N_abc123");
        }
    })()),
    "otherwise F4b passes because there was nothing to leak");

check("F5 a malformed result -> FAILED / MALFORMED_RESULT",
    (await (async () => {
        const { result } = await emit("malformed");
        return result.status === ALERT_DELIVERY.FAILED &&
            result.reason === ALERT_REASON.MALFORMED_RESULT;
    })()));

check("F6 an undefined result -> FAILED, not a false SENT",
    (await (async () => {
        const { result } = await emit("undefined");
        return result.status === ALERT_DELIVERY.FAILED;
    })()),
    "a no-op transport must never report success");

check("F7 an unconfigured transport is not used",
    (await (async () => {
        __resetAlertCounters();
        const t = createRecordingAlertTransport({ mode: "success" });
        const r = await emitOperationalAlert(valid(), {
            transport: { ...t, isConfigured: () => false }
        });
        return r.delivered === false && t.received.length === 0;
    })()));

check("F8 a configured but NOT ACTIVATED transport is not used",
    (await (async () => {
        __resetAlertCounters();
        const t = createRecordingAlertTransport({ mode: "success" });
        const r = await emitOperationalAlert(valid(), {
            transport: { ...t,
                isConfigured: () => true,
                isActivated: () => false }
        });
        return r.delivered === false &&
            r.reason === ALERT_REASON.NOT_ACTIVATED &&
            t.received.length === 0;
    })()),
    "presence is not permission");

check("F9 an invalid request never reaches the transport",
    (await (async () => {
        __resetAlertCounters();
        const t = createRecordingAlertTransport({ mode: "success" });
        const r = await emitOperationalAlert(
            { ...valid(), apiKey: "sk_live_x" }, { transport: t });

        return r.delivered === false && t.received.length === 0;
    })()),
    "validation happens BEFORE any transport is touched");

// ============================================================
section("G. timeout is bounded and does not wedge anything");
// ============================================================

check("G1 TRANSPORT_TIMEOUT_MS is 5000",
    TRANSPORT_TIMEOUT_MS === 5_000);

check("G2 a transport that NEVER settles resolves to a bounded "
    + "failure",
    (await (async () => {
        __resetAlertCounters();
        const t = createRecordingAlertTransport({ mode: "hang" });
        const started = Date.now();

        const r = await emitOperationalAlert(valid(), {
            transport: t, timeoutMs: 120
        });

        const elapsed = Date.now() - started;
        console.log(`        hung transport resolved in ${elapsed}ms`);

        return r.status === ALERT_DELIVERY.FAILED &&
            r.reason === ALERT_REASON.TRANSPORT_TIMEOUT &&
            elapsed < 3000;
    })()),
    "a permanently pending transport must never wedge reconciliation");

check("G3 a later alert still works after a timeout",
    (await (async () => {
        const t = createRecordingAlertTransport({ mode: "hang" });
        await emitOperationalAlert(valid(), {
            transport: t, timeoutMs: 60 });

        const ok = createRecordingAlertTransport({ mode: "success" });
        const r = await emitOperationalAlert(valid(), {
            transport: ok });

        return r.status === ALERT_DELIVERY.SENT;
    })()));

// ============================================================
section("H. the CP209 sink - reconciliation cannot be harmed");
// ============================================================

check("H1 the sink's alertable list equals the contract's",
    (() => {
        const src = executable(
            read("server/reconciliation/AlertSink.js"));
        return /ALERTABLE_SIGNALS/.test(src) &&
            !/RECONCILIATION_PERSISTENCE_FAILURE["']/.test(src);
    })(),
    "restated by import, not by a hand-copied literal");

check("H2 the base sink runs FIRST and always",
    (() => {
        S.__resetAlertSink();
        const seen = [];
        const sink = S.createAlertingSink((e) => seen.push(e.event));

        sink({ event: SIGNAL, severity: "CRITICAL" });

        return seen.length === 1 && seen[0] === SIGNAL;
    })());

check("H3 a non-alertable event is skipped, base sink still ran",
    (() => {
        S.__resetAlertSink();
        const seen = [];
        const sink = S.createAlertingSink((e) => seen.push(e.event));

        sink({ event: "RECONCILIATION_STARTED" });

        const d = S.describeAlertSink();
        return seen.length === 1 && d.offered === 0 &&
            d.skippedNotAlertable === 1;
    })());

check("H4 a THROWING base sink is contained by emitSignal",
    (() => {
        const sink = S.createAlertingSink(() => {
            throw new Error("base sink exploded");
        });

        // emitSignal wraps sink invocation; it must return false
        // rather than propagate.
        const ok = OS.emitSignal({ event: SIGNAL }, sink);

        return ok === false;
    })(),
    "reconciliation must survive a broken sink");

check("H5 a hanging transport does not block the sink's caller",
    (() => {
        S.__resetAlertSink();
        const t = createRecordingAlertTransport({ mode: "hang" });
        const sink = S.createAlertingSink(() => {}, { transport: t });

        const started = Date.now();
        sink({ event: SIGNAL, severity: "CRITICAL" });
        const elapsed = Date.now() - started;

        console.log(`        sink returned in ${elapsed}ms with a `
            + "hung transport");

        return elapsed < 100;
    })(),
    "the signal path must not await a transport");

check("H6 the sink forwards an ALLOWLIST, never a spread",
    (() => {
        const src = executable(
            read("server/reconciliation/AlertSink.js"));

        return !/\.\.\.event/.test(src) &&
            /hasOwnProperty\.call\(event/.test(src);
    })(),
    "a spread would forward whatever a future CP adds");

check("H7 describeAlertSink exposes counters only",
    (() => {
        const d = S.describeAlertSink();
        return Object.keys(d).every((k) => ["offered",
            "skippedNotAlertable", "sinkFailures", "lastStatus",
            "lastReason", "durable"].includes(k)) &&
            !/https?:\/\/|token|secret/i.test(JSON.stringify(d));
    })());

// ============================================================
section("I. no outbound network anywhere in the alert path");
// ============================================================

for (const file of [
    "server/reconciliation/OperationalAlertContract.js",
    "server/reconciliation/AlertSink.js"
]) {

    const code = executable(read(file));

    check(`I ${path.basename(file)} performs no network I/O`,
        !/(?<![.\w])fetch\s*\(|(?<![.\w])axios\b|undici|\bhttps?\s*\.\s*(request|get)\s*\(|nodemailer|smtp|new\s+WebSocket/i
            .test(code));

    check(`I ${path.basename(file)} names no alert vendor`,
        !/slack|discord|telegram|pagerduty|sendgrid|mailgun|twilio/i
            .test(code));

    check(`I ${path.basename(file)} reads no credential from the `
        + "environment",
        !/process\.env\.[A-Z_]*(TOKEN|SECRET|KEY|WEBHOOK|PASSWORD)/
            .test(code));
}

check("I-NONVACUOUS those scans CAN fire",
    /(?<![.\w])fetch\s*\(/.test("const x = fetch('/a');") &&
    /slack/i.test("slackWebhook"),
    "otherwise the three above pass on any file");

// ============================================================
section("J. money and metrics are untouched");
// ============================================================

const pay = await import("../config/payments.js");
const prov = await import("../payments/payoutProvider.js");

check("J1 the alert path cannot move money - no wallet, escrow or "
    + "payout import",
    ["server/reconciliation/OperationalAlertContract.js",
        "server/reconciliation/AlertSink.js"]
        .every((f) => !/WalletService|EscrowService|SettlementService|payoutProvider|resolveProvider/
            .test(executable(read(f)))));

check("J2 the money gate is unchanged after every alert path "
    + "above ran",
    pay.WITHDRAWAL_SEND_IMPLEMENTED === true &&
    prov.resolveProvider() === prov.NullPayoutProvider &&
    prov.isSendAvailable() === false);

check("J3 alert delivery cannot mutate metric vocabulary",
    (await (async () => {
        const M = await import("../operations/OperationalMetrics.js");
        const before = M.maxSeriesBound();
        const beforeSeries = M.seriesCount();

        await emit("success");
        await emit("reject");
        await emitOperationalAlert(valid(), {
            transport: createRecordingAlertTransport({ mode: "hang" }),
            timeoutMs: 50
        });

        return M.maxSeriesBound() === before &&
            M.seriesCount() === beforeSeries;
    })()),
    "alerting observes state; it is not an authority over metrics");

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
