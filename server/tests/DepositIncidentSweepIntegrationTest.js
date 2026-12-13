// ============================================================
// DEPOSIT INCIDENT SWEEP - INTEGRATION - CP654
// ============================================================
//
// Joins the adapter (DepositIncidentSweep.js) to the REAL deposit
// detector, the REAL incident store and the REAL discrepancy recorder, on
// the disposable scratch database, and proves:
//
//   - the six integrity findings become incidents and
//     DEPOSIT_RETRY_EXHAUSTED becomes a discrepancy, exclusively;
//   - amounts, ids and the correlation id survive to the stored rows;
//   - repeated sweeps and concurrent sweeps do not duplicate anything;
//   - capped sweeps do not STARVE findings (and a control run without the
//     ordering proves the test would notice if they did);
//   - a store outage and a partial failure are reported, with the
//     bounded-processing metadata intact.
//
// ---- WHAT IT IS NOT ----
// Nothing is wired: no scheduler, route or alert, and the detector is fed
// CANNED rows through an injected query handle - it never reads real
// payment data and no provider is contacted. It says nothing about
// payment finality, credit, or whether any deposit rail is enabled.
//
// ---- THE DATABASE ----
// Only the disposable scratch database, decided by the harness first:
// the process is redirected to a scratch database on the verified
// disposable server BEFORE any application module is imported, and
// scratchConnectionProof must confirm the pool is on it before any claim
// runs. Without the disposable-database opt-in no database is touched:
// every database claim is SKIPPED, never reported as passing, and the
// suite exits 2.

import crypto from "node:crypto";

import {
    checkCreateDatabasePermission,
    createScratchDatabase,
    cleanupScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchDatabaseName,
    scratchConnectionProof
} from "./support/scratchDatabase.js";
import { SEVERED_CONNECTION } from "./support/disposableDatabase.js";
import { endPool, runTeardownSteps } from "./support/suiteTeardown.js";

let passed = 0;
let failed = 0;
let skipped = 0;

const real = { log: console.log.bind(console) };

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }

}

function skip(name, reason) {
    skipped += 1;
    real.log(`  SKIP  ${name}  ${reason}`);
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

console.log("\nDEPOSIT INCIDENT SWEEP - INTEGRATION (CP654)\n");

let scratch = null;
let appPool = null;
let scratchCleanup = { dropped: false };
let poolEndedBeforeDrop = null;

// CP534X.33: the stand-in's module, on the no-opt-in path only.
let injection = null;

// Loaded only after the redirect.
let sweep = null;
let store = null;
let discrepancyStore = null;
let detector = null;
let C = null;

// ------------------------------------------------------------
// fixtures
// ------------------------------------------------------------

let seq = 0;

const tag = () => {
    seq += 1;
    return `${seq}_${crypto.randomBytes(4).toString("hex")}`;
};

async function one(text, params = []) {
    return (await appPool.query(text, params)).rows[0];
}

async function many(text, params = []) {
    return (await appPool.query(text, params)).rows;
}

async function makeUser() {
    const t = `cp654_${tag()}`;
    return (await one(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
        [t.slice(0, 30), `${t}@test.invalid`])).id;
}

async function makeEvent() {
    return (await one(
        `INSERT INTO payment_events (provider, external_id, amount)
         VALUES ('CP654RAIL', $1, 5000000) RETURNING id`,
        [`tx_cp654_${tag()}`])).id;
}

async function makeLedger() {
    return (await one(
        `INSERT INTO wallet_transactions
             (user_id, type, amount, balance_before, balance_after,
              description)
         VALUES ($1, 'DEPOSIT', 5000000, 0, 5000000, 'cp654 fixture')
         RETURNING id`,
        [crypto.randomUUID()])).id;
}

async function makeIntent() {
    return (await one(
        `INSERT INTO deposit_intents
             (user_id, reference_hash, amount, expires_at)
         VALUES ($1, $2, 5000000, NOW() + INTERVAL '30 minutes')
         RETURNING id`,
        [await makeUser(), crypto.randomBytes(32).toString("hex")])).id;
}

const blank = (code, over = {}) => ({
    code, severity: "CRITICAL", userId: null, eventId: null,
    intentId: null, detail: null, key: null, ledgerEntryId: null,
    eventAmount: null, ledgerAmount: null, externalProvider: null,
    externalId: null, rowCount: null, eventUserId: null,
    intentUserId: null, ...over
});

/** A credited-without-ledger finding on a REAL event. */
async function credited(over = {}) {
    return blank("DEPOSIT_CREDITED_WITHOUT_LEDGER", {
        userId: crypto.randomUUID(), eventId: await makeEvent(),
        eventAmount: "5000000", ...over });
}

const keyOf = (finding) => C.screenFinding(finding,
    { source: "DepositReconciliation" }).row.incident_key;

const incidentRows = (finding) => many(
    `SELECT id, observation_count, status, correlation_id, source
     FROM deposit_incidents WHERE incident_key = $1
     ORDER BY occurrence_number`, [keyOf(finding)]);

/** The real detector, fed canned rows through an injected query handle. */
function cannedDetector(rows, { fail = false } = {}) {

    const canned = [
        [/SELECT e\.id, e\.user_id, e\.amount FROM payment_events e/,
            rows.orphanEvents ?? []],
        [/SELECT t\.id, t\.user_id, t\.amount FROM wallet_transactions t/,
            rows.orphanLedger ?? []],
        [/GROUP BY provider, external_id/, rows.doubled ?? []],
        [/FROM deposit_intents i/, rows.consumed ?? []],
        [/e\.amount <> t\.amount/, rows.amountMismatch ?? []],
        [/e\.user_id IS DISTINCT FROM i\.user_id/, rows.userMismatch ?? []],
        [/attempt_count >= \$1::int/, rows.exhausted ?? []]
    ];

    const fakeDb = {
        query: async (text) => {
            const sql = String(text).replace(/\s+/g, " ");
            const hit = canned.find(([pattern]) => pattern.test(sql));
            if (!hit) { throw new Error(`unexpected query: ${sql}`); }
            if (fail && hit[0].source.includes("GROUP BY")) {
                throw Object.assign(new Error("injected outage"),
                    { code: "08006" });
            }
            return { rows: hit[1], rowCount: hit[1].length };
        }
    };

    return async () => detector.reconcileDeposits({ db: fakeDb });

}

/** A db whose connections can be made to fail, delegating otherwise. */
function faultyDb({ failInsertForKey = null, failAll = false } = {}) {

    return {
        query: (text, params) => appPool.query(text, params),
        connect: async () => {

            if (failAll) {
                throw Object.assign(new Error("injected outage"),
                    { code: "08006" });
            }

            const client = await appPool.connect();

            return {
                query: async (text, params) => {
                    const sql = typeof text === "string" ? text : text.text;

                    if (failInsertForKey !== null &&
                        /INSERT INTO deposit_incidents\b/.test(sql) &&
                        params && params[0] === failInsertForKey) {
                        throw Object.assign(new Error("injected"),
                            { code: "XX000" });
                    }

                    return client.query(text, params);
                },
                release: (arg) => client.release(arg)
            };

        }
    };

}

const runSweep = (detect, over = {}) => sweep.runDepositIncidentSweep({
    maxFindings: 1000, budgetMs: 120000,
    discrepancyMaxFindings: 1000, discrepancyBudgetMs: 120000, detect,
    recordIncidents: store.recordIncidentObservationsBounded,
    recordDiscrepancies: discrepancyStore.recordReconciliationFindings,
    lookupLiveIncidents: store.listLiveIncidentActivity,
    db: appPool, ...over });

const staticDetect = (findings) => async () =>
    ({ findings, checked: findings.length });

// ------------------------------------------------------------
// the suite
// ------------------------------------------------------------

async function runTests() {

    // ============================================================
    section("I1. the real detector, adapter, store and discrepancy path");
    // ============================================================

    const runId = crypto.randomUUID();
    let ids;
    let users;
    let provider;
    let externalId;
    let firstSweep;

    {
        ids = {
            ev1: await makeEvent(), led1: await makeLedger(),
            int1: await makeIntent(), ev2: await makeEvent(),
            ev3: await makeEvent(), ev4: await makeEvent()
        };
        users = Array.from({ length: 7 }, () => crypto.randomUUID());
        provider = "CP654RAIL";
        externalId = `dbl_${tag()}`;

        const detect = cannedDetector({
            orphanEvents: [{ id: ids.ev1, user_id: users[0],
                amount: "9007199254740993" }],
            orphanLedger: [{ id: ids.led1, user_id: users[1],
                amount: "9223372036854775807" }],
            doubled: [{ provider, external_id: externalId, n: 2,
                any_user: users[2] }],
            consumed: [{ id: ids.int1, user_id: users[3] }],
            amountMismatch: [{ id: ids.ev2, user_id: users[4],
                event_amount: "5000000", ledger_amount: "4000000" }],
            userMismatch: [{ id: ids.ev3, event_user: users[5],
                intent_user: users[6] }],
            exhausted: [{ id: ids.ev4, user_id: null, attempt_count: 12 }]
        });

        firstSweep = await runSweep(detect, { runId });

        check("I1a the sweep over seven canned findings is " +
            "FINDINGS_RECORDED: six incidents opened and one discrepancy " +
            "opened, nothing skipped or failed",
            firstSweep.outcome === "FINDINGS_RECORDED" &&
            firstSweep.incidents.opened === 6 &&
            firstSweep.retryExhausted.opened === 1 &&
            firstSweep.totals.skipped === 0 && firstSweep.totals.failed === 0,
            JSON.stringify(firstSweep));

        const incidents = await many(
            `SELECT incident_type, correlation_id, source,
                    detected_event_amount, detected_ledger_amount,
                    affected_user_id, event_user_id, intent_user_id
             FROM deposit_incidents ORDER BY incident_type`);

        check("I1b exactly six incidents exist, one per incident type, " +
            "and none of them is DEPOSIT_RETRY_EXHAUSTED",
            incidents.length === 6 &&
            new Set(incidents.map((i) => i.incident_type)).size === 6 &&
            !incidents.some((i) =>
                i.incident_type === "DEPOSIT_RETRY_EXHAUSTED"));

        check("I1c the run UUID is the correlation id on every incident, " +
            "and the source is the fixed constant",
            incidents.every((i) => i.correlation_id === runId &&
                i.source === "DepositReconciliation") &&
            firstSweep.correlationId === runId);

        const big = incidents.find((i) =>
            i.incident_type === "DEPOSIT_CREDITED_WITHOUT_LEDGER");
        const max = incidents.find((i) =>
            i.incident_type === "DEPOSIT_LEDGER_WITHOUT_EVENT");

        check("I1d amounts above 2^53 reach the database EXACT: " +
            "9007199254740993 and 9223372036854775807",
            big.detected_event_amount === "9007199254740993" &&
            max.detected_ledger_amount === "9223372036854775807",
            JSON.stringify([big, max]));

        const mismatch = incidents.find((i) =>
            i.incident_type === "DEPOSIT_USER_MISMATCH");

        check("I1e the user mismatch kept the event's user and the " +
            "intent's user separately, exactly as detected",
            mismatch.event_user_id === users[5] &&
            mismatch.intent_user_id === users[6] &&
            mismatch.affected_user_id === null);

        const discrepancies = await many(
            `SELECT discrepancy_type, source, correlation_id, status
             FROM reconciliation_discrepancies
             WHERE subject_payment_event_id = $1`, [ids.ev4]);

        check("I1f DEPOSIT_RETRY_EXHAUSTED became a DISCREPANCY on the " +
            "existing path - same source and the same correlation id - " +
            "and only there",
            discrepancies.length === 1 &&
            discrepancies[0].discrepancy_type === "DEPOSIT_RETRY_EXHAUSTED" &&
            discrepancies[0].source === "DepositReconciliation" &&
            discrepancies[0].correlation_id === runId &&
            discrepancies[0].status === "OPEN",
            JSON.stringify(discrepancies));

        check("I1g the detector's amounts crossed the adapter as strings",
            typeof firstSweep.detection.detected === "number" &&
            firstSweep.detection.incidentFindings === 6 &&
            firstSweep.detection.retryExhaustedFindings === 1);
    }

    // ============================================================
    section("I2. a repeat sweep records nothing twice");
    // ============================================================

    {
        const detect = cannedDetector({
            orphanEvents: [{ id: ids.ev1, user_id: users[0],
                amount: "9007199254740993" }],
            orphanLedger: [{ id: ids.led1, user_id: users[1],
                amount: "9223372036854775807" }],
            doubled: [{ provider, external_id: externalId, n: 2,
                any_user: users[2] }],
            consumed: [{ id: ids.int1, user_id: users[3] }],
            amountMismatch: [{ id: ids.ev2, user_id: users[4],
                event_amount: "5000000", ledger_amount: "4000000" }],
            userMismatch: [{ id: ids.ev3, event_user: users[5],
                intent_user: users[6] }],
            exhausted: [{ id: ids.ev4, user_id: null, attempt_count: 12 }]
        });

        const second = await runSweep(detect, {
            runId: crypto.randomUUID() });

        check("I2a the same seven findings again: six incidents OBSERVED " +
            "and the discrepancy SEEN - nothing opened",
            second.outcome === "FINDINGS_RECORDED" &&
            second.incidents.observed === 6 && second.incidents.opened === 0 &&
            second.retryExhausted.seen === 1 &&
            second.retryExhausted.opened === 0, JSON.stringify(second.totals));

        const counts = await one(
            `SELECT (SELECT COUNT(*) FROM deposit_incidents)::int AS i,
                    (SELECT COUNT(*) FROM reconciliation_discrepancies
                     WHERE subject_payment_event_id = $1
                     AND status <> 'RESOLVED')::int AS d`, [ids.ev4]);

        check("I2b still exactly six incidents and one live discrepancy",
            counts.i === 6 && counts.d === 1, JSON.stringify(counts));

        const rows = await many(
            `SELECT observation_count, correlation_id FROM deposit_incidents`);

        check("I2c every incident was counted twice, and the correlation " +
            "id stayed the FIRST run's (it is fixed when an incident opens)",
            rows.every((r) => r.observation_count === 2 &&
                r.correlation_id === runId));
    }

    // ============================================================
    section("I3. capped sweeps do not starve findings");
    // ============================================================

    {
        const seven = [];
        for (let i = 0; i < 7; i += 1) { seven.push(await credited()); }

        const detect = staticDetect(seven);
        const stored = async () => {
            let n = 0;
            for (const f of seven) { n += (await incidentRows(f)).length; }
            return n;
        };

        const s1 = await runSweep(detect, { maxFindings: 3 });
        const after1 = await stored();
        const s2 = await runSweep(detect, { maxFindings: 3 });
        const after2 = await stored();
        const s3 = await runSweep(detect, { maxFindings: 3 });
        const after3 = await stored();

        check("I3a sweep one: three recorded, INCOMPLETE with four " +
            "remaining and the limit named",
            s1.outcome === "INCOMPLETE" && s1.incidents.opened === 3 &&
            s1.remaining === 4 && s1.limit === "MAX_FINDINGS" &&
            after1 === 3, JSON.stringify([s1.outcome, after1]));

        check("I3b sweep two processes the findings that have NO " +
            "incident yet FIRST: three more opened, six in all",
            s2.incidents.opened === 3 && s2.incidents.observed === 0 &&
            after2 === 6, JSON.stringify([s2.incidents.opened, after2]));

        check("I3c sweep three opens the last new one and then the two " +
            "observed LONGEST AGO: all seven now have an incident",
            s3.incidents.opened === 1 && s3.incidents.observed === 2 &&
            after3 === 7, JSON.stringify([s3.incidents.opened,
                s3.incidents.observed, after3]));

        check("I3d the ordering was reported as lookup-based each time",
            [s1, s2, s3].every((s) =>
                s.ordering.strategy === "NEW_FIRST_THEN_OLDEST_OBSERVED" &&
                s.ordering.lookup === "OK"));

        for (let i = 0; i < 9; i += 1) { await runSweep(detect,
            { maxFindings: 3 }); }

        const counts = [];
        for (const f of seven) {
            counts.push((await incidentRows(f))[0].observation_count);
        }

        check("I3e after twelve capped sweeps EVERY finding has kept " +
            "being observed, fairly: the observation counts of the seven " +
            "differ by at most one",
            Math.max(...counts) - Math.min(...counts) <= 1 &&
            Math.min(...counts) >= 5, JSON.stringify(counts));

        // ---- the control: the same scenario WITHOUT the ordering ----
        const control = [];
        for (let i = 0; i < 7; i += 1) { control.push(await credited()); }

        const noOrdering = { lookupLiveIncidents: null };
        let last;

        for (let i = 0; i < 5; i += 1) {
            last = await runSweep(staticDetect(control),
                { maxFindings: 3, ...noOrdering });
        }

        const controlStored = [];
        for (const f of control) {
            controlStored.push((await incidentRows(f)).length);
        }

        check("I3f CONTROL: without the ordering, five capped sweeps in " +
            "detector order record the SAME first three every time and " +
            "the other four NEVER - the starvation the ordering exists " +
            "to prevent",
            JSON.stringify(controlStored) === "[1,1,1,0,0,0,0]" &&
            last.ordering.lookup === "SKIPPED", JSON.stringify(controlStored));
    }

    // ============================================================
    section("I4. a failed lookup is reported, never trusted");
    // ============================================================

    {
        const findings = [await credited(), await credited()];
        const r = await runSweep(staticDetect(findings), {
            lookupLiveIncidents: async () => {
                throw new Error("lookup down");
            } });

        check("I4a a lookup that fails: DETECTOR order, flagged FAILED, " +
            "the sweep still records everything",
            r.ordering.lookup === "FAILED" &&
            r.ordering.strategy === "DETECTOR_ORDER" &&
            r.outcome === "FINDINGS_RECORDED" && r.incidents.opened === 2);

        const refused = await runSweep(staticDetect([await credited()]), {
            lookupLiveIncidents: async () =>
                ({ success: false, reason: "INVALID_KEYS" }) });

        check("I4b a lookup that refuses is FAILED too",
            refused.ordering.lookup === "FAILED" &&
            refused.outcome === "FINDINGS_RECORDED");
    }

    // ============================================================
    section("I5. partial processing and outage, metadata intact");
    // ============================================================

    {
        const f1 = await credited();
        const f2 = await credited();
        const f3 = await credited();
        const poisoned = keyOf(f2);

        const partial = await runSweep(staticDetect([f1, f2, f3]), {
            maxFindings: 2, db: faultyDb({ failInsertForKey: poisoned }) });

        check("I5a one finding fails inside a capped batch: PARTIAL - " +
            "and truncated, limit and remaining survive at the top",
            partial.outcome === "PARTIAL" && partial.incidents.opened === 1 &&
            partial.incidents.failed === 1 && partial.truncated === true &&
            partial.limit === "MAX_FINDINGS" && partial.remaining === 1,
            JSON.stringify(partial));

        check("I5b the finding that succeeded stays COMMITTED, the " +
            "failed one and the unprocessed one are not in the database",
            (await incidentRows(f1)).length === 1 &&
            (await incidentRows(f2)).length === 0 &&
            (await incidentRows(f3)).length === 0);

        const g1 = await credited();
        const g2 = await credited();
        const g3 = await credited();
        const outage = await runSweep(staticDetect([g1, g2, g3]), {
            maxFindings: 2, db: faultyDb({ failAll: true }),
            lookupLiveIncidents: null });

        check("I5c a store OUTAGE: both attempted findings failed, " +
            "PERSISTENCE_FAILURE - and the truncation is still reported",
            outage.outcome === "PERSISTENCE_FAILURE" &&
            outage.incidents.failed === 2 && outage.truncated === true &&
            outage.remaining === 1 && outage.limit === "MAX_FINDINGS",
            JSON.stringify(outage));

        check("I5d nothing was stored during the outage",
            (await incidentRows(g1)).length === 0 &&
            (await incidentRows(g3)).length === 0);

        const recovered = await runSweep(staticDetect([g1, g2, g3]), {
            maxFindings: 10 });

        check("I5e the NEXT sweep after the outage records them all - " +
            "the deterministic key is what makes a lost run safe",
            recovered.outcome === "FINDINGS_RECORDED" &&
            recovered.incidents.opened === 3 &&
            (await incidentRows(g2)).length === 1);
    }

    // ============================================================
    section("I6. the detector failing is never CLEAN");
    // ============================================================

    {
        const before = (await one(
            `SELECT COUNT(*)::int AS n FROM deposit_incidents`)).n;

        const r = await runSweep(cannedDetector({}, { fail: true }));

        check("I6a the REAL detector hitting a failing query: " +
            "DETECTION_FAILED, not CLEAN, nothing recorded",
            r.outcome === "DETECTION_FAILED" &&
            r.detection.completed === false && r.incidents === null &&
            (await one(`SELECT COUNT(*)::int AS n FROM deposit_incidents`))
                .n === before);

        const clean = await runSweep(cannedDetector({}));

        check("I6b and the same detector over NO findings is CLEAN",
            clean.outcome === "CLEAN" && clean.detection.completed === true &&
            clean.detection.checked === 0 && clean.remaining === 0);
    }

    // ============================================================
    section("I7. concurrent sweeps");
    // ============================================================

    {
        const findings = [await credited(), await credited(),
            await credited()];

        const [a, b] = await Promise.all([
            runSweep(staticDetect(findings)),
            runSweep(staticDetect(findings))
        ]);

        const counts = [];
        for (const f of findings) {
            counts.push(await incidentRows(f));
        }

        check("I7a two sweeps at once over the same findings: neither " +
            "fails, and there is still exactly ONE incident per finding",
            a.outcome === "FINDINGS_RECORDED" &&
            b.outcome === "FINDINGS_RECORDED" &&
            counts.every((rows) => rows.length === 1),
            JSON.stringify([a.totals, b.totals]));

        check("I7b every finding was counted by both sweeps (one opened " +
            "it, one observed it) - observation_count is observations, " +
            "not distinct runs",
            counts.every((rows) => rows[0].observation_count === 2) &&
            a.incidents.opened + b.incidents.opened === 3 &&
            a.incidents.observed + b.incidents.observed === 3,
            JSON.stringify(counts.map((r) => r[0].observation_count)));
    }

    // ============================================================
    section("I8. the live-incident lookup");
    // ============================================================

    {
        const live = await credited();
        const acked = await credited();
        const resolved = await credited();
        const absent = await credited();
        const operator = await makeUser();

        const opened = {};
        for (const [name, f] of [["live", live], ["acked", acked],
            ["resolved", resolved]]) {
            opened[name] = (await store.recordIncidentObservation(f,
                { source: "DepositReconciliation", db: appPool })).incident;
        }

        await store.acknowledgeIncident({ incidentId: opened.acked.id,
            actorId: operator, db: appPool });
        await store.resolveIncident({ incidentId: opened.resolved.id,
            expectedStatus: "OPEN", actorId: operator,
            reason: "FALSE_POSITIVE", evidenceReference: "CASE:L-1",
            db: appPool });

        const keys = [live, acked, resolved, absent].map(keyOf);
        const r = await store.listLiveIncidentActivity(keys,
            { db: appPool });

        const names = r.live.map((row) => row.incident_key).sort();

        check("I8a the lookup returns the OPEN and ACKNOWLEDGED " +
            "incidents, and NOT the resolved one or the absent one",
            r.success === true && names.length === 2 &&
            names.includes(keyOf(live)) && names.includes(keyOf(acked)) &&
            !names.includes(keyOf(resolved)) &&
            !names.includes(keyOf(absent)), JSON.stringify(names));

        check("I8b it returns exactly two columns - an internal read, " +
            "never an operator projection",
            r.live.every((row) =>
                JSON.stringify(Object.keys(row).sort()) ===
                JSON.stringify(["incident_key", "last_observed_at"]) &&
                row.last_observed_at instanceof Date));

        check("I8c it returns only the keys it was asked about",
            (await store.listLiveIncidentActivity([keyOf(live)],
                { db: appPool })).live.length === 1);

        check("I8d no keys is an empty answer, not an error",
            JSON.stringify(await store.listLiveIncidentActivity([],
                { db: appPool })) === JSON.stringify({ success: true,
                    live: [] }));

        const refused = [null, undefined, "k", [""], [5], ["a\u0000b"]];
        let all = true;
        for (const bad of refused) {
            const x = await store.listLiveIncidentActivity(bad,
                { db: appPool });
            all = all && x.success === false && x.reason === "INVALID_KEYS";
        }

        check("I8e anything that is not an array of clean non-empty " +
            "strings is refused INVALID_KEYS, before any query",
            all);

        const recurrence = await runSweep(staticDetect([resolved]));

        check("I8f a RESOLVED incident is not live, so its finding " +
            "returns as a NEW occurrence - recorded first, as a new one",
            recurrence.ordering.newFindings === 1 &&
            recurrence.incidents.recurred === 1 &&
            (await incidentRows(resolved)).length === 2);
    }

    // ============================================================
    section("I8b. the retry-exhausted phase is bounded (CP661)");
    // ============================================================

    {
        const incidentEvent = await makeEvent();
        const events = [];
        for (let i = 0; i < 5; i += 1) { events.push(await makeEvent()); }

        const detect = cannedDetector({
            orphanEvents: [{ id: incidentEvent, user_id: crypto.randomUUID(),
                amount: "5000000" }],
            exhausted: events.map((id) => ({
                id, user_id: null, attempt_count: 12 }))
        });

        const discrepancyRows = async () => (await one(
            `SELECT COUNT(*)::int AS n FROM reconciliation_discrepancies
             WHERE subject_payment_event_id = ANY($1::uuid[])`,
            [events])).n;

        // one incident finding with maxFindings 1: nothing unused to hand on
        const first = await runSweep(detect, { maxFindings: 1,
            discrepancyMaxFindings: 2, discrepancyBudgetMs: 120000 });

        check("I8b-a with a discrepancy limit of 2 against five real " +
            "retry-exhausted findings: two are stored in the REAL " +
            "discrepancy store, three are REMAINING, and the run is " +
            "INCOMPLETE - not FINDINGS_RECORDED",
            first.outcome === "INCOMPLETE" &&
            first.incidents.opened === 1 &&
            first.discrepancyAccounting.opened === 2 &&
            first.discrepancyAccounting.attempted === 2 &&
            first.discrepancyAccounting.remaining === 3 &&
            first.remaining === 3 && first.limit === "MAX_FINDINGS" &&
            await discrepancyRows() === 2, JSON.stringify([first.outcome,
                first.discrepancyAccounting]));

        const second = await runSweep(detect, { maxFindings: 1,
            discrepancyMaxFindings: 100, discrepancyBudgetMs: 120000 });

        check("I8b-b running again finishes the remaining work " +
            "idempotently: the first two are SEEN, the other three " +
            "opened, five discrepancy rows in all, nothing duplicated",
            second.outcome === "FINDINGS_RECORDED" &&
            second.discrepancyAccounting.seen === 2 &&
            second.discrepancyAccounting.opened === 3 &&
            second.remaining === 0 && await discrepancyRows() === 5,
            JSON.stringify(second.discrepancyAccounting));

        const third = await runSweep(detect, { maxFindings: 1,
            discrepancyMaxFindings: 100, discrepancyBudgetMs: 120000 });

        check("I8b-c and a third run opens nothing: five SEEN, five rows",
            third.discrepancyAccounting.seen === 5 &&
            third.discrepancyAccounting.opened === 0 &&
            await discrepancyRows() === 5);

        const a = third.discrepancyAccounting;

        check("I8b-d the accounting identities hold on real results",
            a.attempted + a.remaining === a.received &&
            a.processed + a.skipped + a.failed === a.attempted);
    }

    // ============================================================
    section("I9. nothing the sweep must never do");
    // ============================================================

    {
        const untouched = await one(
            `SELECT (SELECT COUNT(*) FROM wallets)::int AS wallets,
                    (SELECT COUNT(*) FROM escrows)::int AS escrows,
                    (SELECT COUNT(*) FROM withdrawals)::int AS withdrawals,
                    (SELECT COUNT(*) FROM wallet_transactions
                     WHERE description <> 'cp654 fixture')::int AS ledger,
                    (SELECT COUNT(*) FROM payment_events
                     WHERE status <> 'RECEIVED')::int AS credited`);

        check("I9a no wallet, escrow, withdrawal or non-fixture ledger " +
            "row exists, and no payment event left RECEIVED: the sweep " +
            "and the store wrote none",
            untouched.wallets === 0 && untouched.escrows === 0 &&
            untouched.withdrawals === 0 && untouched.ledger === 0 &&
            untouched.credited === 0, JSON.stringify(untouched));

        const resolvedByMachine = await one(
            `SELECT COUNT(*)::int AS n FROM deposit_incidents
             WHERE status = 'RESOLVED' AND resolved_by IS NULL`);

        check("I9b the sweep resolved nothing: no incident is RESOLVED " +
            "without an operator (decision D3)",
            resolvedByMachine.n === 0);
    }

}

// ------------------------------------------------------------
// the database decision, then the suite, then cleanup
// ------------------------------------------------------------

try {

    {
        const permission = await checkCreateDatabasePermission();

        if (permission.ok) {

            scratch = scratchDatabaseName();

            await createScratchDatabase(scratch);
            await migrateScratchDatabase(scratch);

            redirectProcessToScratch(scratch);

            console.log(`  scratch database : ${scratch}`);
            console.log("  production       : REFUSED");

        } else {

            Object.assign(process.env, SEVERED_CONNECTION);

            // CP534X.33: NO REDIRECT, SO NO REAL POOL. Without the
            // opt-in the redirect above never runs, and the
            // config/database.js import below would evaluate the
            // application pool from the inherited DB_* (.env's
            // server and role). The sever above replaces every
            // DB_*, and the hook below answers every import of
            // config/database.js with the in-process stand-in, so
            // no pg.Pool is built at all. Same pattern as
            // TournamentPlayabilityTest.
            injection = await import("./support/injectRejectingDatabase.js");

            console.log("  no scratch database: " + permission.reason);
            console.log("  the database claims will be SKIPPED, not passed.");

        }
    }

    if (scratch !== null) {

        appPool = (await import("../config/database.js")).default;

        section("0. the application pool is on the scratch database");

        const proof = await scratchConnectionProof(appPool, scratch);

        check("0a the APPLICATION pool is on the disposable scratch " +
            "database, on the disposable server",
            proof.ok, proof.problems.join("; "));

        if (!proof.ok) {
            throw new Error("REFUSING TO CONTINUE: the application pool " +
                "is not on the scratch database.");
        }

        // Only now: modules that reach config/database.js.
        C = await import("../reconciliation/DepositIncidentContract.js");
        store = await import("../reconciliation/DepositIncidentStore.js");
        sweep = await import("../reconciliation/DepositIncidentSweep.js");
        discrepancyStore = await import(
            "../reconciliation/ReconciliationDiscrepancyStore.js");
        detector = await import("../reconciliation/DepositReconciliation.js");

        await runTests();

    } else {

        for (const area of [
            "I1 the real detector, adapter, store and discrepancy path",
            "I2 a repeat sweep",
            "I3 capped sweeps do not starve",
            "I4 a failed lookup",
            "I5 partial processing and outage",
            "I6 the detector failing is never CLEAN",
            "I7 concurrent sweeps",
            "I8 the live-incident lookup",
            "I9 nothing the sweep must never do"
        ]) {
            skip(area, "no disposable database - this did NOT run");
        }

    }

} finally {

    const teardown = await runTeardownSteps([
        {
            name: "end the application pool",
            run: async () => endPool(appPool)
        },
        {
            name: "drop the scratch database",
            run: async () => {
                poolEndedBeforeDrop =
                    appPool === null || appPool.ended === true;
                if (scratch !== null) {
                    scratchCleanup = await cleanupScratchDatabase(scratch);
                }
            }
        }
    ]);

    section("T. teardown");

    if (scratch !== null) {
        check("T1 the scratch database was dropped", scratchCleanup.dropped);
    } else {
        skip("T1 the scratch database was dropped",
            "no scratch database was created, so there was none to drop");
    }

    check("T2 the application pool was closed BEFORE the drop began",
        poolEndedBeforeDrop === true || poolEndedBeforeDrop === null,
        `ended=${poolEndedBeforeDrop}`);

    check("T3 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(
    `\n  ${passed} passed, ${failed} failed, ${skipped} skipped\n`
);

if (skipped > 0) {
    console.log(
        "  NOTE: skipped assertions did NOT run and must not be " +
        "reported as passing.\n");
}

process.exit(failed > 0 ? 1 : (skipped > 0 ? 2 : 0));
