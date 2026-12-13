// ============================================================
// DEPOSIT INCIDENT STORE - CP639 (Phase B)
// ============================================================
//
// Proves DepositIncidentStore against a real PostgreSQL schema
// (migrations 034 and 035): opening, repeating and recurring an
// incident, acknowledging and resolving one, the audit that must move
// with every change, the bounded retry of a lost race, the batch
// status, the operator projection, and the detector's structured
// findings flowing into the store.
//
// ---- WHAT THIS SUITE IS NOT ----
// It does not wire anything. No scheduler, route or alert transport is
// involved, and nothing here says anything about payment finality,
// credit, or whether any deposit rail is enabled. The detector is run
// against a CANNED in-memory result set, never against real payment
// data, and no provider is contacted.
//
// ---- THE DATABASE ----
// Only the disposable scratch database, decided by the harness first:
// the process is redirected to a scratch database on the verified
// disposable server BEFORE any application module is imported, and
// scratchConnectionProof must confirm the pool is on it before any
// claim runs. Without the disposable-database opt-in no database is
// touched: every database claim is SKIPPED, never reported as passing,
// and the suite exits 2.
//
// ---- HOW THE RACES ARE MADE REAL ----
// A "lost race" is not simulated where it can be produced. Two
// transactions are overlapped on purpose: one inserts and stays
// UNCOMMITTED, the store's own insert is then observed WAITING on it
// (pg_stat_activity, wait_event_type = Lock), and only then is the
// first committed. The store must roll back, re-read, and finish.
// Where an error cannot be produced honestly (a deadlock, a trigger
// refusal) an injected error proves the CLASSIFICATION instead, and the
// assertion says so.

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

/** A skipped assertion did NOT run and must never count as passing. */
function skip(name, reason) {
    skipped += 1;
    real.log(`  SKIP  ${name}  ${reason}`);
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

console.log("\nDEPOSIT INCIDENT STORE (CP639 PHASE B)\n");

let scratch = null;
let appPool = null;
let scratchCleanup = { dropped: false };
let poolEndedBeforeDrop = null;

// CP534X.33: the stand-in's module, on the no-opt-in path only.
let injection = null;

// Loaded only after the redirect.
let store = null;
let C = null;
let detector = null;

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

    const t = `cp639_${tag()}`;

    return (await one(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
        [t.slice(0, 30), `${t}@test.invalid`])).id;

}

async function makeEvent() {

    return (await one(
        `INSERT INTO payment_events (provider, external_id, amount)
         VALUES ('CP639RAIL', $1, 5000000) RETURNING id`,
        [`tx_cp639_${tag()}`])).id;

}

async function makeLedger() {

    return (await one(
        `INSERT INTO wallet_transactions
             (user_id, type, amount, balance_before, balance_after,
              description)
         VALUES ($1, 'DEPOSIT', 5000000, 0, 5000000, 'cp639 fixture')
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

const SOURCE = "CP639_STORE_TEST";

/** A detector-shaped finding for each type, on fresh real subjects. */
async function makeFinding(type, over = {}) {

    const base = {
        code: type, severity: "CRITICAL", userId: null, eventId: null,
        intentId: null, detail: null, key: null, ledgerEntryId: null,
        eventAmount: null, ledgerAmount: null, externalProvider: null,
        externalId: null, rowCount: null, eventUserId: null,
        intentUserId: null
    };

    switch (type) {
    case "DEPOSIT_CREDITED_WITHOUT_LEDGER":
        return { ...base, userId: crypto.randomUUID(),
            eventId: await makeEvent(), eventAmount: "5000000", ...over };
    case "DEPOSIT_LEDGER_WITHOUT_EVENT": {
        const id = await makeLedger();
        return { ...base, userId: crypto.randomUUID(), detail: id,
            ledgerEntryId: id, ledgerAmount: "5000000", ...over };
    }
    case "DEPOSIT_DOUBLE_CREDIT":
        return { ...base, userId: crypto.randomUUID(),
            detail: "2 rows for one external payment",
            externalProvider: "CP639RAIL",
            externalId: `dbl_${tag()}`, rowCount: 2, ...over };
    case "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT":
        return { ...base, severity: "WARNING", userId: crypto.randomUUID(),
            intentId: await makeIntent(), ...over };
    case "DEPOSIT_AMOUNT_MISMATCH":
        return { ...base, userId: crypto.randomUUID(),
            eventId: await makeEvent(),
            detail: "event=5000000 ledger=4000000",
            eventAmount: "5000000", ledgerAmount: "4000000", ...over };
    case "DEPOSIT_USER_MISMATCH":
        return { ...base, eventId: await makeEvent(),
            userId: crypto.randomUUID(),
            detail: "event user differs from intent user",
            eventUserId: crypto.randomUUID(),
            intentUserId: crypto.randomUUID(), ...over };
    default:
        throw new Error(`no fixture for ${type}`);
    }

}

const credited = (over) =>
    makeFinding("DEPOSIT_CREDITED_WITHOUT_LEDGER", over);

const record = (finding, options = {}) =>
    store.recordIncidentObservation(finding,
        { source: SOURCE, ...options });

/** A db whose connections can be observed and made to fail. */
function instrumentedDb(inject = null) {

    const log = { begin: 0, rollback: 0, commit: 0, queries: 0 };

    return {
        log,
        connect: async () => {

            const client = await appPool.connect();

            return {
                query: async (text, params) => {

                    const sql = typeof text === "string" ? text : text.text;

                    log.queries += 1;

                    if (sql === "BEGIN") { log.begin += 1; }
                    if (sql === "ROLLBACK") { log.rollback += 1; }
                    if (sql === "COMMIT") { log.commit += 1; }

                    const injected = inject ? inject(sql, params, log) : null;

                    if (injected) {
                        throw injected;
                    }

                    return client.query(text, params);

                },
                release: () => client.release()
            };

        }
    };

}

const pgError = (code, constraint) =>
    Object.assign(new Error(`injected ${code}`), { code, constraint });

const isIncidentInsert = (sql) =>
    /INSERT INTO deposit_incidents\b/.test(sql);

const isAuditInsert = (sql) =>
    /INSERT INTO deposit_incident_audit/.test(sql);

const auditRows = (incidentId) => many(
    `SELECT action, previous_status, new_status, actor_type, actor_id,
            reason, evidence_reference
     FROM deposit_incident_audit WHERE incident_id = $1
     ORDER BY occurred_at ASC, id ASC`, [incidentId]);

const rawIncident = (id) => one(
    `SELECT * FROM deposit_incidents WHERE id = $1`, [id]);

const sameKeys = (record, fields) =>
    JSON.stringify(Object.keys(record).sort()) ===
    JSON.stringify([...fields].sort());

async function waitForLockedIncidentInsert(excludePid, waitMs = 5000) {

    const deadline = Date.now() + waitMs;

    while (Date.now() < deadline) {

        const waiting = await many(
            `SELECT pid FROM pg_stat_activity
             WHERE datname = current_database()
             AND pid <> $1
             AND wait_event_type = 'Lock'
             AND query ILIKE '%INSERT INTO deposit_incidents%'`,
            [excludePid]);

        if (waiting.length > 0) {
            return true;
        }

        await new Promise((resolve) => setTimeout(resolve, 20));

    }

    return false;

}

/**
 * A db for ONE store operation that records the backend pid of every
 * connection the operation borrows (read on the connection itself,
 * before the operation uses it), so a waiting backend can be attributed
 * to THAT operation and to no other session.
 */
function pidTrackingDb() {

    const pids = [];

    return {
        pids,
        db: {
            connect: async () => {

                const client = await appPool.connect();

                pids.push((await client.query(
                    "SELECT pg_backend_pid() AS pid")).rows[0].pid);

                return {
                    query: (text, params) => client.query(text, params),
                    release: () => client.release()
                };

            }
        }
    };

}

/**
 * Waits (bounded) for a backend that is in a PostgreSQL Lock wait,
 * BLOCKED BY the given holder backend, on a query that touches
 * deposit_incidents - whatever the statement is (a SELECT ... FOR UPDATE
 * of the predecessor row, or an INSERT into a unique index) - AND that
 * is one of `operationPids`, the backends the operation under test
 * borrowed (see pidTrackingDb).
 *
 * Three independent facts must hold: PostgreSQL reports the backend in
 * a Lock wait; pg_blocking_pids() names THE HOLDER as the blocker (a
 * backend that is merely active, or merely slow, is not in the
 * result); and the backend is the OPERATION's own, so no other session
 * blocked by the holder can satisfy it. Returns the waiter's row (pid,
 * wait_event_type, wait_event, query) or null on timeout, so a timeout
 * can never pass for an observation.
 */
async function waitForBackendBlockedBy(holderPid, operationPids,
    waitMs = 5000) {

    const deadline = Date.now() + waitMs;

    while (Date.now() < deadline) {

        const waiting = await many(
            `SELECT pid, wait_event_type, wait_event, query
             FROM pg_stat_activity
             WHERE datname = current_database()
             AND pid <> $1::int
             AND pid <> pg_backend_pid()
             AND pid = ANY ($2::int[])
             AND wait_event_type = 'Lock'
             AND $1::int = ANY (pg_blocking_pids(pid))
             AND query ILIKE '%deposit_incidents%'`,
            [holderPid, [...operationPids]]);

        if (waiting.length > 0) {
            return waiting[0];
        }

        await new Promise((resolve) => setTimeout(resolve, 20));

    }

    return null;

}

/** A raw, uncommitted incident insert on its own transaction. */
async function insertRaw(client, row, occurrence, previous) {

    const values = {
        ...row,
        occurrence_number: occurrence,
        previous_incident_id: previous ? previous.id : null,
        previous_occurrence_number:
            previous ? previous.occurrence_number : null,
        last_observed_detail: row.detected_detail
    };

    const columns = Object.keys(values);

    return client.query(
        `INSERT INTO deposit_incidents (${columns.join(", ")})
         VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})
         RETURNING id, occurrence_number`,
        columns.map((c) => values[c]));

}

// ------------------------------------------------------------
// the suite
// ------------------------------------------------------------

async function runStoreTests() {

    const operator = await makeUser();

    // ============================================================
    section("B1. open a new incident");
    // ============================================================

    let first;
    let firstFinding;

    {
        firstFinding = await credited({ detail: "first sight" });

        const r = await record(firstFinding, { correlationId: "corr-1" });
        first = r.incident;

        check("B1a a new finding OPENS an incident on the first attempt",
            r.success === true && r.outcome === "OPENED" &&
            r.attempts === 1 && first.status === "OPEN" &&
            first.occurrence_number === 1 &&
            first.observation_count === 1 &&
            first.previous_incident_id === null,
            JSON.stringify(r));

        check("B1b its key, class and severity are derived from the type",
            first.incident_key ===
                `incident::PAYMENT_EVENT::${firstFinding.eventId}::DEPOSIT_CREDITED_WITHOUT_LEDGER` &&
            first.incident_class === "MONEY" &&
            first.severity === "CRITICAL" &&
            first.subject_payment_event_id === firstFinding.eventId &&
            first.affected_user_id === firstFinding.userId,
            JSON.stringify(first));

        const audit = await auditRows(first.id);

        check("B1c exactly one OPEN audit record, by the SYSTEM, with no " +
            "previous status",
            audit.length === 1 && audit[0].action === "OPEN" &&
            audit[0].previous_status === null &&
            audit[0].new_status === "OPEN" &&
            audit[0].actor_type === "SYSTEM" && audit[0].actor_id === null,
            JSON.stringify(audit));

        const stored = await rawIncident(first.id);

        check("B1d the detection snapshot is stored: amount, detail, " +
            "source and correlation id",
            stored.detected_event_amount === "5000000" &&
            stored.detected_detail === "first sight" &&
            stored.source === SOURCE && stored.correlation_id === "corr-1");
    }

    // ============================================================
    section("B2. the same finding again is counted, not duplicated");
    // ============================================================

    {
        const again = await record({ ...firstFinding,
            detail: "second sight" });

        check("B2a a repeat of a live incident is OBSERVED, on the same " +
            "row",
            again.success && again.outcome === "OBSERVED" &&
            again.incident.id === first.id &&
            again.incident.observation_count === 2 &&
            again.incident.status === "OPEN", JSON.stringify(again));

        const stored = await rawIncident(first.id);

        check("B2b only the observation columns moved: the snapshot " +
            "detail is still the FIRST one",
            stored.detected_detail === "first sight" &&
            stored.last_observed_detail === "second sight" &&
            stored.occurrence_number === 1,
            JSON.stringify(stored));

        check("B2c a repeat writes no audit record",
            (await auditRows(first.id)).length === 1);

        const count = await one(
            `SELECT COUNT(*)::int AS n FROM deposit_incidents
             WHERE incident_key = $1`, [first.incident_key]);

        check("B2d there is still exactly one row for the key",
            count.n === 1);
    }

    // ============================================================
    section("B3. acknowledge");
    // ============================================================

    {
        const ack = await store.acknowledgeIncident({
            incidentId: first.id, actorId: operator,
            note: "  taking this  ", correlationId: "corr-ack", db: appPool
        });

        check("B3a an OPEN incident is acknowledged, with the actor, " +
            "the stamp and the trimmed note",
            ack.success && ack.incident.status === "ACKNOWLEDGED" &&
            ack.incident.acknowledged_by === operator &&
            ack.incident.acknowledged_at !== null &&
            ack.incident.acknowledgement_note === "taking this",
            JSON.stringify(ack));

        const audit = await auditRows(first.id);

        check("B3b and its audit record exists: ACKNOWLEDGE, OPEN to " +
            "ACKNOWLEDGED, by the OPERATOR",
            audit.length === 2 && audit[1].action === "ACKNOWLEDGE" &&
            audit[1].previous_status === "OPEN" &&
            audit[1].new_status === "ACKNOWLEDGED" &&
            audit[1].actor_type === "OPERATOR" &&
            audit[1].actor_id === operator, JSON.stringify(audit));

        const seen = await record(firstFinding);

        check("B3c a repeat detection of an ACKNOWLEDGED incident bumps " +
            "the counter and leaves it ACKNOWLEDGED",
            seen.outcome === "OBSERVED" &&
            seen.incident.status === "ACKNOWLEDGED" &&
            seen.incident.observation_count === 3 &&
            seen.incident.acknowledged_by === operator,
            JSON.stringify(seen));

        const twice = await store.acknowledgeIncident({
            incidentId: first.id, actorId: operator, db: appPool });

        check("B3d a second acknowledgement is refused STALE and writes " +
            "nothing",
            twice.success === false &&
            twice.reason === "STALE_INCIDENT_STATE" &&
            (await auditRows(first.id)).length === 2,
            JSON.stringify(twice));
    }

    // ============================================================
    section("B4. resolve, then a recurrence");
    // ============================================================

    let second;

    {
        const stale = await store.resolveIncident({
            incidentId: first.id, expectedStatus: "OPEN",
            actorId: operator, reason: "FALSE_POSITIVE",
            evidenceReference: "CASE:CP639-1", db: appPool });

        check("B4a resolving against the WRONG expected status is " +
            "refused STALE and changes nothing",
            stale.success === false &&
            stale.reason === "STALE_INCIDENT_STATE" &&
            (await rawIncident(first.id)).status === "ACKNOWLEDGED");

        const resolved = await store.resolveIncident({
            incidentId: first.id, expectedStatus: "ACKNOWLEDGED",
            actorId: operator, reason: "REMEDIATED_EXTERNALLY",
            evidenceReference: "TICKET:ABC-9", note: "fixed in the ledger",
            correlationId: "corr-res", db: appPool });

        check("B4b ACKNOWLEDGED resolves with a reason, an evidence " +
            "reference and a note",
            resolved.success && resolved.incident.status === "RESOLVED" &&
            resolved.incident.resolution_reason === "REMEDIATED_EXTERNALLY" &&
            resolved.incident.evidence_reference === "TICKET:ABC-9" &&
            resolved.incident.resolved_by === operator &&
            resolved.incident.resolution_note === "fixed in the ledger",
            JSON.stringify(resolved));

        const audit = await auditRows(first.id);

        check("B4c and its audit record carries the previous status, " +
            "the reason and the evidence reference",
            audit.length === 3 && audit[2].action === "RESOLVE" &&
            audit[2].previous_status === "ACKNOWLEDGED" &&
            audit[2].new_status === "RESOLVED" &&
            audit[2].reason === "REMEDIATED_EXTERNALLY" &&
            audit[2].evidence_reference === "TICKET:ABC-9",
            JSON.stringify(audit));

        const again = await store.resolveIncident({
            incidentId: first.id, expectedStatus: "ACKNOWLEDGED",
            actorId: operator, reason: "FALSE_POSITIVE",
            evidenceReference: "CASE:CP639-2", db: appPool });

        check("B4d a RESOLVED incident cannot be resolved again",
            again.success === false &&
            again.reason === "STALE_INCIDENT_STATE");

        const recurred = await record(firstFinding);
        second = recurred.incident;

        check("B4e the same condition detected after resolution is a " +
            "NEW occurrence, linked to the resolved one",
            recurred.success && recurred.outcome === "RECURRED" &&
            second.id !== first.id && second.occurrence_number === 2 &&
            second.previous_incident_id === first.id &&
            second.incident_key === first.incident_key &&
            second.status === "OPEN" && second.observation_count === 1,
            JSON.stringify(recurred));

        const predecessor = await rawIncident(first.id);

        check("B4f the predecessor is untouched by its successor",
            predecessor.status === "RESOLVED" &&
            predecessor.observation_count === 3 &&
            predecessor.resolution_reason === "REMEDIATED_EXTERNALLY");

        check("B4g the new occurrence has its own OPEN audit record",
            (await auditRows(second.id)).length === 1);

        const again2 = await record(firstFinding);

        check("B4h a further repeat counts the NEW occurrence",
            again2.outcome === "OBSERVED" &&
            again2.incident.id === second.id &&
            again2.incident.observation_count === 2);

        const direct = await store.resolveIncident({
            incidentId: second.id, expectedStatus: "OPEN",
            actorId: operator, reason: "DUPLICATE",
            evidenceReference: "OPS_2:x.y-z", db: appPool });

        const third = await record(firstFinding);

        check("B4i OPEN resolves directly, and the chain continues " +
            "sequentially: 1, 2, 3, each linked to the one before",
            direct.success && third.outcome === "RECURRED" &&
            third.incident.occurrence_number === 3 &&
            third.incident.previous_incident_id === second.id,
            JSON.stringify(third));
    }

    // ============================================================
    section("B5. refusals, and nothing is half-done");
    // ============================================================

    {
        const target = (await record(await credited())).incident;

        const before = await rawIncident(target.id);
        const auditBefore = (await auditRows(target.id)).length;

        const unchanged = async () => {
            const now = await rawIncident(target.id);
            return now.status === before.status &&
                now.acknowledged_at === null && now.resolved_at === null &&
                (await auditRows(target.id)).length === auditBefore;
        };

        const GHOST = crypto.randomUUID();

        let r = await store.acknowledgeIncident({
            incidentId: target.id, actorId: GHOST, db: appPool });
        check("B5a an actor who is not a user is refused INVALID_ACTOR " +
            "(acknowledge) and nothing changed, audit included",
            r.success === false && r.reason === "INVALID_ACTOR" &&
            await unchanged(), JSON.stringify(r));

        r = await store.resolveIncident({
            incidentId: target.id, expectedStatus: "OPEN", actorId: GHOST,
            reason: "FALSE_POSITIVE", evidenceReference: "CASE:X-1",
            db: appPool });
        check("B5b the same on resolve",
            r.success === false && r.reason === "INVALID_ACTOR" &&
            await unchanged(), JSON.stringify(r));

        r = await store.acknowledgeIncident({
            incidentId: GHOST, actorId: operator, db: appPool });
        check("B5c an incident that does not exist is INCIDENT_NOT_FOUND",
            r.success === false && r.reason === "INCIDENT_NOT_FOUND");

        r = await store.acknowledgeIncident({
            incidentId: "not-a-uuid", actorId: operator, db: appPool });
        const s = await store.getIncident("not-a-uuid", { db: appPool });
        check("B5d a malformed id is refused BEFORE PostgreSQL sees it " +
            "(no 22P02), on every entry point",
            r.reason === "INCIDENT_NOT_FOUND" &&
            s.reason === "INCIDENT_NOT_FOUND" &&
            (await store.getIncidentHistory("x", { db: appPool }))
                .reason === "INCIDENT_NOT_FOUND");

        r = await store.acknowledgeIncident({
            incidentId: target.id, actorId: "nope", db: appPool });
        check("B5e a malformed actor id is INVALID_ACTOR",
            r.reason === "INVALID_ACTOR");

        const resolveWith = (over) => store.resolveIncident({
            incidentId: target.id, expectedStatus: "OPEN",
            actorId: operator, reason: "FALSE_POSITIVE",
            evidenceReference: "CASE:X-1", db: appPool, ...over });

        const cases = [
            ["a reason outside the vocabulary (APPROVED)",
                { reason: "APPROVED" }, "INVALID_REASON"],
            ["no reason", { reason: undefined }, "INVALID_REASON"],
            ["a URL as evidence", { evidenceReference:
                "https://cases.example/1" }, "INVALID_EVIDENCE_REFERENCE"],
            ["no evidence reference", { evidenceReference: undefined },
                "INVALID_EVIDENCE_REFERENCE"],
            ["an 81-character evidence reference",
                { evidenceReference: `${"S".repeat(16)}:${"a".repeat(64)}` },
                "INVALID_EVIDENCE_REFERENCE"],
            ["an expected status of RESOLVED",
                { expectedStatus: "RESOLVED" }, "INVALID_STATUS"],
            ["no expected status", { expectedStatus: undefined },
                "INVALID_STATUS"],
            ["a note over 500 characters", { note: "n".repeat(501) },
                "INVALID_NOTE"],
            ["a NUL correlation id", { correlationId: "a\u0000b" },
                "INVALID_CORRELATION_ID"],
            ["an 81-character correlation id",
                { correlationId: "c".repeat(81) },
                "INVALID_CORRELATION_ID"],
            ["a correlation id that is not a string",
                { correlationId: 5 }, "INVALID_CORRELATION_ID"]
        ];

        for (const [label, over, reason] of cases) {
            const refused = await resolveWith(over);
            check(`B5f resolve with ${label} is refused ${reason}, ` +
                "before any transaction",
                refused.success === false && refused.reason === reason &&
                await unchanged(), JSON.stringify(refused));
        }
    }

    // ---- CP641: over-long identifiers are REFUSED, never cut ----
    {
        const target = (await record(await credited())).incident;
        const before = await rawIncident(target.id);
        const auditBefore = (await auditRows(target.id)).length;

        const ack81 = await store.acknowledgeIncident({
            incidentId: target.id, actorId: operator,
            correlationId: "c".repeat(81), db: appPool });
        const afterRefused = await rawIncident(target.id);

        check("B5g acknowledge with an 81-character correlation id is " +
            "refused INVALID_CORRELATION_ID and changes nothing",
            ack81.success === false &&
            ack81.reason === "INVALID_CORRELATION_ID" &&
            afterRefused.status === before.status &&
            (await auditRows(target.id)).length === auditBefore,
            JSON.stringify(ack81));

        const ack80 = await store.acknowledgeIncident({
            incidentId: target.id, actorId: operator,
            correlationId: "c".repeat(80), db: appPool });
        const audit80 = await one(
            `SELECT correlation_id FROM deposit_incident_audit
             WHERE incident_id = $1 AND action = 'ACKNOWLEDGE'`,
            [target.id]);

        check("B5h an 80-character correlation id is accepted and stored " +
            "EXACTLY, not cut",
            ack80.success === true &&
            audit80.correlation_id === "c".repeat(80),
            JSON.stringify(ack80));

        const longSource = await record(await credited(),
            { source: "s".repeat(61) });
        const longCorrelation = await record(await credited(),
            { correlationId: "c".repeat(81) });
        const noneStored = await many(
            `SELECT id FROM deposit_incidents
             WHERE source = $1 OR correlation_id = $2`,
            ["s".repeat(61).slice(0, 60), "c".repeat(80)]);

        check("B5i an observation with a 61-character source, or an " +
            "81-character correlation id, is refused INVALID_FINDING and " +
            "NOTHING is stored (not even a shortened copy)",
            longSource.success === false &&
            longSource.reason === "INVALID_FINDING" &&
            longCorrelation.success === false &&
            longCorrelation.reason === "INVALID_FINDING" &&
            noneStored.length === 0, JSON.stringify(noneStored));

        const edge = await record(await credited(), {
            source: "s".repeat(60), correlationId: "c".repeat(80) });
        const edgeRow = edge.success ? await rawIncident(edge.incident.id)
            : null;

        check("B5j a 60-character source and an 80-character correlation " +
            "id are accepted and stored EXACTLY",
            edge.success === true && edgeRow.source === "s".repeat(60) &&
            edgeRow.correlation_id === "c".repeat(80),
            JSON.stringify(edge));
    }

    // ============================================================
    section("B6. atomicity: a failed audit undoes the change");
    // ============================================================

    {
        const finding = await credited();
        const failingAudit = instrumentedDb((sql) =>
            isAuditInsert(sql) ? pgError("XX000") : null);

        let threw = null;

        try {
            await record(finding, { db: failingAudit });
        } catch (error) {
            threw = error;
        }

        const key = `incident::PAYMENT_EVENT::${finding.eventId}::DEPOSIT_CREDITED_WITHOUT_LEDGER`;

        check("B6a a failing audit insert on OPEN is rethrown (the store " +
            "failed - never quiet) and NO incident row remains",
            threw && threw.code === "XX000" &&
            (await many(`SELECT id FROM deposit_incidents
                         WHERE incident_key = $1`, [key])).length === 0 &&
            failingAudit.log.begin === 1 &&
            failingAudit.log.rollback === 1 &&
            failingAudit.log.commit === 0,
            JSON.stringify(failingAudit.log));

        const target = (await record(await credited())).incident;

        let ackThrew = null;

        try {
            await store.acknowledgeIncident({ incidentId: target.id,
                actorId: operator, db: failingAudit });
        } catch (error) {
            ackThrew = error;
        }

        const afterAck = await rawIncident(target.id);

        check("B6b a failing audit on ACKNOWLEDGE rolls the status change " +
            "back: still OPEN, no stamp, no audit",
            ackThrew && afterAck.status === "OPEN" &&
            afterAck.acknowledged_at === null &&
            afterAck.acknowledged_by === null &&
            (await auditRows(target.id)).length === 1);

        let resThrew = null;

        try {
            await store.resolveIncident({ incidentId: target.id,
                expectedStatus: "OPEN", actorId: operator,
                reason: "FALSE_POSITIVE", evidenceReference: "CASE:A-1",
                db: failingAudit });
        } catch (error) {
            resThrew = error;
        }

        const afterRes = await rawIncident(target.id);

        check("B6c a failing audit on RESOLVE rolls back: still OPEN, " +
            "nothing stamped",
            resThrew && afterRes.status === "OPEN" &&
            afterRes.resolved_at === null &&
            afterRes.evidence_reference === null &&
            (await auditRows(target.id)).length === 1);

        const failingCommit = instrumentedDb((sql) =>
            sql === "COMMIT" ? pgError("XX000") : null);

        let commitThrew = null;

        try {
            await store.acknowledgeIncident({ incidentId: target.id,
                actorId: operator, db: failingCommit });
        } catch (error) {
            commitThrew = error;
        }

        check("B6d a COMMIT that fails leaves nothing behind either",
            commitThrew && (await rawIncident(target.id)).status === "OPEN" &&
            (await auditRows(target.id)).length === 1);

        const ok = await store.acknowledgeIncident({ incidentId: target.id,
            actorId: operator, db: appPool });

        check("B6e and the incident is still usable afterwards - no lock " +
            "or connection was leaked",
            ok.success === true);

        const leaked = await one(
            `SELECT COUNT(*)::int AS n FROM pg_stat_activity
             WHERE datname = current_database()
             AND state = 'idle in transaction'`);

        check("B6f no connection is left idle in a transaction",
            leaked.n === 0, String(leaked.n));
    }

    // ============================================================
    section("B7. the retry policy (injected errors prove the " +
        "CLASSIFICATION; the real race follows in B8)");
    // ============================================================

    {
        const attemptsFor = async (constraintOrCode, times) => {
            const finding = await credited();
            let remaining = times;
            const db = instrumentedDb((sql) => {
                if (isIncidentInsert(sql) && remaining > 0) {
                    remaining -= 1;
                    return pgError(constraintOrCode.code,
                        constraintOrCode.constraint);
                }
                return null;
            });

            let result = null;
            let threw = null;

            try {
                result = await record(finding, { db });
            } catch (error) {
                threw = error;
            }

            return { finding, db, result, threw };
        };

        const keyOf = (finding) =>
            `incident::PAYMENT_EVENT::${finding.eventId}::DEPOSIT_CREDITED_WITHOUT_LEDGER`;

        const rows = async (finding) => (await many(
            `SELECT id FROM deposit_incidents WHERE incident_key = $1`,
            [keyOf(finding)])).length;

        for (const index of C.RETRY.INDEXES) {

            const r = await attemptsFor(
                { code: "23505", constraint: index }, 2);

            check(`B7a 23505 on ${index} twice: retried, the THIRD ` +
                "attempt succeeds, each retry after a full ROLLBACK",
                r.result && r.result.success && r.result.attempts === 3 &&
                r.result.outcome === "OPENED" && r.db.log.begin === 3 &&
                r.db.log.rollback === 2 && r.db.log.commit === 1 &&
                await rows(r.finding) === 1, JSON.stringify(r.db.log));

        }

        const exhausted = await attemptsFor(
            { code: "23505", constraint: "idx_deposit_incidents_live" }, 99);

        check("B7b a conflict on EVERY attempt stops at exactly three " +
            "total attempts: CONTENTION_EXHAUSTED, nothing stored",
            exhausted.result && exhausted.result.success === false &&
            exhausted.result.reason === "CONTENTION_EXHAUSTED" &&
            exhausted.result.attempts === 3 &&
            exhausted.db.log.begin === 3 &&
            exhausted.db.log.rollback === 3 &&
            exhausted.db.log.commit === 0 &&
            await rows(exhausted.finding) === 0,
            JSON.stringify(exhausted.db.log));

        const notRetried = [
            ["a unique violation on ANOTHER index",
                { code: "23505", constraint: "deposit_incidents_pkey" }],
            ["the chain index (not an approved race)",
                { code: "23505", constraint: "idx_deposit_incidents_chain" }],
            ["a trigger refusal (23001)",
                { code: "23001", constraint: undefined }],
            ["a deadlock (40P01)", { code: "40P01", constraint: undefined }],
            ["a serialization failure (40001)",
                { code: "40001", constraint: undefined }],
            ["a lost connection (08006)",
                { code: "08006", constraint: undefined }],
            ["the right SQLSTATE on a LOOKALIKE index name",
                { code: "23505",
                    constraint: "idx_deposit_incidents_live_copy" }]
        ];

        for (const [label, error] of notRetried) {

            const r = await attemptsFor(error, 1);

            check(`B7c ${label}: NOT retried - thrown after ONE attempt`,
                r.threw !== null && r.db.log.begin === 1 &&
                r.db.log.rollback === 1 && await rows(r.finding) === 0,
                JSON.stringify(r.db.log));

        }

        const dupAudit = await (async () => {
            const finding = await credited();
            const db = instrumentedDb((sql) =>
                isAuditInsert(sql) ? pgError("23505",
                    "idx_deposit_incident_audit_key") : null);
            return { finding, db, result: await record(finding, { db }) };
        })();

        check("B7d a duplicate audit key is DUPLICATE_AUDIT after ONE " +
            "attempt, rolled back, never retried",
            dupAudit.result.success === false &&
            dupAudit.result.reason === "DUPLICATE_AUDIT" &&
            dupAudit.db.log.begin === 1 && dupAudit.db.log.rollback === 1 &&
            await rows(dupAudit.finding) === 0);

        const dataRefused = await attemptsFor(
            { code: "22001", constraint: undefined }, 1);

        check("B7e a data exception is INVALID_FINDING (counted as " +
            "skipped) after ONE attempt",
            dataRefused.result && dataRefused.result.success === false &&
            dataRefused.result.reason === "INVALID_FINDING" &&
            dataRefused.db.log.begin === 1);

        const parseCode = await attemptsFor(
            { code: "22P02", constraint: undefined }, 1);

        check("B7f 22P02 - a SQLSTATE with a LETTER in it - is also a " +
            "data refusal",
            parseCode.result &&
            parseCode.result.reason === "INVALID_FINDING");

        const missingSubject = await (async () => {
            const finding = await credited({ eventId: crypto.randomUUID() });
            return record(finding);
        })();

        check("B7g a subject that does not exist (a REAL 23503 on " +
            "deposit_incidents_event_fk) is INVALID_FINDING",
            missingSubject.success === false &&
            missingSubject.reason === "INVALID_FINDING",
            JSON.stringify(missingSubject));
    }

    // ============================================================
    section("B8. real overlapping races");
    // ============================================================

    {
        // ---- two observers of one NEW key ----
        const finding = await credited({ detail: "race" });
        const screened = C.screenFinding(finding, { source: SOURCE });
        const a = await appPool.connect();
        let raceResult = null;
        let blocked = false;

        try {

            await a.query("BEGIN");

            const pidA = (await a.query(
                "SELECT pg_backend_pid() AS pid")).rows[0].pid;

            await insertRaw(a, screened.row, 1, null);

            // The store's observer: it sees no row (A's is uncommitted),
            // tries to INSERT, and must wait on A.
            const pending = record(finding);

            blocked = await waitForLockedIncidentInsert(pidA);

            await a.query("COMMIT");

            raceResult = await pending;

        } finally {

            try { await a.query("ROLLBACK"); } catch { /* none open */ }
            a.release();

        }

        check("B8a the store's insert was observed WAITING on the other " +
            "transaction's uncommitted row (a genuine overlap)",
            blocked === true);

        check("B8b it lost the race, rolled back, re-read, and finished " +
            "as OBSERVED on the second attempt",
            raceResult && raceResult.success &&
            raceResult.outcome === "OBSERVED" &&
            raceResult.attempts === 2 &&
            raceResult.incident.observation_count === 2,
            JSON.stringify(raceResult));

        const live = await one(
            `SELECT COUNT(*)::int AS n FROM deposit_incidents
             WHERE incident_key = $1 AND status <> 'RESOLVED'`,
            [screened.row.incident_key]);

        check("B8c exactly one live incident exists for the key",
            live.n === 1);

        // ---- two observers of one RECURRENCE ----
        const refinding = await credited({ detail: "recur" });
        const opened = (await record(refinding)).incident;

        await store.resolveIncident({ incidentId: opened.id,
            expectedStatus: "OPEN", actorId: operator,
            reason: "SUPERSEDED", evidenceReference: "CASE:R-1",
            db: appPool });

        const reScreened = C.screenFinding(refinding, { source: SOURCE });
        const predecessor = { id: opened.id, occurrence_number: 1 };
        const b = await appPool.connect();
        let reResult = null;
        let reWaiter = null;
        let reOperationPids = [];

        try {

            await b.query("BEGIN");

            const pidB = (await b.query(
                "SELECT pg_backend_pid() AS pid")).rows[0].pid;

            // The held transaction's successor insert takes a KEY SHARE
            // lock on the predecessor row (its foreign key), so the
            // store's FIRST statement - SELECT ... FOR UPDATE of that
            // row - can wait before it ever reaches its INSERT. The
            // wait is therefore detected on any query touching
            // deposit_incidents, tied to THIS holder by
            // pg_blocking_pids, not on INSERT text.
            await insertRaw(b, reScreened.row, 2, predecessor);

            // The recurrence operation borrows its connections from a
            // tracking db, so the waiter below is attributed to IT.
            const tracked = pidTrackingDb();
            const pending = record(refinding, { db: tracked.db });

            reWaiter = await waitForBackendBlockedBy(pidB, tracked.pids);
            reOperationPids = [...tracked.pids];

            await b.query("COMMIT");

            reResult = await pending;

        } finally {

            try { await b.query("ROLLBACK"); } catch { /* none open */ }
            b.release();

        }

        if (reWaiter !== null) {
            console.log("  INFO  B8d waiting backend: " +
                `pid=${reWaiter.pid} (operation backends: ` +
                `${reOperationPids.join(",")}), ` +
                `wait_event=${reWaiter.wait_event_type}/` +
                `${reWaiter.wait_event}, blocked by the holder; query: ` +
                String(reWaiter.query).replace(/\s+/g, " ").trim()
                    .slice(0, 160));
        }

        check("B8d the recurrence operation's OWN backend was observed in " +
            "a PostgreSQL Lock wait, BLOCKED BY the other transaction's " +
            "uncommitted successor, on a query touching deposit_incidents",
            reWaiter !== null && reWaiter.wait_event_type === "Lock" &&
            reOperationPids.includes(reWaiter.pid) &&
            /deposit_incidents/i.test(String(reWaiter.query)),
            reWaiter === null
                ? "no backend was observed blocked by the holder " +
                    "within the bound"
                : JSON.stringify(reWaiter));

        check("B8e it lost, re-read, and finished as OBSERVED on " +
            "occurrence 2 - not a second successor",
            reResult && reResult.success && reResult.outcome === "OBSERVED" &&
            reResult.attempts === 2 &&
            reResult.incident.occurrence_number === 2,
            JSON.stringify(reResult));

        const children = await one(
            `SELECT COUNT(*)::int AS n FROM deposit_incidents
             WHERE previous_incident_id = $1`, [opened.id]);

        check("B8f the predecessor has exactly one successor",
            children.n === 1);

        // ---- five simultaneous observers of one new key ----
        const crowd = await credited({ detail: "crowd" });
        const results = await Promise.all(
            Array.from({ length: 5 }, () => record(crowd)));

        const opens = results.filter((x) => x.outcome === "OPENED").length;
        const seen = results.filter((x) => x.outcome === "OBSERVED").length;

        const crowded = await one(
            `SELECT observation_count FROM deposit_incidents
             WHERE incident_key = $1 AND status <> 'RESOLVED'`,
            [C.screenFinding(crowd, { source: SOURCE }).row.incident_key]);

        check("B8g five simultaneous observers: exactly ONE opens, four " +
            "count, none fails, and every observation is counted",
            results.every((x) => x.success) && opens === 1 && seen === 4 &&
            crowded.observation_count === 5, JSON.stringify(
                results.map((x) => [x.outcome, x.attempts])));

        // ---- acknowledge races resolve ----
        const duel = (await record(await credited())).incident;

        const [ackResult, resResult] = await Promise.all([
            store.acknowledgeIncident({ incidentId: duel.id,
                actorId: operator, db: appPool }),
            store.resolveIncident({ incidentId: duel.id,
                expectedStatus: "OPEN", actorId: operator,
                reason: "FALSE_POSITIVE", evidenceReference: "CASE:D-1",
                db: appPool })
        ]);

        const finalDuel = await rawIncident(duel.id);
        const duelAudit = await auditRows(duel.id);

        check("B8h acknowledge racing resolve (against OPEN): exactly " +
            "one wins, the other is STALE, and the audit agrees",
            [ackResult, resResult].filter((x) => x.success).length === 1 &&
            [ackResult, resResult].filter((x) =>
                x.reason === "STALE_INCIDENT_STATE").length === 1 &&
            duelAudit.length === 2 &&
            duelAudit[1].new_status === finalDuel.status,
            JSON.stringify([ackResult.reason, resResult.reason,
                finalDuel.status]));

        // ---- an observation racing a resolve, ten times ----
        let consistent = true;
        let threw = 0;
        const notes = [];

        for (let i = 0; i < 10; i += 1) {

            const f = await credited();
            const o = (await record(f)).incident;

            const settled = await Promise.allSettled([
                record(f),
                store.resolveIncident({ incidentId: o.id,
                    expectedStatus: "OPEN", actorId: operator,
                    reason: "FALSE_POSITIVE", evidenceReference: "CASE:O-1",
                    db: appPool })
            ]);

            if (settled.some((x) => x.status === "rejected")) {
                threw += 1;
                notes.push(String(settled.find((x) =>
                    x.status === "rejected").reason));
                continue;
            }

            const [obs, res] = settled.map((x) => x.value);
            const all = await many(
                `SELECT occurrence_number, status, observation_count
                 FROM deposit_incidents WHERE incident_key = $1
                 ORDER BY occurrence_number`, [o.incident_key]);

            const ok = res.success && (
                // the observation landed first: counted, then resolved
                (obs.outcome === "OBSERVED" && all.length === 1 &&
                    all[0].status === "RESOLVED" &&
                    all[0].observation_count === 2) ||
                // the resolve landed first: a NEW occurrence
                (obs.outcome === "RECURRED" && all.length === 2 &&
                    all[0].status === "RESOLVED" &&
                    all[1].status === "OPEN"));

            if (!ok) {
                consistent = false;
                notes.push(JSON.stringify([obs, res.success, all]));
            }

        }

        check("B8i an observation racing a resolve, ten times: never " +
            "throws (no terminal-row refusal) and always ends in one of " +
            "the two valid states",
            threw === 0 && consistent, notes.join(" | "));
    }

    // ============================================================
    section("B9. batches: independent transactions, explicit status");
    // ============================================================

    {
        const f1 = await credited();
        const f2 = await makeFinding("DEPOSIT_AMOUNT_MISMATCH");
        const f3 = await makeFinding("DEPOSIT_USER_MISMATCH");
        const invalid = { code: "DEPOSIT_CREDITED_WITHOUT_LEDGER",
            eventId: "not-a-uuid" };
        const exhausted = { code: "DEPOSIT_RETRY_EXHAUSTED",
            eventId: crypto.randomUUID() };

        const summary = await store.recordIncidentObservations(
            [f1, f2, f3, invalid, exhausted],
            { source: SOURCE, db: appPool });

        check("B9a opened 3, skipped 2 (a malformed finding and the 033 " +
            "code), none failed: FINDINGS_RECORDED",
            summary.attempted === 5 && summary.opened === 3 &&
            summary.observed === 0 && summary.recurred === 0 &&
            summary.skipped === 2 && summary.failed === 0 &&
            summary.status === "FINDINGS_RECORDED", JSON.stringify(summary));

        const again = await store.recordIncidentObservations(
            [f1, f2], { source: SOURCE, db: appPool });

        check("B9b the same findings again are counted as observed",
            again.observed === 2 && again.opened === 0 &&
            again.status === "FINDINGS_RECORDED", JSON.stringify(again));

        const onlyBad = await store.recordIncidentObservations(
            [invalid, exhausted], { source: SOURCE, db: appPool });

        check("B9c refused findings ALONE never make a batch PARTIAL: " +
            "nothing stored, nothing failed, two skipped is " +
            "NOTHING_STORED - not FINDINGS_RECORDED",
            onlyBad.skipped === 2 && onlyBad.failed === 0 &&
            onlyBad.opened + onlyBad.observed + onlyBad.recurred === 0 &&
            onlyBad.status === "NOTHING_STORED", JSON.stringify(onlyBad));

        const badSource = await store.recordIncidentObservations(
            [await credited(), await credited()],
            { source: "s".repeat(61), db: appPool });

        check("B9c-i a batch whose SOURCE is over-long is refused " +
            "finding by finding: two skipped, none stored, NOTHING_STORED",
            badSource.skipped === 2 && badSource.failed === 0 &&
            badSource.opened === 0 &&
            badSource.status === "NOTHING_STORED", JSON.stringify(badSource));

        const mixedSkip = await store.recordIncidentObservations(
            [await credited(), invalid],
            { source: SOURCE, db: appPool });

        check("B9c-ii one stored and one skipped, none failed, is " +
            "FINDINGS_RECORDED (a skip alone never makes it PARTIAL)",
            mixedSkip.opened === 1 && mixedSkip.skipped === 1 &&
            mixedSkip.failed === 0 &&
            mixedSkip.status === "FINDINGS_RECORDED",
            JSON.stringify(mixedSkip));

        check("B9d no findings, and a non-array, are CLEAN",
            (await store.recordIncidentObservations([],
                { db: appPool })).status === "CLEAN" &&
            (await store.recordIncidentObservations(null,
                { db: appPool })).status === "CLEAN");

        // ---- a failure in the middle does not lose the others ----
        const g1 = await credited();
        const g2 = await credited();
        const g3 = await credited();
        const poisoned = C.screenFinding(g2,
            { source: SOURCE }).row.incident_key;

        const poisonedDb = instrumentedDb((sql, params) =>
            isIncidentInsert(sql) && params && params[0] === poisoned
                ? pgError("XX000") : null);

        const partial = await store.recordIncidentObservations(
            [g1, g2, g3], { source: SOURCE, db: poisonedDb });

        const stored = async (finding) => (await many(
            `SELECT id FROM deposit_incidents WHERE incident_key = $1`,
            [C.screenFinding(finding, { source: SOURCE })
                .row.incident_key])).length;

        check("B9e one finding fails mid-batch: the others STAY " +
            "committed and the status is PARTIAL",
            partial.opened === 2 && partial.failed === 1 &&
            partial.status === "PARTIAL" &&
            await stored(g1) === 1 && await stored(g2) === 0 &&
            await stored(g3) === 1, JSON.stringify(partial));

        const allFail = instrumentedDb((sql) =>
            isIncidentInsert(sql) ? pgError("XX000") : null);

        const failure = await store.recordIncidentObservations(
            [await credited(), await credited()],
            { source: SOURCE, db: allFail });

        check("B9f none stored and some failed is PERSISTENCE_FAILURE",
            failure.opened === 0 && failure.failed === 2 &&
            failure.status === "PERSISTENCE_FAILURE",
            JSON.stringify(failure));

        const raced = instrumentedDb((sql) => isIncidentInsert(sql)
            ? pgError("23505", "idx_deposit_incidents_live") : null);

        const contention = await store.recordIncidentObservations(
            [await credited()], { source: SOURCE, db: raced });

        check("B9g a finding that exhausts its three attempts counts as " +
            "FAILED, not skipped",
            contention.failed === 1 && contention.skipped === 0 &&
            contention.status === "PERSISTENCE_FAILURE" &&
            raced.log.begin === 3, JSON.stringify(contention));

        const mixed = await store.recordIncidentObservations(
            [await credited(), await credited()],
            { source: SOURCE, db: instrumentedDb((sql, params, log) =>
                isIncidentInsert(sql) && log.begin >= 2
                    ? pgError("XX000") : null) });

        check("B9h the first stored and the second failed is PARTIAL " +
            "(counters add up to attempted)",
            mixed.opened === 1 && mixed.failed === 1 &&
            mixed.status === "PARTIAL" &&
            mixed.opened + mixed.observed + mixed.recurred +
                mixed.skipped + mixed.failed === mixed.attempted,
            JSON.stringify(mixed));
    }

    // ============================================================
    section("B10. user evidence has no foreign key (migration 035)");
    // ============================================================

    {
        const ghost = crypto.randomUUID();
        const r = await record(await credited({ userId: ghost }));

        check("B10a an incident about a user who is NOT in users is " +
            "stored, with that exact UUID",
            r.success && r.incident.affected_user_id === ghost,
            JSON.stringify(r));

        const eventGhost = crypto.randomUUID();
        const intentGhost = crypto.randomUUID();
        const mismatch = await record(await makeFinding(
            "DEPOSIT_USER_MISMATCH",
            { eventUserId: eventGhost, intentUserId: intentGhost }));

        check("B10b a user mismatch between two users who are not in " +
            "users is stored with both UUIDs, separately",
            mismatch.success &&
            mismatch.incident.event_user_id === eventGhost &&
            mismatch.incident.intent_user_id === intentGhost &&
            mismatch.incident.affected_user_id === null,
            JSON.stringify(mismatch));

        const fks = (await many(
            `SELECT conname FROM pg_constraint
             WHERE contype = 'f'
             AND conrelid IN ('deposit_incidents'::regclass,
                              'deposit_incident_audit'::regclass)`))
            .map((x) => x.conname);

        check("B10c the three user-evidence foreign keys are gone",
            !fks.includes("deposit_incidents_affected_user_fk") &&
            !fks.includes("deposit_incidents_event_user_fk") &&
            !fks.includes("deposit_incidents_intent_user_fk"),
            fks.join(","));

        check("B10d the operator foreign keys, the subject foreign keys " +
            "and the recurrence foreign key all remain",
            ["deposit_incidents_acknowledged_by_fk",
                "deposit_incidents_resolved_by_fk",
                "deposit_incident_audit_actor_fk",
                "deposit_incidents_event_fk",
                "deposit_incidents_ledger_fk",
                "deposit_incidents_intent_fk",
                "deposit_incidents_previous_fk",
                "deposit_incident_audit_incident_fk"]
                .every((n) => fks.includes(n)), fks.join(","));
    }

    // ============================================================
    section("B11. the detector's findings flow into the store");
    // ============================================================

    {
        const ids = {
            ev1: await makeEvent(), led1: await makeLedger(),
            int1: await makeIntent(), ev2: await makeEvent(),
            ev3: await makeEvent(), ev4: await makeEvent()
        };
        const users = Array.from({ length: 7 }, () => crypto.randomUUID());
        const provider = "CP639RAIL";
        const externalId = `det_${tag()}`;

        const canned = [
            [/SELECT e\.id, e\.user_id, e\.amount FROM payment_events e/,
                [{ id: ids.ev1, user_id: users[0], amount: "5000000" }]],
            [/SELECT t\.id, t\.user_id, t\.amount FROM wallet_transactions t/,
                [{ id: ids.led1, user_id: users[1], amount: "7000000" }]],
            [/GROUP BY provider, external_id/,
                [{ provider, external_id: externalId, n: 2,
                    any_user: users[2] }]],
            [/FROM deposit_intents i/,
                [{ id: ids.int1, user_id: users[3] }]],
            [/e\.amount <> t\.amount/,
                [{ id: ids.ev2, user_id: users[4],
                    event_amount: "5000000", ledger_amount: "4000000" }]],
            [/e\.user_id IS DISTINCT FROM i\.user_id/,
                [{ id: ids.ev3, event_user: users[5],
                    intent_user: users[6] }]],
            [/attempt_count >= \$1::int/,
                [{ id: ids.ev4, user_id: null, attempt_count: 5 }]]
        ];

        const fakeDb = {
            query: async (text) => {
                const sql = String(text).replace(/\s+/g, " ");
                const hit = canned.find(([pattern]) => pattern.test(sql));
                if (!hit) {
                    throw new Error(`unexpected detector query: ${sql}`);
                }
                return { rows: hit[1], rowCount: hit[1].length };
            }
        };

        const { findings } = await detector.reconcileDeposits({
            db: fakeDb });

        const by = (code) => findings.find((f) => f.code === code);

        check("B11a the detector produced seven findings from the " +
            "canned rows",
            findings.length === 7, String(findings.length));

        const f1 = by("DEPOSIT_CREDITED_WITHOUT_LEDGER");
        const f2 = by("DEPOSIT_LEDGER_WITHOUT_EVENT");
        const f3 = by("DEPOSIT_DOUBLE_CREDIT");
        const f4 = by("DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT");
        const f5 = by("DEPOSIT_AMOUNT_MISMATCH");
        const f6 = by("DEPOSIT_USER_MISMATCH");

        check("B11b the structured fields are carried, amounts as exact " +
            "strings",
            f1.eventAmount === "5000000" &&
            f2.ledgerEntryId === ids.led1 && f2.ledgerAmount === "7000000" &&
            f3.externalProvider === provider &&
            f3.externalId === externalId && f3.rowCount === 2 &&
            f5.eventAmount === "5000000" && f5.ledgerAmount === "4000000" &&
            f6.eventUserId === users[5] && f6.intentUserId === users[6] &&
            typeof f1.eventAmount === "string",
            JSON.stringify(findings));

        check("B11c every pre-existing field and detail string is " +
            "unchanged",
            f1.userId === users[0] && f1.eventId === ids.ev1 &&
            f2.detail === ids.led1 && f2.userId === users[1] &&
            f3.detail === "2 rows for one external payment" &&
            f3.userId === users[2] &&
            f4.intentId === ids.int1 && f4.userId === users[3] &&
            f5.detail === "event=5000000 ledger=4000000" &&
            f6.detail === "event user differs from intent user" &&
            f6.userId === users[6] && f6.severity === "CRITICAL" &&
            f4.severity === "WARNING",
            JSON.stringify(findings));

        const summary = await store.recordIncidentObservations(findings,
            { source: "DepositReconciliation", db: appPool });

        check("B11d six incidents opened, and the seventh finding " +
            "(DEPOSIT_RETRY_EXHAUSTED, the 033 queue's) is skipped, " +
            "not stored here",
            summary.opened === 6 && summary.skipped === 1 &&
            summary.failed === 0 &&
            summary.status === "FINDINGS_RECORDED", JSON.stringify(summary));

        const dc = await one(
            `SELECT subject_external_provider, subject_external_id,
                    subject_external_hash, detected_row_count,
                    incident_key
             FROM deposit_incidents WHERE incident_type =
                'DEPOSIT_DOUBLE_CREDIT' AND subject_external_id = $1`,
            [externalId]);

        const expectedHash = C.externalIdentityHash(provider, externalId);

        check("B11e the double credit is keyed by the length-prefixed " +
            "hash, and the DATABASE accepted it (034 recomputes it)",
            dc.subject_external_hash === expectedHash &&
            dc.detected_row_count === 2 &&
            dc.incident_key ===
                `incident::EXTERNAL_PAYMENT_IDENTITY::EXT_PAYMENT::v1:${expectedHash}::DEPOSIT_DOUBLE_CREDIT` &&
            !dc.incident_key.includes(externalId) &&
            !dc.incident_key.includes(provider), JSON.stringify(dc));

        const am = await one(
            `SELECT detected_event_amount, detected_ledger_amount
             FROM deposit_incidents WHERE incident_type =
                'DEPOSIT_AMOUNT_MISMATCH' AND subject_payment_event_id = $1`,
            [ids.ev2]);

        const um = await one(
            `SELECT event_user_id, intent_user_id, affected_user_id
             FROM deposit_incidents WHERE incident_type =
                'DEPOSIT_USER_MISMATCH' AND subject_payment_event_id = $1`,
            [ids.ev3]);

        check("B11f the amounts and the two mismatch users were stored " +
            "from the structured fields",
            am.detected_event_amount === "5000000" &&
            am.detected_ledger_amount === "4000000" &&
            um.event_user_id === users[5] &&
            um.intent_user_id === users[6] && um.affected_user_id === null,
            JSON.stringify([am, um]));

        const rerun = await store.recordIncidentObservations(findings,
            { source: "DepositReconciliation", db: appPool });

        check("B11g the next sweep finds the same six and COUNTS them - " +
            "no duplicates",
            rerun.observed === 6 && rerun.opened === 0 &&
            rerun.skipped === 1, JSON.stringify(rerun));
    }

    // ============================================================
    section("B12. reads, and the operator projection");
    // ============================================================

    {
        const f = await makeFinding("DEPOSIT_DOUBLE_CREDIT",
            { detail: "SECRET-DETAIL event=999 ledger=111" });
        const opened = await record(f);
        const id = opened.incident.id;

        const stored = await rawIncident(id);

        check("B12a NON-VACUOUS: the hidden data really is stored - " +
            "provider, external id and the detail",
            stored.subject_external_provider === f.externalProvider &&
            stored.subject_external_id === f.externalId &&
            stored.detected_detail === "SECRET-DETAIL event=999 ledger=111");

        const amountRow = await rawIncident(
            (await record(await makeFinding("DEPOSIT_AMOUNT_MISMATCH")))
                .incident.id);

        check("B12b NON-VACUOUS: the amounts are stored too",
            amountRow.detected_event_amount === "5000000" &&
            amountRow.detected_ledger_amount === "4000000");

        const got = await store.getIncident(id, { db: appPool });
        const history = await store.getIncidentHistory(id, { db: appPool });
        const listed = await store.listIncidents({ db: appPool });

        const projections = [
            opened.incident, got.incident, ...listed.incidents,
            (await store.acknowledgeIncident({ incidentId: id,
                actorId: operator, db: appPool })).incident,
            (await store.resolveIncident({ incidentId: id,
                expectedStatus: "ACKNOWLEDGED", actorId: operator,
                reason: "DUPLICATE", evidenceReference: "CASE:P-1",
                db: appPool })).incident,
            (await record(await credited())).incident
        ];

        check("B12c every incident the store returns - from record, " +
            "get, list, acknowledge and resolve - has EXACTLY the public " +
            "fields and nothing hidden",
            projections.every((p) =>
                sameKeys(p, C.INCIDENT_PUBLIC_FIELDS) &&
                C.exposesHiddenIncidentField(p) === null),
            projections.filter((p) => !sameKeys(p, C.INCIDENT_PUBLIC_FIELDS))
                .map((p) => Object.keys(p).join(",")).join(" | "));

        check("B12d the serialised response contains none of the secret " +
            "values (the raw external id, the detail text)",
            !JSON.stringify(projections).includes(f.externalId) &&
            !JSON.stringify(projections).includes("SECRET-DETAIL") &&
            !JSON.stringify(projections).includes("CP639RAIL"));

        check("B12e the audit history has exactly the public audit " +
            "fields, oldest first",
            history.success && history.history.length === 1 &&
            history.history.every((h) =>
                sameKeys(h, C.AUDIT_PUBLIC_FIELDS) &&
                C.exposesHiddenIncidentField(h) === null));

        const full = await store.getIncidentHistory(id, { db: appPool });

        check("B12f after acknowledge and resolve the history reads " +
            "OPEN, ACKNOWLEDGE, RESOLVE in order",
            full.history.map((h) => h.action).join(",") ===
                "OPEN,ACKNOWLEDGE,RESOLVE", JSON.stringify(full.history));

        const missing = await store.getIncident(crypto.randomUUID(),
            { db: appPool });

        check("B12g an unknown id is INCIDENT_NOT_FOUND",
            missing.success === false &&
            missing.reason === "INCIDENT_NOT_FOUND");

        const byStatus = await store.listIncidents({
            status: "RESOLVED", db: appPool });
        const byType = await store.listIncidents({
            incidentType: "DEPOSIT_DOUBLE_CREDIT", db: appPool });
        const bySeverity = await store.listIncidents({
            severity: "WARNING", db: appPool });

        check("B12h listing filters by status, type and severity",
            byStatus.incidents.length > 0 &&
            byStatus.incidents.every((x) => x.status === "RESOLVED") &&
            byType.incidents.length > 0 &&
            byType.incidents.every((x) =>
                x.incident_type === "DEPOSIT_DOUBLE_CREDIT") &&
            bySeverity.incidents.length > 0 &&
            bySeverity.incidents.every((x) => x.severity === "WARNING"));

        const ignored = await store.listIncidents({
            status: "'; DROP TABLE deposit_incidents; --",
            incidentType: "NOPE", severity: 5, db: appPool });

        check("B12i a filter outside the vocabulary is IGNORED, never " +
            "interpolated",
            ignored.success && ignored.incidents.length > 0 &&
            (await many(`SELECT 1 FROM deposit_incidents LIMIT 1`))
                .length === 1);

        const big = await store.listIncidents({ limit: 100000,
            offset: -5, db: appPool });
        const neg = await store.listIncidents({ limit: -1, db: appPool });
        const frac = await store.listIncidents({ limit: 1.5,
            offset: "x", db: appPool });
        const small = await store.listIncidents({ limit: 2, db: appPool });
        const paged = await store.listIncidents({ limit: 2, offset: 2,
            db: appPool });

        check("B12j limits are clamped (200 max, 50 default) and an " +
            "offset below zero is zero",
            big.limit === 200 && big.offset === 0 &&
            neg.limit === 50 && frac.limit === 50 && frac.offset === 0 &&
            small.incidents.length === 2 && paged.incidents.length === 2 &&
            small.incidents[0].id !== paged.incidents[0].id);

        const ordered = listed.incidents;

        check("B12k the list is newest first",
            ordered.every((x, i) => i === 0 ||
                new Date(ordered[i - 1].created_at) >=
                new Date(x.created_at)));
    }

    // ============================================================
    section("B13. what the store never touched");
    // ============================================================

    {
        const untouched = await one(
            `SELECT (SELECT COUNT(*) FROM wallets)::int AS wallets,
                    (SELECT COUNT(*) FROM escrows)::int AS escrows,
                    (SELECT COUNT(*) FROM withdrawals)::int AS withdrawals,
                    (SELECT COUNT(*) FROM wallet_transactions
                     WHERE description <> 'cp639 fixture')::int AS ledger`);

        check("B13a no wallet, escrow, withdrawal or non-fixture ledger " +
            "row exists: the store wrote none",
            untouched.wallets === 0 && untouched.escrows === 0 &&
            untouched.withdrawals === 0 && untouched.ledger === 0,
            JSON.stringify(untouched));

        const events = await one(
            `SELECT COUNT(*)::int AS n FROM payment_events
             WHERE status <> 'RECEIVED'`);

        check("B13b every payment event is still exactly as its " +
            "fixture created it (RECEIVED) - nothing was credited",
            events.n === 0, String(events.n));
    }

    // ============================================================
    section("B14. a failed ROLLBACK discards the connection (F8)");
    // ============================================================
    //
    // Deterministic fakes, no PostgreSQL: the store is handed a pool of
    // fake clients with pg-pool's release semantics - release() returns
    // the client to an idle list and it is handed out AGAIN, while
    // release(err) with a truthy err DESTROYS it. What is proved is what
    // the store does with the client; the fakes make a ROLLBACK fail,
    // which a healthy database never does on demand.
    {
        const rollbackFailure = (note) =>
            Object.assign(new Error(`rollback failed: ${note}`),
                { code: "08006" });

        function fakePool(script) {

            const idle = [];
            const pool = {
                created: [], destroyed: [], events: [],
                connect: async () => {
                    const client = idle.pop() ?? makeClient();
                    pool.events.push({ type: "connect", id: client.id });
                    return client;
                }
            };

            function makeClient() {

                const client = {
                    id: pool.created.length + 1,
                    query: async (text, params) => script(client,
                        String(text).replace(/\s+/g, " ").trim(), params),
                    release: (arg) => {
                        pool.events.push(
                            { type: "release", id: client.id, arg });
                        if (arg) {
                            pool.destroyed.push(client.id);
                        } else {
                            idle.push(client);
                        }
                    }
                };

                pool.created.push(client.id);

                return client;

            }

            pool.idle = idle;

            return pool;

        }

        const releases = (pool) =>
            pool.events.filter((e) => e.type === "release");
        const connects = (pool) =>
            pool.events.filter((e) => e.type === "connect");

        const incidentId = crypto.randomUUID();
        const actor = crypto.randomUUID();

        /** The statements the OBSERVE path issues, with injectable faults. */
        const observeScript = ({ onSelect = null, onCommit = null,
            onRollback = null } = {}) => async (client, sql) => {

            if (sql === "BEGIN") { return { rows: [] }; }

            if (sql.startsWith("SELECT id, status, occurrence_number")) {
                if (onSelect) { onSelect(client); }
                return { rows: [{ id: incidentId, status: "OPEN",
                    occurrence_number: 1 }] };
            }

            if (sql.startsWith(
                "UPDATE deposit_incidents SET observation_count")) {
                return { rowCount: 1, rows: [{ id: incidentId,
                    status: "OPEN", observation_count: 2 }] };
            }

            if (sql === "COMMIT") {
                if (onCommit) { onCommit(client); }
                return { rows: [] };
            }

            if (sql === "ROLLBACK") {
                if (onRollback) { onRollback(client); }
                return { rows: [] };
            }

            throw new Error(`unexpected statement: ${sql}`);

        };

        /** The statements acknowledge/resolve issue (lockedTransition). */
        const lockScript = ({ status = "OPEN", found = true,
            onUpdate = null, onRollback = null } = {}) =>
            async (client, sql) => {

                if (sql === "BEGIN") { return { rows: [] }; }

                if (sql.startsWith("SELECT id, status FROM deposit_incidents")) {
                    return { rows: found ? [{ id: incidentId, status }] : [] };
                }

                if (sql.startsWith("UPDATE deposit_incidents SET status")) {
                    if (onUpdate) { onUpdate(client); }
                    return { rowCount: 1, rows: [{ id: incidentId,
                        status: "ACKNOWLEDGED" }] };
                }

                if (sql.startsWith("INSERT INTO deposit_incident_audit")) {
                    return { rows: [] };
                }

                if (sql === "COMMIT") { return { rows: [] }; }

                if (sql === "ROLLBACK") {
                    if (onRollback) { onRollback(client); }
                    return { rows: [] };
                }

                throw new Error(`unexpected statement: ${sql}`);

            };

        const finding = await credited();

        const attemptRecord = async (pool) => {
            try {
                return { result: await record(finding, { db: pool }) };
            } catch (error) {
                return { threw: error };
            }
        };

        // ---- B14a: the healthy path is unchanged ----
        {
            const pool = fakePool(observeScript());
            const r = await attemptRecord(pool);

            check("B14a a successful transaction releases the client " +
                "NORMALLY - no argument - and it returns to the pool",
                r.result && r.result.success &&
                releases(pool).length === 1 &&
                releases(pool)[0].arg === undefined &&
                pool.destroyed.length === 0 && pool.idle.length === 1,
                JSON.stringify(pool.events));
        }

        // ---- B14b-d: a failed ROLLBACK after a NON-retryable error ----
        {
            const original = pgError("40P01");
            const failure = rollbackFailure("after deadlock");
            const pool = fakePool(observeScript({
                onSelect: () => { throw original; },
                onRollback: () => { throw failure; }
            }));
            const r = await attemptRecord(pool);

            check("B14b a FAILED rollback releases the client WITH the " +
                "rollback error, so the pool discards it",
                releases(pool).length === 1 &&
                releases(pool)[0].arg === failure &&
                pool.destroyed.length === 1 && pool.idle.length === 0,
                JSON.stringify(pool.events.map((e) =>
                    [e.type, e.id, e.arg && e.arg.message])));

            check("B14c the operation's OWN error is what is reported - " +
                "the same error object, code and all - not the cleanup " +
                "error",
                r.threw === original && r.threw.code === "40P01",
                String(r.threw && r.threw.message));

            check("B14d a rollback failure does not cause a retry: one " +
                "connection, one attempt, for a non-retryable error",
                connects(pool).length === 1 && pool.created.length === 1);
        }

        // ---- B14e: the ROLLBACK error is never classified ----
        {
            const original = pgError("40P01");
            // A rollback error that LOOKS like a retryable race.
            const lookalike = Object.assign(
                new Error("rollback failed"),
                { code: "23505",
                    constraint: "idx_deposit_incidents_live" });
            const pool = fakePool(observeScript({
                onSelect: () => { throw original; },
                onRollback: () => { throw lookalike; }
            }));
            const r = await attemptRecord(pool);

            check("B14e a rollback error that looks like an approved race " +
                "is NOT treated as one: no retry, and the original error " +
                "is still the one thrown",
                r.threw === original && connects(pool).length === 1 &&
                releases(pool)[0].arg === lookalike,
                String(r.threw && r.threw.code));
        }

        // ---- B14f: a retryable race, rollback fails: retried on a NEW client ----
        {
            const failure = rollbackFailure("after a lost race");
            const pool = fakePool(observeScript({
                onSelect: (client) => {
                    if (client.id === 1) {
                        throw pgError("23505",
                            "idx_deposit_incidents_live");
                    }
                },
                onRollback: (client) => {
                    if (client.id === 1) { throw failure; }
                }
            }));
            const r = await attemptRecord(pool);

            check("B14f an APPROVED retry still happens after a failed " +
                "rollback - classification is unchanged - on a DIFFERENT " +
                "client, and the poisoned one is destroyed, not reused",
                r.result && r.result.success && r.result.attempts === 2 &&
                JSON.stringify(connects(pool).map((e) => e.id)) ===
                    "[1,2]" &&
                JSON.stringify(pool.destroyed) === "[1]" &&
                !pool.idle.some((c) => c.id === 1),
                JSON.stringify(pool.events.map((e) =>
                    [e.type, e.id, Boolean(e.arg)])));
        }

        // ---- B14g: still bounded at three, every poisoned client destroyed ----
        {
            const pool = fakePool(observeScript({
                onSelect: () => {
                    throw pgError("23505", "idx_deposit_incidents_live");
                },
                onRollback: () => { throw rollbackFailure("each time"); }
            }));
            const r = await attemptRecord(pool);

            check("B14g a conflict on every attempt with a failing " +
                "rollback each time still stops at EXACTLY three " +
                "attempts, and all three clients are destroyed",
                r.result && r.result.reason === "CONTENTION_EXHAUSTED" &&
                r.result.attempts === 3 &&
                pool.created.length === 3 &&
                JSON.stringify(pool.destroyed) === "[1,2,3]" &&
                pool.idle.length === 0, JSON.stringify(pool.destroyed));
        }

        // ---- B14h: a COMMIT failure, then a ROLLBACK failure ----
        {
            const original = pgError("08006");
            const pool = fakePool(observeScript({
                onCommit: () => { throw original; },
                onRollback: () => { throw rollbackFailure("after commit"); }
            }));
            const r = await attemptRecord(pool);

            check("B14h a failed COMMIT followed by a failed ROLLBACK " +
                "reports the COMMIT error and destroys the client",
                r.threw === original && pool.destroyed.length === 1 &&
                connects(pool).length === 1);
        }

        // ---- B14i: the data-refusal classification is unchanged ----
        {
            const pool = fakePool(observeScript({
                onSelect: () => { throw pgError("22001"); },
                onRollback: () => { throw rollbackFailure("data"); }
            }));
            const r = await attemptRecord(pool);

            check("B14i a data refusal (22001) is still INVALID_FINDING, " +
                "not a throw, when the rollback fails - and the client is " +
                "destroyed",
                r.result && r.result.success === false &&
                r.result.reason === "INVALID_FINDING" &&
                pool.destroyed.length === 1);
        }

        // ---- B14j: a SUCCESSFUL rollback after an error is a normal release ----
        {
            const original = pgError("40001");
            const pool = fakePool(observeScript({
                onSelect: () => { throw original; }
            }));
            const r = await attemptRecord(pool);

            check("B14j an error with a SUCCESSFUL rollback releases " +
                "normally and the client is reused, not destroyed",
                r.threw === original && releases(pool)[0].arg === undefined &&
                pool.destroyed.length === 0 && pool.idle.length === 1);
        }

        // ---- B14k: a poisoned client is never handed out again ----
        {
            let first = true;
            const pool = fakePool(observeScript({
                onSelect: () => {
                    if (first) { first = false; throw pgError("40P01"); }
                },
                onRollback: (client) => {
                    if (client.id === 1) { throw rollbackFailure("once"); }
                }
            }));

            await attemptRecord(pool);
            const second = await attemptRecord(pool);

            check("B14k after a poisoned client is discarded, the NEXT " +
                "operation gets a different, healthy client",
                second.result && second.result.success &&
                JSON.stringify(connects(pool).map((e) => e.id)) ===
                    "[1,2]" &&
                JSON.stringify(pool.destroyed) === "[1]" &&
                pool.idle.length === 1 && pool.idle[0].id === 2,
                JSON.stringify(pool.events.map((e) => [e.type, e.id])));
        }

        // ---- operator actions (lockedTransition) ----
        const attemptAck = async (pool) => {
            try {
                return { result: await store.acknowledgeIncident({
                    incidentId, actorId: actor, db: pool }) };
            } catch (error) {
                return { threw: error };
            }
        };

        {
            const original = pgError("XX000");
            const failure = rollbackFailure("ack");
            const pool = fakePool(lockScript({
                onUpdate: () => { throw original; },
                onRollback: () => { throw failure; }
            }));
            const r = await attemptAck(pool);

            check("B14l acknowledge: an unexpected error with a failed " +
                "rollback rethrows the ORIGINAL error and releases the " +
                "client with the rollback error",
                r.threw === original && releases(pool)[0].arg === failure &&
                pool.destroyed.length === 1);
        }

        {
            const pool = fakePool(lockScript({
                onUpdate: () => {
                    throw pgError("23503",
                        "deposit_incidents_acknowledged_by_fk");
                },
                onRollback: () => { throw rollbackFailure("actor"); }
            }));
            const r = await attemptAck(pool);

            check("B14m acknowledge: an actor foreign-key violation is " +
                "still INVALID_ACTOR when the rollback fails, and the " +
                "client is destroyed",
                r.result && r.result.reason === "INVALID_ACTOR" &&
                pool.destroyed.length === 1);
        }

        {
            const failure = rollbackFailure("stale");
            const pool = fakePool(lockScript({
                status: "ACKNOWLEDGED",
                onRollback: () => { throw failure; }
            }));
            const r = await attemptAck(pool);

            check("B14n acknowledge: a STALE refusal is still returned " +
                "as the answer when the rollback after it fails - not " +
                "replaced by a throw - and the client is destroyed",
                r.result && r.result.success === false &&
                r.result.reason === "STALE_INCIDENT_STATE" &&
                releases(pool)[0].arg === failure &&
                pool.destroyed.length === 1);
        }

        {
            const failure = rollbackFailure("missing");
            const pool = fakePool(lockScript({
                found: false,
                onRollback: () => { throw failure; }
            }));
            const r = await attemptAck(pool);

            check("B14o acknowledge: INCIDENT_NOT_FOUND is still the " +
                "answer when its rollback fails, and the client is " +
                "destroyed",
                r.result && r.result.reason === "INCIDENT_NOT_FOUND" &&
                pool.destroyed.length === 1);
        }

        {
            const pool = fakePool(lockScript({ status: "ACKNOWLEDGED" }));
            const r = await attemptAck(pool);

            check("B14p acknowledge: a refusal with a SUCCESSFUL " +
                "rollback releases normally",
                r.result && r.result.reason === "STALE_INCIDENT_STATE" &&
                releases(pool)[0].arg === undefined &&
                pool.destroyed.length === 0 && pool.idle.length === 1);
        }

        {
            const failure = rollbackFailure("resolve");
            const pool = fakePool(lockScript({
                status: "RESOLVED",
                onRollback: () => { throw failure; }
            }));
            let r;

            try {
                r = await store.resolveIncident({
                    incidentId, expectedStatus: "OPEN", actorId: actor,
                    reason: "FALSE_POSITIVE", evidenceReference: "CASE:F-8",
                    db: pool });
            } catch (error) {
                r = { threw: error };
            }

            check("B14q resolve shares the same path: a STALE refusal " +
                "with a failed rollback is returned and the client is " +
                "destroyed",
                r.success === false &&
                r.reason === "STALE_INCIDENT_STATE" &&
                pool.destroyed.length === 1);
        }

        // ---- the batch: a poisoned client does not stop the batch ----
        {
            const batchPool = fakePool(observeScript({
                onSelect: (client) => {
                    if (client.id === 1) { throw pgError("40P01"); }
                },
                onRollback: (client) => {
                    if (client.id === 1) { throw rollbackFailure("batch"); }
                }
            }));

            const summary = await store.recordIncidentObservations(
                [finding, finding],
                { source: SOURCE, db: batchPool });

            check("B14r in a batch, the poisoned client is discarded, the " +
                "failed finding counts as FAILED (not skipped), and the " +
                "next finding is stored on a healthy client: PARTIAL",
                summary.failed === 1 && summary.observed === 1 &&
                summary.status === "PARTIAL" &&
                JSON.stringify(batchPool.destroyed) === "[1]",
                JSON.stringify(summary));
        }
    }

    // ============================================================
    section("B15. bounded batches (CP652, decision D6)");
    // ============================================================
    //
    // The limits and the injected clock are exercised on a fake pool
    // (no real sleep: the clock only moves when a fake connection is
    // taken, by `cost` milliseconds), and the commit-and-resume
    // property on the real scratch database.
    {
        const fakeFinding = () => ({
            code: "DEPOSIT_CREDITED_WITHOUT_LEDGER",
            userId: crypto.randomUUID(), eventId: crypto.randomUUID(),
            eventAmount: "5000000", detail: null
        });
        const invalidFinding = () => ({
            code: "DEPOSIT_CREDITED_WITHOUT_LEDGER", eventId: "not-a-uuid"
        });

        /** A pool whose clock is its own and moves only on connect(). */
        function clocked({ cost = 0, onConnect = null,
            onSelect = null } = {}) {

            const state = { t: 1000, connects: 0, selects: 0,
                commits: 0, rollbacks: 0 };
            const incidentId = crypto.randomUUID();

            return {
                state,
                now: () => state.t,
                db: {
                    connect: async () => {

                        state.connects += 1;

                        if (onConnect) { onConnect(state); }

                        state.t += cost;

                        return {
                            query: async (text) => {

                                const sql = String(text)
                                    .replace(/\s+/g, " ").trim();

                                if (sql.startsWith("SELECT id, status, " +
                                    "occurrence_number")) {
                                    state.selects += 1;
                                    if (onSelect) { onSelect(state); }
                                    return { rows: [{ id: incidentId,
                                        status: "OPEN",
                                        occurrence_number: 1 }] };
                                }

                                if (sql.startsWith("UPDATE deposit_incidents " +
                                    "SET observation_count")) {
                                    return { rowCount: 1, rows: [{
                                        id: incidentId, status: "OPEN",
                                        observation_count: 2 }] };
                                }

                                if (sql === "COMMIT") { state.commits += 1; }
                                if (sql === "ROLLBACK") { state.rollbacks += 1; }

                                return { rows: [] };

                            },
                            release: () => {}
                        };

                    }
                }
            };

        }

        const run = (findings, limits, pool) =>
            store.recordIncidentObservationsBounded(findings, {
                source: SOURCE, db: pool.db, now: pool.now, ...limits });

        const consistent = (r) =>
            r.opened + r.observed + r.recurred + r.skipped + r.failed ===
                r.attempted && r.attempted + r.remaining === r.received &&
            r.truncated === (r.remaining > 0) &&
            (r.truncated ? r.limit !== null : r.limit === null);

        const rejects = async (fn, Type) => {
            try { await fn(); return false; } catch (e) {
                return e instanceof Type;
            }
        };

        // ---- B15a: empty ----
        {
            const p = clocked();
            const r = await run([], { maxFindings: 5, budgetMs: 1000 }, p);

            check("B15a empty input is CLEAN: nothing received, nothing " +
                "remaining, not truncated, no limit, no connection",
                r.status === "CLEAN" && r.received === 0 &&
                r.attempted === 0 && r.remaining === 0 &&
                r.truncated === false && r.limit === null &&
                p.state.connects === 0 && consistent(r), JSON.stringify(r));
        }

        // ---- B15b: exactly N ----
        {
            const p = clocked();
            const r = await run([fakeFinding(), fakeFinding(),
                fakeFinding()], { maxFindings: 3, budgetMs: 1000 }, p);

            check("B15b the maximum reached EXACTLY at the end of the " +
                "input is NOT incomplete: all three processed, " +
                "FINDINGS_RECORDED, nothing remaining, no limit reported",
                r.status === "FINDINGS_RECORDED" && r.attempted === 3 &&
                r.observed === 3 && r.remaining === 0 &&
                r.truncated === false && r.limit === null &&
                consistent(r), JSON.stringify(r));
        }

        // ---- B15c: N+1 ----
        {
            const p = clocked();
            const r = await run([fakeFinding(), fakeFinding(),
                fakeFinding(), fakeFinding()],
                { maxFindings: 3, budgetMs: 1000 }, p);

            check("B15c N+1 findings with a maximum of N: INCOMPLETE, " +
                "three attempted, ONE remaining, limit MAX_FINDINGS, and " +
                "the fourth finding never touched a connection",
                r.status === "INCOMPLETE" && r.attempted === 3 &&
                r.remaining === 1 && r.truncated === true &&
                r.limit === "MAX_FINDINGS" && p.state.connects === 3 &&
                r.received === 4 && consistent(r), JSON.stringify(r));

            check("B15c-i the three processed findings are committed",
                p.state.commits === 3);
        }

        // ---- B15d: time budget midway ----
        {
            const p = clocked({ cost: 100 });
            const r = await run([1, 2, 3, 4, 5].map(fakeFinding),
                { maxFindings: 100, budgetMs: 250 }, p);

            check("B15d the time budget runs out midway: findings start " +
                "at elapsed 0, 100 and 200 ms, the fourth would start at " +
                "300 ms >= 250 and is NOT started - INCOMPLETE, limit " +
                "TIME_BUDGET, two remaining",
                r.status === "INCOMPLETE" && r.attempted === 3 &&
                r.remaining === 2 && r.limit === "TIME_BUDGET" &&
                r.elapsedMs === 300 && p.state.connects === 3 &&
                consistent(r), JSON.stringify(r));
        }

        // ---- B15e: the budget boundary ----
        {
            const complete = clocked({ cost: 100 });
            const a = await run([fakeFinding(), fakeFinding()],
                { maxFindings: 10, budgetMs: 200 }, complete);

            check("B15e a budget reached only AFTER the last finding is " +
                "complete, not incomplete: nothing was waiting",
                a.status === "FINDINGS_RECORDED" && a.remaining === 0 &&
                a.truncated === false && a.limit === null &&
                a.elapsedMs === 200, JSON.stringify(a));

            const stopped = clocked({ cost: 100 });
            const b = await run([fakeFinding(), fakeFinding(),
                fakeFinding()], { maxFindings: 10, budgetMs: 200 }, stopped);

            check("B15e-i the same budget with a THIRD finding waiting: " +
                "the check is inclusive (200 >= 200), so it is not " +
                "started and the run is INCOMPLETE",
                b.status === "INCOMPLETE" && b.attempted === 2 &&
                b.remaining === 1 && b.limit === "TIME_BUDGET",
                JSON.stringify(b));
        }

        // ---- B15f: both limits ----
        {
            const p = clocked({ cost: 500 });
            const r = await run([fakeFinding(), fakeFinding(),
                fakeFinding()], { maxFindings: 1, budgetMs: 100 }, p);

            check("B15f when both limits are reached together the COUNT " +
                "is reported (it is checked first), deterministically",
                r.limit === "MAX_FINDINGS" && r.attempted === 1 &&
                r.remaining === 2 && r.status === "INCOMPLETE",
                JSON.stringify(r));
        }

        // ---- B15g: invalid limits ----
        {
            const p = clocked();
            const f = [fakeFinding()];
            const badCounts = [undefined, null, 0, -1, NaN, Infinity, 1.5,
                "5", true, 2 ** 53];
            const badBudgets = [undefined, null, 0, -5, NaN, Infinity,
                -Infinity, "100", false];

            let countsRefused = true;
            for (const v of badCounts) {
                countsRefused = countsRefused && await rejects(() =>
                    run(f, { maxFindings: v, budgetMs: 100 }, p), RangeError);
            }

            let budgetsRefused = true;
            for (const v of badBudgets) {
                budgetsRefused = budgetsRefused && await rejects(() =>
                    run(f, { maxFindings: 5, budgetMs: v }, p), RangeError);
            }

            check("B15g a missing, zero, negative, fractional, non-finite " +
                "or non-numeric maxFindings is refused with a RangeError",
                countsRefused);

            check("B15g-i the same for budgetMs",
                budgetsRefused);

            check("B15g-ii omitting both limits is refused too - there " +
                "are no defaults - and NO limit error ever touched a " +
                "connection",
                await rejects(() => store.recordIncidentObservationsBounded(
                    f, { db: p.db, now: p.now }), RangeError) &&
                await rejects(() => store.recordIncidentObservationsBounded(
                    f), RangeError) &&
                p.state.connects === 0, String(p.state.connects));

            check("B15g-iii a non-array input is a TypeError, never a " +
                "quiet CLEAN, and so is a non-function or a non-finite " +
                "clock",
                await rejects(() => run(null,
                    { maxFindings: 5, budgetMs: 100 }, p), TypeError) &&
                await rejects(() => run("x",
                    { maxFindings: 5, budgetMs: 100 }, p), TypeError) &&
                await rejects(() => store.recordIncidentObservationsBounded(
                    f, { maxFindings: 5, budgetMs: 100, db: p.db,
                        now: "nope" }), TypeError) &&
                await rejects(() => store.recordIncidentObservationsBounded(
                    f, { maxFindings: 5, budgetMs: 100, db: p.db,
                        now: () => NaN }), TypeError) &&
                p.state.connects === 0);
        }

        // ---- B15h: committed findings stay committed (real database) ----
        {
            const five = [];
            for (let i = 0; i < 5; i += 1) { five.push(await credited()); }

            const keyOf = (f) => C.screenFinding(f,
                { source: SOURCE }).row.incident_key;

            const first = await store.recordIncidentObservationsBounded(five,
                { maxFindings: 3, budgetMs: 60000, source: SOURCE,
                    db: appPool });

            const stored = async (f) => (await many(
                `SELECT id FROM deposit_incidents WHERE incident_key = $1`,
                [keyOf(f)])).length;

            check("B15h five findings with a maximum of three: the first " +
                "three are COMMITTED in the real database, the last two " +
                "were never written, and the result says INCOMPLETE with " +
                "two remaining",
                first.status === "INCOMPLETE" && first.opened === 3 &&
                first.attempted === 3 && first.remaining === 2 &&
                first.limit === "MAX_FINDINGS" && consistent(first) &&
                await stored(five[0]) === 1 && await stored(five[2]) === 1 &&
                await stored(five[3]) === 0 && await stored(five[4]) === 0,
                JSON.stringify(first));

            const second = await store.recordIncidentObservationsBounded(
                five, { maxFindings: 10, budgetMs: 60000, source: SOURCE,
                    db: appPool });

            check("B15h-i a LATER sweep that detects the same five finds " +
                "the unprocessed two and records them: three counted " +
                "again, two opened, and the run is complete",
                second.status === "FINDINGS_RECORDED" &&
                second.observed === 3 && second.opened === 2 &&
                second.remaining === 0 && second.truncated === false &&
                await stored(five[3]) === 1 && await stored(five[4]) === 1,
                JSON.stringify(second));
        }

        // ---- B15i: counters, failures and skips ----
        {
            const p = clocked({
                onConnect: (state) => {
                    if (state.connects === 3) {
                        throw Object.assign(new Error("down"),
                            { code: "08006" });
                    }
                }
            });
            const r = await run([fakeFinding(), invalidFinding(),
                fakeFinding(), fakeFinding(), fakeFinding()],
                { maxFindings: 4, budgetMs: 1000 }, p);

            check("B15i counters add up with a skip, a failure and a " +
                "limit together: two observed, one skipped, one failed " +
                "= four attempted, one remaining of five received",
                r.observed === 2 && r.skipped === 1 && r.failed === 1 &&
                r.attempted === 4 && r.remaining === 1 && consistent(r),
                JSON.stringify(r));

            check("B15i-i a failure outranks incompleteness in the " +
                "STATUS (PARTIAL), and the incompleteness is still " +
                "reported: truncated, MAX_FINDINGS, one remaining",
                r.status === "PARTIAL" && r.truncated === true &&
                r.limit === "MAX_FINDINGS" && r.remaining === 1);
        }

        // ---- B15j: INCOMPLETE cannot be mistaken ----
        {
            const skippedOnly = await run([invalidFinding(),
                invalidFinding(), fakeFinding()],
                { maxFindings: 2, budgetMs: 1000 }, clocked());
            const storedOnly = await run([fakeFinding(), fakeFinding(),
                fakeFinding()], { maxFindings: 2, budgetMs: 1000 },
                clocked());
            const failedOnly = await run([fakeFinding(), fakeFinding()],
                { maxFindings: 1, budgetMs: 1000 }, clocked({
                    onConnect: () => {
                        throw Object.assign(new Error("down"),
                            { code: "08006" });
                    }
                }));

            const looksComplete = (r) => ["CLEAN", "NOTHING_STORED",
                "FINDINGS_RECORDED"].includes(r.status);

            check("B15j with findings REMAINING, a processed set that was " +
                "all skipped is INCOMPLETE (not NOTHING_STORED), and a " +
                "processed set that was all stored is INCOMPLETE (not " +
                "FINDINGS_RECORDED)",
                skippedOnly.status === "INCOMPLETE" &&
                skippedOnly.skipped === 2 && skippedOnly.remaining === 1 &&
                storedOnly.status === "INCOMPLETE" &&
                storedOnly.observed === 2 && storedOnly.remaining === 1 &&
                !looksComplete(skippedOnly) && !looksComplete(storedOnly));

            check("B15j-i with findings remaining and the only attempt " +
                "failed, the status is PERSISTENCE_FAILURE with " +
                "truncated true - never a complete-looking one",
                failedOnly.status === "PERSISTENCE_FAILURE" &&
                failedOnly.failed === 1 && failedOnly.truncated === true &&
                failedOnly.remaining === 1 && !looksComplete(failedOnly));
        }

        // ---- B15k: a normal batch is the unbounded batch ----
        {
            const findings = () => [fakeFinding(), invalidFinding(),
                fakeFinding()];
            const shared = findings();
            const bounded = await run(shared,
                { maxFindings: 100, budgetMs: 1000 }, clocked());
            const plain = await store.recordIncidentObservations(shared,
                { source: SOURCE, db: clocked().db });

            check("B15k with limits that are never reached, the bounded " +
                "batch reports exactly what the unbounded one does: the " +
                "same status and the same five counters",
                bounded.status === plain.status &&
                ["attempted", "opened", "observed", "recurred", "skipped",
                    "failed"].every((k) => bounded[k] === plain[k]) &&
                bounded.truncated === false && bounded.limit === null &&
                bounded.remaining === 0,
                JSON.stringify([bounded, plain]));
        }

        // ---- B15l: per-finding behavior and retry classification unchanged ----
        {
            const retried = clocked({
                onSelect: (state) => {
                    if (state.selects === 1) {
                        throw pgError("23505", "idx_deposit_incidents_live");
                    }
                }
            });
            const a = await run([fakeFinding()],
                { maxFindings: 5, budgetMs: 1000 }, retried);

            check("B15l an approved race inside a bounded batch is " +
                "retried exactly as before: two connections, one rollback, " +
                "the finding counted observed",
                a.observed === 1 && a.failed === 0 &&
                retried.state.connects === 2 &&
                retried.state.rollbacks === 1, JSON.stringify(a));

            const exhausted = clocked({
                onSelect: () => {
                    throw pgError("23505", "idx_deposit_incidents_live");
                }
            });
            const b = await run([fakeFinding()],
                { maxFindings: 5, budgetMs: 1000 }, exhausted);

            check("B15l-i and a conflict on every attempt is still " +
                "exactly three attempts and counts as FAILED",
                b.failed === 1 && exhausted.state.connects === 3 &&
                b.status === "PERSISTENCE_FAILURE", JSON.stringify(b));

            const notRetried = clocked({
                onSelect: () => { throw pgError("40P01"); }
            });
            const c = await run([fakeFinding()],
                { maxFindings: 5, budgetMs: 1000 }, notRetried);

            check("B15l-ii a deadlock is not retried inside a bounded " +
                "batch either: one connection, counted failed",
                c.failed === 1 && notRetried.state.connects === 1);
        }

        // ---- B15m: the real clock, and the result shape ----
        {
            const p = clocked();
            const r = await store.recordIncidentObservationsBounded(
                [fakeFinding(), fakeFinding()],
                { maxFindings: 5, budgetMs: 60000, source: SOURCE,
                    db: p.db });

            check("B15m with no clock injected the batch uses the real " +
                "one, completes, and reports a finite elapsed time",
                r.status === "FINDINGS_RECORDED" &&
                Number.isFinite(r.elapsedMs) && r.elapsedMs >= 0);

            check("B15m-i the result has exactly the documented fields",
                JSON.stringify(Object.keys(r).sort()) === JSON.stringify([
                    "attempted", "budgetMs", "elapsedMs", "failed",
                    "limit", "maxFindings", "observed", "opened",
                    "received", "recurred", "remaining", "skipped",
                    "status", "truncated"]));
        }

        // ---- B15n: no limit-related state leaks into the store ----
        {
            const src = await import("node:fs").then((m) =>
                m.readFileSync(new URL(
                    "../reconciliation/DepositIncidentStore.js",
                    import.meta.url), "utf8"));

            check("B15n the bounded batch contains no sleep and no timer: " +
                "it reads the clock, it never waits",
                !/setTimeout|setInterval|\bsleep\b/.test(
                    src.slice(src.indexOf(
                        "export async function recordIncidentObservationsBounded"),
                        src.indexOf("operator actions: acknowledge, resolve"))));
        }
    }

    // ============================================================
    section("B16. last_observed_at never moves backwards (CP657.5)");
    // ============================================================

    {
        const pause = (ms) => new Promise((r) => setTimeout(r, ms));

        // Compared in SQL: a JavaScript Date keeps milliseconds only, and
        // the column keeps microseconds.
        const stamp = (id) => one(
            `SELECT last_observed_at::text AS t, observation_count
             FROM deposit_incidents WHERE id = $1`, [id]);

        const sql = async (text, params = []) =>
            (await one(text, params)).r;

        const after = (a, b) =>
            sql(`SELECT $1::timestamptz > $2::timestamptz AS r`, [a, b]);
        const notBefore = (a, b) =>
            sql(`SELECT $1::timestamptz >= $2::timestamptz AS r`, [a, b]);

        // ---- B16a: a later stored value is kept ----
        {
            const f = await credited({ detail: "mono-a" });
            const o = (await record(f)).incident;

            await appPool.query(
                `UPDATE deposit_incidents
                 SET last_observed_at = now() + INTERVAL '1 hour'
                 WHERE id = $1`, [o.id]);

            const before = await stamp(o.id);
            const r = await record(f);
            const now = await stamp(o.id);

            check("B16a an observation does not REDUCE last_observed_at: " +
                "a stored value an hour ahead is kept exactly, and the " +
                "observation is still counted",
                r.success && r.outcome === "OBSERVED" &&
                now.t === before.t &&
                now.observation_count === before.observation_count + 1,
                JSON.stringify([before, now]));
        }

        // ---- B16b: an earlier stored value advances ----
        {
            const f = await credited({ detail: "mono-b" });
            const o = (await record(f)).incident;

            await appPool.query(
                `UPDATE deposit_incidents
                 SET last_observed_at = now() - INTERVAL '1 hour'
                 WHERE id = $1`, [o.id]);

            const before = await stamp(o.id);
            const t0 = (await one(
                `SELECT clock_timestamp()::text AS t`)).t;
            const r = await record(f);
            const now = await stamp(o.id);
            const bounded = await sql(
                `SELECT $1::timestamptz <= clock_timestamp() AS r`, [now.t]);

            check("B16b a LATER observation advances it: past the old " +
                "value, not before the call began, and not in the future",
                r.success && await after(now.t, before.t) &&
                await notBefore(now.t, t0) && bounded === true,
                JSON.stringify([before, t0, now]));
        }

        // ---- B16c: the real hazard, with its control ----
        {
            // CONTROL: the previous expression, NOW(), in a transaction
            // that began BEFORE a later writer committed. It overwrites
            // the later value with the earlier transaction start.
            const f = await credited({ detail: "mono-c-control" });
            const o = (await record(f)).incident;

            const x = await appPool.connect();
            let controlBackwards = false;

            try {

                await x.query("BEGIN");
                await x.query("SELECT 1");
                await pause(40);

                const written = (await appPool.query(
                    `UPDATE deposit_incidents
                     SET last_observed_at = clock_timestamp(),
                         observation_count = observation_count + 1
                     WHERE id = $1 RETURNING last_observed_at::text AS t`,
                    [o.id])).rows[0].t;

                await x.query(
                    `SELECT id FROM deposit_incidents
                     WHERE id = $1 FOR UPDATE`, [o.id]);
                await x.query(
                    `UPDATE deposit_incidents
                     SET last_observed_at = NOW(),
                         observation_count = observation_count + 1
                     WHERE id = $1`, [o.id]);
                await x.query("COMMIT");

                controlBackwards = await after(
                    written, (await stamp(o.id)).t);

            } finally {
                try { await x.query("ROLLBACK"); } catch { /* none open */ }
                x.release();
            }

            check("B16c-i CONTROL: with NOW() an observer that began " +
                "first and waited DOES overwrite a later value with an " +
                "earlier one - the hazard is real, so the checks below " +
                "are not vacuous",
                controlBackwards === true);

            // THE FIX: the store's own observer, in the same shape.
            const g = await credited({ detail: "mono-c" });
            const og = (await record(g)).incident;
            const holder = await appPool.connect();
            let waiter = null;
            let result = null;
            let writtenByHolder = null;

            try {

                await holder.query("BEGIN");

                const holderPid = (await holder.query(
                    "SELECT pg_backend_pid() AS pid")).rows[0].pid;

                await holder.query(
                    `SELECT id FROM deposit_incidents
                     WHERE id = $1 FOR UPDATE`, [og.id]);

                // The store's observation BEGINS now, and waits.
                const tracked = pidTrackingDb();
                const pending = record(g, { db: tracked.db });

                waiter = await waitForBackendBlockedBy(
                    holderPid, tracked.pids);

                // A LATER writer commits while it waits.
                await pause(40);

                writtenByHolder = (await holder.query(
                    `UPDATE deposit_incidents
                     SET last_observed_at = clock_timestamp(),
                         observation_count = observation_count + 1
                     WHERE id = $1 RETURNING last_observed_at::text AS t`,
                    [og.id])).rows[0].t;

                await holder.query("COMMIT");

                result = await pending;

            } finally {
                try { await holder.query("ROLLBACK"); } catch { /* none */ }
                holder.release();
            }

            const finalStamp = await stamp(og.id);

            check("B16c-ii the store's observation was observed WAITING " +
                "on the other transaction (a genuine overlap)",
                waiter !== null);

            check("B16c-iii a concurrent observation cannot move it " +
                "backwards: the waiter began first, the other writer " +
                "committed later, and the stored value is not earlier " +
                "than the later writer's",
                result && result.success && result.outcome === "OBSERVED" &&
                await notBefore(finalStamp.t, writtenByHolder),
                JSON.stringify([writtenByHolder, finalStamp]));

            check("B16c-iv and both observations were counted: opened " +
                "(1) + the other writer (1) + the store's (1)",
                finalStamp.observation_count === 3,
                JSON.stringify(finalStamp));
        }

        // ---- B16d: many at once ----
        {
            const f = await credited({ detail: "mono-d" });
            const o = (await record(f)).incident;
            const opened = await stamp(o.id);

            const results = await Promise.all(
                Array.from({ length: 8 }, () => record(f)));
            const done = await stamp(o.id);

            check("B16d eight simultaneous observations: none fails, all " +
                "are OBSERVED, all are counted, and the timestamp is " +
                "neither before the opening one nor in the future",
                results.every((x) => x.success &&
                    x.outcome === "OBSERVED") &&
                done.observation_count === 9 &&
                await notBefore(done.t, opened.t) &&
                await sql(`SELECT $1::timestamptz <= clock_timestamp()
                           AS r`, [done.t]) === true,
                JSON.stringify([opened, done]));
        }

        // ---- B16e: nothing else changed ----
        {
            const f = await credited({ detail: "mono-e" });
            const first = await record(f);
            const second = await record(f);
            const audit = await auditRows(first.incident.id);

            const resolved = await store.resolveIncident({
                incidentId: first.incident.id, expectedStatus: "OPEN",
                actorId: operator, reason: "FALSE_POSITIVE",
                evidenceReference: "CASE:M-1", db: appPool });
            const third = await record(f);

            check("B16e OPENED, OBSERVED and RECURRED are unchanged, an " +
                "observation writes no audit row (still one OPEN), and a " +
                "recurrence is a new occurrence",
                first.outcome === "OPENED" && second.outcome === "OBSERVED" &&
                second.incident.observation_count === 2 &&
                audit.length === 1 && audit[0].action === "OPEN" &&
                resolved.success && third.outcome === "RECURRED" &&
                third.incident.occurrence_number === 2 &&
                third.incident.observation_count === 1,
                JSON.stringify([first.outcome, second.outcome,
                    third.outcome, audit.length]));
        }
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

            // Only now may DB_NAME name a usable database.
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

        // First application module loaded, after the redirect.
        appPool = (await import("../config/database.js")).default;

        // ============================================================
        section("0. the application pool is on the scratch database");
        // ============================================================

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
        detector = await import("../reconciliation/DepositReconciliation.js");

        const applied = (await appPool.query(
            `SELECT name FROM schema_migrations
             WHERE name IN ('034_deposit_incidents.sql',
                            '035_deposit_incident_user_fk_relax.sql')
             ORDER BY name`)).rows.map((r) => r.name);

        check("0b migrations 034 and 035 are both applied",
            applied.length === 2, applied.join(","));

        await runStoreTests();

    } else {

        for (const area of [
            "B1 open a new incident",
            "B2 a repeat is counted",
            "B3 acknowledge",
            "B4 resolve and recur",
            "B5 refusals",
            "B6 atomicity",
            "B7 the retry policy",
            "B8 real overlapping races",
            "B9 batches",
            "B10 user evidence has no foreign key",
            "B11 detector findings flow into the store",
            "B12 reads and the projection",
            "B13 what the store never touched"
        ]) {
            skip(area,
                "no disposable database - the store cannot be exercised, " +
                "so this did NOT run");
        }

    }

} finally {

    // The pool is ended BEFORE the drop: a database with a session on it
    // cannot be dropped cleanly.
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
