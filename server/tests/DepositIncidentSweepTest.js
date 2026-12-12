// ============================================================
// DEPOSIT INCIDENT SWEEP - ADAPTER, NO DATABASE - CP654
// ============================================================
//
// Proves the adapter in server/reconciliation/DepositIncidentSweep.js
// with INJECTED FAKES ONLY: a fake detector, fake recorders, a fake
// lookup and a fake clock. Nothing here connects to PostgreSQL, imports
// the incident store, the discrepancy store or the detector, or can reach
// a provider - the suite imports the adapter and the pure contract and
// reads source files as TEXT. It cannot be skipped: every assertion
// either runs or fails.
//
// DepositIncidentSweepIntegrationTest.js runs the same adapter against
// the real store on the disposable database.
//
// ---- WHAT IT DOES NOT SHOW ----
// That the real detector, store or discrepancy recorder behave: those
// are proved elsewhere, and the integration suite joins them. And it says
// nothing about wiring: the adapter is called by nothing, and this suite
// asserts that.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as S from "../reconciliation/DepositIncidentSweep.js";
import * as C from "../reconciliation/DepositIncidentContract.js";

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (relative) =>
    fs.readFileSync(path.join(ROOT, relative), "utf8");

const withoutComments = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/([^:])\/\/.*$/gm, "$1");

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

console.log("\nDEPOSIT INCIDENT SWEEP - ADAPTER (CP654)\n");

const uuid = () => crypto.randomUUID();

// ------------------------------------------------------------
// fixtures
// ------------------------------------------------------------

const blank = (code, over = {}) => ({
    code, severity: "CRITICAL", userId: null, eventId: null,
    intentId: null, detail: null, key: null, ledgerEntryId: null,
    eventAmount: null, ledgerAmount: null, externalProvider: null,
    externalId: null, rowCount: null, eventUserId: null,
    intentUserId: null, ...over
});

/** One finding per incident type, with exact strings and distinct ids. */
const SIX = () => [
    blank("DEPOSIT_CREDITED_WITHOUT_LEDGER", {
        userId: uuid(), eventId: uuid(), eventAmount: "9007199254740993" }),
    blank("DEPOSIT_LEDGER_WITHOUT_EVENT", {
        userId: uuid(), ledgerEntryId: uuid(),
        ledgerAmount: "9223372036854775807", detail: "led" }),
    blank("DEPOSIT_DOUBLE_CREDIT", {
        userId: uuid(), externalProvider: "SWEEPRAIL",
        externalId: `tx_${uuid()}`, rowCount: 2,
        detail: "2 rows for one external payment" }),
    blank("DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT", {
        severity: "WARNING", userId: uuid(), intentId: uuid() }),
    blank("DEPOSIT_AMOUNT_MISMATCH", {
        userId: uuid(), eventId: uuid(), eventAmount: "5000000",
        ledgerAmount: "4000000", detail: "event=5000000 ledger=4000000" }),
    blank("DEPOSIT_USER_MISMATCH", {
        userId: uuid(), eventId: uuid(), eventUserId: uuid(),
        intentUserId: uuid(), detail: "event user differs from intent user" })
];

const RETRY = () => blank("DEPOSIT_RETRY_EXHAUSTED", {
    severity: "WARNING", eventId: uuid(),
    key: `discrepancy::payment_event::${uuid()}::DEPOSIT_RETRY_EXHAUSTED`,
    detail: "12 attempts, ceiling 12" });

/** A valid bounded-batch result for `n` findings, all stored. */
const batchOf = (n, over = {}) => ({
    status: n === 0 ? "CLEAN" : "FINDINGS_RECORDED",
    received: n, attempted: n, remaining: 0, truncated: false,
    limit: null, opened: n, observed: 0, recurred: 0, skipped: 0,
    failed: 0, maxFindings: 100, budgetMs: 1000, elapsedMs: 0, ...over
});

const discOf = (n, over = {}) => ({
    status: "FINDINGS_PRESENT", attempted: n, opened: n, seen: 0,
    skipped: 0, failed: 0, ...over
});

/** A harness: spies for every collaborator, and a clock. */
function harness({ findings = [], checked = 7, detectError = null,
    detectResult = undefined, incidents = null, discrepancies = null,
    lookup = undefined, detectCost = 0 } = {}) {

    const h = { t: 0, calls: { detect: 0, incidents: [], discrepancies: [],
        lookup: [] } };

    h.now = () => h.t;

    h.detect = async (args) => {
        h.calls.detect += 1;
        h.detectArgs = args;
        h.t += detectCost;
        if (detectError) { throw detectError; }
        return detectResult !== undefined
            ? detectResult : { findings, checked };
    };

    h.recordIncidents = async (list, options) => {
        h.calls.incidents.push({ list, options });
        if (incidents instanceof Error) { throw incidents; }
        return incidents ? incidents(list, options) : batchOf(list.length);
    };

    h.recordDiscrepancies = async (list, options) => {
        h.calls.discrepancies.push({ list, options });
        if (discrepancies instanceof Error) { throw discrepancies; }
        return discrepancies
            ? discrepancies(list, options) : discOf(list.length);
    };

    h.lookup = lookup === undefined ? undefined : async (keys, options) => {
        h.calls.lookup.push({ keys, options });
        if (lookup instanceof Error) { throw lookup; }
        return lookup(keys, options);
    };

    h.run = (over = {}) => S.runDepositIncidentSweep({
        maxFindings: 100, budgetMs: 1000,
        discrepancyMaxFindings: 100, discrepancyBudgetMs: 1000,
        detect: h.detect,
        recordIncidents: h.recordIncidents,
        recordDiscrepancies: h.recordDiscrepancies,
        lookupLiveIncidents: h.lookup, db: { fake: "db" }, now: h.now,
        ...over });

    return h;

}

const rejects = async (fn, Type) => {
    try { await fn(); return false; } catch (e) { return e instanceof Type; }
};

const keyOf = (finding) =>
    C.screenFinding(finding, { source: S.SWEEP_SOURCE }).row.incident_key;

// ============================================================
section("P1. the clean, empty sweep");
// ============================================================

{
    const h = harness({ findings: [], checked: 42 });
    const r = await h.run();

    check("P1a an empty detection is CLEAN - the detector completed, " +
        "nothing was found, nothing remains",
        r.outcome === "CLEAN" && r.detection.completed === true &&
        r.detection.detected === 0 && r.remaining === 0 &&
        r.truncated === false && r.limit === null,
        JSON.stringify(r));

    check("P1b the detector ran once, with the injected db",
        h.calls.detect === 1 && h.detectArgs.db.fake === "db");

    check("P1c the discrepancy recorder is NOT called when there is " +
        "nothing to route to it",
        h.calls.discrepancies.length === 0 &&
        r.retryExhausted === null && r.retryExhaustedError === null);

    check("P1d the detector's own checked count is reported, separately",
        r.detection.checked === 42);

    check("P1e the three parts the brief names come back SEPARATELY: " +
        "detection, the incident batch, the retry-exhausted summary " +
        "and the correlation id",
        typeof r.detection === "object" && r.incidents !== null &&
        "retryExhausted" in r && typeof r.correlationId === "string");
}

// ============================================================
section("P2. routing: six to the incident store, one to the discrepancy path");
// ============================================================

{
    const six = SIX();
    const retry = RETRY();
    const h = harness({ findings: [retry, ...six] });
    const r = await h.run();

    const toIncidents = h.calls.incidents[0].list;
    const toDiscrepancy = h.calls.discrepancies[0].list;

    check("P2a all six incident findings reach the incident recorder - " +
        "the very same objects, in a set that is exactly those six",
        toIncidents.length === 6 &&
        six.every((f) => toIncidents.includes(f)));

    check("P2b DEPOSIT_RETRY_EXHAUSTED reaches the discrepancy recorder " +
        "and ONLY that one: it is not among the incident findings",
        toDiscrepancy.length === 1 && toDiscrepancy[0] === retry &&
        !toIncidents.includes(retry) &&
        !toIncidents.some((f) => f.code === "DEPOSIT_RETRY_EXHAUSTED"));

    check("P2c each recorder was called exactly once",
        h.calls.incidents.length === 1 && h.calls.discrepancies.length === 1);

    check("P2d a sweep with both kinds is FINDINGS_RECORDED, and the " +
        "totals add the two paths together",
        r.outcome === "FINDINGS_RECORDED" && r.totals.attempted === 7 &&
        r.totals.opened === 7 && r.detection.incidentFindings === 6 &&
        r.detection.retryExhaustedFindings === 1,
        JSON.stringify(r.totals));

    check("P2e the incident batch and the discrepancy summary are " +
        "reported separately, each as its recorder returned it",
        r.incidents.attempted === 6 && r.retryExhausted.attempted === 1);
}

// ============================================================
section("P3. exact preservation");
// ============================================================

{
    const six = SIX();
    const h = harness({ findings: six });
    await h.run();

    const handed = h.calls.incidents[0].list;

    check("P3a every finding is passed by REFERENCE: the adapter " +
        "copies and rewrites nothing",
        six.every((f) => handed.includes(f)));

    const bigAmount = handed.find((f) =>
        f.code === "DEPOSIT_CREDITED_WITHOUT_LEDGER");
    const maxAmount = handed.find((f) =>
        f.code === "DEPOSIT_LEDGER_WITHOUT_EVENT");

    check("P3b amounts above 2^53 stay EXACT decimal strings - never " +
        "numbers",
        bigAmount.eventAmount === "9007199254740993" &&
        maxAmount.ledgerAmount === "9223372036854775807" &&
        typeof bigAmount.eventAmount === "string");

    const mismatch = handed.find((f) => f.code === "DEPOSIT_USER_MISMATCH");
    const original = six.find((f) => f.code === "DEPOSIT_USER_MISMATCH");

    check("P3c ids and users are untouched: the event's user and the " +
        "intent's user stay separate and equal to what was detected",
        mismatch.eventUserId === original.eventUserId &&
        mismatch.intentUserId === original.intentUserId &&
        mismatch.eventId === original.eventId);

    const double = handed.find((f) => f.code === "DEPOSIT_DOUBLE_CREDIT");

    check("P3d the external identity is passed through for the STORE to " +
        "hash - the adapter derives no key, hash or occurrence for " +
        "storage",
        double.externalProvider === "SWEEPRAIL" &&
        /^tx_/.test(double.externalId) &&
        !("incident_key" in double) && !("occurrence_number" in double));

    const frozenRun = await harness({
        findings: SIX().map((f) => Object.freeze(f)) }).run();

    check("P3e frozen findings (as the detector makes them) survive a " +
        "sweep: the adapter never tries to mutate one",
        frozenRun.outcome === "FINDINGS_RECORDED");
}

// ============================================================
section("P4. source and correlation id");
// ============================================================

{
    check("P4a the source is the fixed constant",
        S.SWEEP_SOURCE === "DepositReconciliation");

    const h = harness({ findings: [...SIX(), RETRY()] });
    const r = await h.run();

    const incidentOptions = h.calls.incidents[0].options;
    const discrepancyOptions = h.calls.discrepancies[0].options;

    check("P4b both recorders receive the fixed source",
        incidentOptions.source === "DepositReconciliation" &&
        discrepancyOptions.source === "DepositReconciliation" &&
        r.source === "DepositReconciliation");

    check("P4c with no runId a UUID is generated, the SAME one goes to " +
        "both recorders and comes back in the result",
        C.isUuid(r.correlationId) &&
        incidentOptions.correlationId === r.correlationId &&
        discrepancyOptions.correlationId === r.correlationId);

    const runId = uuid();
    const supplied = harness({ findings: [...SIX(), RETRY()] });
    const s = await supplied.run({ runId });

    check("P4d a supplied durable run UUID is used VERBATIM as the " +
        "correlation id, everywhere",
        s.correlationId === runId &&
        supplied.calls.incidents[0].options.correlationId === runId &&
        supplied.calls.discrepancies[0].options.correlationId === runId);

    const again = await harness({ findings: [] }).run();

    check("P4e two sweeps without a runId get two different ids",
        again.correlationId !== r.correlationId);

    check("P4f a correlationId OPTION is refused outright - a caller " +
        "can never supply one",
        await rejects(() => harness().run({ correlationId: uuid() }),
            TypeError) &&
        await rejects(() => harness().run({ correlationId: null }),
            TypeError) &&
        await rejects(() => harness().run({ correlationId: undefined }),
            TypeError));

    check("P4g a runId that is not a UUID is refused, not replaced",
        await rejects(() => harness().run({ runId: "not-a-uuid" }),
            RangeError) &&
        await rejects(() => harness().run({ runId: 5 }), RangeError) &&
        await rejects(() => harness().run({ runId: null }), RangeError));

    check("P4h the generated correlation id fits the store's 80-character " +
        "limit",
        C.screenCorrelationId(r.correlationId).ok);
}

// ============================================================
section("P5. the detector failing is never CLEAN");
// ============================================================

{
    const threw = harness({
        detectError: Object.assign(new Error("host db.internal refused"),
            { code: "08006" }) });
    const r = await threw.run();

    check("P5a a THROWN detector is DETECTION_FAILED - not CLEAN, " +
        "and no recorder was called",
        r.outcome === "DETECTION_FAILED" &&
        r.detection.completed === false && r.detection.reason === "THREW" &&
        threw.calls.incidents.length === 0 &&
        threw.calls.discrepancies.length === 0 && r.incidents === null);

    check("P5b the error text never reaches the result (it can name a " +
        "host or a role)",
        !JSON.stringify(r).includes("db.internal") &&
        !JSON.stringify(r).includes("08006"));

    const malformed = [null, "x", 5, {}, { findings: null },
        { findings: "x", checked: 1 }, { findings: [], checked: "7" },
        { findings: [], checked: NaN }, { findings: [], checked: Infinity },
        { findings: [] }, []];

    let allFailed = true;
    let noRecorder = true;

    for (const bad of malformed) {
        const h = harness({ detectResult: bad });
        const rr = await h.run();
        allFailed = allFailed && rr.outcome === "DETECTION_FAILED" &&
            rr.detection.reason === "MALFORMED_RESULT" &&
            rr.detection.completed === false;
        noRecorder = noRecorder && h.calls.incidents.length === 0;
    }

    check("P5c a detector that returns anything that is not " +
        "{findings: [], checked: number} is DETECTION_FAILED, never CLEAN",
        allFailed, JSON.stringify(malformed.length));

    check("P5d and no recorder is called for any of them", noRecorder);

    check("P5e an empty findings array from a FAILED detection can never " +
        "be mistaken for a clean one: only a completed detection reads " +
        "CLEAN",
        r.outcome !== "CLEAN" && r.detection.detected === 0);
}

// ============================================================
section("P6. persistence failures");
// ============================================================

{
    const six = SIX();

    // the incident recorder throws
    {
        const h = harness({ findings: [...six, RETRY()],
            incidents: new Error("store down") });
        const r = await h.run();

        check("P6a an incident recorder that THROWS is a persistence " +
            "failure for every incident finding - while the discrepancy " +
            "path still runs, so the outcome is PARTIAL",
            r.outcome === "PARTIAL" && r.incidents === null &&
            r.incidentsError === "THREW" && r.totals.failed === 6 &&
            r.totals.opened === 1 && h.calls.discrepancies.length === 1,
            JSON.stringify(r.totals));

        check("P6b the thrown message is not carried",
            !JSON.stringify(r).includes("store down"));
    }

    // the incident recorder throws and there is nothing else
    {
        const h = harness({ findings: six,
            incidents: new Error("store down") });
        const r = await h.run();

        check("P6c an incident recorder that throws with nothing else " +
            "stored is PERSISTENCE_FAILURE",
            r.outcome === "PERSISTENCE_FAILURE" && r.totals.failed === 6,
            r.outcome);
    }

    // the discrepancy recorder throws
    {
        const h = harness({ findings: [...six, RETRY()],
            discrepancies: new Error("discrepancy store down") });
        const r = await h.run();

        check("P6d a discrepancy recorder that throws is a failure for " +
            "its finding: incidents stored + one failed = PARTIAL, and " +
            "the incident batch is untouched",
            r.outcome === "PARTIAL" && r.retryExhausted === null &&
            r.retryExhaustedError === "THREW" && r.totals.failed === 1 &&
            r.incidents.opened === 6, JSON.stringify(r.totals));
    }

    // only retry-exhausted findings, and its recorder throws
    {
        const h = harness({ findings: [RETRY(), RETRY()],
            discrepancies: new Error("down") });
        const r = await h.run();

        check("P6e nothing stored and the discrepancy path failed is " +
            "PERSISTENCE_FAILURE",
            r.outcome === "PERSISTENCE_FAILURE" && r.totals.failed === 2);
    }

    // a mix inside the incident batch
    {
        const h = harness({ findings: six, incidents: (list) =>
            batchOf(list.length, { status: "PARTIAL", opened: 4,
                failed: 2 }) });
        const r = await h.run();

        check("P6f mixed success and failure inside the incident batch " +
            "is PARTIAL, with both counts in the totals",
            r.outcome === "PARTIAL" && r.totals.opened === 4 &&
            r.totals.failed === 2, JSON.stringify(r.totals));
    }

    // the incident store reports a total failure
    {
        const h = harness({ findings: six, incidents: (list) =>
            batchOf(list.length, { status: "PERSISTENCE_FAILURE",
                opened: 0, failed: list.length }) });
        const r = await h.run();

        check("P6g a batch that stored nothing and failed is " +
            "PERSISTENCE_FAILURE",
            r.outcome === "PERSISTENCE_FAILURE" && r.totals.failed === 6);
    }
}

// ============================================================
section("P7. bounded-processing metadata survives every status");
// ============================================================

{
    const six = SIX();
    const truncatedBatch = (extra) => (list) => batchOf(6, {
        received: 6, attempted: 2, remaining: 4, truncated: true,
        limit: "MAX_FINDINGS", opened: 2, ...extra });

    // INCOMPLETE
    {
        const h = harness({ findings: six, incidents: truncatedBatch({}) });
        const r = await h.run();

        check("P7a findings remaining, none failed: INCOMPLETE, with " +
            "truncated, limit and remaining at the TOP of the result",
            r.outcome === "INCOMPLETE" && r.truncated === true &&
            r.limit === "MAX_FINDINGS" && r.remaining === 4,
            JSON.stringify(r));
    }

    // PARTIAL
    {
        const h = harness({ findings: six, incidents: truncatedBatch({
            opened: 1, failed: 1 }) });
        const r = await h.run();

        check("P7b a failure OUTRANKS incompleteness in the outcome " +
            "(PARTIAL) and truncated, limit and remaining SURVIVE",
            r.outcome === "PARTIAL" && r.truncated === true &&
            r.limit === "MAX_FINDINGS" && r.remaining === 4 &&
            r.incidents.remaining === 4, JSON.stringify(r));
    }

    // PERSISTENCE_FAILURE
    {
        const h = harness({ findings: six, incidents: truncatedBatch({
            opened: 0, failed: 2 }) });
        const r = await h.run();

        check("P7c the same for PERSISTENCE_FAILURE",
            r.outcome === "PERSISTENCE_FAILURE" && r.truncated === true &&
            r.limit === "MAX_FINDINGS" && r.remaining === 4);
    }

    // a discrepancy failure alongside a truncated incident batch
    {
        const h = harness({ findings: [...six, RETRY()],
            incidents: truncatedBatch({}),
            discrepancies: new Error("down") });
        const r = await h.run();

        check("P7d a DISCREPANCY failure beside a truncated incident " +
            "batch is PARTIAL - and the truncation still survives",
            r.outcome === "PARTIAL" && r.truncated === true &&
            r.remaining === 4 && r.limit === "MAX_FINDINGS");
    }

    // time budget limit
    {
        const h = harness({ findings: six, incidents: () => batchOf(6, {
            attempted: 3, remaining: 3, truncated: true,
            limit: "TIME_BUDGET", observed: 3, opened: 0 }) });
        const r = await h.run();

        check("P7e a TIME_BUDGET truncation is reported as such",
            r.outcome === "INCOMPLETE" && r.limit === "TIME_BUDGET" &&
            r.remaining === 3);
    }

    // NOTHING_STORED
    {
        const h = harness({ findings: six, incidents: () => batchOf(6, {
            status: "NOTHING_STORED", opened: 0, skipped: 6 }) });
        const r = await h.run();

        check("P7f nothing stored, nothing failed, all skipped: " +
            "NOTHING_STORED - and not truncated",
            r.outcome === "NOTHING_STORED" && r.truncated === false &&
            r.remaining === 0);
    }

    // a complete sweep carries no truncation
    {
        const r = await harness({ findings: six }).run();

        check("P7g a complete sweep reports truncated false, limit null " +
            "and nothing remaining",
            r.truncated === false && r.limit === null && r.remaining === 0);
    }
}

// ============================================================
section("P8. the limits and the budget");
// ============================================================

{
    const six = SIX();

    // limits are validated by the contract and passed on
    {
        const h = harness({ findings: six });
        const r = await h.run({ maxFindings: 7, budgetMs: 500 });
        const options = h.calls.incidents[0].options;

        check("P8a maxFindings is passed to the incident recorder " +
            "unchanged; budgetMs is what is left after detection",
            options.maxFindings === 7 && options.budgetMs === 500 &&
            r.maxFindings === 7 && r.budgetMs === 500);
    }

    // detection consumed part of the budget
    {
        const h = harness({ findings: six, detectCost: 900 });
        await h.run({ budgetMs: 1000 });

        check("P8b detection time is SPENT from the budget: the " +
            "recorder is given the 100 ms that remain",
            h.calls.incidents[0].options.budgetMs === 100,
            String(h.calls.incidents[0].options.budgetMs));
    }

    // detection consumed all of it
    {
        const h = harness({ findings: six, detectCost: 1000 });
        const r = await h.run({ budgetMs: 1000 });

        check("P8c when detection spends the WHOLE budget nothing is " +
            "started: INCOMPLETE, TIME_BUDGET, all six remaining, and the " +
            "recorder is NOT called with a budget it would refuse",
            r.outcome === "INCOMPLETE" && r.limit === "TIME_BUDGET" &&
            r.remaining === 6 && r.truncated === true &&
            h.calls.incidents.length === 0 && r.incidents.synthetic === true,
            JSON.stringify(r));
    }

    // exhausted but nothing to record
    {
        const h = harness({ findings: [], detectCost: 5000 });
        const r = await h.run({ budgetMs: 1000 });

        check("P8d an exhausted budget with NOTHING to record is not " +
            "incomplete - zero findings were detected",
            r.outcome === "CLEAN" && r.truncated === false &&
            r.remaining === 0);
    }

    // invalid / missing limits
    {
        const countRun = harness({ findings: six });
        const budgetRun = harness({ findings: six });
        const badCounts = [undefined, null, 0, -1, NaN, Infinity, 1.5, "5"];
        // 1.5 is a VALID budget (positive and finite), so it is not here.
        const badBudgets = [undefined, null, 0, -1, NaN, Infinity,
            -Infinity, "5"];
        let counts = true;
        let budgets = true;

        for (const v of badCounts) {
            counts = counts && await rejects(() => countRun.run(
                { maxFindings: v }), RangeError);
        }

        for (const v of badBudgets) {
            budgets = budgets && await rejects(() => budgetRun.run(
                { budgetMs: v }), RangeError);
        }

        const h = countRun;

        check("P8e a missing or invalid maxFindings is a RangeError and " +
            "the detector is never run",
            counts && countRun.calls.detect === 0);

        check("P8f the same for budgetMs",
            budgets && budgetRun.calls.detect === 0);

        check("P8g there are no defaults: no limits at all is refused",
            await rejects(() => S.runDepositIncidentSweep({
                detect: h.detect, recordIncidents: h.recordIncidents,
                recordDiscrepancies: h.recordDiscrepancies }), RangeError) &&
            await rejects(() => S.runDepositIncidentSweep(), RangeError));
    }

    // missing collaborators
    {
        const base = { maxFindings: 5, budgetMs: 100,
            discrepancyMaxFindings: 5, discrepancyBudgetMs: 100,
            detect: async () => ({ findings: [], checked: 0 }),
            recordIncidents: async () => batchOf(0),
            recordDiscrepancies: async () => discOf(0) };

        let all = true;
        for (const key of ["detect", "recordIncidents",
            "recordDiscrepancies"]) {
            all = all && await rejects(() => S.runDepositIncidentSweep(
                { ...base, [key]: undefined }), TypeError) &&
                await rejects(() => S.runDepositIncidentSweep(
                    { ...base, [key]: "nope" }), TypeError);
        }

        check("P8h a missing or non-function detector or recorder is a " +
            "TypeError - nothing is defaulted to a real module",
            all);

        check("P8i a non-function clock, a non-finite clock and a " +
            "non-function lookup are TypeErrors",
            await rejects(() => S.runDepositIncidentSweep(
                { ...base, now: "x" }), TypeError) &&
            await rejects(() => S.runDepositIncidentSweep(
                { ...base, now: () => NaN }), TypeError) &&
            await rejects(() => S.runDepositIncidentSweep(
                { ...base, lookupLiveIncidents: "x" }), TypeError));
    }
}

// ============================================================
section("P9. a collaborator returning nonsense is never a success");
// ============================================================

{
    const six = SIX();

    const malformedBatches = [
        undefined, null, "ok", {}, { status: "FINDINGS_RECORDED" },
        batchOf(6, { status: "SUCCESS" }),
        batchOf(6, { attempted: "6" }),
        batchOf(6, { opened: 5 }),                  // does not add up
        batchOf(6, { received: 5 }),                // not what was handed
        batchOf(6, { remaining: 1 }),               // attempted+remaining != received
        batchOf(6, { truncated: true }),            // truncated without remaining
        batchOf(6, { limit: "MAX_FINDINGS" }),      // a limit without truncation
        batchOf(6, { remaining: 2, attempted: 4, opened: 4,
            truncated: true, limit: "WHATEVER" })
    ];

    let allFailed = true;
    let detail = [];

    for (const bad of malformedBatches) {
        const h = harness({ findings: six, incidents: () => bad });
        const r = await h.run();
        const ok = r.outcome === "PERSISTENCE_FAILURE" &&
            r.incidentsError === "MALFORMED_RESULT" &&
            r.totals.failed === 6;
        if (!ok) { detail.push(JSON.stringify(bad)); }
        allFailed = allFailed && ok;
    }

    check("P9a a malformed incident batch result - wrong status, " +
        "non-numeric or inconsistent counters, a count that is not " +
        "what was handed over - is treated as FAILED for every finding",
        allFailed, detail.join(" | "));

    const malformedDiscrepancies = [undefined, null, {}, "x",
        { attempted: 1 }, discOf(1, { attempted: 0 }),
        discOf(1, { opened: 5 }), discOf(1, { failed: "0" })];

    let discAll = true;

    for (const bad of malformedDiscrepancies) {
        const h = harness({ findings: [RETRY()], discrepancies: () => bad });
        const r = await h.run();
        discAll = discAll && r.outcome === "PERSISTENCE_FAILURE" &&
            r.retryExhaustedError === "MALFORMED_RESULT";
    }

    check("P9b a discrepancy summary that does not account for exactly " +
        "the findings it was given is FAILED, never a quiet success",
        discAll);

    const dropped = harness({ findings: [RETRY(), RETRY()],
        discrepancies: () => discOf(0, { attempted: 0 }) });
    const rd = await dropped.run();

    check("P9c a recorder that DROPPED the findings (attempted 0) can " +
        "never make the sweep CLEAN",
        rd.outcome !== "CLEAN" && rd.outcome === "PERSISTENCE_FAILURE");
}

// ============================================================
section("P10. invalid findings");
// ============================================================

{
    const six = SIX();
    const junk = [null, undefined, 5, "x", [], {},
        { code: "NOPE" }, blank("DEPOSIT_CREDITED_WITHOUT_LEDGER",
            { eventId: "not-a-uuid" })];

    const h = harness({ findings: [...six, ...junk] });
    const r = await h.run();

    const handed = h.calls.incidents[0].list;

    check("P10a invalid, unknown and malformed findings are NOT dropped " +
        "by the adapter: they reach the incident recorder, which counts " +
        "them as skipped",
        handed.length === 6 + junk.length &&
        junk.every((j) => handed.includes(j)),
        String(handed.length));

    check("P10b none of them is routed to the discrepancy path",
        h.calls.discrepancies.length === 0);

    const retryLike = harness({ findings: [blank("DEPOSIT_RETRY_EXHAUSTED",
        { eventId: "bad" }), RETRY()] });
    await retryLike.run();

    check("P10c a malformed DEPOSIT_RETRY_EXHAUSTED goes to the " +
        "discrepancy path too (its recorder refuses it), never to the " +
        "incident store",
        retryLike.calls.discrepancies.length === 2 &&
        retryLike.calls.discrepancies.every((c) => c.list.length === 1) &&
        retryLike.calls.incidents[0].list.length === 0);
}

// ============================================================
section("P11. ordering: new first, then oldest observed, then invalid");
// ============================================================

{
    const six = SIX();

    const live = (entries) => async () => ({ success: true, live: entries });

    // five known; two are live with different ages
    const [a, b, c, d, e, f] = six;
    const lastSeen = (finding, iso) => ({
        incident_key: keyOf(finding), last_observed_at: new Date(iso) });

    {
        const junk = [{ code: "NOPE" }];
        const h = harness({
            findings: [a, b, c, d, e, f, ...junk],
            lookup: live([
                lastSeen(b, "2026-11-14T10:00:00Z"),   // newer
                lastSeen(d, "2026-11-14T08:00:00Z"),   // OLDEST
                lastSeen(f, "2026-11-14T09:00:00Z")    // middle
            ])
        });
        const r = await h.run();
        const order = h.calls.incidents[0].list;

        check("P11a findings with no live incident come FIRST, in " +
            "detector order",
            order[0] === a && order[1] === c && order[2] === e);

        check("P11b then the live ones, OLDEST last_observed_at first",
            order[3] === d && order[4] === f && order[5] === b);

        check("P11c invalid findings come LAST",
            order[6] === junk[0] && order.length === 7);

        check("P11d the ordering is reported: strategy, lookup OK and " +
            "the three counts",
            r.ordering.strategy === "NEW_FIRST_THEN_OLDEST_OBSERVED" &&
            r.ordering.lookup === "OK" && r.ordering.newFindings === 3 &&
            r.ordering.seenFindings === 3 && r.ordering.invalidFindings === 1,
            JSON.stringify(r.ordering));

        check("P11e the lookup was asked for the contract's own incident " +
            "keys, each once, and never for an invalid finding",
            h.calls.lookup.length === 1 &&
            h.calls.lookup[0].keys.length === 6 &&
            new Set(h.calls.lookup[0].keys).size === 6 &&
            h.calls.lookup[0].keys.includes(keyOf(a)) &&
            h.calls.lookup[0].options.db.fake === "db");
    }

    // ties are broken by key, deterministically
    {
        const same = new Date("2026-11-14T08:00:00Z");
        const h = harness({ findings: [a, b], lookup: async () => ({
            success: true, live: [
                { incident_key: keyOf(a), last_observed_at: same },
                { incident_key: keyOf(b), last_observed_at: same }] }) });
        await h.run();
        const order = h.calls.incidents[0].list;
        const expected = keyOf(a) < keyOf(b) ? [a, b] : [b, a];

        check("P11f equal ages are ordered by incident key - " +
            "deterministic, so a capped sweep is reproducible",
            order[0] === expected[0] && order[1] === expected[1]);
    }

    // the order is the same whatever order the detector used
    {
        const rows = six.map((f, i) => lastSeen(f,
            `2026-11-14T0${i + 1}:00:00Z`));
        const fwd = harness({ findings: six, lookup: live(rows) });
        const rev = harness({ findings: [...six].reverse(),
            lookup: live(rows) });
        await fwd.run();
        await rev.run();

        check("P11g all-seen findings are ordered by age alone, " +
            "independent of detector order",
            JSON.stringify(fwd.calls.incidents[0].list.map(keyOf)) ===
            JSON.stringify(rev.calls.incidents[0].list.map(keyOf)));
    }

    // fallbacks
    {
        const failing = harness({ findings: six,
            lookup: new Error("lookup down") });
        const r1 = await failing.run();

        check("P11h a lookup that THROWS falls back to DETECTOR order and " +
            "SAYS so - it is not treated as 'everything is new'",
            r1.ordering.strategy === "DETECTOR_ORDER" &&
            r1.ordering.lookup === "FAILED" &&
            r1.ordering.newFindings === null &&
            failing.calls.incidents[0].list.every((f, i) => f === six[i]) &&
            r1.outcome === "FINDINGS_RECORDED");

        const refused = harness({ findings: six,
            lookup: async () => ({ success: false, reason: "INVALID_KEYS" }) });
        const r2 = await refused.run();

        check("P11i a lookup that returns success:false is FAILED too",
            r2.ordering.lookup === "FAILED" &&
            r2.ordering.strategy === "DETECTOR_ORDER");

        const garbage = [undefined, null, "x", { success: true },
            { success: true, live: "x" },
            { success: true, live: [{ incident_key: 5 }] },
            { success: true, live: [{ incident_key: "k",
                last_observed_at: "not a date" }] }];

        let allMalformed = true;
        for (const g of garbage) {
            const hh = harness({ findings: six, lookup: async () => g });
            const rr = await hh.run();
            allMalformed = allMalformed &&
                (rr.ordering.lookup === "MALFORMED" ||
                    rr.ordering.lookup === "FAILED") &&
                rr.ordering.strategy === "DETECTOR_ORDER";
        }

        check("P11j a lookup result that is not usable is MALFORMED and " +
            "the detector's order is kept",
            allMalformed);

        const skipped = harness({ findings: six });
        const r3 = await skipped.run();

        check("P11k with NO lookup supplied the order is the detector's " +
            "and the result says SKIPPED",
            r3.ordering.lookup === "SKIPPED" &&
            r3.ordering.strategy === "DETECTOR_ORDER" &&
            skipped.calls.incidents[0].list.every((f, i) => f === six[i]));
    }

    // a recorder that sees the order still gets every finding
    {
        const h = harness({ findings: six, lookup: live([
            lastSeen(six[0], "2026-11-14T08:00:00Z")]) });
        await h.run();

        check("P11l ordering never adds or removes a finding",
            h.calls.incidents[0].list.length === 6 &&
            six.every((f) => h.calls.incidents[0].list.includes(f)));
    }
}

// ============================================================
section("P12. the outcome contract");
// ============================================================

{
    check("P12a the seven outcomes are exactly the brief's",
        JSON.stringify(Object.values(S.SWEEP_OUTCOME).sort()) ===
        JSON.stringify(["CLEAN", "DETECTION_FAILED", "FINDINGS_RECORDED",
            "INCOMPLETE", "NOTHING_STORED", "PARTIAL",
            "PERSISTENCE_FAILURE"]));

    // CLEAN is reachable only from a completed, complete, empty sweep
    const scenarios = [
        harness({ findings: [] }),
        harness({ findings: SIX() }),
        harness({ findings: [RETRY()] }),
        harness({ findings: SIX(), incidents: (l) => batchOf(6, {
            received: 6, attempted: 3, remaining: 3, truncated: true,
            limit: "MAX_FINDINGS", opened: 3 }) }),
        harness({ findings: SIX(), incidents: new Error("x") }),
        harness({ detectError: new Error("x") }),
        harness({ detectResult: null })
    ];

    const results = [];
    for (const h of scenarios) { results.push(await h.run()); }

    check("P12b CLEAN appears ONLY for the sweep that detected nothing, " +
        "completed, and has nothing remaining",
        results.filter((r) => r.outcome === "CLEAN").length === 1 &&
        results[0].outcome === "CLEAN");

    check("P12c every result carries one of the seven outcomes",
        results.every((r) => Object.values(S.SWEEP_OUTCOME)
            .includes(r.outcome)));

    check("P12d the outcome never contradicts the metadata: truncated " +
        "means remaining > 0, and a CLEAN has neither",
        results.every((r) => r.truncated === (r.remaining > 0)) &&
        results.filter((r) => r.outcome === "CLEAN").every((r) =>
            !r.truncated && r.remaining === 0 && r.detection.detected === 0));

    const keys = Object.keys(results[1]).sort();

    check("P12e the result has exactly the documented fields",
        JSON.stringify(keys) === JSON.stringify([
            "budgetMs", "correlationId", "detection", "discrepancyAccounting",
            "discrepancyBudgetMs", "discrepancyMaxFindings",
            "discrepancyRemaining", "elapsedMs", "incidentRemaining",
            "incidents", "incidentsError", "limit", "maxFindings", "ordering",
            "outcome", "remaining", "retryExhausted", "retryExhaustedError",
            "source", "totals", "truncated"]), keys.join(","));
}

// ============================================================
section("P13. the adapter is wired to nothing");
// ============================================================

{
    const adapter = read("server/reconciliation/DepositIncidentSweep.js");
    const code = withoutComments(adapter);

    const importsOf = (src) => [...src.matchAll(
        /^import[\s\S]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

    check("P13a the adapter imports ONLY node:crypto and the pure " +
        "incident contract - no database, store, detector, discrepancy " +
        "store or provider",
        JSON.stringify(importsOf(adapter).sort()) === JSON.stringify([
            "./DepositIncidentContract.js", "node:crypto"]),
        importsOf(adapter).join(","));

    check("P13b it contains no timer, no scheduler, no advisory lock, " +
        "no route and no alert",
        !/setInterval|setTimeout|advisory|express|router\.|AlertSink|emitSignal/i
            .test(code));

    check("P13c it never writes SQL of its own",
        !/\b(SELECT|INSERT|UPDATE|DELETE)\b\s/i.test(code) &&
        !/\.query\s*\(/.test(code));

    check("P13d no Number() and no parseInt: an amount is never converted",
        !/\bNumber\s*\(/.test(code) && !/\bparseInt\s*\(|\bparseFloat\s*\(/
            .test(code));

    check("P13e no other server module imports it",
        (() => {
            const hits = [];
            const walk = (dir) => {
                for (const entry of fs.readdirSync(
                    path.join(ROOT, dir), { withFileTypes: true })) {
                    const rel = `${dir}/${entry.name}`;
                    if (entry.isDirectory()) {
                        if (entry.name !== "node_modules" &&
                            entry.name !== "tests") { walk(rel); }
                    } else if (entry.name.endsWith(".js") &&
                        /from\s+"[^"]*DepositIncidentSweep\.js"/
                            .test(read(rel)) &&
                        !rel.endsWith("DepositIncidentSweep.js")) {
                        hits.push(rel);
                    }
                }
            };
            walk("server");
            return hits.length === 0;
        })());

    check("P13f server.js does not mention the sweep",
        !/DepositIncidentSweep|runDepositIncidentSweep/
            .test(read("server/server.js")));

    {
        const detectorSource = withoutComments(
            read("server/reconciliation/DepositReconciliation.js"));
        const boundedStart = detectorSource.indexOf(
            "export const BOUNDED_DETECTORS");
        const original = detectorSource.slice(0, boundedStart);
        const bounded = detectorSource.slice(boundedStart);

        check("P13g the ORIGINAL reconcileDeposits is unchanged and " +
            "still has no LIMIT (CP656 added a separate bounded " +
            "function; the unbounded one stays the stated limitation " +
            "for callers that do not use it)",
            boundedStart > 0 && !/\bLIMIT\b/.test(original) &&
            /export async function reconcileDeposits\b/.test(original),
            "the unbounded function gained a LIMIT");

        check("P13g-i and every one of the SEVEN bounded queries has a " +
            "parameterized LIMIT",
            (bounded.match(/LIMIT \$\d::int/g) || []).length === 7);
    }

    check("P13h the incident contract has no reference to the sweep",
        !/DepositIncidentSweep/.test(
            read("server/reconciliation/DepositIncidentContract.js")));
}

// ============================================================
section("P14. bounded detection metadata (CP656)");
// ============================================================

{
    const NAMES = ["CREDITED_WITHOUT_LEDGER", "LEDGER_WITHOUT_EVENT",
        "DOUBLE_CREDIT", "INTENT_CONSUMED_WITHOUT_EVENT",
        "AMOUNT_MISMATCH", "USER_MISMATCH", "RETRY_EXHAUSTED"];

    const detectorsOf = (failed, overflowed) => Object.fromEntries(
        NAMES.map((n) => [n, {
            ok: !failed.includes(n), returned: failed.includes(n) ? 0 : 3,
            overflow: overflowed.includes(n), limit: 3,
            failure: failed.includes(n) ? "QUERY_FAILED" : null }]));

    const metaOf = ({ failed = [], overflowed = [] } = {}) => {
        const run = NAMES.length - failed.length;
        const complete = failed.length === 0 && overflowed.length === 0;

        return {
            outcome: run === 0 ? "DETECTION_FAILED"
                : complete ? "COMPLETE" : "INCOMPLETE",
            complete, limit: overflowed.length > 0 ? "DETECTION_CAP" : null,
            failed, overflowed, detectorsRun: run,
            detectorsTotal: NAMES.length,
            detectors: detectorsOf(failed, overflowed)
        };
    };

    const withMeta = (findings, meta, extra = {}) => harness({
        detectResult: { findings, checked: findings.length,
            detection: meta }, ...extra });

    check("P14a DETECTION_LIMIT is its own vocabulary, disjoint from " +
        "the processing limits",
        C.DETECTION_LIMIT.DETECTION_CAP === "DETECTION_CAP" &&
        !Object.values(C.BOUNDED_LIMIT).includes("DETECTION_CAP") &&
        !Object.values(C.DETECTION_LIMIT).some((v) =>
            Object.values(C.BOUNDED_LIMIT).includes(v)));

    // overflow, everything that was seen recorded
    {
        const six = SIX();
        const h = withMeta(six, metaOf({ overflowed: ["LEDGER_WITHOUT_EVENT"] }));
        const r = await h.run();

        check("P14b a detector OVERFLOWED and every finding it returned " +
            "was recorded: the run is INCOMPLETE - not " +
            "FINDINGS_RECORDED",
            r.outcome === "INCOMPLETE" && r.incidents.opened === 6 &&
            r.totals.failed === 0, JSON.stringify(r.outcome));

        check("P14c the overflow is reported by detector name, with " +
            "DETECTION_CAP",
            r.detection.complete === false &&
            JSON.stringify(r.detection.overflowed) ===
                '["LEDGER_WITHOUT_EVENT"]' &&
            r.detection.limit === "DETECTION_CAP" &&
            r.detection.outcome === "INCOMPLETE" &&
            r.detection.detectorsRun === 7 &&
            r.detection.detectors.LEDGER_WITHOUT_EVENT.overflow === true);

        check("P14d detector overflow and CP652 processing truncation " +
            "are INDEPENDENT: nothing remained to process, so the " +
            "processing fields are clean while the detection fields are " +
            "not",
            r.truncated === false && r.limit === null && r.remaining === 0 &&
            r.detection.complete === false);
    }

    // overflow with nothing found
    {
        const r = await withMeta([], metaOf({
            overflowed: ["CREDITED_WITHOUT_LEDGER"] })).run();

        check("P14e an overflowed detection with NO findings is " +
            "INCOMPLETE - an empty list from an incomplete run means " +
            "nothing, and is never CLEAN",
            r.outcome === "INCOMPLETE" && r.outcome !== "CLEAN" &&
            r.detection.detected === 0);
    }

    // a failed detector among successes
    {
        const six = SIX();
        const r = await withMeta(six, metaOf({
            failed: ["AMOUNT_MISMATCH"] })).run();

        check("P14f one detector FAILED, the other six returned findings " +
            "that were recorded: INCOMPLETE, the failed detector named, " +
            "the findings of the others kept",
            r.outcome === "INCOMPLETE" && r.incidents.opened === 6 &&
            JSON.stringify(r.detection.failed) === '["AMOUNT_MISMATCH"]' &&
            r.detection.detectorsRun === 6 && r.detection.complete === false &&
            r.detection.limit === null, JSON.stringify(r.detection));
    }

    // every detector failed
    {
        const h = withMeta([], metaOf({ failed: NAMES }));
        const r = await h.run();

        check("P14g EVERY detector failed: DETECTION_FAILED, no " +
            "recorder is called, and the per-detector table survives",
            r.outcome === "DETECTION_FAILED" &&
            r.detection.reason === "ALL_DETECTORS_FAILED" &&
            r.detection.completed === false && r.detection.complete === false &&
            h.calls.incidents.length === 0 &&
            h.calls.discrepancies.length === 0 &&
            r.detection.failed.length === 7 &&
            Object.keys(r.detection.detectors).length === 7);
    }

    // failure precedence, with every kind of metadata at once
    {
        const six = SIX();
        const h = withMeta([...six, RETRY()],
            metaOf({ overflowed: ["DOUBLE_CREDIT"],
                failed: ["USER_MISMATCH"] }), {
                incidents: () => batchOf(6, {
                    received: 6, attempted: 2, remaining: 4,
                    truncated: true, limit: "MAX_FINDINGS",
                    opened: 1, failed: 1 }) });
        const r = await h.run();

        check("P14h PARTIAL outranks INCOMPLETE, and ALL the metadata " +
            "survives: detection overflow, a failed detector, processing " +
            "truncation, the processing limit and remaining",
            r.outcome === "PARTIAL" &&
            JSON.stringify(r.detection.overflowed) === '["DOUBLE_CREDIT"]' &&
            JSON.stringify(r.detection.failed) === '["USER_MISMATCH"]' &&
            r.detection.limit === "DETECTION_CAP" &&
            r.truncated === true && r.limit === "MAX_FINDINGS" &&
            r.remaining === 4, JSON.stringify(r));

        check("P14i the two limits stay DISTINCT in one result: " +
            "detection.limit is DETECTION_CAP while the top-level limit " +
            "is MAX_FINDINGS",
            r.detection.limit !== r.limit && r.detection.limit ===
                "DETECTION_CAP" && r.limit === "MAX_FINDINGS");
    }

    // persistence failure keeps detection metadata
    {
        const r = await withMeta(SIX(), metaOf({
            overflowed: ["RETRY_EXHAUSTED"] }), {
            incidents: new Error("store down") }).run();

        check("P14j PERSISTENCE_FAILURE keeps the detection overflow " +
            "metadata",
            r.outcome === "PERSISTENCE_FAILURE" &&
            r.detection.overflowed.length === 1 &&
            r.detection.limit === "DETECTION_CAP");
    }

    // NOTHING_STORED upgraded
    {
        const r = await withMeta(SIX(), metaOf({
            overflowed: ["AMOUNT_MISMATCH"] }), {
            incidents: () => batchOf(6, { status: "NOTHING_STORED",
                opened: 0, skipped: 6 }) }).run();

        check("P14k NOTHING_STORED with an incomplete detection is " +
            "INCOMPLETE too",
            r.outcome === "INCOMPLETE" && r.totals.skipped === 6);
    }

    // processing truncation still INCOMPLETE and detection complete
    {
        const r = await withMeta(SIX(), metaOf(), {
            incidents: () => batchOf(6, { received: 6, attempted: 2,
                remaining: 4, truncated: true, limit: "MAX_FINDINGS",
                opened: 2 }) }).run();

        check("P14l processing truncation alone, over a COMPLETE " +
            "detection: INCOMPLETE with detection.complete true - the " +
            "opposite case of P14b, so neither implies the other",
            r.outcome === "INCOMPLETE" && r.detection.complete === true &&
            r.detection.limit === null && r.truncated === true);
    }

    // malformed metadata
    {
        const base = () => metaOf({ overflowed: ["DOUBLE_CREDIT"] });
        const variants = [
            ["complete true with an overflow",
                { ...base(), complete: true }],
            ["outcome COMPLETE with an overflow",
                { ...base(), outcome: "COMPLETE" }],
            ["an unknown outcome", { ...base(), outcome: "OK" }],
            ["limit missing", { ...base(), limit: null }],
            ["a limit with nothing overflowed",
                { ...metaOf(), limit: "DETECTION_CAP" }],
            ["a processing limit in the detection slot",
                { ...base(), limit: "MAX_FINDINGS" }],
            ["failed not an array", { ...base(), failed: "x" }],
            ["overflowed not an array", { ...base(), overflowed: null }],
            ["a name in both lists", metaOf({
                failed: ["DOUBLE_CREDIT"], overflowed: ["DOUBLE_CREDIT"] })],
            ["detectorsRun that does not add up",
                { ...base(), detectorsRun: 3 }],
            ["no detectors table", { ...base(), detectors: null }],
            ["a detectors table of the wrong size",
                { ...base(), detectors: { A: { ok: true, returned: 0,
                    overflow: false } } }],
            ["a detector entry that contradicts the lists",
                { ...base(), detectors: { ...base().detectors,
                    DOUBLE_CREDIT: { ...base().detectors.DOUBLE_CREDIT,
                        overflow: false } } }],
            ["duplicate names", { ...base(), overflowed:
                ["DOUBLE_CREDIT", "DOUBLE_CREDIT"] }],
            ["null metadata", null],
            ["a string", "fine"]
        ];

        let allRefused = true;
        const missed = [];

        for (const [label, meta] of variants) {
            const h = harness({ detectResult: { findings: [], checked: 0,
                detection: meta } });
            const r = await h.run();
            const ok = r.outcome === "DETECTION_FAILED" &&
                r.detection.reason === "MALFORMED_RESULT" &&
                h.calls.incidents.length === 0;
            if (!ok) { missed.push(label); }
            allRefused = allRefused && ok;
        }

        check("P14m self-contradictory or malformed detection metadata " +
            "is a MALFORMED detection - DETECTION_FAILED, never CLEAN, " +
            "no recorder called",
            allRefused, missed.join(" | "));
    }

    // legacy detector (no metadata)
    {
        const r = await harness({ findings: SIX() }).run();

        check("P14n a detector that supplies NO detection metadata (the " +
            "unbounded one) behaves as before: complete, COMPLETE " +
            "outcome, no limit, nothing failed or overflowed",
            r.outcome === "FINDINGS_RECORDED" &&
            r.detection.complete === true &&
            r.detection.outcome === "COMPLETE" &&
            r.detection.limit === null &&
            r.detection.failed.length === 0 &&
            r.detection.overflowed.length === 0 &&
            r.detection.detectors === null);
    }

    // CLEAN grid
    {
        const cases = [];
        for (const failed of [[], ["DOUBLE_CREDIT"], NAMES.slice(0, 6)]) {
            for (const overflowed of [[], ["AMOUNT_MISMATCH"]]) {
                const stillOverflowed = overflowed.filter(
                    (n) => !failed.includes(n));
                cases.push({ failed, overflowed: stillOverflowed });
            }
        }

        let ok = true;
        const detail = [];

        for (const c of cases) {
            const r = await withMeta([], metaOf(c)).run();
            const shouldBeClean = c.failed.length === 0 &&
                c.overflowed.length === 0;
            const clean = r.outcome === "CLEAN";
            if (clean !== shouldBeClean) { ok = false;
                detail.push(JSON.stringify(c)); }
        }

        check("P14o over every combination of failed and overflowed " +
            "detectors with NO findings, the run is CLEAN if and only " +
            "if nothing failed and nothing overflowed",
            ok, detail.join(" | "));
    }
}

// ============================================================
section("P15. the retry-exhausted phase is bounded (CP661)");
// ============================================================

{
    const retries = (n) => Array.from({ length: n }, () => RETRY());

    /** A discrepancy recorder that spends `cost` ms of the fake clock. */
    const spending = (h, cost) => (list) => {
        h.t += cost;
        return discOf(list.length);
    };

    // ---- P15a: configuration is required and strict ----
    {
        const h = harness({ findings: retries(1) });
        const bad = [undefined, null, 0, -1, NaN, Infinity, 1.5, "5", true];
        let allRefused = true;

        for (const v of bad) {
            allRefused = allRefused &&
                await rejects(() => h.run({ discrepancyMaxFindings: v }),
                    RangeError) &&
                // a fractional budget is valid, so 1.5 is skipped here
                (v === 1.5 || await rejects(() =>
                    h.run({ discrepancyBudgetMs: v }), RangeError));
        }

        const okBudget = [0.5, 1, 250.25];
        let budgetsOk = true;
        for (const v of okBudget) {
            budgetsOk = budgetsOk &&
                (await harness({ findings: [] }).run(
                    { discrepancyBudgetMs: v })).outcome === "CLEAN";
        }

        check("P15a a missing, zero, negative, fractional (count), NaN, " +
            "Infinity, string, boolean or null discrepancy limit is a " +
            "RangeError, and nothing is run",
            allRefused && h.calls.detect === 0 &&
            h.calls.discrepancies.length === 0);

        check("P15a-ii a positive finite budget need not be an integer",
            budgetsOk);

        const noOptions = harness({ findings: [] });
        check("P15a-iii both discrepancy limits omitted: refused before " +
            "the detector is touched",
            await rejects(() => S.runDepositIncidentSweep({
                maxFindings: 5, budgetMs: 100, detect: noOptions.detect,
                recordIncidents: noOptions.recordIncidents,
                recordDiscrepancies: noOptions.recordDiscrepancies,
                now: noOptions.now }), RangeError) &&
            noOptions.calls.detect === 0);
    }

    // ---- P15b: the chunk is ONE finding, in the original order ----
    {
        const list = retries(5);
        const h = harness({ findings: list });
        const r = await h.run();

        check("P15b the recorder is called once per finding, each call " +
            "with exactly one, in the original order, and nothing is " +
            "dropped or repeated",
            h.calls.discrepancies.length === 5 &&
            h.calls.discrepancies.every((c, i) =>
                c.list.length === 1 && c.list[0] === list[i]));

        const a = r.discrepancyAccounting;

        check("P15b-ii the accounting adds up: attempted + remaining = " +
            "received and processed + skipped + failed = attempted",
            a.received === 5 && a.attempted === 5 && a.remaining === 0 &&
            a.processed === 5 && a.attempted + a.remaining === a.received &&
            a.processed + a.skipped + a.failed === a.attempted);

        check("P15b-iii the legacy summary is the recorder's own, summed",
            r.retryExhausted.attempted === 5 &&
            r.retryExhausted.opened === 5 &&
            r.retryExhausted.status === "FINDINGS_PRESENT" &&
            r.outcome === "FINDINGS_RECORDED" && r.remaining === 0);
    }

    // ---- P15c: the incident phase keeps its reserve and runs first ----
    {
        const h = harness({ findings: [...SIX(), ...retries(8)] });
        const order = [];
        const incidents0 = h.recordIncidents;
        const discrepancies0 = h.recordDiscrepancies;
        h.recordIncidents = async (...a) => {
            order.push("I"); return incidents0(...a); };
        h.recordDiscrepancies = async (...a) => {
            order.push("D"); return discrepancies0(...a); };

        const small = await h.run({ maxFindings: 6, budgetMs: 700,
            discrepancyMaxFindings: 1, discrepancyBudgetMs: 5 });
        const large = await harness({ findings: [...SIX(), ...retries(8)] })
            .run({ maxFindings: 6, budgetMs: 700,
                discrepancyMaxFindings: 1000, discrepancyBudgetMs: 90000 });

        check("P15c the incident phase runs FIRST and is handed its own " +
            "reserve whatever the discrepancy phase is configured to " +
            "take: the same count and budget are passed to its recorder",
            order[0] === "I" && order.slice(1).every((x) => x === "D") &&
            h.calls.incidents[0].options.maxFindings === 6 &&
            h.calls.incidents[0].options.budgetMs === 700 &&
            small.incidents.attempted === 6 &&
            large.incidents.attempted === 6,
            order.join(""));
    }

    // ---- P15d: the discrepancy phase keeps ITS reserve ----
    {
        // Detection eats the whole incident budget: the incident phase
        // starts nothing - and the discrepancy phase still gets its own.
        const h = harness({ findings: [...SIX(), ...retries(8)],
            detectCost: 1000 });
        h.recordDiscrepancies = async (list) => {
            h.calls.discrepancies.push({ list });
            h.t += 100;
            return discOf(list.length);
        };

        const r = await h.run({ maxFindings: 100, budgetMs: 1000,
            discrepancyMaxFindings: 100, discrepancyBudgetMs: 450 });

        const a = r.discrepancyAccounting;

        check("P15d the incident phase started nothing (its budget was " +
            "gone), yet the discrepancy phase still ran on ITS OWN " +
            "reserve: five findings fit in 450 ms at 100 ms each",
            r.incidents.synthetic === true && r.incidents.attempted === 0 &&
            a.attempted === 5 && a.effectiveBudgetMs === 450 &&
            a.limit === "TIME_BUDGET" && a.remaining === 3,
            JSON.stringify(a));

        check("P15d-ii a phase that never gets to run its reserve is " +
            "impossible: even a reserve of 1 ms processes the first " +
            "finding",
            (await (async () => {
                const g = harness({ findings: retries(3), detectCost: 1000 });
                g.recordDiscrepancies = spending(g, 50);
                const x = await g.run({ discrepancyBudgetMs: 1 });
                return x.discrepancyAccounting.attempted === 1 &&
                    x.discrepancyAccounting.remaining === 2;
            })()));
    }

    // ---- P15e: unused capacity transfers, one way ----
    {
        // No incident findings: all of the incident reserve is unused.
        const h = harness({ findings: retries(7) });
        const r = await h.run({ maxFindings: 5, budgetMs: 1000,
            discrepancyMaxFindings: 2, discrepancyBudgetMs: 100 });
        const a = r.discrepancyAccounting;

        check("P15e unused incident COUNT transfers: 2 reserved + 5 " +
            "unused = 7, so all seven are processed",
            a.effectiveMaxFindings === 7 && a.attempted === 7 &&
            a.remaining === 0 && r.outcome === "FINDINGS_RECORDED",
            JSON.stringify(a));

        // Unused incident TIME transfers too.
        const t = harness({ findings: retries(4) });
        t.recordDiscrepancies = spending(t, 100);
        const rt = await t.run({ maxFindings: 5, budgetMs: 1000,
            discrepancyMaxFindings: 100, discrepancyBudgetMs: 150 });

        check("P15e-ii unused incident TIME transfers: 150 ms reserved " +
            "plus the incident budget left over lets all four (100 ms " +
            "each) run",
            rt.discrepancyAccounting.effectiveBudgetMs === 1150 &&
            rt.discrepancyAccounting.attempted === 4,
            JSON.stringify(rt.discrepancyAccounting));

        // An incident phase that WANTED more has nothing unused.
        const w = harness({ findings: [SIX()[0], ...retries(5)],
            incidents: (list) => batchOf(list.length, {
                attempted: 0, opened: 0, remaining: list.length,
                truncated: true, limit: "MAX_FINDINGS" }) });
        const rw = await w.run({ maxFindings: 50, budgetMs: 1000,
            discrepancyMaxFindings: 2, discrepancyBudgetMs: 100 });

        check("P15e-iii an incident phase that left work behind " +
            "transfers no COUNT: the discrepancy phase gets only its " +
            "own two",
            rw.discrepancyAccounting.effectiveMaxFindings === 2 &&
            rw.discrepancyAccounting.attempted === 2 &&
            rw.discrepancyAccounting.remaining === 3);

        // An incident recorder that failed transfers nothing at all.
        const f = harness({ findings: [SIX()[0], ...retries(5)],
            incidents: new Error("down") });
        const rf = await f.run({ maxFindings: 50, budgetMs: 1000,
            discrepancyMaxFindings: 2, discrepancyBudgetMs: 100 });

        check("P15e-iv an incident recorder that threw transfers " +
            "nothing, and the discrepancy phase still ran on its own " +
            "reserve",
            rf.discrepancyAccounting.effectiveMaxFindings === 2 &&
            rf.discrepancyAccounting.effectiveBudgetMs === 100 &&
            rf.discrepancyAccounting.attempted === 2,
            JSON.stringify(rf.discrepancyAccounting));

        // The discrepancy reserve is never taken FROM the incident phase.
        const i = harness({ findings: [...SIX(), ...retries(20)] });
        await i.run({ maxFindings: 6, budgetMs: 800,
            discrepancyMaxFindings: 1, discrepancyBudgetMs: 1 });

        check("P15e-v and never the other way: the discrepancy limits " +
            "do not touch what the incident recorder is given",
            i.calls.incidents[0].options.maxFindings === 6 &&
            i.calls.incidents[0].options.budgetMs === 800);
    }

    // ---- P15f: count and time limits leave REMAINING work ----
    {
        // one incident finding, maxFindings 1: no unused count to transfer
        const h = harness({ findings: [SIX()[0], ...retries(5)] });
        const r = await h.run({ maxFindings: 1, budgetMs: 1000,
            discrepancyMaxFindings: 2, discrepancyBudgetMs: 1000 });
        const a = r.discrepancyAccounting;

        check("P15f a discrepancy COUNT limit leaves the rest as " +
            "REMAINING: two processed, three not started, MAX_FINDINGS, " +
            "and the run is INCOMPLETE",
            a.attempted === 2 && a.remaining === 3 &&
            a.limit === "MAX_FINDINGS" && a.truncated === true &&
            r.outcome === "INCOMPLETE" && r.remaining === 3 &&
            r.discrepancyRemaining === 3 && r.incidentRemaining === 0 &&
            r.truncated === true && r.limit === "MAX_FINDINGS",
            JSON.stringify([r.outcome, a]));

        check("P15f-ii the findings that were not started were never " +
            "handed to the recorder",
            h.calls.discrepancies.length === 2);

        // time
        const t = harness({ findings: [SIX()[0], ...retries(6)],
            detectCost: 1000 });
        t.recordDiscrepancies = spending(t, 100);
        const rt = await t.run({ maxFindings: 100, budgetMs: 1000,
            discrepancyMaxFindings: 100, discrepancyBudgetMs: 250 });
        const at = rt.discrepancyAccounting;

        check("P15f-iii a discrepancy TIME limit leaves the rest as " +
            "REMAINING: the limit is checked before each finding, so " +
            "three run (0, 100, 200 ms elapsed) and the fourth does not",
            at.attempted === 3 && at.remaining === 3 &&
            at.limit === "TIME_BUDGET" && rt.outcome === "INCOMPLETE",
            JSON.stringify(at));

        check("P15f-iv the incident phase's own truncation and the " +
            "discrepancy phase's add up in the total",
            rt.incidentRemaining === 1 && rt.discrepancyRemaining === 3 &&
            rt.remaining === 4 && rt.totals.remaining === 4,
            JSON.stringify([rt.incidentRemaining, rt.discrepancyRemaining,
                rt.remaining]));
    }

    // ---- P15g: failures, and their precedence ----
    {
        // the second finding fails inside the recorder
        let n = 0;
        const partial = harness({ findings: retries(4),
            discrepancies: (list) => {
                n += 1;
                return n === 2
                    ? discOf(1, { opened: 0, failed: 1 }) : discOf(1);
            } });
        const r = await partial.run();
        const a = r.discrepancyAccounting;

        check("P15g a recorder that reports one failure among four is " +
            "represented exactly: three processed, one failed - and " +
            "the run is PARTIAL, not a success",
            a.attempted === 4 && a.processed === 3 && a.failed === 1 &&
            r.outcome === "PARTIAL" &&
            a.processed + a.skipped + a.failed === a.attempted &&
            r.retryExhausted.status === "PERSISTENCE_FAILURE",
            JSON.stringify([r.outcome, a]));

        // a refused finding is neither processed nor failed
        const refused = harness({ findings: retries(2),
            discrepancies: () => discOf(1, { opened: 0, skipped: 1 }) });
        const rr = await refused.run();
        const ar = rr.discrepancyAccounting;

        check("P15g-ii a REFUSED finding is skipped: not processed, " +
            "not failed, and it does not make the run PARTIAL",
            ar.skipped === 2 && ar.processed === 0 && ar.failed === 0 &&
            rr.outcome === "NOTHING_STORED");

        // everything throws, nothing stored
        const down = harness({ findings: retries(3),
            discrepancies: new Error("down") });
        const rd = await down.run();

        check("P15g-iii a recorder that throws every time, with " +
            "nothing else stored, is PERSISTENCE_FAILURE and every " +
            "finding is counted failed",
            rd.outcome === "PERSISTENCE_FAILURE" &&
            rd.discrepancyAccounting.failed === 3 &&
            rd.discrepancyAccounting.attempted === 3 &&
            rd.retryExhausted === null &&
            rd.retryExhaustedError === "THREW");

        // failure outranks remaining, and both facts survive
        const both = harness({ findings: [SIX()[0], ...retries(5)],
            discrepancies: new Error("down") });
        const rb = await both.run({ maxFindings: 1, budgetMs: 1000,
            discrepancyMaxFindings: 2, discrepancyBudgetMs: 1000 });

        check("P15g-iv a persistence failure PLUS remaining work: " +
            "PARTIAL (the incident was stored), and the remaining count, " +
            "the truncation and the limit all survive",
            rb.outcome === "PARTIAL" &&
            rb.discrepancyAccounting.failed === 2 &&
            rb.discrepancyAccounting.remaining === 3 &&
            rb.remaining === 3 && rb.truncated === true &&
            rb.limit === "MAX_FINDINGS",
            JSON.stringify([rb.outcome, rb.remaining, rb.limit]));

        // a malformed answer is failed, once per finding
        const bad = harness({ findings: retries(2),
            discrepancies: () => discOf(0, { attempted: 0 }) });
        const rm = await bad.run();

        check("P15g-v a malformed answer counts the finding as failed " +
            "and is reported as MALFORMED_RESULT",
            rm.discrepancyAccounting.failed === 2 &&
            rm.retryExhaustedError === "MALFORMED_RESULT" &&
            rm.outcome === "PERSISTENCE_FAILURE");
    }

    // ---- P15h: detector overflow is its own thing ----
    {
        const meta = {
            outcome: "INCOMPLETE", complete: false, limit: "DETECTION_CAP",
            failed: [], overflowed: ["DOUBLE_CREDIT"], detectorsRun: 2,
            detectorsTotal: 2,
            detectors: {
                DOUBLE_CREDIT: { ok: true, returned: 3, overflow: true,
                    limit: 3, failure: null },
                RETRY_EXHAUSTED: { ok: true, returned: 4, overflow: false,
                    limit: 9, failure: null }
            } };

        const h = harness({ detectResult: {
            findings: [SIX()[2], ...retries(4)], checked: 7,
            detection: meta } });
        const r = await h.run({ maxFindings: 1, budgetMs: 1000,
            discrepancyMaxFindings: 2, discrepancyBudgetMs: 1000 });

        check("P15h detector overflow (DETECTION_CAP) and persistence " +
            "truncation (MAX_FINDINGS) are reported separately, " +
            "together, and neither hides the other",
            r.detection.limit === "DETECTION_CAP" &&
            r.detection.overflowed.length === 1 &&
            r.discrepancyAccounting.limit === "MAX_FINDINGS" &&
            r.limit === "MAX_FINDINGS" && r.outcome === "INCOMPLETE" &&
            r.remaining === 2, JSON.stringify([r.outcome, r.limit,
                r.remaining]));
    }

    // ---- P15i: a retry of the remaining work is idempotent ----
    {
        const stored = new Set();
        const recorder = (list) => {
            let opened = 0; let seen = 0;
            for (const f of list) {
                if (stored.has(f.key)) { seen += 1; }
                else { stored.add(f.key); opened += 1; }
            }
            return discOf(list.length, { opened, seen });
        };

        const list = retries(5);

        // one incident finding with maxFindings 1: nothing unused to hand on
        const first = await harness({ findings: [SIX()[0], ...list],
            discrepancies: recorder }).run({ maxFindings: 1, budgetMs: 1000,
            discrepancyMaxFindings: 2, discrepancyBudgetMs: 1000,
            detectCost: 0 });

        // the same findings are detected again, with a larger limit
        const second = await harness({ findings: list,
            discrepancies: recorder }).run({ discrepancyMaxFindings: 100 });

        check("P15i running the remaining work again stores each " +
            "finding exactly once: the first run opened two, the second " +
            "saw those two and opened the other three - five stored, " +
            "nothing duplicated, nothing lost",
            first.discrepancyAccounting.opened === 2 &&
            first.discrepancyRemaining === 3 &&
            second.discrepancyAccounting.seen === 2 &&
            second.discrepancyAccounting.opened === 3 &&
            second.remaining === 0 && stored.size === 5 &&
            second.outcome === "FINDINGS_RECORDED",
            JSON.stringify([first.discrepancyAccounting,
                second.discrepancyAccounting]));
    }

    // ---- P15j: nothing incomplete is ever CLEAN ----
    {
        const scenarios = [
            harness({ findings: [] }),
            harness({ findings: retries(3) }),
            harness({ findings: [SIX()[0], ...retries(5)] }),
            harness({ findings: retries(5), discrepancies: new Error("x") }),
            harness({ findings: [SIX()[0]], incidents: new Error("x") })
        ];

        const outcomes = [];
        for (const [i, h] of scenarios.entries()) {
            outcomes.push(await h.run(i === 2
                ? { maxFindings: 1, discrepancyMaxFindings: 1 } : {}));
        }

        check("P15j CLEAN only for the genuinely empty run; discrepancy " +
            "remaining, a failure of either phase or any finding at all " +
            "is never CLEAN",
            outcomes[0].outcome === "CLEAN" &&
            outcomes.slice(1).every((r) => r.outcome !== "CLEAN"),
            outcomes.map((r) => r.outcome).join(","));

        check("P15j-ii over every result, truncated still means " +
            "remaining > 0 and a CLEAN has neither",
            outcomes.every((r) => r.truncated === (r.remaining > 0)) &&
            outcomes.filter((r) => r.outcome === "CLEAN").every((r) =>
                r.remaining === 0 && !r.truncated));
    }

    // ---- P15k: the adapter still imports nothing new ----
    {
        const adapter = read("server/reconciliation/DepositIncidentSweep.js");
        const imports = [...adapter.matchAll(
            /^import[\s\S]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

        check("P15k the adapter still imports only node:crypto and the " +
            "pure contract, and does not touch the discrepancy store",
            JSON.stringify(imports.sort()) === JSON.stringify([
                "./DepositIncidentContract.js", "node:crypto"]) &&
            !/ReconciliationDiscrepancyStore/.test(
                withoutComments(adapter)));
    }
}

// ============================================================
section("P16. the run summary is pure and identity-free (CP661)");
// ============================================================

{
    const SECRET = "SECRET_NEVER_COPIED";
    const user = uuid();

    const resultOf = async (extra = {}) => {
        const finding = blank("DEPOSIT_CREDITED_WITHOUT_LEDGER", {
            userId: user, eventId: uuid(), eventAmount: "9007199254740993" });
        const h = harness({ findings: [finding, ...Array.from(
            { length: 3 }, () => RETRY())], detectResult: {
            findings: [finding, RETRY(), RETRY(), RETRY()], checked: 9,
            detection: {
                outcome: "INCOMPLETE", complete: false,
                limit: "DETECTION_CAP", failed: ["LEDGER_WITHOUT_EVENT"],
                overflowed: ["DOUBLE_CREDIT"], detectorsRun: 6,
                detectorsTotal: 7,
                detectors: {
                    CREDITED_WITHOUT_LEDGER: { ok: true, returned: 1,
                        overflow: false, limit: 5, failure: null },
                    LEDGER_WITHOUT_EVENT: { ok: false, returned: 0,
                        overflow: false, limit: 5, failure: "QUERY_FAILED" },
                    DOUBLE_CREDIT: { ok: true, returned: 5, overflow: true,
                        limit: 5, failure: null },
                    INTENT_CONSUMED_WITHOUT_EVENT: { ok: true, returned: 0,
                        overflow: false, limit: 5, failure: null },
                    AMOUNT_MISMATCH: { ok: true, returned: 0,
                        overflow: false, limit: 5, failure: null },
                    USER_MISMATCH: { ok: true, returned: 0,
                        overflow: false, limit: 5, failure: null },
                    RETRY_EXHAUSTED: { ok: true, returned: 3,
                        overflow: false, limit: 5, failure: null }
                } } } });

        // maxFindings 1 against one incident finding: nothing unused
        const r = await h.run({ maxFindings: 1, budgetMs: 1000,
            discrepancyMaxFindings: 2, discrepancyBudgetMs: 1000 });

        return { ...r, ...extra };
    };

    const META = { runId: uuid(), startedAtMs: 1_700_000_000_000,
        endedAtMs: 1_700_000_000_750 };

    const result = await resultOf();
    const frozenCopy = JSON.stringify(result);
    const summary = S.buildSweepRunSummary(result, META);

    check("P16a deterministic: the same inputs give the same summary, " +
        "byte for byte",
        JSON.stringify(summary) ===
            JSON.stringify(S.buildSweepRunSummary(result, META)) &&
        JSON.stringify(summary) ===
            JSON.stringify(S.buildSweepRunSummary(
                JSON.parse(JSON.stringify(result)), { ...META })));

    check("P16b the inputs are not mutated (and a deeply frozen result " +
        "is accepted)",
        JSON.stringify(result) === frozenCopy &&
        (() => {
            const deep = (o) => { Object.freeze(o);
                for (const v of Object.values(o)) {
                    if (v && typeof v === "object" && !Object.isFrozen(v)) {
                        deep(v); } } return o; };
            const metaFrozen = deep({ ...META });
            S.buildSweepRunSummary(deep(JSON.parse(frozenCopy)), metaFrozen);
            return JSON.stringify(metaFrozen) === JSON.stringify(META);
        })());

    check("P16c explicit metadata is used as given: the run id, both " +
        "timestamps as ISO strings, and a duration worked out from them",
        summary.runId === META.runId &&
        summary.startedAt === "2023-11-14T22:13:20.000Z" &&
        summary.endedAt === "2023-11-14T22:13:20.750Z" &&
        summary.durationMs === 750 && summary.durationSource === "TIMESTAMPS");

    check("P16c-ii a SUPPLIED duration wins and is labelled",
        S.buildSweepRunSummary(result, { ...META, durationMs: 12 })
            .durationMs === 12 &&
        S.buildSweepRunSummary(result, { ...META, durationMs: 12 })
            .durationSource === "SUPPLIED");

    const bare = S.buildSweepRunSummary(result);

    check("P16d missing metadata is null, never invented: no timestamps, " +
        "no duration, and the run id falls back only to the result's own " +
        "correlation id",
        bare.startedAt === null && bare.endedAt === null &&
        bare.durationMs === null && bare.durationSource === null &&
        bare.runId === result.correlationId &&
        S.buildSweepRunSummary(result, { runId: "not-a-uuid",
            startedAtMs: "yesterday", endedAtMs: NaN, durationMs: -5 })
            .startedAt === null &&
        S.buildSweepRunSummary(result, { startedAtMs: 5, endedAtMs: 1 })
            .durationMs === null);

    // ---- privacy ----
    const poisoned = await resultOf({
        retryExhaustedError: SECRET,
        incidentsError: SECRET,
        leaked: { token: SECRET, user },
        findings: [{ userId: user, amount: "9007199254740993" }],
        source: SECRET
    });
    poisoned.detection.reason = SECRET;
    poisoned.detection.failed = ["LEDGER_WITHOUT_EVENT", user,
        `${SECRET}@host`, "lower_case"];
    poisoned.detection.detectors.EVIL = { ok: SECRET, returned: SECRET,
        overflow: SECRET, failure: SECRET, userId: user };
    poisoned.detection.detectors["user@host/path"] = { ok: true };
    poisoned.ordering.strategy = SECRET;
    poisoned.incidents.limit = SECRET;
    poisoned.incidents.status = SECRET;

    const leaked = S.buildSweepRunSummary(poisoned, { ...META,
        secret: SECRET, user });
    const text = JSON.stringify(leaked);

    check("P16e an ALLOWLIST: nothing from the findings, the keys, the " +
        "users, the amounts, the error text or any unknown field is ever " +
        "copied - not even when a field that IS read carries it",
        !text.includes(SECRET) && !text.includes(user) &&
        !text.includes("9007199254740993") && !text.includes("host") &&
        !/leaked|findings|token/.test(text), text.slice(0, 200));

    check("P16e-ii only detector NAMES of the documented shape survive, " +
        "with their values type-checked",
        JSON.stringify(leaked.detection.failed) ===
            '["LEDGER_WITHOUT_EVENT"]' &&
        Object.keys(leaked.detection.detectors).includes("EVIL") &&
        leaked.detection.detectors.EVIL.ok === null &&
        leaked.detection.detectors.EVIL.returned === null &&
        leaked.detection.detectors.EVIL.failure === null &&
        !("user@host/path" in leaked.detection.detectors));

    check("P16f every string in a summary is a known value: walking the " +
        "whole summary, each string is the schema, the run id, a " +
        "timestamp, a duration source, a detector name or an enum value",
        (() => {
            const known = new Set([S.RUN_SUMMARY_SCHEMA, META.runId,
                "TIMESTAMPS", "SUPPLIED", "INCOMPLETE", "DETECTION_CAP",
                "MAX_FINDINGS", "TIME_BUDGET", "QUERY_FAILED", "THREW",
                "MALFORMED_RESULT", "NEW_FIRST_THEN_OLDEST_OBSERVED",
                "OK", "DETECTOR_ORDER", "SKIPPED", "FAILED", "MALFORMED",
                "COMPLETE", "DETECTION_FAILED", "CLEAN", "PARTIAL",
                "FINDINGS_RECORDED", "NOTHING_STORED",
                "PERSISTENCE_FAILURE", "ALL_DETECTORS_FAILED",
                "NOT_RUN", "CONNECT_FAILED", "TRANSACTION_FAILED",
                "2023-11-14T22:13:20.000Z", "2023-11-14T22:13:20.750Z"]);
            const bad = [];
            const walk = (v, key) => {
                if (typeof v === "string") {
                    if (!known.has(v) &&
                        !/^[A-Z][A-Z0-9_]{0,63}$/.test(key) &&
                        !/^[A-Z][A-Z0-9_]{0,63}$/.test(v)) { bad.push(v); }
                } else if (Array.isArray(v)) {
                    v.forEach((x) => walk(x, key));
                } else if (v && typeof v === "object") {
                    for (const [k, x] of Object.entries(v)) { walk(x, k); }
                }
            };
            walk(summary, "");
            return bad.length === 0;
        })());

    // ---- totals and flags ----
    check("P16g the totals and the per-phase counts are the result's own",
        summary.totals.attempted === result.totals.attempted &&
        summary.totals.remaining === result.totals.remaining &&
        summary.incidents.attempted === result.incidents.attempted &&
        summary.discrepancies.received === 3 &&
        summary.discrepancies.attempted === 2 &&
        summary.discrepancies.processed === 2 &&
        summary.discrepancies.remaining === 1 &&
        summary.remaining === result.remaining &&
        summary.discrepancyRemaining === 1 &&
        summary.incidentRemaining === 0);

    check("P16h detector overflow, a detector failure and persistence " +
        "truncation are separate facts in the summary",
        summary.detection.limit === "DETECTION_CAP" &&
        JSON.stringify(summary.detection.overflowed) ===
            '["DOUBLE_CREDIT"]' &&
        JSON.stringify(summary.detection.failed) ===
            '["LEDGER_WITHOUT_EVENT"]' &&
        summary.detection.detectors.DOUBLE_CREDIT.returned === 5 &&
        summary.detection.detectors.LEDGER_WITHOUT_EVENT.failure ===
            "QUERY_FAILED" &&
        summary.discrepancies.limit === "MAX_FINDINGS" &&
        summary.incidents.limit === null &&
        summary.limit === "MAX_FINDINGS" && summary.truncated === true &&
        summary.incomplete === true);

    // ---- incomplete is true unless positively whole ----
    const clean = await harness({ findings: [] }).run();
    const cleanSummary = S.buildSweepRunSummary(clean, META);

    check("P16i `incomplete` is false ONLY for a run positively known to " +
        "be whole; a malformed or empty input is incomplete, not clean",
        cleanSummary.outcome === "CLEAN" &&
        cleanSummary.incomplete === false &&
        S.buildSweepRunSummary(null).incomplete === true &&
        S.buildSweepRunSummary({}).incomplete === true &&
        S.buildSweepRunSummary("nope").outcome === null &&
        S.buildSweepRunSummary({ ...clean, outcome: "ALL_GOOD" })
            .incomplete === true &&
        S.buildSweepRunSummary({ ...clean, remaining: 1 })
            .incomplete === true &&
        S.buildSweepRunSummary({ ...clean, truncated: true })
            .incomplete === true);

    // ---- malformed detector metadata ----
    {
        const garbage = [null, undefined, 5, "x", [], { detectors: 5 },
            { detectors: [] }, { failed: "no", overflowed: 7,
                detectors: { A: null, B: 3, C: [] } }];
        let ok = true;

        for (const g of garbage) {
            const out = S.buildSweepRunSummary({ ...clean,
                detection: g });
            ok = ok && typeof out === "object" &&
                Array.isArray(out.detection.failed) &&
                typeof out.detection.detectors === "object" &&
                out.detection.complete !== true;
        }

        check("P16j malformed detector metadata never throws and never " +
            "leaks: it becomes nulls and empty lists, and the run is " +
            "incomplete", ok);
    }

    // ---- no clock, no randomness, no environment ----
    {
        const code = withoutComments(read(
            "server/reconciliation/DepositIncidentSweep.js"));
        const body = code.slice(
            code.indexOf("export function buildSweepRunSummary"),
            code.indexOf("export default runDepositIncidentSweep"));

        check("P16k the builder's source has no clock, randomness, " +
            "environment, I/O or console",
            !/Date\.now|new Date\(\)|Math\.random|randomUUID|process\.env|console\.|require\(|fetch\(/
                .test(body) && body.length > 500);

        const realNow = Date.now; const realRandom = Math.random;
        let threw = false;

        try {
            Date.now = () => { throw new Error("clock read"); };
            Math.random = () => { throw new Error("random read"); };
            S.buildSweepRunSummary(result, META);
            S.buildSweepRunSummary(result);
        } catch { threw = true; }
        finally { Date.now = realNow; Math.random = realRandom; }

        check("P16k-ii and building a summary reads neither the clock " +
            "nor a random source (both are made to throw)", threw === false);
    }
}

// ============================================================
section("P17. `incomplete` fails closed (CP661.1)");
// ============================================================

{
    const META = { runId: uuid(), startedAtMs: 1_700_000_000_000,
        endedAtMs: 1_700_000_000_100 };
    const summaryOf = (r) => S.buildSweepRunSummary(r, META);
    const clone = (o) => JSON.parse(JSON.stringify(o));
    const retries = (n) => Array.from({ length: n }, () => RETRY());

    // ---- failures with NOTHING remaining are still incomplete ----
    {
        const h = harness({ findings: [SIX()[0], SIX()[1]],
            incidents: (list) => batchOf(list.length, {
                status: "PARTIAL", opened: 1, failed: 1 }) });
        const r = await h.run();

        check("P17a PARTIAL with zero remaining and a failed incident: " +
            "the outcome is PARTIAL, nothing is truncated or remaining, " +
            "and the summary is STILL incomplete",
            r.outcome === "PARTIAL" && r.remaining === 0 &&
            r.truncated === false && r.incidents.failed === 1 &&
            summaryOf(r).incomplete === true,
            JSON.stringify([r.outcome, r.remaining, r.truncated]));
    }

    {
        const h = harness({ findings: retries(2),
            discrepancies: new Error("down") });
        const r = await h.run();

        check("P17b PERSISTENCE_FAILURE with zero remaining and failed " +
            "discrepancies: still incomplete",
            r.outcome === "PERSISTENCE_FAILURE" && r.remaining === 0 &&
            r.truncated === false &&
            r.discrepancyAccounting.failed === 2 &&
            summaryOf(r).incomplete === true);
    }

    {
        const h = harness({ findings: [SIX()[0]],
            incidents: (list) => batchOf(list.length, {
                status: "PERSISTENCE_FAILURE", opened: 0, failed: 1 }) });
        const r = await h.run();

        check("P17c PERSISTENCE_FAILURE from the incident phase alone: " +
            "incomplete",
            r.outcome === "PERSISTENCE_FAILURE" && r.remaining === 0 &&
            summaryOf(r).incomplete === true);
    }

    // ---- the whole outcomes are the only ones that can be complete ----
    {
        const clean = await harness({ findings: [] }).run();
        const recorded = await harness({
            findings: [SIX()[0], ...retries(2)] }).run();
        const nothingStored = await harness({ findings: [SIX()[0]],
            incidents: (list) => batchOf(list.length, {
                status: "NOTHING_STORED", opened: 0, skipped: 1 }) }).run();

        check("P17d CLEAN, FINDINGS_RECORDED and NOTHING_STORED with " +
            "complete detection, nothing failed and nothing remaining " +
            "are the runs that may be complete - and they are",
            clean.outcome === "CLEAN" &&
            recorded.outcome === "FINDINGS_RECORDED" &&
            nothingStored.outcome === "NOTHING_STORED" &&
            [clean, recorded, nothingStored].every((r) =>
                summaryOf(r).incomplete === false),
            [clean, recorded, nothingStored].map((r) =>
                `${r.outcome}:${summaryOf(r).incomplete}`).join(","));

        // every OTHER outcome name, forged onto an otherwise whole result
        const forged = ["INCOMPLETE", "PARTIAL", "PERSISTENCE_FAILURE",
            "DETECTION_FAILED", "WHATEVER", null, undefined, 5];
        check("P17d-ii no other outcome - and no unknown one - is ever " +
            "complete, even on an otherwise whole result",
            forged.every((o) => summaryOf({ ...clone(clean),
                outcome: o }).incomplete === true));
    }

    // ---- any positive failure count, whatever the outcome says ----
    {
        const whole = await harness({
            findings: [SIX()[0], ...retries(2)] }).run();

        const mutate = (fn) => { const r = clone(whole); fn(r); return r; };

        const cases = {
            "incidents.failed": mutate((r) => { r.incidents.failed = 1; }),
            "discrepancy failed": mutate((r) => {
                r.discrepancyAccounting.failed = 1; }),
            "totals.failed": mutate((r) => { r.totals.failed = 1; }),
            "incidentsError": mutate((r) => {
                r.incidentsError = "THREW"; }),
            "retryExhaustedError": mutate((r) => {
                r.retryExhaustedError = "MALFORMED_RESULT"; })
        };

        check("P17e any positive incident or discrepancy failure " +
            "count - or a collaborator error - makes the run incomplete " +
            "even when the outcome and every other number look whole",
            Object.values(cases).every((r) =>
                summaryOf(r).incomplete === true) &&
            summaryOf(whole).incomplete === false,
            Object.entries(cases).map(([k, r]) =>
                `${k}:${summaryOf(r).incomplete}`).join(","));
    }

    // ---- missing or malformed information fails closed ----
    {
        const whole = await harness({
            findings: [SIX()[0], ...retries(2)] }).run();

        const mutate = (fn) => { const r = clone(whole); fn(r); return r; };

        const broken = [
            mutate((r) => { delete r.totals.failed; }),
            mutate((r) => { r.totals.failed = "0"; }),
            mutate((r) => { r.totals.failed = null; }),
            mutate((r) => { r.totals.failed = NaN; }),
            mutate((r) => { r.totals = null; }),
            mutate((r) => { delete r.totals; }),
            mutate((r) => { delete r.incidents.failed; }),
            mutate((r) => { r.incidents.failed = "0"; }),
            mutate((r) => { r.incidents.failed = -0.5; }),
            mutate((r) => { r.incidents = null; }),
            mutate((r) => { delete r.incidents.remaining; }),
            mutate((r) => { delete r.incidents.truncated; }),
            mutate((r) => { delete r.discrepancyAccounting.failed; }),
            mutate((r) => { r.discrepancyAccounting.failed = undefined; }),
            mutate((r) => { r.discrepancyAccounting.failed = Infinity; }),
            mutate((r) => { r.discrepancyAccounting = null; }),
            mutate((r) => { delete r.discrepancyAccounting; }),
            mutate((r) => { delete r.remaining; }),
            mutate((r) => { r.remaining = "0"; }),
            mutate((r) => { delete r.truncated; }),
            mutate((r) => { r.truncated = "false"; }),
            mutate((r) => { delete r.incidentRemaining; }),
            mutate((r) => { delete r.discrepancyRemaining; }),
            mutate((r) => { r.detection = null; }),
            mutate((r) => { delete r.detection.complete; }),
            mutate((r) => { r.detection.complete = "true"; }),
            mutate((r) => { delete r.detection.failed; }),
            mutate((r) => { r.detection.overflowed = "none"; }),
            mutate((r) => { delete r.limit; }),
            {}, { outcome: "CLEAN" }, null, undefined, "CLEAN", 7, []
        ];

        const stillComplete = broken
            .map((r, i) => [i, summaryOf(r).incomplete])
            .filter(([, v]) => v !== true);

        check("P17f missing, null, non-numeric, NaN, Infinity, negative " +
            "or mistyped failure, remaining, truncation, detection and " +
            "phase information - and a result that is not a result at " +
            "all - is incomplete; none of the " + broken.length +
            " broken results reads as complete",
            stillComplete.length === 0, JSON.stringify(stillComplete));
    }

    // ---- detection problems and persistence truncation ----
    {
        const meta = (over) => ({
            outcome: "INCOMPLETE", complete: false, limit: "DETECTION_CAP",
            failed: [], overflowed: ["DOUBLE_CREDIT"], detectorsRun: 2,
            detectorsTotal: 2,
            detectors: {
                DOUBLE_CREDIT: { ok: true, returned: 3, overflow: true },
                RETRY_EXHAUSTED: { ok: true, returned: 0, overflow: false }
            }, ...over });

        const overflow = await harness({ detectResult: {
            findings: [], checked: 0, detection: meta({}) } }).run();

        const failedOne = await harness({ detectResult: {
            findings: [], checked: 0, detection: meta({
                limit: null, failed: ["RETRY_EXHAUSTED"], overflowed: [],
                detectorsRun: 1,
                detectors: {
                    DOUBLE_CREDIT: { ok: true, returned: 0,
                        overflow: false },
                    RETRY_EXHAUSTED: { ok: false, returned: 0,
                        overflow: false } } }) } }).run();

        const allFailed = await harness({ detectResult: {
            findings: [], checked: 0, detection: meta({
                outcome: "DETECTION_FAILED", limit: null, failed: [
                    "DOUBLE_CREDIT", "RETRY_EXHAUSTED"], overflowed: [],
                detectorsRun: 0,
                detectors: {
                    DOUBLE_CREDIT: { ok: false, returned: 0,
                        overflow: false },
                    RETRY_EXHAUSTED: { ok: false, returned: 0,
                        overflow: false } } }) } }).run();

        const threw = await harness({ detectError: new Error("x") }).run();

        // no incident findings, so one unit of the incident count is
        // handed on: 1 reserved + 1 transferred = 2 of 4 processed
        const discrepancyTruncated = await harness({
            findings: retries(4) }).run({ discrepancyMaxFindings: 1,
            maxFindings: 1 });

        const scenarios = { overflow, failedOne, allFailed, threw,
            discrepancyTruncated };

        check("P17g detector overflow, a failed detector, every detector " +
            "failing, a thrown detector and discrepancy truncation are " +
            "each incomplete, and each outcome is one of the known ones",
            Object.values(scenarios).every((r) =>
                summaryOf(r).incomplete === true &&
                Object.values(S.SWEEP_OUTCOME).includes(r.outcome)),
            Object.entries(scenarios).map(([k, r]) =>
                `${k}=${r.outcome}`).join(","));

        check("P17g-ii and the facts behind the flag are all still " +
            "there: overflow, failure and persistence truncation are " +
            "separate fields of the same summary",
            summaryOf(overflow).detection.overflowed.length === 1 &&
            summaryOf(failedOne).detection.failed.length === 1 &&
            summaryOf(discrepancyTruncated).discrepancies.remaining === 2 &&
            summaryOf(discrepancyTruncated).limit === "MAX_FINDINGS");

        // incident-phase truncation through a recorder that stops early
        const stopped = await harness({ findings: [SIX()[0], SIX()[1]],
            incidents: (list) => batchOf(list.length, {
                attempted: 1, opened: 1, remaining: list.length - 1,
                truncated: true, limit: "MAX_FINDINGS" }) }).run();

        check("P17g-iii incident-phase truncation (a recorder that left " +
            "work behind) is incomplete",
            stopped.outcome === "INCOMPLETE" && stopped.remaining === 1 &&
            summaryOf(stopped).incomplete === true &&
            summaryOf(stopped).incidentRemaining === 1);

    }

    // ---- forged limit or error on an otherwise whole result ----
    {
        const whole = await harness({
            findings: [SIX()[0], ...retries(2)] }).run();
        const forge = (fn) => { const r = clone(whole); fn(r); return r; };

        check("P17h a limit or truncation flag set anywhere on an " +
            "otherwise whole result makes it incomplete",
            [forge((r) => { r.limit = "MAX_FINDINGS"; }),
             forge((r) => { r.truncated = true; }),
             forge((r) => { r.incidents.limit = "TIME_BUDGET"; }),
             forge((r) => { r.incidents.truncated = true; }),
             forge((r) => { r.discrepancyAccounting.limit = "MAX_FINDINGS"; }),
             forge((r) => { r.discrepancyAccounting.truncated = true; }),
             forge((r) => { r.discrepancyRemaining = 1; }),
             forge((r) => { r.incidentRemaining = 1; }),
             forge((r) => { r.detection.limit = "DETECTION_CAP"; }),
             forge((r) => { r.detection.reason = "THREW"; }),
             forge((r) => { r.detection.outcome = "INCOMPLETE"; }),
             forge((r) => { r.detection.completed = false; })]
                .every((r) => summaryOf(r).incomplete === true));
    }

    // ---- the allowlist and determinism are untouched ----
    {
        const r = await harness({ findings: [SIX()[0], ...retries(2)] }).run();
        const a = JSON.stringify(summaryOf(r));
        const b = JSON.stringify(summaryOf(clone(r)));
        const keys = Object.keys(summaryOf(r)).sort();

        check("P17i the summary is still deterministic and has exactly " +
            "the documented top-level fields - the correction added no " +
            "field and copied nothing new",
            a === b && JSON.stringify(keys) === JSON.stringify([
                "detection", "discrepancies", "discrepancyRemaining",
                "durationMs", "durationSource", "endedAt", "incidentRemaining",
                "incidents", "incomplete", "limit", "ordering", "outcome",
                "remaining", "runId", "schema", "startedAt", "totals",
                "truncated"]), keys.join(","));
    }
}

console.log(`\n  ${passed} passed, ${failed} failed, 0 skipped\n`);

process.exit(failed > 0 ? 1 : 0);
