// ============================================================
// DEPOSIT INCIDENT SCHEMA - CP631, PHASE A
// ============================================================
//
// Proves migration 034's two tables and their constraints and
// triggers, directly, against a real PostgreSQL schema:
//
//   deposit_incidents        one row per occurrence of one incident
//   deposit_incident_audit   append-only lifecycle record
//
// ---- WHAT THIS SUITE IS NOT ----
// It tests the SCHEMA and nothing built on top of it. There is no
// incident store here (Phase B), no detector adapter (Phase C), no
// health model, route or scheduler. Every row below is written with a
// plain INSERT or UPDATE, so each assertion names a constraint or a
// trigger of the migration itself, never behaviour of code that does
// not exist yet. It says nothing about payment finality, credit, or
// whether any deposit rail is enabled.
//
// ---- THE DATABASE ----
// Only the disposable scratch database. The harness decides first:
// the process is redirected to a scratch database on the verified
// disposable server BEFORE the application pool is imported, and
// scratchConnectionProof must confirm the pool is on it before any
// claim runs. Without the disposable-database opt-in no database is
// touched at all: every database claim is SKIPPED, never reported as
// passing, and the suite exits 2.
//
// ---- WHICH CONSTRAINT FIRES ----
// PostgreSQL runs BEFORE triggers first, then NOT NULL and CHECK
// constraints in ALPHABETICAL order of their names, then unique
// indexes, then foreign keys. A row that breaks two CHECKs reports the
// alphabetically first. Every rejection below is therefore built to
// break exactly one rule, and where a rule cannot be isolated the
// assertion names the set of constraints that may legitimately report
// it. Nothing is loosened to make a case pass.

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

console.log("\nDEPOSIT INCIDENT SCHEMA (CP631 PHASE A)\n");

let scratch = null;
let appPool = null;
let scratchCleanup = { dropped: false };
let poolEndedBeforeDrop = null;

// CP534X.33: the stand-in's module, on the no-opt-in path only.
let injection = null;

// ------------------------------------------------------------
// helpers (all take appPool lazily; none run without a database)
// ------------------------------------------------------------

/** Runs one statement and returns {ok, result} or {ok:false, error}. */
async function attempt(text, params = []) {

    try {
        return { ok: true, result: await appPool.query(text, params) };
    } catch (error) {
        return { ok: false, error };
    }

}

const describeAttempt = (r) => r.ok
    ? "(succeeded)"
    : `${r.error.code}/${r.error.constraint ?? "-"}/` +
        String(r.error.message).slice(0, 90);

/** Rejected with SQLSTATE `code`, by one of `constraints` if given. */
const rejected = (r, code, constraints) =>
    !r.ok && r.error.code === code &&
    (constraints === undefined ||
        [].concat(constraints).includes(r.error.constraint));

/** Rejected by one of the migration's triggers (restrict_violation). */
const refusedByTrigger = (r, text) =>
    !r.ok && r.error.code === "23001" &&
    String(r.error.message).includes(text);

const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";
const FK_VIOLATION = "23503";

let seq = 0;

const tag = () => {
    seq += 1;
    return `${seq}_${crypto.randomBytes(4).toString("hex")}`;
};

async function one(text, params = []) {
    const r = await appPool.query(text, params);
    return r.rows[0];
}

async function makeUser() {

    const t = `cp631_${tag()}`;

    return (await one(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
        [t.slice(0, 30), `${t}@test.invalid`])).id;

}

async function makeEvent() {

    return (await one(
        `INSERT INTO payment_events (provider, external_id, amount)
         VALUES ('CP631RAIL', $1, 5000000) RETURNING id`,
        [`tx_cp631_${tag()}`])).id;

}

async function makeLedger(userId) {

    return (await one(
        `INSERT INTO wallet_transactions
             (user_id, type, amount, balance_before, balance_after,
              description)
         VALUES ($1, 'DEPOSIT', 5000000, 0, 5000000, 'cp631 fixture')
         RETURNING id`,
        [userId])).id;

}

async function makeIntent(userId) {

    return (await one(
        `INSERT INTO deposit_intents
             (user_id, reference_hash, amount, expires_at)
         VALUES ($1, $2, 5000000, NOW() + INTERVAL '30 minutes')
         RETURNING id`,
        [userId, crypto.randomBytes(32).toString("hex")])).id;

}

/**
 * The external identity hash, computed here with Node's crypto.
 *
 * 4-byte big-endian length of the provider's UTF-8 bytes, the
 * provider's UTF-8 bytes, the external id's UTF-8 bytes. The database
 * RECOMPUTES it, so every successful insert below is also proof that
 * the two implementations agree.
 */
function externalHash(provider, externalId) {

    const p = Buffer.from(provider, "utf8");
    const length = Buffer.alloc(4);

    length.writeUInt32BE(p.length, 0);

    return crypto.createHash("sha256")
        .update(Buffer.concat([length, p, Buffer.from(externalId, "utf8")]))
        .digest("hex");

}

const keyFor = (kind, ref, type) => `incident::${kind}::${ref}::${type}`;

const SOURCE = "CP631_SCHEMA_TEST";

function eventRow(eventId, type = "DEPOSIT_CREDITED_WITHOUT_LEDGER",
    over = {}) {

    return {
        incident_key: keyFor("PAYMENT_EVENT", eventId, type),
        occurrence_number: 1,
        incident_type: type,
        incident_class: "MONEY",
        severity: "CRITICAL",
        subject_kind: "PAYMENT_EVENT",
        subject_payment_event_id: eventId,
        source: SOURCE,
        ...over
    };

}

function ledgerRow(ledgerId, over = {}) {

    const type = "DEPOSIT_LEDGER_WITHOUT_EVENT";

    return {
        incident_key: keyFor("LEDGER_ENTRY", ledgerId, type),
        occurrence_number: 1,
        incident_type: type,
        incident_class: "MONEY",
        severity: "CRITICAL",
        subject_kind: "LEDGER_ENTRY",
        subject_ledger_entry_id: ledgerId,
        source: SOURCE,
        ...over
    };

}

function intentRow(intentId, over = {}) {

    const type = "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT";

    return {
        incident_key: keyFor("DEPOSIT_INTENT", intentId, type),
        occurrence_number: 1,
        incident_type: type,
        incident_class: "INTEGRITY",
        severity: "WARNING",
        subject_kind: "DEPOSIT_INTENT",
        subject_deposit_intent_id: intentId,
        source: SOURCE,
        ...over
    };

}

function externalRow(provider, externalId, over = {}) {

    const type = "DEPOSIT_DOUBLE_CREDIT";
    const hash = externalHash(provider, externalId);

    return {
        incident_key: keyFor("EXTERNAL_PAYMENT_IDENTITY",
            `EXT_PAYMENT::v1:${hash}`, type),
        occurrence_number: 1,
        incident_type: type,
        incident_class: "MONEY",
        severity: "CRITICAL",
        subject_kind: "EXTERNAL_PAYMENT_IDENTITY",
        subject_external_provider: provider,
        subject_external_id: externalId,
        subject_external_hash: hash,
        detected_row_count: 2,
        source: SOURCE,
        ...over
    };

}

async function insertIncident(row) {

    const cols = Object.keys(row);

    return attempt(
        `INSERT INTO deposit_incidents (${cols.join(", ")})
         VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})
         RETURNING *`,
        cols.map((c) => row[c]));

}

/** The same insert, on a given connection (inside its transaction). */
async function insertIncidentOn(client, row) {

    const cols = Object.keys(row);

    try {
        return {
            ok: true,
            result: await client.query(
                `INSERT INTO deposit_incidents (${cols.join(", ")})
                 VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})
                 RETURNING *`,
                cols.map((c) => row[c]))
        };
    } catch (error) {
        return { ok: false, error };
    }

}

/**
 * Two INDEPENDENT transactions whose inserts genuinely overlap.
 *
 * A inserts and stays uncommitted. B then issues its competing insert,
 * which cannot finish while A's row is uncommitted: it waits on A's
 * transaction. The helper OBSERVES that wait (pg_stat_activity shows B
 * waiting on a Lock) before it lets A commit, so a result of
 * bWasBlocked === true is evidence of real overlap, not an assumption.
 *
 * Synchronisation is bounded: it polls every 20 ms for at most
 * `waitMs`, and A is committed either way, so nothing can hang on a
 * missed observation (bWasBlocked is then false and the caller's check
 * fails). Both connections are always rolled back if still open and
 * released. All of this touches only the scratch database's pool.
 */
async function overlappedInserts(rowA, rowB, { waitMs = 5000 } = {}) {

    const a = await appPool.connect();
    const b = await appPool.connect();
    const out = { a: null, b: null, bWasBlocked: false };

    try {

        await a.query("BEGIN");
        await b.query("BEGIN");

        const pidB = (await b.query(
            "SELECT pg_backend_pid() AS pid")).rows[0].pid;

        out.a = await insertIncidentOn(a, rowA);

        if (!out.a.ok) {
            return out;
        }

        // Not awaited: it is expected to wait on A.
        const pendingB = insertIncidentOn(b, rowB);

        const deadline = Date.now() + waitMs;

        while (Date.now() < deadline) {

            const waiting = await appPool.query(
                `SELECT wait_event_type FROM pg_stat_activity
                 WHERE pid = $1`, [pidB]);

            if (waiting.rows[0]?.wait_event_type === "Lock") {
                out.bWasBlocked = true;
                break;
            }

            await new Promise((resolveWait) => setTimeout(resolveWait, 20));

        }

        await a.query("COMMIT");

        out.b = await pendingB;

        // If B somehow succeeded, commit it so the database state the
        // caller then inspects is the real one.
        if (out.b.ok) {
            await b.query("COMMIT");
        }

        return out;

    } finally {

        for (const client of [a, b]) {
            try { await client.query("ROLLBACK"); } catch { /* none open */ }
            client.release();
        }

    }

}

/** A fresh OPEN incident on a fresh event; throws if it cannot be made. */
async function openIncident(over = {}) {

    const eventId = await makeEvent();
    const r = await insertIncident(eventRow(eventId, undefined, over));

    if (!r.ok) {
        throw new Error(`fixture incident refused: ${describeAttempt(r)}`);
    }

    return r.result.rows[0];

}

const acknowledge = (id, operator) => attempt(
    `UPDATE deposit_incidents
     SET status = 'ACKNOWLEDGED', acknowledged_at = NOW(),
         acknowledged_by = $2, updated_at = NOW()
     WHERE id = $1 RETURNING *`, [id, operator]);

const resolve = (id, operator, reference = "CASE:CP631-1") => attempt(
    `UPDATE deposit_incidents
     SET status = 'RESOLVED', resolved_at = NOW(), resolved_by = $2,
         resolution_reason = 'FALSE_POSITIVE', evidence_reference = $3,
         updated_at = NOW()
     WHERE id = $1 RETURNING *`, [id, operator, reference]);

/** A successor row for a RESOLVED predecessor. */
const successorRow = (previous, over = {}) => ({
    incident_key: previous.incident_key,
    occurrence_number: previous.occurrence_number + 1,
    previous_incident_id: previous.id,
    previous_occurrence_number: previous.occurrence_number,
    incident_type: previous.incident_type,
    incident_class: previous.incident_class,
    severity: previous.severity,
    subject_kind: previous.subject_kind,
    subject_payment_event_id: previous.subject_payment_event_id,
    source: SOURCE,
    ...over
});

async function insertAudit(row) {

    const cols = Object.keys(row);

    return attempt(
        `INSERT INTO deposit_incident_audit (${cols.join(", ")})
         VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})
         RETURNING *`,
        cols.map((c) => row[c]));

}

const auditRow = (incidentId, action, over = {}) => ({
    audit_key: `audit::${incidentId}::${action}`,
    incident_id: incidentId,
    action,
    ...over
});

const openAudit = (incidentId, over = {}) => auditRow(incidentId, "OPEN", {
    previous_status: null, new_status: "OPEN", actor_type: "SYSTEM",
    ...over
});

// ------------------------------------------------------------
// the suite
// ------------------------------------------------------------

async function runSchemaTests() {

    // ============================================================
    section("S1. both tables exist");
    // ============================================================

    {
        const tables = (await appPool.query(
            `SELECT table_name FROM information_schema.tables
             WHERE table_schema = 'public'
             AND table_name IN ('deposit_incidents',
                                'deposit_incident_audit')
             `)).rows.map((r) => r.table_name)
            // Sorted here, by code point: no database collation decides.
            .sort();

        check("S1a deposit_incidents and deposit_incident_audit exist",
            JSON.stringify(tables) === JSON.stringify([
                "deposit_incident_audit", "deposit_incidents"]),
            JSON.stringify(tables));

        const applied = (await appPool.query(
            `SELECT name FROM schema_migrations
             WHERE name IN ('034_deposit_incidents.sql',
                            '035_deposit_incident_user_fk_relax.sql')
             ORDER BY name`)).rows.map((r) => r.name);

        check("S1b migrations 034 and 035 are both recorded as applied",
            JSON.stringify(applied) === JSON.stringify([
                "034_deposit_incidents.sql",
                "035_deposit_incident_user_fk_relax.sql"]),
            applied.join(","));
    }

    // ============================================================
    section("S2. required columns and types");
    // ============================================================

    {
        const INCIDENT_COLUMNS = {
            id: "uuid",
            incident_key: "text",
            occurrence_number: "integer",
            previous_incident_id: "uuid",
            previous_occurrence_number: "integer",
            incident_type: "character varying",
            incident_class: "character varying",
            severity: "character varying",
            status: "character varying",
            subject_kind: "character varying",
            subject_payment_event_id: "uuid",
            subject_ledger_entry_id: "uuid",
            subject_deposit_intent_id: "uuid",
            subject_external_provider: "character varying",
            subject_external_id: "character varying",
            subject_external_hash: "character",
            affected_user_id: "uuid",
            event_user_id: "uuid",
            intent_user_id: "uuid",
            detected_event_amount: "character varying",
            detected_ledger_amount: "character varying",
            detected_row_count: "integer",
            detected_detail: "character varying",
            source: "character varying",
            correlation_id: "character varying",
            observation_count: "integer",
            last_observed_at: "timestamp with time zone",
            last_observed_detail: "character varying",
            acknowledged_at: "timestamp with time zone",
            acknowledged_by: "uuid",
            acknowledgement_note: "character varying",
            resolved_at: "timestamp with time zone",
            resolved_by: "uuid",
            resolution_note: "character varying",
            resolution_reason: "character varying",
            evidence_reference: "character varying",
            opened_at: "timestamp with time zone",
            created_at: "timestamp with time zone",
            updated_at: "timestamp with time zone"
        };

        const AUDIT_COLUMNS = {
            id: "uuid",
            audit_key: "text",
            incident_id: "uuid",
            action: "character varying",
            previous_status: "character varying",
            new_status: "character varying",
            actor_type: "character varying",
            actor_id: "uuid",
            reason: "character varying",
            evidence_reference: "character varying",
            note: "character varying",
            correlation_id: "character varying",
            occurred_at: "timestamp with time zone"
        };

        const read = async (table) => {
            const rows = (await appPool.query(
                `SELECT column_name, data_type, character_maximum_length
                 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = $1
                 ORDER BY column_name`, [table])).rows;

            return Object.fromEntries(rows.map((r) => [r.column_name, r]));
        };

        const sameColumns = (actual, expected) =>
            JSON.stringify(Object.keys(actual).sort()) ===
                JSON.stringify(Object.keys(expected).sort()) &&
            Object.entries(expected).every(
                ([name, type]) => actual[name].data_type === type);

        const inc = await read("deposit_incidents");
        const aud = await read("deposit_incident_audit");

        check("S2a deposit_incidents has exactly the expected " +
            `${Object.keys(INCIDENT_COLUMNS).length} columns and types`,
            sameColumns(inc, INCIDENT_COLUMNS),
            Object.keys(inc).join(","));

        check("S2b deposit_incident_audit has exactly the expected " +
            `${Object.keys(AUDIT_COLUMNS).length} columns and types`,
            sameColumns(aud, AUDIT_COLUMNS),
            Object.keys(aud).join(","));

        check("S2c bounded text columns carry their bounds",
            inc.incident_type.character_maximum_length === 40 &&
            inc.subject_external_provider.character_maximum_length === 30 &&
            inc.subject_external_id.character_maximum_length === 255 &&
            inc.subject_external_hash.character_maximum_length === 64 &&
            inc.evidence_reference.character_maximum_length === 80 &&
            inc.detected_detail.character_maximum_length === 200 &&
            aud.evidence_reference.character_maximum_length === 80 &&
            aud.note.character_maximum_length === 500,
            "a bound moved");

        check("S2d amount evidence is an exact decimal STRING, never a " +
            "float or a numeric",
            inc.detected_event_amount.data_type === "character varying" &&
            inc.detected_ledger_amount.data_type === "character varying" &&
            !Object.values(inc).some((c) =>
                /double|real|numeric|money|float/i.test(c.data_type)));

        const indexes = (await appPool.query(
            `SELECT indexname, indexdef FROM pg_indexes
             WHERE schemaname = 'public'
             AND tablename IN ('deposit_incidents',
                               'deposit_incident_audit')
             ORDER BY indexname`)).rows;

        const def = (name) =>
            (indexes.find((i) => i.indexname === name) ?? {}).indexdef ?? "";

        check("S2e the live index is unique and partial on status <> " +
            "'RESOLVED'",
            /UNIQUE/.test(def("idx_deposit_incidents_live")) &&
            /incident_key/.test(def("idx_deposit_incidents_live")) &&
            /status/.test(def("idx_deposit_incidents_live")) &&
            /RESOLVED/.test(def("idx_deposit_incidents_live")),
            def("idx_deposit_incidents_live"));

        check("S2f the successor index is unique and partial",
            /UNIQUE/.test(def("idx_deposit_incidents_successor")) &&
            /previous_incident_id IS NOT NULL/
                .test(def("idx_deposit_incidents_successor")),
            def("idx_deposit_incidents_successor"));

        check("S2g the occurrence and chain indexes are unique and NOT " +
            "partial",
            /UNIQUE/.test(def("idx_deposit_incidents_occurrence")) &&
            !/WHERE/.test(def("idx_deposit_incidents_occurrence")) &&
            /UNIQUE/.test(def("idx_deposit_incidents_chain")) &&
            !/WHERE/.test(def("idx_deposit_incidents_chain")));

        check("S2h the audit key is unique",
            /UNIQUE/.test(def("idx_deposit_incident_audit_key")));
    }

    // ============================================================
    section("S3. subject-shape and key constraints reject invalid rows");
    // ============================================================

    {
        const event = await makeEvent();
        const other = await makeEvent();
        const ledger = await makeLedger(await makeUser());

        // -- two subject columns at once (key is consistent with the
        //    event, so only the shape rule can report it) --
        let r = await insertIncident(eventRow(event, undefined, {
            subject_ledger_entry_id: ledger }));
        check("S3a a PAYMENT_EVENT incident that also names a ledger " +
            "row is refused by the shape rule",
            rejected(r, CHECK_VIOLATION, "deposit_incidents_subject_shape"),
            describeAttempt(r));

        // -- no subject id at all: the shape rule and the key rule both
        //    fail, and PostgreSQL reports the alphabetically first --
        r = await insertIncident(eventRow(event, undefined, {
            subject_payment_event_id: null }));
        check("S3b a PAYMENT_EVENT incident with no event id is refused " +
            "(shape or key rule)",
            rejected(r, CHECK_VIOLATION, [
                "deposit_incidents_subject_shape",
                "deposit_incidents_key_matches_subject"]),
            describeAttempt(r));

        // -- external identity missing its hash --
        r = await insertIncident(externalRow("CP631RAIL", `x_${tag()}`, {
            subject_external_hash: null }));
        check("S3c an EXTERNAL_PAYMENT_IDENTITY incident with no hash " +
            "is refused",
            rejected(r, CHECK_VIOLATION, [
                "deposit_incidents_subject_shape",
                "deposit_incidents_key_matches_subject"]),
            describeAttempt(r));

        // -- the type names a subject its detector does not read --
        r = await insertIncident(eventRow(event,
            "DEPOSIT_LEDGER_WITHOUT_EVENT"));
        check("S3d a ledger-type incident on an event subject is " +
            "refused by the type-to-subject pairing",
            rejected(r, CHECK_VIOLATION,
                "deposit_incidents_type_subject_pairing"),
            describeAttempt(r));

        // -- the class is not a free choice --
        r = await insertIncident(eventRow(event, undefined, {
            incident_class: "INTEGRITY" }));
        check("S3e a class that does not match the type is refused",
            rejected(r, CHECK_VIOLATION,
                "deposit_incidents_class_matches_type"),
            describeAttempt(r));

        // -- the key must describe its own subject --
        r = await insertIncident(eventRow(event, undefined, {
            incident_key: keyFor("PAYMENT_EVENT", other,
                "DEPOSIT_CREDITED_WITHOUT_LEDGER") }));
        check("S3f a key that names a different subject is refused",
            rejected(r, CHECK_VIOLATION,
                "deposit_incidents_key_matches_subject"),
            describeAttempt(r));

        // -- the hash must be the length-prefixed SHA-256 of the raw
        //    pair. A NUL-delimited encoding is NOT accepted. --
        {
            const provider = "CP631RAIL";
            const externalId = `nul_${tag()}`;
            const nulHash = crypto.createHash("sha256")
                .update(Buffer.from(`${provider}\u0000${externalId}`, "utf8"))
                .digest("hex");

            r = await insertIncident(externalRow(provider, externalId, {
                subject_external_hash: nulHash,
                incident_key: keyFor("EXTERNAL_PAYMENT_IDENTITY",
                    `EXT_PAYMENT::v1:${nulHash}`, "DEPOSIT_DOUBLE_CREDIT")
            }));

            check("S3g a NUL-delimited hash of the pair is refused - " +
                "the encoding is length-prefixed",
                rejected(r, CHECK_VIOLATION,
                    "deposit_incidents_external_hash_matches"),
                describeAttempt(r));
        }

        // -- vocabulary: the 033 code is not admitted here --
        r = await insertIncident(eventRow(event, "DEPOSIT_RETRY_EXHAUSTED"));
        check("S3h DEPOSIT_RETRY_EXHAUSTED is not an incident type here " +
            "- it stays in the 033 disposition queue",
            rejected(r, CHECK_VIOLATION, "deposit_incidents_type_check"),
            describeAttempt(r));

        r = await insertIncident(eventRow(event, undefined, {
            severity: "SEVERE" }));
        check("S3i an unknown severity is refused",
            rejected(r, CHECK_VIOLATION, "deposit_incidents_severity_check"),
            describeAttempt(r));

        // -- a new incident always starts OPEN --
        r = await insertIncident(eventRow(event, undefined, {
            status: "RESOLVED" }));
        check("S3j an incident cannot be created already RESOLVED",
            refusedByTrigger(r, "must start OPEN"),
            describeAttempt(r));

        // -- a subject that does not exist --
        r = await insertIncident(eventRow(crypto.randomUUID()));
        check("S3k an incident on a payment event that does not exist " +
            "is refused by its foreign key",
            rejected(r, FK_VIOLATION, "deposit_incidents_event_fk"),
            describeAttempt(r));

        // -- detection snapshot: exact digits only --
        for (const bad of ["1.5", "abc", "-5", "", "12345678901234567890"]) {
            r = await insertIncident(eventRow(await makeEvent(), undefined, {
                detected_event_amount: bad }));
            check(`S3l amount evidence "${bad}" is refused - digits only, ` +
                "at most nineteen",
                rejected(r, CHECK_VIOLATION,
                    "deposit_incidents_event_amount_digits"),
                describeAttempt(r));
        }

        // -- a double credit counts more than one row; nothing else counts --
        r = await insertIncident(externalRow("CP631RAIL", `rc_${tag()}`, {
            detected_row_count: 1 }));
        check("S3m a double credit of fewer than two rows is refused",
            rejected(r, CHECK_VIOLATION, "deposit_incidents_row_count_shape"),
            describeAttempt(r));

        r = await insertIncident(externalRow("CP631RAIL", `rn_${tag()}`, {
            detected_row_count: null }));
        check("S3n a double credit with no row count is refused",
            rejected(r, CHECK_VIOLATION, "deposit_incidents_row_count_shape"),
            describeAttempt(r));

        r = await insertIncident(eventRow(await makeEvent(), undefined, {
            detected_row_count: 3 }));
        check("S3o a row count on any other type is refused",
            rejected(r, CHECK_VIOLATION, "deposit_incidents_row_count_shape"),
            describeAttempt(r));
    }

    // ============================================================
    section("S4. valid typed subjects can be inserted");
    // ============================================================

    {
        const user = await makeUser();

        const event = await insertIncident(eventRow(await makeEvent(),
            undefined, { affected_user_id: user,
                detected_event_amount: "5000000" }));
        check("S4a a PAYMENT_EVENT incident inserts, OPEN, with its " +
            "defaults",
            event.ok && event.result.rows[0].status === "OPEN" &&
            event.result.rows[0].occurrence_number === 1 &&
            event.result.rows[0].observation_count === 1 &&
            event.result.rows[0].affected_user_id === user &&
            event.result.rows[0].detected_event_amount === "5000000",
            describeAttempt(event));

        const ledger = await insertIncident(ledgerRow(await makeLedger(user), {
            affected_user_id: user, detected_ledger_amount: "5000000" }));
        check("S4b a LEDGER_ENTRY incident inserts",
            ledger.ok, describeAttempt(ledger));

        const intent = await insertIncident(intentRow(await makeIntent(user), {
            affected_user_id: user }));
        check("S4c a DEPOSIT_INTENT incident inserts (class INTEGRITY, " +
            "severity WARNING)",
            intent.ok && intent.result.rows[0].incident_class === "INTEGRITY",
            describeAttempt(intent));

        const ext = await insertIncident(externalRow("CP631RAIL",
            `ok_${tag()}`, { affected_user_id: user }));
        check("S4d an EXTERNAL_PAYMENT_IDENTITY incident inserts, and " +
            "the database accepts the Node-computed length-prefixed hash",
            ext.ok, describeAttempt(ext));

        const mismatch = await insertIncident(eventRow(await makeEvent(),
            "DEPOSIT_USER_MISMATCH", {
                event_user_id: await makeUser(),
                intent_user_id: await makeUser() }));
        check("S4e a DEPOSIT_USER_MISMATCH incident inserts with its " +
            "two users",
            mismatch.ok, describeAttempt(mismatch));

        // A pair that holds non-ASCII text: the length prefix counts UTF-8
        // BYTES, not characters. 'e with acute' is one character in
        // every server encoding that can hold it, and two UTF-8 bytes.
        const accented = await insertIncident(externalRow("CAFÉ_RAIL",
            `tx-é-${tag()}`));
        if (!accented.ok && accented.error.code === "22P05") {
            skip("S4f the hash counts UTF-8 bytes for a non-ASCII pair",
                "this server's encoding cannot hold the character");
        } else {
            check("S4f the hash counts UTF-8 bytes, not characters, for a " +
                "non-ASCII pair",
                accented.ok, describeAttempt(accented));
        }
    }

    // ============================================================
    section("S5. one live incident per key");
    // ============================================================

    {
        const first = await openIncident();

        const second = await insertIncident({
            ...eventRow(first.subject_payment_event_id) });

        check("S5a a second live incident with the same key is refused " +
            "by the live index",
            rejected(second, UNIQUE_VIOLATION, "idx_deposit_incidents_live"),
            describeAttempt(second));

        const acked = await acknowledge(first.id, await makeUser());
        const third = await insertIncident({
            ...eventRow(first.subject_payment_event_id) });

        check("S5b an ACKNOWLEDGED incident still occupies the live slot",
            acked.ok &&
            rejected(third, UNIQUE_VIOLATION, "idx_deposit_incidents_live"),
            describeAttempt(third));

        // ---- two simultaneous opens of one key ----
        //
        // The schema alone must decide the race: exactly one commits.
        // Two independent transactions, synchronised so that B's insert
        // is issued while A's identical row is uncommitted.
        const eventId = await makeEvent();
        const race = await overlappedInserts(
            eventRow(eventId), eventRow(eventId));

        check("S5c-i the two transactions genuinely overlapped: B was " +
            "observed waiting on A's uncommitted row before A committed",
            race.bWasBlocked === true, String(race.bWasBlocked));

        check("S5c two overlapping opens of one key: A commits, B is " +
            "a unique violation on the live or occurrence index",
            race.a.ok && race.b !== null && !race.b.ok &&
            rejected(race.b, UNIQUE_VIOLATION, [
                "idx_deposit_incidents_live",
                "idx_deposit_incidents_occurrence"]),
            `${describeAttempt(race.a)} | ` +
            `${race.b ? describeAttempt(race.b) : "(no B result)"}`);

        const live = (await one(
            `SELECT COUNT(*)::int AS n FROM deposit_incidents
             WHERE incident_key = $1 AND status <> 'RESOLVED'`,
            [keyFor("PAYMENT_EVENT", eventId,
                "DEPOSIT_CREDITED_WITHOUT_LEDGER")])).n;

        check("S5d and exactly one live row exists for that key",
            live === 1, String(live));
    }

    // ============================================================
    section("S6-S10. the recurrence chain");
    // ============================================================

    {
        const operator = await makeUser();

        // ---- S6: a resolved incident is followed by occurrence 2 ----
        const a = await openIncident();
        const aResolved = await resolve(a.id, operator);

        check("S6a an OPEN incident resolves with a reason and a " +
            "well-formed evidence reference",
            aResolved.ok && aResolved.result.rows[0].status === "RESOLVED",
            describeAttempt(aResolved));

        const a1 = aResolved.result.rows[0];
        const a2 = await insertIncident(successorRow(a1));

        check("S6b a valid next occurrence follows the resolved one " +
            "(same key, occurrence 2, linked to its predecessor)",
            a2.ok && a2.result.rows[0].occurrence_number === 2 &&
            a2.result.rows[0].incident_key === a1.incident_key &&
            a2.result.rows[0].previous_incident_id === a1.id &&
            a2.result.rows[0].status === "OPEN",
            describeAttempt(a2));

        const resolvedFirst = (await one(
            `SELECT status FROM deposit_incidents WHERE id = $1`,
            [a1.id])).status;

        check("S6c the predecessor is untouched by its successor",
            resolvedFirst === "RESOLVED");

        // ---- S7: occurrence numbers are sequential ----
        const b = await openIncident();
        const b1 = (await resolve(b.id, operator)).result.rows[0];

        let r = await insertIncident(successorRow(b1, {
            occurrence_number: 3, previous_occurrence_number: 1 }));
        check("S7a occurrence 3 straight after occurrence 1 is refused " +
            "(occurrence = predecessor + 1)",
            rejected(r, CHECK_VIOLATION, "deposit_incidents_chain_shape"),
            describeAttempt(r));

        r = await insertIncident(successorRow(b1, {
            occurrence_number: 3, previous_occurrence_number: 2 }));
        check("S7b a successor that names an occurrence number its " +
            "predecessor does not have is refused by the foreign key",
            rejected(r, FK_VIOLATION, "deposit_incidents_previous_fk"),
            describeAttempt(r));

        r = await insertIncident(eventRow(await makeEvent(), undefined, {
            occurrence_number: 2 }));
        check("S7c occurrence 2 with no predecessor is refused",
            rejected(r, CHECK_VIOLATION, "deposit_incidents_chain_shape"),
            describeAttempt(r));

        // ---- S8: no branching ----
        //
        // Two successors of one predecessor. Every unique index that
        // would stop the second one is a legitimate reporter - which
        // fires first depends on index order, and does not matter:
        // what matters is that the second cannot exist.
        const c = await openIncident();
        const c1 = (await resolve(c.id, operator)).result.rows[0];

        const BRANCH_GUARDS = [
            "idx_deposit_incidents_live",
            "idx_deposit_incidents_occurrence",
            "idx_deposit_incidents_successor"
        ];

        // Two independent transactions, synchronised so B's competing
        // successor is issued while A's is uncommitted.
        const branch = await overlappedInserts(
            successorRow(c1), successorRow(c1));

        check("S8a-i the two transactions genuinely overlapped: B was " +
            "observed waiting on A's uncommitted successor",
            branch.bWasBlocked === true, String(branch.bWasBlocked));

        check("S8a two overlapping successors of one predecessor: A " +
            "commits, B is a unique violation",
            branch.a.ok && branch.b !== null && !branch.b.ok &&
            rejected(branch.b, UNIQUE_VIOLATION, BRANCH_GUARDS),
            `${describeAttempt(branch.a)} | ` +
            `${branch.b ? describeAttempt(branch.b) : "(no B result)"}`);

        if (!branch.a.ok) {
            throw new Error("S8 fixture: the first successor was refused: " +
                describeAttempt(branch.a));
        }

        const winner = branch.a.result.rows[0];

        await resolve(winner.id, operator);

        const late = await insertIncident(successorRow(c1));

        check("S8b even after the first successor is RESOLVED, a " +
            "second successor of the same predecessor is refused",
            rejected(late, UNIQUE_VIOLATION, BRANCH_GUARDS),
            describeAttempt(late));

        const children = (await one(
            `SELECT COUNT(*)::int AS n FROM deposit_incidents
             WHERE previous_incident_id = $1`, [c1.id])).n;

        check("S8c and the predecessor has exactly one successor",
            children === 1, String(children));

        // ---- S9: the predecessor must be RESOLVED ----
        const d = await openIncident();

        r = await insertIncident(successorRow(d));
        check("S9a an OPEN incident cannot be followed by a recurrence",
            refusedByTrigger(r, "must follow a RESOLVED incident"),
            describeAttempt(r));

        const e = await openIncident();
        await acknowledge(e.id, operator);
        const eAck = (await one(
            `SELECT * FROM deposit_incidents WHERE id = $1`, [e.id]));

        r = await insertIncident(successorRow(eAck));
        check("S9b an ACKNOWLEDGED incident cannot be followed by a " +
            "recurrence either",
            refusedByTrigger(r, "must follow a RESOLVED incident"),
            describeAttempt(r));

        // ---- S10: the successor carries the SAME key ----
        const f = await openIncident();
        const f1 = (await resolve(f.id, operator)).result.rows[0];
        const freshEvent = await makeEvent();

        r = await insertIncident(eventRow(freshEvent, undefined, {
            occurrence_number: 2,
            previous_incident_id: f1.id,
            previous_occurrence_number: 1 }));
        check("S10a a successor with a different key than its " +
            "predecessor is refused by the foreign key",
            rejected(r, FK_VIOLATION, "deposit_incidents_previous_fk"),
            describeAttempt(r));
    }

    // ============================================================
    section("S11-S13. the audit table is append-only");
    // ============================================================

    {
        const operator = await makeUser();
        const incident = await openIncident();

        const opened = await insertAudit(openAudit(incident.id,
            { correlation_id: `corr_${tag()}` }));

        check("S11a an OPEN audit record inserts (system actor, no " +
            "previous status)",
            opened.ok && opened.result.rows[0].actor_type === "SYSTEM" &&
            opened.result.rows[0].actor_id === null,
            describeAttempt(opened));

        const ack = await insertAudit(auditRow(incident.id, "ACKNOWLEDGE", {
            previous_status: "OPEN", new_status: "ACKNOWLEDGED",
            actor_type: "OPERATOR", actor_id: operator,
            note: "taking this" }));

        const res = await insertAudit(auditRow(incident.id, "RESOLVE", {
            previous_status: "ACKNOWLEDGED", new_status: "RESOLVED",
            actor_type: "OPERATOR", actor_id: operator,
            reason: "REMEDIATED_EXTERNALLY",
            evidence_reference: "TICKET:ABC-123" }));

        check("S11b ACKNOWLEDGE and RESOLVE audit records insert with " +
            "an operator, a reason and an evidence reference",
            ack.ok && res.ok,
            `${describeAttempt(ack)} | ${describeAttempt(res)}`);

        const auditId = opened.result.rows[0].id;

        let r = await attempt(
            `UPDATE deposit_incident_audit SET note = 'rewritten'
             WHERE id = $1`, [auditId]);
        check("S11 audit UPDATE is rejected",
            refusedByTrigger(r, "append-only"), describeAttempt(r));

        r = await attempt(
            `UPDATE deposit_incident_audit SET occurred_at = NOW()`);
        check("S11c and a table-wide audit UPDATE is rejected",
            refusedByTrigger(r, "append-only"), describeAttempt(r));

        r = await attempt(
            `DELETE FROM deposit_incident_audit WHERE id = $1`, [auditId]);
        check("S12 audit DELETE is rejected",
            refusedByTrigger(r, "append-only"), describeAttempt(r));

        r = await attempt(`DELETE FROM deposit_incident_audit`);
        check("S12b and a table-wide audit DELETE is rejected",
            refusedByTrigger(r, "append-only"), describeAttempt(r));

        r = await attempt(`TRUNCATE deposit_incident_audit`);
        check("S13 audit TRUNCATE is rejected",
            refusedByTrigger(r, "append-only"), describeAttempt(r));

        const surviving = (await one(
            `SELECT COUNT(*)::int AS n FROM deposit_incident_audit
             WHERE incident_id = $1`, [incident.id])).n;

        check("S13b and all three audit records survived every attempt",
            surviving === 3, String(surviving));

        // ---- the audit constraints ----
        const dup = await insertAudit(openAudit(incident.id));
        check("S11d a second OPEN record for one incident collides " +
            "with the deterministic audit key",
            rejected(dup, UNIQUE_VIOLATION, "idx_deposit_incident_audit_key"),
            describeAttempt(dup));

        const fresh = await openIncident();

        r = await insertAudit(openAudit(fresh.id, {
            actor_type: "OPERATOR", actor_id: operator }));
        check("S11e an OPEN record by an operator is refused",
            rejected(r, CHECK_VIOLATION,
                "deposit_incident_audit_action_shape"),
            describeAttempt(r));

        r = await insertAudit(auditRow(fresh.id, "ACKNOWLEDGE", {
            previous_status: "OPEN", new_status: "ACKNOWLEDGED",
            actor_type: "OPERATOR", actor_id: null }));
        check("S11f an ACKNOWLEDGE record with no actor is refused",
            rejected(r, CHECK_VIOLATION,
                "deposit_incident_audit_action_shape"),
            describeAttempt(r));

        r = await insertAudit(auditRow(fresh.id, "RESOLVE", {
            previous_status: "OPEN", new_status: "RESOLVED",
            actor_type: "OPERATOR", actor_id: operator,
            reason: null, evidence_reference: "CASE:X-1" }));
        check("S11g a RESOLVE record with no reason is refused",
            rejected(r, CHECK_VIOLATION,
                "deposit_incident_audit_action_shape"),
            describeAttempt(r));

        r = await insertAudit({
            ...openAudit(fresh.id), audit_key: `audit::${fresh.id}::RESOLVE` });
        check("S11h an audit key that does not match its incident and " +
            "action is refused",
            rejected(r, CHECK_VIOLATION, "deposit_incident_audit_key_matches"),
            describeAttempt(r));

        r = await insertAudit(openAudit(crypto.randomUUID()));
        check("S11i an audit record for an incident that does not exist " +
            "is refused by its foreign key",
            rejected(r, FK_VIOLATION, "deposit_incident_audit_incident_fk"),
            describeAttempt(r));

        r = await insertAudit(auditRow(fresh.id, "RESOLVE", {
            previous_status: "OPEN", new_status: "RESOLVED",
            actor_type: "OPERATOR", actor_id: operator,
            reason: "APPROVED", evidence_reference: "CASE:X-1" }));
        check("S11j a resolution reason outside the closed vocabulary " +
            "(APPROVED) is refused",
            rejected(r, CHECK_VIOLATION, "deposit_incident_audit_reason_check"),
            describeAttempt(r));
    }

    // ============================================================
    section("S14-S15. identity and snapshot are immutable; RESOLVED is final");
    // ============================================================

    {
        const operator = await makeUser();
        const other = await makeUser();
        const incident = await openIncident({ affected_user_id: operator,
            detected_event_amount: "5000000" });

        const otherEvent = await makeEvent();

        const IMMUTABLE_ATTEMPTS = [
            ["incident_key", `incident::PAYMENT_EVENT::${crypto.randomUUID()}::DEPOSIT_CREDITED_WITHOUT_LEDGER`],
            ["occurrence_number", 2],
            ["severity", "HIGH"],
            ["detected_detail", "changed"],
            ["detected_event_amount", "1"],
            ["source", "OTHER_SOURCE"],
            ["correlation_id", "changed"],
            ["affected_user_id", other],
            ["subject_payment_event_id", otherEvent],
            ["created_at", "2001-01-01T00:00:00Z"],
            ["opened_at", "2001-01-01T00:00:00Z"]
        ];

        for (const [column, value] of IMMUTABLE_ATTEMPTS) {
            const r = await attempt(
                `UPDATE deposit_incidents SET ${column} = $2 WHERE id = $1`,
                [incident.id, value]);
            check(`S14 changing ${column} is refused - identity, subject, ` +
                "user evidence and the snapshot are immutable",
                refusedByTrigger(r, "immutable"), describeAttempt(r));
        }

        // ---- positive controls: the trigger must not over-block ----
        let r = await attempt(
            `UPDATE deposit_incidents
             SET observation_count = observation_count + 1,
                 last_observed_at = NOW(), last_observed_detail = 'seen again',
                 updated_at = NOW()
             WHERE id = $1 RETURNING *`, [incident.id]);
        check("S14a a repeated detection may bump the observation " +
            "counters (positive control)",
            r.ok && r.result.rows[0].observation_count === 2 &&
            r.result.rows[0].status === "OPEN",
            describeAttempt(r));

        r = await attempt(
            `UPDATE deposit_incidents SET observation_count = 1
             WHERE id = $1`, [incident.id]);
        check("S14b observation_count never decreases",
            refusedByTrigger(r, "never decreases"), describeAttempt(r));

        r = await acknowledge(incident.id, operator);
        check("S14c OPEN to ACKNOWLEDGED is allowed (positive control)",
            r.ok && r.result.rows[0].status === "ACKNOWLEDGED",
            describeAttempt(r));

        r = await attempt(
            `UPDATE deposit_incidents
             SET observation_count = observation_count + 1
             WHERE id = $1 RETURNING status`, [incident.id]);
        check("S14d a repeated detection of an ACKNOWLEDGED incident " +
            "bumps the counter and leaves it ACKNOWLEDGED",
            r.ok && r.result.rows[0].status === "ACKNOWLEDGED",
            describeAttempt(r));

        r = await attempt(
            `UPDATE deposit_incidents SET acknowledged_by = $2
             WHERE id = $1`, [incident.id, other]);
        check("S14e an acknowledgement cannot be rewritten",
            refusedByTrigger(r, "cannot be rewritten"), describeAttempt(r));

        r = await attempt(
            `UPDATE deposit_incidents
             SET status = 'OPEN', acknowledged_at = NULL,
                 acknowledged_by = NULL
             WHERE id = $1`, [incident.id]);
        check("S14f ACKNOWLEDGED cannot return to OPEN",
            refusedByTrigger(r, "cannot return to OPEN"), describeAttempt(r));

        r = await resolve(incident.id, operator, "CASE:CP631-S14");
        check("S14g ACKNOWLEDGED to RESOLVED is allowed (positive control)",
            r.ok && r.result.rows[0].status === "RESOLVED",
            describeAttempt(r));

        // ---- S15: RESOLVED is terminal ----
        const RESOLVED_ATTEMPTS = [
            ["status = 'OPEN', resolved_at = NULL, resolved_by = NULL, resolution_reason = NULL, evidence_reference = NULL, acknowledged_at = NULL, acknowledged_by = NULL"],
            ["status = 'ACKNOWLEDGED'"],
            ["status = 'RESOLVED'"],
            ["observation_count = observation_count + 1"],
            ["resolution_note = 'after the fact'"],
            ["evidence_reference = 'CASE:OTHER-1'"],
            ["updated_at = NOW()"]
        ];

        for (const [assignment] of RESOLVED_ATTEMPTS) {
            const x = await attempt(
                `UPDATE deposit_incidents SET ${assignment} WHERE id = $1`,
                [incident.id]);
            check(`S15 a RESOLVED incident refuses: ${assignment.slice(0, 48)}`,
                refusedByTrigger(x, "terminal and immutable"),
                describeAttempt(x));
        }

        const direct = await openIncident();
        r = await resolve(direct.id, operator, "CASE:CP631-direct");
        check("S15a OPEN may be resolved directly, without acknowledging " +
            "(positive control)",
            r.ok && r.result.rows[0].acknowledged_at === null,
            describeAttempt(r));
    }

    // ============================================================
    section("S16. evidence-reference format");
    // ============================================================

    {
        const operator = await makeUser();
        const incident = await openIncident();

        const INVALID = [
            ["a URL", "https://cases.example/1"],
            ["a lower-case system", "case:123"],
            ["a one-character system", "A:123"],
            ["a system over sixteen characters", "SYSTEM_NAME_TOO_LONG:1"],
            ["an empty id", "CASE:"],
            ["an id with a space", "CASE:has space"],
            ["an id with a slash", "CASE:a/b"],
            ["an id with an at sign", "CASE:ops@example.com"],
            ["an id of 65 characters", `CASE:${"a".repeat(65)}`],
            // 14 + 1 + 65 = 80 characters: it FITS the column, so the
            // ID cap of 64 is what refuses it, as a CHECK violation.
            ["an 80-character reference whose id is 65 characters",
                `${"S".repeat(14)}:${"a".repeat(65)}`],
            ["free-form prose", "see the ticket we opened yesterday"],
            ["no separator", "CASE123"]
        ];

        for (const [label, reference] of INVALID) {
            const r = await resolve(incident.id, operator, reference);
            check(`S16 ${label} is refused as an evidence reference`,
                rejected(r, CHECK_VIOLATION,
                    "deposit_incidents_evidence_reference_format"),
                `${describeAttempt(r)} :: ${reference.slice(0, 40)}`);
        }

        // ---- the 80-character TOTAL cap ----
        //
        // 16 + 1 + 64 = 81 characters. The column is VARCHAR(80), and
        // PostgreSQL rejects a value too long for its type BEFORE any
        // CHECK constraint is evaluated: SQLSTATE 22001. The migration's
        // own char_length <= 80 clause therefore cannot be reached
        // separately for this input, and the test does not pretend it
        // can. The invariant proved is the one that matters: an 81
        // character reference cannot be stored. A 23514 from the format
        // constraint would also be a refusal and is accepted.
        const tooLong = `${"S".repeat(16)}:${"a".repeat(64)}`;
        const overLength = await resolve(incident.id, operator, tooLong);

        check("S16 an 81-character reference is refused (VARCHAR(80) " +
            "rejects it first, 22001; the format CHECK would also refuse it)",
            tooLong.length === 81 && !overLength.ok &&
            (overLength.error.code === "22001" ||
                rejected(overLength, CHECK_VIOLATION,
                    "deposit_incidents_evidence_reference_format")),
            describeAttempt(overLength));

        const stillOpen = (await one(
            `SELECT status FROM deposit_incidents WHERE id = $1`,
            [incident.id])).status;

        check("S16a and none of those attempts changed the incident",
            stillOpen === "OPEN", stillOpen);

        const longest = `${"S".repeat(15)}:${"a".repeat(64)}`;

        // The longest system token the pattern allows (16) with the
        // longest id that still fits 80 in total (63).
        const longestSystem = `${"S".repeat(16)}:${"a".repeat(63)}`;

        const VALID = ["CASE:CP-631.1_a", "TICKET:ABC-123", longest,
            longestSystem];

        for (const reference of VALID) {
            const probe = await openIncident();
            const r = await resolve(probe.id, operator, reference);
            check(`S16b a well-formed reference is accepted: ` +
                `${reference.length} characters`,
                r.ok && r.result.rows[0].evidence_reference === reference,
                describeAttempt(r));
        }

        check("S16c the longest accepted references are exactly 80 characters",
            longest.length === 80 && longestSystem.length === 80,
            `${longest.length}/${longestSystem.length}`);

        // The audit table's column is the same VARCHAR(80).
        {
            const auditTarget = await openIncident();
            const overAudit = await insertAudit(auditRow(auditTarget.id,
                "RESOLVE", {
                    previous_status: "OPEN", new_status: "RESOLVED",
                    actor_type: "OPERATOR", actor_id: operator,
                    reason: "FALSE_POSITIVE",
                    evidence_reference: tooLong }));

            check("S16c-i the audit table refuses an 81-character " +
                "reference as well (22001 or its format CHECK)",
                !overAudit.ok &&
                (overAudit.error.code === "22001" ||
                    rejected(overAudit, CHECK_VIOLATION,
                        "deposit_incident_audit_evidence_reference_format")),
                describeAttempt(overAudit));
        }

        // The audit table enforces the same format.
        const audited = await openIncident();
        const bad = await insertAudit(auditRow(audited.id, "RESOLVE", {
            previous_status: "OPEN", new_status: "RESOLVED",
            actor_type: "OPERATOR", actor_id: operator,
            reason: "FALSE_POSITIVE",
            evidence_reference: "https://cases.example/1" }));

        check("S16d the audit table refuses a malformed evidence " +
            "reference as well",
            rejected(bad, CHECK_VIOLATION,
                "deposit_incident_audit_evidence_reference_format"),
            describeAttempt(bad));

        const noReference = await resolve(audited.id, operator, null);
        check("S16e a resolution with NO evidence reference is refused",
            rejected(noReference, CHECK_VIOLATION,
                "deposit_incidents_resolved_is_stamped"),
            describeAttempt(noReference));
    }

    // ============================================================
    section("S17. user evidence (decision D5)");
    // ============================================================

    {
        const eventUser = await makeUser();
        const intentUser = await makeUser();

        const ok = await insertIncident(eventRow(await makeEvent(),
            "DEPOSIT_USER_MISMATCH", {
                event_user_id: eventUser, intent_user_id: intentUser }));

        check("S17a a user mismatch stores the event's user and the " +
            "intent's user as SEPARATE UUIDs",
            ok.ok &&
            ok.result.rows[0].event_user_id === eventUser &&
            ok.result.rows[0].intent_user_id === intentUser &&
            ok.result.rows[0].affected_user_id === null,
            describeAttempt(ok));

        let r = await insertIncident(eventRow(await makeEvent(),
            "DEPOSIT_USER_MISMATCH", { event_user_id: eventUser }));
        check("S17b a user mismatch with only one of its two users is " +
            "refused",
            rejected(r, CHECK_VIOLATION, "deposit_incidents_user_evidence_shape"),
            describeAttempt(r));

        r = await insertIncident(eventRow(await makeEvent(),
            "DEPOSIT_USER_MISMATCH", {
                event_user_id: eventUser, intent_user_id: intentUser,
                affected_user_id: eventUser }));
        check("S17c a user mismatch may not also carry affected_user_id",
            rejected(r, CHECK_VIOLATION, "deposit_incidents_user_evidence_shape"),
            describeAttempt(r));

        r = await insertIncident(eventRow(await makeEvent(), undefined, {
            event_user_id: eventUser }));
        check("S17d any other type refuses an event or intent user",
            rejected(r, CHECK_VIOLATION, "deposit_incidents_user_evidence_shape"),
            describeAttempt(r));

        const sample = await insertIncident(externalRow("CP631RAIL",
            `us_${tag()}`, { affected_user_id: eventUser }));
        check("S17e a double credit may carry one affected user (a " +
            "sample) and may carry none",
            sample.ok && (await insertIncident(externalRow("CP631RAIL",
                `un_${tag()}`))).ok,
            describeAttempt(sample));

        // CP639 / migration 035 (decision D9): the user columns are
        // EVIDENCE copied from tables that carry no foreign key either,
        // so a UUID that is not in users is stored, exactly as given.
        const ghostUser = crypto.randomUUID();
        r = await insertIncident(eventRow(await makeEvent(), undefined, {
            affected_user_id: ghostUser }));
        check("S17f a user UUID that is NOT in users is stored exactly " +
            "as given (migration 035 removed the foreign key)",
            r.ok && r.result.rows[0].affected_user_id === ghostUser,
            describeAttempt(r));

        const ghostEvent = crypto.randomUUID();
        const ghostIntent = crypto.randomUUID();
        r = await insertIncident(eventRow(await makeEvent(),
            "DEPOSIT_USER_MISMATCH", {
                event_user_id: ghostEvent, intent_user_id: ghostIntent }));
        check("S17f-i a user mismatch between two users who are not in " +
            "users is stored with both UUIDs",
            r.ok && r.result.rows[0].event_user_id === ghostEvent &&
            r.result.rows[0].intent_user_id === ghostIntent,
            describeAttempt(r));

        r = await insertIncident(eventRow(await makeEvent(), undefined, {
            affected_user_id: "not-a-uuid" }));
        check("S17g a value that is not a UUID is refused",
            !r.ok && r.error.code === "22P02", describeAttempt(r));

        const inKey = (await appPool.query(
            `SELECT incident_key FROM deposit_incidents
             WHERE id = $1`, [ok.result.rows[0].id])).rows[0].incident_key;

        check("S17h and no user UUID appears in the incident key",
            !inKey.includes(eventUser) && !inKey.includes(intentUser),
            inKey);
    }

    // ============================================================
    section("S18. deletion cannot erase incident evidence");
    // ============================================================

    {
        // Every fixture below is referenced by exactly ONE foreign key of
        // the incident tables and by nothing else, so the constraint that
        // reports a refused delete is unambiguous and is asserted by NAME.
        // (wallet_transactions has no foreign key to users, so a ledger
        // row's user is not a competing reference; a deposit intent's user
        // IS - deposit_intents_user_fk - and is therefore never reused.)
        const fkRefused = (r, constraint) =>
            rejected(r, FK_VIOLATION, constraint);

        const eventId = await makeEvent();
        const ledgerId = await makeLedger(await makeUser());
        const intentId = await makeIntent(await makeUser());

        await insertIncident(eventRow(eventId));
        await insertIncident(ledgerRow(ledgerId));
        await insertIncident(intentRow(intentId));

        let r = await attempt(`DELETE FROM payment_events WHERE id = $1`,
            [eventId]);
        check("S18a deleting the payment event an incident is about is " +
            "refused by deposit_incidents_event_fk",
            fkRefused(r, "deposit_incidents_event_fk"), describeAttempt(r));

        r = await attempt(`DELETE FROM wallet_transactions WHERE id = $1`,
            [ledgerId]);
        check("S18b deleting the ledger row an incident is about is " +
            "refused by deposit_incidents_ledger_fk",
            fkRefused(r, "deposit_incidents_ledger_fk"), describeAttempt(r));

        r = await attempt(`DELETE FROM deposit_intents WHERE id = $1`,
            [intentId]);
        check("S18c deleting the intent an incident is about is refused " +
            "by deposit_incidents_intent_fk",
            fkRefused(r, "deposit_incidents_intent_fk"), describeAttempt(r));

        // ---- S18d: each user column, on its OWN isolated user ----
        //
        // Each user below exists only to be named by one incident column
        // (or one audit row). No intent, no other row refers to it, so
        // the incident-table foreign key is the only possible reporter.
        {
            const affectedUser = await makeUser();
            const affectedIncident = await insertIncident(eventRow(
                await makeEvent(), undefined,
                { affected_user_id: affectedUser }));

            const eventUser = await makeUser();
            const intentUser = await makeUser();
            const mismatchIncident = await insertIncident(eventRow(
                await makeEvent(), "DEPOSIT_USER_MISMATCH", {
                    event_user_id: eventUser, intent_user_id: intentUser }));

            const ackUser = await makeUser();
            const ackTarget = await openIncident();
            await acknowledge(ackTarget.id, ackUser);

            const resolveUser = await makeUser();
            const resolveTarget = await openIncident();
            await resolve(resolveTarget.id, resolveUser, "CASE:CP633-FK");

            const actorUser = await makeUser();
            const actorTarget = await openIncident();
            const actorAudit = await insertAudit(auditRow(actorTarget.id,
                "ACKNOWLEDGE", {
                    previous_status: "OPEN", new_status: "ACKNOWLEDGED",
                    actor_type: "OPERATOR", actor_id: actorUser }));

            check("S18d-0 the isolated user fixtures were all created",
                actorAudit.ok, describeAttempt(actorAudit));

            for (const [label, userId, constraint] of [
                ["acknowledged_by", ackUser,
                    "deposit_incidents_acknowledged_by_fk"],
                ["resolved_by", resolveUser,
                    "deposit_incidents_resolved_by_fk"],
                ["the audit actor", actorUser,
                    "deposit_incident_audit_actor_fk"]
            ]) {
                const deleted = await attempt(
                    `DELETE FROM users WHERE id = $1`, [userId]);

                check(`S18d deleting a user named only by ${label} is ` +
                    `refused by ${constraint}`,
                    fkRefused(deleted, constraint),
                    describeAttempt(deleted));
            }

            // ---- CP639 / 035: the three EVIDENCE user columns ----
            //
            // They are plain UUIDs now. Deleting a user they name is
            // allowed - and the incident keeps the UUID it recorded, so
            // deleting the user cannot erase or alter the evidence.
            for (const [label, userId, incident, column] of [
                ["affected_user_id", affectedUser, affectedIncident,
                    "affected_user_id"],
                ["event_user_id", eventUser, mismatchIncident,
                    "event_user_id"],
                ["intent_user_id", intentUser, mismatchIncident,
                    "intent_user_id"]
            ]) {
                const deleted = await attempt(
                    `DELETE FROM users WHERE id = $1`, [userId]);
                const kept = incident.ok ? (await appPool.query(
                    `SELECT ${column} AS value FROM deposit_incidents
                     WHERE id = $1`, [incident.result.rows[0].id]))
                    .rows[0].value : null;

                check(`S18d-i deleting the user named by ${label} is ` +
                    "allowed (no foreign key) and the incident still " +
                    "holds that UUID",
                    deleted.ok && kept === userId,
                    `${describeAttempt(deleted)} kept=${kept}`);
            }
        }

        r = await attempt(`DELETE FROM deposit_incidents`);
        check("S18e deleting incidents is refused by trigger",
            refusedByTrigger(r, "keeps its evidence"), describeAttempt(r));

        // ---- S18f: TRUNCATE cannot erase evidence ----
        //
        // deposit_incidents is REFERENCED by foreign keys (the audit table
        // and its own recurrence chain), and PostgreSQL refuses to
        // TRUNCATE a referenced table without CASCADE, with SQLSTATE
        // 0A000. Whether that dependency check or the migration's
        // BEFORE TRUNCATE trigger reports first is PostgreSQL's order,
        // not something this test assumes: either refusal is protective,
        // and the proof is that the rows are all still there afterwards.
        // CASCADE is deliberately NOT used and no trigger is disabled, so
        // deposit_incidents_no_truncate is only reachable through a
        // cascade this test does not perform; it is checked for presence
        // and shape in S18i, not fired.
        const before = (await one(
            `SELECT (SELECT COUNT(*) FROM deposit_incidents)::int AS i,
                    (SELECT COUNT(*) FROM deposit_incident_audit)::int AS a`));

        r = await attempt(`TRUNCATE deposit_incidents`);
        const truncateRefused = !r.ok && (
            r.error.code === "0A000" ||
            refusedByTrigger(r, "keeps its evidence"));

        const afterIncidents = (await one(
            `SELECT COUNT(*)::int AS n FROM deposit_incidents`)).n;

        check("S18f TRUNCATE of the incident table is refused (by the " +
            "foreign-key dependency, 0A000, or by the trigger) and every " +
            "incident row survives",
            truncateRefused && before.i > 0 && afterIncidents === before.i,
            `${describeAttempt(r)} rows ${before.i} -> ${afterIncidents}`);

        r = await attempt(`TRUNCATE deposit_incident_audit`);
        const afterAudit = (await one(
            `SELECT COUNT(*)::int AS n FROM deposit_incident_audit`)).n;

        check("S18f-i TRUNCATE of the audit table is refused (by its " +
            "trigger or by a dependency) and every audit row survives",
            !r.ok && (r.error.code === "0A000" ||
                refusedByTrigger(r, "append-only")) &&
            before.a > 0 && afterAudit === before.a,
            `${describeAttempt(r)} rows ${before.a} -> ${afterAudit}`);

        const foreignKeys = (await appPool.query(
            `SELECT conname, confdeltype, confupdtype
             FROM pg_constraint
             WHERE contype = 'f'
             AND conrelid IN ('deposit_incidents'::regclass,
                              'deposit_incident_audit'::regclass)
             ORDER BY conname`)).rows;

        check("S18g every foreign key of both tables is NO ACTION or " +
            "RESTRICT on delete - none cascades, nulls or defaults",
            foreignKeys.length > 0 &&
            foreignKeys.every((f) => ["a", "r"].includes(f.confdeltype)),
            JSON.stringify(foreignKeys));

        const names = foreignKeys.map((f) => f.conname);

        check("S18h and the expected foreign keys exist",
            [
                "deposit_incidents_event_fk",
                "deposit_incidents_ledger_fk",
                "deposit_incidents_intent_fk",
                "deposit_incidents_previous_fk",
                "deposit_incidents_acknowledged_by_fk",
                "deposit_incidents_resolved_by_fk",
                "deposit_incident_audit_incident_fk",
                "deposit_incident_audit_actor_fk"
            ].every((n) => names.includes(n)),
            names.join(","));

        check("S18h-i and the three user-evidence foreign keys are GONE " +
            "(migration 035), with exactly the other eight in place",
            !names.includes("deposit_incidents_affected_user_fk") &&
            !names.includes("deposit_incidents_event_user_fk") &&
            !names.includes("deposit_incidents_intent_user_fk") &&
            names.length === 8, names.join(","));

        // ---- S18i: the triggers, by what each one DOES ----
        //
        // No ORDER BY and no assumption about the order PostgreSQL or a
        // collation lists them in: each trigger is looked up BY NAME in a
        // map, and its table, timing, level, events and enabled state are
        // asserted individually. tgtype bits: 1 ROW, 2 BEFORE, 4 INSERT,
        // 8 DELETE, 16 UPDATE, 32 TRUNCATE. tgenabled 'O' is "enabled on
        // origin" - the default, firing for ordinary sessions.
        const triggerRows = (await appPool.query(
            `SELECT t.tgname, c.relname, t.tgtype::int AS tgtype,
                    t.tgenabled, p.proname
             FROM pg_trigger t
             JOIN pg_class c ON c.oid = t.tgrelid
             JOIN pg_proc p ON p.oid = t.tgfoid
             WHERE NOT t.tgisinternal
             AND t.tgrelid IN ('deposit_incidents'::regclass,
                               'deposit_incident_audit'::regclass)`)).rows;

        const byName = new Map(triggerRows.map((x) => [x.tgname, x]));

        const BEFORE_ROW = 1 | 2;
        const BEFORE_STATEMENT = 2;

        const EXPECTED_TRIGGERS = [
            ["deposit_incident_audit_no_update", "deposit_incident_audit",
                BEFORE_ROW | 16, "deposit_incident_audit_is_append_only"],
            ["deposit_incident_audit_no_delete", "deposit_incident_audit",
                BEFORE_ROW | 8, "deposit_incident_audit_is_append_only"],
            ["deposit_incident_audit_no_truncate", "deposit_incident_audit",
                BEFORE_STATEMENT | 32,
                "deposit_incident_audit_is_append_only"],
            ["deposit_incidents_guard_insert", "deposit_incidents",
                BEFORE_ROW | 4, "deposit_incidents_guard_insert"],
            ["deposit_incidents_guard_update", "deposit_incidents",
                BEFORE_ROW | 16, "deposit_incidents_guard_update"],
            ["deposit_incidents_no_delete", "deposit_incidents",
                BEFORE_ROW | 8, "deposit_incidents_refuse_removal"],
            ["deposit_incidents_no_truncate", "deposit_incidents",
                BEFORE_STATEMENT | 32, "deposit_incidents_refuse_removal"]
        ];

        check("S18i-0 exactly the seven expected triggers exist on the " +
            "two tables, no more and no fewer",
            triggerRows.length === EXPECTED_TRIGGERS.length &&
            EXPECTED_TRIGGERS.every(([name]) => byName.has(name)),
            triggerRows.map((x) => x.tgname).sort().join(","));

        for (const [name, table, type, fn] of EXPECTED_TRIGGERS) {
            const actual = byName.get(name);

            check(`S18i ${name}: on ${table}, ` +
                `${type & 1 ? "BEFORE ROW" : "BEFORE STATEMENT"} for ` +
                `${[[4, "INSERT"], [8, "DELETE"], [16, "UPDATE"],
                    [32, "TRUNCATE"]].filter(([bit]) => type & bit)
                    .map(([, n]) => n).join("+")}, enabled, runs ${fn}`,
                actual !== undefined &&
                actual.relname === table &&
                actual.tgtype === type &&
                actual.tgenabled === "O" &&
                actual.proname === fn,
                actual ? JSON.stringify(actual) : "missing");
        }
    }

    // ============================================================
    section("S19. nothing here can touch a balance");
    // ============================================================

    {
        // The two tables hold no reference to any wallet column, and no
        // trigger of the migration writes to any other table. Read from
        // the catalogue, not assumed.
        const functions = (await appPool.query(
            `SELECT proname, prosrc FROM pg_proc
             WHERE proname IN ('deposit_incident_audit_is_append_only',
                               'deposit_incidents_guard_insert',
                               'deposit_incidents_guard_update',
                               'deposit_incidents_refuse_removal')`)).rows;

        check("S19a all four trigger functions exist",
            functions.length === 4, String(functions.length));

        check("S19b none of them writes to any table (no INSERT, UPDATE " +
            "or DELETE statement in any trigger body)",
            functions.every((f) =>
                !/\b(INSERT\s+INTO|DELETE\s+FROM)\b/i.test(f.prosrc) &&
                !/\bUPDATE\s+[a-z_]+\s+SET\b/i.test(f.prosrc)),
            functions.map((f) => f.proname).join(","));

        const walletColumns = (await appPool.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_schema = 'public'
             AND table_name IN ('deposit_incidents',
                                'deposit_incident_audit')
             AND column_name ~ '(balance|refund|reversal|credit_amount)'`))
            .rows.length;

        check("S19c neither table has a balance, refund, reversal or " +
            "credit column",
            walletColumns === 0, String(walletColumns));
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

            // SEVERED, so nothing below can reach any server: the
            // application pool is never even imported on this path.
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

        await runSchemaTests();

    } else {

        for (const area of [
            "S1 both tables exist",
            "S2 required columns and types",
            "S3 subject-shape and key constraints",
            "S4 valid typed subjects",
            "S5 one live incident per key, and the open race",
            "S6-S10 the recurrence chain",
            "S11-S13 the audit table is append-only",
            "S14-S15 immutability and RESOLVED is final",
            "S16 evidence-reference format",
            "S17 user evidence",
            "S18 deletion cannot erase evidence",
            "S19 nothing here can touch a balance"
        ]) {
            skip(area,
                "no disposable database - the schema cannot be exercised, " +
                "so this did NOT run");
        }

    }

} finally {

    // Every step runs whatever the earlier ones did. The pool is ended
    // BEFORE the drop, because a database with a session on it cannot
    // be dropped cleanly.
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
