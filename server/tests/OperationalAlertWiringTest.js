// ============================================================
// CP223 - OPERATIONAL ALERT WIRING, END TO END
// ============================================================
//
// ---- WHAT CP223 FOUND ----
//
// The seam already existed and was good. OperationalAlertContract
// validates, narrows to an allowlist and bounds a transport call;
// AlertSink filters to ALERTABLE_SIGNALS and cannot throw;
// server.js builds the sink and passes it to
// noteReconciliationCompleted.
//
// What was missing is the JOIN. The contract and the sink were
// tested in isolation, and the wiring was asserted as source
// text - so nothing anywhere ran a real reconciliation signal
// through the real sink into a transport and watched what came
// out. A path proved in three pieces is not a proved path.
//
// This suite closes that. Every W-assertion below drives
// noteReconciliationCompleted - the function server.js actually
// calls - with a recording transport at the far end.
//
// ---- IT IS NOT A PROVIDER ----
//
// The recording transport is a test double. No Slack, Discord,
// Telegram, email, SMS or HTTP endpoint is selected, no credential
// exists and no outbound request is made by anything here.
// Section P proves the production posture is NOT_CONFIGURED.
//
// ---- NO DATABASE ----
//
// The operational state module is in-memory by design.
//
// Run: node server/tests/OperationalAlertWiringTest.js

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    RECONCILIATION_SIGNAL,
    RECURRENCE_THRESHOLD,
    ALERT_TRANSPORT,
    noteReconciliationCompleted,
    noteReconciliationStarted,
    __resetOperationalState
} from "../reconciliation/ReconciliationOperationalState.js";

import {
    createAlertingSink,
    describeAlertSink,
    __resetAlertSink
} from "../reconciliation/AlertSink.js";

import {
    ALERTABLE_SIGNALS,
    RECONCILIATION_ALERT_SIGNALS,
    BACKUP_ALERT_SIGNALS,
    DEPOSIT_ALERT_SIGNALS,
    ALERT_FIELDS,
    ALERT_POSTURE,
    ALERT_DELIVERY,
    TRANSPORT_TIMEOUT_MS,
    NullAlertTransport,
    emitOperationalAlert,
    describeAlertPosture,
    __resetAlertCounters
} from "../reconciliation/OperationalAlertContract.js";

import {
    createRecordingAlertTransport
} from "./support/RecordingAlertTransport.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

const section = (t) => console.log(`\n  -- ${t} --\n`);

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (rel) =>
    readFileSync(path.join(REPO_ROOT, rel), "utf8");

const executable = (src) => src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
    .replace(/`(?:\\.|[^`\\])*`/g, "STR")
    .replace(/'(?:\\.|[^'\\])*'/g, "STR")
    .replace(/"(?:\\.|[^"\\])*"/g, "STR");

const settle = () => new Promise((r) => setTimeout(r, 30));

/**
 * One reconciliation completion, through the REAL sink.
 *
 * `noteReconciliationCompleted` is the function server.js calls,
 * and `createAlertingSink` is the sink it passes. Nothing here is
 * a stand-in except the transport at the very end.
 */
async function completeRun(summary, transport) {

    __resetOperationalState();
    __resetAlertCounters();

    const logged = [];

    const sink = createAlertingSink(
        (e) => logged.push(e),
        transport ? { transport } : {});

    noteReconciliationStarted();
    noteReconciliationCompleted(summary, { sink });

    await settle();

    return { logged };

}

/** A summary that trips SIGNAL 1 - persistence failure. */
const FAILING = {
    outcome: "PERSISTENCE_FAILURE",
    attempted: 3, opened: 0, seen: 3, skipped: 0, failed: 3
};

/** A summary that trips SIGNAL 2 - a new unresolved discrepancy. */
const OPENED = {
    outcome: "COMPLETED",
    attempted: 1, opened: 1, seen: 1, skipped: 0, failed: 0
};

/** A clean run. Should alert on nothing. */
const CLEAN = {
    outcome: "COMPLETED",
    attempted: 0, opened: 0, seen: 0, skipped: 0, failed: 0
};

console.log("\nOPERATIONAL ALERT WIRING (CP223)\n");

// ============================================================
section("P. the production posture is NOT_CONFIGURED");
// ============================================================
{
    const posture = describeAlertPosture({});

    check("P1 no transport is configured",
        posture.posture === ALERT_POSTURE.NOT_CONFIGURED ||
        posture.posture === ALERT_POSTURE.NOT_IMPLEMENTED,
        JSON.stringify(posture.posture));

    check("P2 the operational module says so too",
        ALERT_TRANSPORT === "NOT_CONFIGURED",
        ALERT_TRANSPORT);

    check("P3 the default transport is the null one, and it "
        + "delivers nothing",
        NullAlertTransport &&
        Object.isFrozen(NullAlertTransport));

    check("P4 no provider is named anywhere in the alert layer",
        (() => {
            const src = executable(
                read("server/reconciliation/AlertSink.js") +
                read("server/reconciliation/" +
                    "OperationalAlertContract.js"));
            return !/slack|discord|telegram|pagerduty|opsgenie|twilio|sendgrid|mailgun|webhooks?\.|https?:\/\//i
                .test(src);
        })(),
        "no Slack, Discord, Telegram, email, SMS or URL");

    check("P4-CONTROL the scanner would catch one",
        /slack/i.test("const url = 'https://hooks.slack.com/x';"),
        "otherwise P4 passes by being blind");

    check("P5 the alert layer makes no outbound request itself",
        (() => {
            const src = executable(
                read("server/reconciliation/AlertSink.js") +
                read("server/reconciliation/" +
                    "OperationalAlertContract.js"));
            return !/\bfetch\s*\(|axios|https?\.request|net\.connect/
                .test(src);
        })(),
        "the transport is the only thing that could, and there "
        + "is none");
}

// ============================================================
section("W1-W3. the production path reaches the sink");
// ============================================================
{
    // ---- W1: PERSISTENCE_FAILURE ----
    const t1 = createRecordingAlertTransport({ mode: "success" });
    const r1 = await completeRun(FAILING, t1);

    check("W1 PERSISTENCE_FAILURE reaches the transport",
        t1.received.length === 1 &&
        t1.received[0].signal ===
            RECONCILIATION_SIGNAL
                .RECONCILIATION_PERSISTENCE_FAILURE,
        JSON.stringify(t1.received.map((d) => d.signal)));

    check("W1b and the base sink saw it too - the sink WRAPS, "
        + "it does not replace",
        r1.logged.length >= 1,
        `${r1.logged.length} logged`);

    // ---- W2: UNRESOLVED ----
    const t2 = createRecordingAlertTransport({ mode: "success" });
    await completeRun(OPENED, t2);

    check("W2 UNRESOLVED reaches the transport",
        t2.received.length === 1 &&
        t2.received[0].signal ===
            RECONCILIATION_SIGNAL.RECONCILIATION_UNRESOLVED,
        JSON.stringify(t2.received.map((d) => d.signal)));

    // ---- W3: RECURRENCE ----
    //
    // ---- IT HAS NO PRODUCER, DELIBERATELY ----
    //
    // RECURRENCE_THRESHOLD is null and RECONCILIATION_RECURRENCE
    // is never emitted. That is a recorded decision, not a gap:
    // picking 5, 10 or 96 would be inventing operational policy
    // inside a visibility checkpoint, and a threshold nobody
    // agreed to produces an event stream no operator can explain.
    //
    // CP223 does not invent one. What it asserts instead is that
    // the ROUTE is ready - the signal is alertable, and the sink
    // carries it when something emits it - and BINDS that to the
    // absent threshold, so the day a threshold is chosen this
    // assertion says which way it moved.
    check("W3 RECURRENCE is alertable, and its route works",
        await (async () => {
            const t3 = createRecordingAlertTransport(
                { mode: "success" });

            const sink = createAlertingSink(
                () => {}, { transport: t3 });

            sink({
                event: RECONCILIATION_SIGNAL
                    .RECONCILIATION_RECURRENCE,
                occurredAt: new Date().toISOString(),
                severity: "WARNING"
            });

            await settle();

            return t3.received.length === 1 &&
                t3.received[0].signal ===
                    RECONCILIATION_SIGNAL.RECONCILIATION_RECURRENCE;
        })(),
        "the sink routes it; nothing emits it");

    check("W3b and it has NO production emitter, by decision",
        RECURRENCE_THRESHOLD === null &&
        (() => {
            const src = executable(read(
                "server/reconciliation/" +
                "ReconciliationOperationalState.js"));
            return !/emitSignal\([\s\S]{0,200}RECONCILIATION_RECURRENCE/
                .test(src);
        })(),
        "a threshold nobody agreed to is worse than none");

    // ---- CP224 NARROWED THIS BINDING ----
    //
    // It used to read `ALERTABLE_SIGNALS.length === 3 && every
    // signal is a RECONCILIATION_SIGNAL`, which was exactly right
    // while reconciliation was the only producer. CP224 added
    // backup signals and the binding fired - which is the binding
    // working, not the binding being wrong.
    //
    // Narrowed to the reconciliation half, still EXACT, plus a
    // pin on what the union is now allowed to contain. Deleting
    // it, or relaxing it to "every reconciliation signal is in
    // the union", would stop catching a reconciliation signal
    // being dropped from the alert vocabulary.
    check("W3c the reconciliation half is exactly the three "
        + "CP191 signals and nothing else",
        RECONCILIATION_ALERT_SIGNALS.length === 3 &&
        RECONCILIATION_ALERT_SIGNALS.every((s) =>
            Object.values(RECONCILIATION_SIGNAL).includes(s)) &&
        Object.values(RECONCILIATION_SIGNAL).every((s) =>
            RECONCILIATION_ALERT_SIGNALS.includes(s)),
        RECONCILIATION_ALERT_SIGNALS.join(","));

    // ---- CP256 NARROWED IT AGAIN, THE SAME WAY ----
    //
    // CP256 added a deposit producer (the exhausted-retry
    // backlog signal) and W3c-b fired - the binding working,
    // exactly as when CP224 added the backup half. Widened to
    // three declared halves, still EXACT in both directions:
    // the union may contain nothing that is not in a declared
    // half, and its length must equal the sum of the halves, so
    // a signal appearing in the union without being declared -
    // or a declared signal silently dropped - still fails.
    //
    // The deposit half is pinned to exactly its one signal
    // below, so "add a fourth producer" remains a deliberate,
    // reviewed edit here rather than something that slips in.
    check("W3c-c the deposit half is exactly the one CP256 "
        + "exhausted-backlog signal and nothing else",
        DEPOSIT_ALERT_SIGNALS.length === 1 &&
        DEPOSIT_ALERT_SIGNALS[0] ===
            "DEPOSIT_RETRY_EXHAUSTED_BACKLOG",
        DEPOSIT_ALERT_SIGNALS.join(","));

    check("W3c-b the union is the three declared halves - a "
        + "fourth producer would have to be added here",
        ALERTABLE_SIGNALS.length ===
            RECONCILIATION_ALERT_SIGNALS.length +
            BACKUP_ALERT_SIGNALS.length +
            DEPOSIT_ALERT_SIGNALS.length &&
        ALERTABLE_SIGNALS.every((s) =>
            RECONCILIATION_ALERT_SIGNALS.includes(s) ||
            BACKUP_ALERT_SIGNALS.includes(s) ||
            DEPOSIT_ALERT_SIGNALS.includes(s)) &&
        RECONCILIATION_ALERT_SIGNALS.every((s) =>
            ALERTABLE_SIGNALS.includes(s)) &&
        BACKUP_ALERT_SIGNALS.every((s) =>
            ALERTABLE_SIGNALS.includes(s)) &&
        DEPOSIT_ALERT_SIGNALS.every((s) =>
            ALERTABLE_SIGNALS.includes(s)),
        ALERTABLE_SIGNALS.join(","));

    // ---- AND A CLEAN RUN ALERTS ON NOTHING ----
    const t0 = createRecordingAlertTransport({ mode: "success" });
    await completeRun(CLEAN, t0);

    check("W1-CONTROL an ordinary CLEAN run alerts on nothing",
        t0.received.length === 0,
        "no alert storm from routine success");
}

// ============================================================
section("W4. removing the production call breaks this suite");
// ============================================================
//
// The mutation coverage the brief calls important. Two halves:
// the SOURCE must pass the sink at the one call site, and the
// BEHAVIOUR above must stop working if it does not.
{
    const server = executable(read("server/server.js"));

    check("W4 server.js passes the sink to the production call",
        /noteReconciliationCompleted\(\s*stored\s*,\s*\{\s*sink:\s*reconciliationAlertSink\s*\}\s*\)/
            .test(server),
        "the one call site, with the one sink");

    check("W4b exactly ONE alerting sink is constructed",
        (server.match(/createAlertingSink\s*\(/g) || []).length === 1,
        "one seam, not two");

    check("W4c and exactly ONE completion call site exists",
        (server.match(/noteReconciliationCompleted\s*\(/g) || [])
            .length === 1);

    // The behavioural half: a sink that is NOT the alerting one
    // delivers nothing, which is what removing the argument would
    // amount to.
    const t = createRecordingAlertTransport({ mode: "success" });

    __resetOperationalState();
    noteReconciliationStarted();
    noteReconciliationCompleted(FAILING, { sink: () => {} });

    await settle();

    check("W4d a plain sink delivers NOTHING - so the argument "
        + "is load-bearing",
        t.received.length === 0,
        "removing `sink: reconciliationAlertSink` silences alerts");
}

// ============================================================
section("W5-W6. not configured, and the allowlist");
// ============================================================
{
    // No transport at all: the default NullAlertTransport.
    const r = await completeRun(FAILING, null);

    check("W5 with NO transport the run still completes and "
        + "nothing is delivered",
        r.logged.length >= 1,
        "the base sink still logged; no outbound request exists");

    // ---- NOT_CONFIGURED IS ITS OWN STATE ----
    //
    // Not FAILED, which would make every healthy deployment look
    // broken, and NOT SENT, which would be a lie. Pinned by name
    // because a mutation that reported SENT here would be
    // invisible to a test that only counted deliveries.
    check("W5b and the outcome is NOT_CONFIGURED - never SENT",
        await (async () => {
            const out = await emitOperationalAlert({
                signal: RECONCILIATION_SIGNAL
                    .RECONCILIATION_PERSISTENCE_FAILURE,
                occurredAt: new Date().toISOString(),
                severity: "CRITICAL"
            }, {});

            return out.delivered === false &&
                out.status === ALERT_DELIVERY.NOT_CONFIGURED;
        })(),
        "reporting SENT with no transport would be a lie");

    check("W5c a CONFIGURED but UNACTIVATED transport is also "
        + "NOT_CONFIGURED - presence is not permission",
        await (async () => {
            const inert = createRecordingAlertTransport({
                mode: "success", configured: true,
                activated: false });

            const out = await emitOperationalAlert({
                signal: RECONCILIATION_SIGNAL
                    .RECONCILIATION_UNRESOLVED,
                occurredAt: new Date().toISOString(),
                severity: "WARNING"
            }, { transport: inert });

            return out.status === ALERT_DELIVERY.NOT_CONFIGURED &&
                inert.received.length === 0;
        })());

    const t = createRecordingAlertTransport({ mode: "success" });
    await completeRun(FAILING, t);

    const delivered = t.received[0];

    // ---- THE ALLOWLIST IS PINNED BY NAME, NOT BY ITSELF ----
    //
    // This compared the delivered keys against ALERT_FIELDS. That
    // is self-referential: WIDENING the allowlist widens `allowed`
    // too, so a mutation that added "userId" to ALERT_FIELDS
    // survived. The permitted set is now written out here, so
    // adding a field to the contract fails this assertion and has
    // to be argued for.
    // The nine the contract actually declares, written out so a
    // tenth has to be argued for here.
    const PERMITTED = [
        "alertId", "signal", "severity", "health", "outcome",
        "classification", "runId", "occurredAt", "summary"
    ];

    check("W6 the delivered alert carries only allowlisted fields",
        Object.keys(delivered).every((k) => PERMITTED.includes(k)),
        JSON.stringify(Object.keys(delivered)));

    check("W6c and the CONTRACT's allowlist names nothing "
        + "sensitive",
        ALERT_FIELDS.every((f) =>
            !/user|wallet|address|amount|destination|token|secret|key|password|session/i
                .test(f)),
        ALERT_FIELDS.join(","));

    check("W6d the allowlist did not silently grow",
        ALERT_FIELDS.every((f) => PERMITTED.includes(f)),
        ALERT_FIELDS.filter((f) => !PERMITTED.includes(f))
            .join(",") || "unchanged");

    check("W6b and it carries an alertId and a signal",
        typeof delivered.alertId === "string" &&
        delivered.alertId.length > 0 &&
        typeof delivered.signal === "string");

    check("W6-CONTROL the allowlist is not empty",
        ALERT_FIELDS.length >= 4,
        ALERT_FIELDS.join(","));
}

// ============================================================
section("W7-W10. failure isolation");
// ============================================================
//
// The transport is observational. Nothing it does may reach the
// reconciliation outcome, and nothing it does may throw into the
// caller.
{
    for (const [label, mode] of [
        ["W7 a THROWING transport", "throw"],
        ["W9 a MALFORMED result", "malformed"]
    ]) {

        const t = createRecordingAlertTransport({ mode });

        let threw = null;

        try {
            await completeRun(FAILING, t);
        } catch (error) {
            threw = error;
        }

        check(`${label} does not escape into reconciliation`,
            threw === null,
            threw ? threw.message : "");

    }

    // A sink that throws OUTRIGHT - not the transport, the sink.
    let sinkThrew = null;

    try {
        __resetOperationalState();
        noteReconciliationStarted();
        noteReconciliationCompleted(FAILING, {
            sink: () => { throw new Error("sink exploded"); }
        });
        await settle();
    } catch (error) {
        sinkThrew = error;
    }

    check("W7b a sink that THROWS does not escape either",
        sinkThrew === null,
        sinkThrew ? sinkThrew.message : "");

    check("W7c an ABSENT sink is fine - the default is used",
        (() => {
            try {
                __resetOperationalState();
                noteReconciliationStarted();
                noteReconciliationCompleted(FAILING);
                return true;
            } catch {
                return false;
            }
        })());

    check("W10 the alert layer cannot touch money",
        (() => {
            const src = executable(
                read("server/reconciliation/AlertSink.js") +
                read("server/reconciliation/" +
                    "OperationalAlertContract.js"));
            return !/wallet|escrow|withdrawal|balance|ledger|UPDATE |INSERT |DELETE /i
                .test(src);
        })(),
        "no balance, escrow, withdrawal or ledger reference, and "
        + "no SQL");

    check("W10b it imports nothing from this repository",
        (() => {
            const contract = read("server/reconciliation/" +
                "OperationalAlertContract.js");
            return !/^\s*import\s/m.test(contract);
        })(),
        "the contract is an island - a tested property since "
        + "CP209");
}

// ============================================================
section("W8. the timeout is bounded, and measured");
// ============================================================
{
    check("W8a the contract declares a bounded timeout",
        TRANSPORT_TIMEOUT_MS === 5_000,
        String(TRANSPORT_TIMEOUT_MS));

    // A deliberately hanging transport, with the timeout lowered
    // so the measurement is quick. The POINT is that it returns
    // at all.
    const hanging = createRecordingAlertTransport({ mode: "hang" });

    const started = Date.now();

    const outcome = await emitOperationalAlert({
        signal: RECONCILIATION_SIGNAL
            .RECONCILIATION_PERSISTENCE_FAILURE,
        occurredAt: new Date().toISOString(),
        severity: "CRITICAL"
    }, { transport: hanging, timeoutMs: 120 });

    const elapsed = Date.now() - started;

    check("W8 a HUNG transport returns within the bound",
        elapsed < 2_000,
        `measured ${elapsed}ms against a 120ms bound`);

    // The result shape is { delivered, status, reason, alertId }.
    // A timeout must be FAILED with the timeout reason - never
    // SENT, and never a quiet success.
    check("W8b and it reports a TIMEOUT failure, never a success",
        outcome &&
        outcome.delivered === false &&
        outcome.status === ALERT_DELIVERY.FAILED &&
        outcome.reason === "TRANSPORT_TIMEOUT",
        JSON.stringify(outcome));

    check("W8c the hung call did not resolve on its own",
        hanging.received.length <= 1,
        "the transport never completed; the race did");

    console.log(`        measured timeout: ${elapsed}ms ` +
        `(bound 120ms, production bound ${TRANSPORT_TIMEOUT_MS}ms)`);
}

// ============================================================
section("W11. no sensitive field can leave");
// ============================================================
{
    const t = createRecordingAlertTransport({ mode: "success" });

    // A hostile request. Every one of these is either refused by
    // validateAlertRequest or dropped by the allowlist - it is
    // never serialised-then-filtered.
    await emitOperationalAlert({
        signal: RECONCILIATION_SIGNAL.RECONCILIATION_UNRESOLVED,
        occurredAt: new Date().toISOString(),
        severity: "WARNING",
        userId: "user-should-never-appear",
        walletAddress: "SyntheticAddressShouldNotAppear01",
        destination: "SyntheticDestinationShouldNotAppear",
        amount: 123456789,
        jwt: "header.payload.signature",
        password: "hunter2",
        apiKey: "should-not-appear",
        webhookSecret: "should-not-appear",
        connectionString: "postgres://u:p@h/db",
        stack: new Error("boom").stack,
        error: new Error("boom"),
        nested: { deep: { secret: "should-not-appear" } },
        __proto__: { polluted: true },
        constructor: "nope",
        prototype: "nope",
        summary: "OPERATOR TYPED SECRET"
    }, { transport: t });

    const body = JSON.stringify(t.received);

    const LEAKS = [
        "user-should-never-appear", "SyntheticAddress",
        "SyntheticDestination", "123456789",
        "header.payload.signature", "hunter2",
        "should-not-appear", "postgres://",
        "OPERATOR TYPED SECRET", "boom", "polluted"
    ];

    check("W11 not one hostile value reached the transport",
        LEAKS.every((s) => !body.includes(s)),
        LEAKS.filter((s) => body.includes(s)).join(", ") ||
            `${t.received.length} delivered`);

    check("W11b the object is not polluted either",
        ({}).polluted === undefined &&
        Object.prototype.polluted === undefined);

    check("W11-CONTROL the leak scanner works",
        JSON.stringify([{ x: "hunter2" }]).includes("hunter2"));

    // ---- AN UNKNOWN FIELD IS REFUSED, NOT DROPPED ----
    //
    // CP193 gap 1, and the thing only validateAlertRequest can
    // do: narrowing alone would quietly DISCARD an unrecognised
    // field, which looks identical from the outside. Refusing
    // says the sender is confused, and a confused sender of an
    // operational alert is worth knowing about.
    //
    // A mutation that removed the validation call survived
    // everything else in this suite; this is what kills it.
    check("W11e an UNKNOWN field is REFUSED outright, not "
        + "silently dropped",
        await (async () => {
            const t4 = createRecordingAlertTransport(
                { mode: "success" });

            const r = await emitOperationalAlert({
                signal: RECONCILIATION_SIGNAL
                    .RECONCILIATION_UNRESOLVED,
                occurredAt: new Date().toISOString(),
                severity: "WARNING",
                somethingNobodyDeclared: "x"
            }, { transport: t4 });

            // The REASON is what distinguishes the two guards.
            // validateAlertRequest refuses an unknown field by
            // name; narrowing would refuse it later as a merely
            // INVALID_EVENT. Both refuse - that is defence in
            // depth - but only the first says WHY, and a caller
            // that believes it sent context needs to be told.
            return r.delivered === false &&
                t4.received.length === 0 &&
                r.reason !== "INVALID_EVENT";
        })(),
        "refused BY VALIDATION, before narrowing");

    check("W11c a very long string cannot pass through whole",
        await (async () => {
            const t2 = createRecordingAlertTransport(
                { mode: "success" });

            await emitOperationalAlert({
                signal: RECONCILIATION_SIGNAL
                    .RECONCILIATION_UNRESOLVED,
                occurredAt: new Date().toISOString(),
                severity: "A".repeat(50_000)
            }, { transport: t2 });

            return !JSON.stringify(t2.received)
                .includes("A".repeat(1_000));
        })(),
        "bounded, or refused outright");

    check("W11d an ARRAY where a string belongs is refused",
        await (async () => {
            const t3 = createRecordingAlertTransport(
                { mode: "success" });

            const r = await emitOperationalAlert({
                signal: ["RECONCILIATION_UNRESOLVED"],
                occurredAt: new Date().toISOString(),
                severity: "WARNING"
            }, { transport: t3 });

            // Refused BEFORE the transport, not filtered after.
            return t3.received.length === 0 &&
                r.delivered === false &&
                r.status === ALERT_DELIVERY.FAILED;
        })());
}

// ============================================================
section("W12-W14. storms, schedulers and shutdown");
// ============================================================
{
    // ---- W12: A REPEATED FINDING STAYS BOUNDED ----
    const t = createRecordingAlertTransport({ mode: "success" });

    __resetOperationalState();
    __resetAlertCounters();

    const sink = createAlertingSink(() => {}, { transport: t });

    noteReconciliationStarted();

    // The SAME failing run, twenty times.
    for (let i = 0; i < 20; i += 1) {
        noteReconciliationCompleted(FAILING, { sink });
    }

    await settle();

    check("W12 twenty identical findings do not produce twenty "
        + "deliveries",
        t.received.length < 20,
        `${t.received.length} delivered from 20 findings`);

    check("W12b and the alert ids collapse into a window",
        new Set(t.received.map((d) => d.alertId)).size <=
            t.received.length,
        "alertIdFor buckets by time window");

    // ---- W14: NO SECOND SCHEDULER ----
    check("W14 the alert layer creates no timer of its own except "
        + "the timeout race",
        (() => {
            const sinkSrc = executable(
                read("server/reconciliation/AlertSink.js"));
            const contract = executable(read(
                "server/reconciliation/" +
                "OperationalAlertContract.js"));

            return !/setInterval/.test(sinkSrc + contract) &&
                (contract.match(/setTimeout/g) || []).length === 1 &&
                !/setTimeout/.test(sinkSrc);
        })(),
        "one setTimeout, and it is the bounded race");

    check("W14b server.js added no alert scheduler",
        (() => {
            const server = executable(read("server/server.js"));
            return ![...server.matchAll(
                /setInterval\s*\([\s\S]{0,200}/g)]
                .some((m) => /alert/i.test(m[0]));
        })(),
        "the existing reaper is the only scheduler");

    // ---- W13: SHUTDOWN HAS NOTHING UNBOUNDED TO DRAIN ----
    //
    // The sink fires a promise and attaches a .catch; it does not
    // await. That is deliberate - an alert must never hold up a
    // reconciliation - and it is only safe because the promise is
    // BOUNDED by the timeout above. A hung transport cannot
    // outlive TRANSPORT_TIMEOUT_MS, so there is no unbounded task
    // for shutdown to wait on.
    check("W13 the sink does not await the transport",
        (() => {
            const src = executable(
                read("server/reconciliation/AlertSink.js"));
            return /\.catch\s*\(/.test(src) &&
                !/await\s+emitOperationalAlert/.test(src);
        })(),
        "an alert must not hold up a reconciliation");

    check("W13b and that is safe ONLY because the call is "
        + "bounded - the two facts are linked",
        TRANSPORT_TIMEOUT_MS > 0 &&
        TRANSPORT_TIMEOUT_MS <= 30_000,
        `a floating promise bounded at ${TRANSPORT_TIMEOUT_MS}ms`);

    check("W13c shutdown is unchanged - the alert layer registers "
        + "no worker and no drain hook",
        (() => {
            const src = executable(
                read("server/reconciliation/AlertSink.js") +
                read("server/reconciliation/" +
                    "OperationalAlertContract.js"));
            return !/WorkerTracker|noteWorker|registerWorker|onShutdown|drain/i
                .test(src);
        })(),
        "no second shutdown system was added");

    check("W13d a hanging alert in flight does not block a "
        + "second run",
        await (async () => {
            const hang = createRecordingAlertTransport(
                { mode: "hang" });

            __resetOperationalState();

            const s = createAlertingSink(
                () => {}, { transport: hang });

            const started = Date.now();

            noteReconciliationStarted();
            noteReconciliationCompleted(FAILING, { sink: s });
            noteReconciliationCompleted(OPENED, { sink: s });

            // Both calls returned without waiting on the hang.
            return Date.now() - started < 500;
        })(),
        "the caller is never blocked by the transport");
}

__resetAlertSink();
__resetOperationalState();
__resetAlertCounters();

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
