// ============================================================
// DEPOSIT INCIDENT CONTRACT - CP639 (Phase B)
// ============================================================
//
// Proves the PURE half of the incident store: vocabulary, key and
// hash derivation, screening of a finding, screening of an operator's
// words, the operator projection allowlist, the classification of
// PostgreSQL errors and the batch status.
//
// ---- NO DATABASE ----
// This suite imports only DepositIncidentContract.js (which imports no
// database module) and reads source files as TEXT. It never connects
// to anything, so it needs no disposable cluster and cannot be skipped:
// every assertion either runs or fails.
//
// ---- WHAT IT DOES NOT SHOW ----
// That the database agrees. The hash is checked here against vectors
// computed independently; DepositIncidentStoreTest proves the database
// accepts it (migration 034 recomputes it and refuses a mismatch).

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as C from "../reconciliation/DepositIncidentContract.js";

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (relative) =>
    fs.readFileSync(path.join(ROOT, relative), "utf8");

/** Block and line comments removed, so prose cannot trip a scan. */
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

console.log("\nDEPOSIT INCIDENT CONTRACT (CP639 PHASE B)\n");

const uuid = () => crypto.randomUUID();

// ============================================================
section("C1. vocabulary and the type table");
// ============================================================

{
    const types = Object.values(C.INCIDENT_TYPE);

    check("C1a exactly six incident types",
        types.length === 6 && new Set(types).size === 6);

    check("C1b DEPOSIT_RETRY_EXHAUSTED is NOT an incident type - it " +
        "stays in the 033 disposition queue",
        !types.includes("DEPOSIT_RETRY_EXHAUSTED") &&
        !C.isIncidentType("DEPOSIT_RETRY_EXHAUSTED"));

    check("C1c every type has a spec naming a subject, a class and " +
        "a severity",
        types.every((t) => C.TYPE_SPEC[t] &&
            Object.values(C.SUBJECT_KIND).includes(
                C.TYPE_SPEC[t].subjectKind) &&
            Object.values(C.INCIDENT_CLASS).includes(
                C.TYPE_SPEC[t].incidentClass) &&
            Object.values(C.INCIDENT_SEVERITY).includes(
                C.TYPE_SPEC[t].severity)));

    check("C1d only the intent type is INTEGRITY; every other is MONEY",
        types.every((t) =>
            (C.TYPE_SPEC[t].incidentClass === "INTEGRITY") ===
            (t === "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT")));

    // The detector builds a database pool, so it is read as text.
    const detector = read("server/reconciliation/DepositReconciliation.js");
    const detectorSeverity = Object.fromEntries(
        [...detector.matchAll(
            /\[DEPOSIT_DISCREPANCY\.(\w+)\]:\s*"(\w+)"/g)]
            .map((m) => [m[1], m[2]]));

    check("C1e the severities equal the detector's DEPOSIT_SEVERITY, " +
        "type for type",
        types.every((t) => detectorSeverity[t] === C.TYPE_SPEC[t].severity),
        JSON.stringify(detectorSeverity));

    check("C1f the resolution vocabulary is exactly four words and " +
        "none means approval",
        JSON.stringify(Object.values(C.RESOLUTION_REASON).sort()) ===
            JSON.stringify(["DUPLICATE", "FALSE_POSITIVE",
                "REMEDIATED_EXTERNALLY", "SUPERSEDED"]) &&
        !Object.values(C.RESOLUTION_REASON).some(
            (r) => /APPROV|ACCEPT|WAIV|IGNOR/.test(r)));

    check("C1f-i the batch statuses are exactly six: the five that " +
        "existed, unchanged, plus INCOMPLETE (CP652, bounded runs)",
        JSON.stringify(Object.values(C.BATCH_STATUS).sort()) ===
        JSON.stringify(["CLEAN", "FINDINGS_RECORDED", "INCOMPLETE",
            "NOTHING_STORED", "PARTIAL", "PERSISTENCE_FAILURE"]) &&
        C.BATCH_STATUS.CLEAN === "CLEAN" &&
        C.BATCH_STATUS.FINDINGS_RECORDED === "FINDINGS_RECORDED" &&
        C.BATCH_STATUS.NOTHING_STORED === "NOTHING_STORED" &&
        C.BATCH_STATUS.PARTIAL === "PARTIAL" &&
        C.BATCH_STATUS.PERSISTENCE_FAILURE === "PERSISTENCE_FAILURE");

    check("C1f-ii the two bounded limits are named",
        JSON.stringify(Object.values(C.BOUNDED_LIMIT).sort()) ===
        JSON.stringify(["MAX_FINDINGS", "TIME_BUDGET"]));

    check("C1g the retry policy is three attempts on exactly three " +
        "named indexes",
        C.RETRY.MAX_ATTEMPTS === 3 &&
        JSON.stringify([...C.RETRY.INDEXES].sort()) === JSON.stringify([
            "idx_deposit_incidents_live",
            "idx_deposit_incidents_occurrence",
            "idx_deposit_incidents_successor"]));
}

// ============================================================
section("C2. the external identity hash");
// ============================================================

{
    // Vectors computed independently of this module.
    check("C2a ASCII vector",
        C.externalIdentityHash("TESTRAIL", "tx_001") ===
        "8eeeac153725b52a03325a04d8f76b68cffad3c5e44575fec06c002334e4cd77");

    check("C2b non-ASCII vector: the prefix counts UTF-8 BYTES, not " +
        "characters",
        C.externalIdentityHash("CAFÉ_RAIL", "tx-é-001") ===
        "7a8f72e8cdf644c76cd2eff361b8453d397933e02d71133c649561a420a61b96");

    check("C2c the length prefix makes (ab, c) and (a, bc) differ - " +
        "no delimiter is needed to keep them apart",
        C.externalIdentityHash("ab", "c") ===
            "3dc693fb05f87048570cb494badaae90fe011e14b93ac478d40d02462b39b9b3" &&
        C.externalIdentityHash("a", "bc") ===
            "f9c4a2ab4de81ade0bbf55389f4a5002ad85ee56ce51f84f159a1e32a7292411");

    const nulHash = crypto.createHash("sha256")
        .update("TESTRAIL\u0000tx_001").digest("hex");

    check("C2d it is NOT the NUL-delimited encoding",
        C.externalIdentityHash("TESTRAIL", "tx_001") !== nulHash);

    check("C2e deterministic, 64 lowercase hex",
        /^[0-9a-f]{64}$/.test(C.externalIdentityHash("X", "y")) &&
        C.externalIdentityHash("X", "y") ===
            C.externalIdentityHash("X", "y"));

    const throws = (provider, externalId) => {
        try {
            C.externalIdentityHash(provider, externalId);
            return false;
        } catch {
            return true;
        }
    };

    check("C2f an unstorable pair throws (empty, blank, NUL, too long, " +
        "not a string)",
        throws("", "x") && throws("p", "") && throws("  ", "x") &&
        throws("a\u0000b", "x") && throws("p", "a\u0000b") &&
        throws("p".repeat(31), "x") && throws("p", "x".repeat(256)) &&
        throws(null, "x") && throws("p", 5));

    check("C2g the bounds are the column bounds: 30 and 255 are accepted",
        !throws("p".repeat(30), "x".repeat(255)));

    check("C2h the subject ref is versioned",
        C.externalSubjectRef("ab") === "EXT_PAYMENT::v1:ab");
}

// ============================================================
section("C3. screening a finding: one valid finding per type");
// ============================================================

const SOURCE = "ContractTest";

const eventId = uuid();
const ledgerId = uuid();
const intentId = uuid();
const userA = uuid();
const userB = uuid();

const FINDINGS = {
    DEPOSIT_CREDITED_WITHOUT_LEDGER: {
        code: "DEPOSIT_CREDITED_WITHOUT_LEDGER", userId: userA,
        eventId, eventAmount: "5000000", detail: null
    },
    DEPOSIT_LEDGER_WITHOUT_EVENT: {
        code: "DEPOSIT_LEDGER_WITHOUT_EVENT", userId: userA,
        detail: ledgerId, ledgerEntryId: ledgerId, ledgerAmount: "5000000"
    },
    DEPOSIT_DOUBLE_CREDIT: {
        code: "DEPOSIT_DOUBLE_CREDIT", userId: userA,
        detail: "2 rows for one external payment",
        externalProvider: "SECRETRAIL", externalId: "tx_SECRET_1",
        rowCount: 2
    },
    DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT: {
        code: "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT", userId: userA,
        intentId
    },
    DEPOSIT_AMOUNT_MISMATCH: {
        code: "DEPOSIT_AMOUNT_MISMATCH", userId: userA, eventId,
        detail: "event=5000000 ledger=4000000",
        eventAmount: "5000000", ledgerAmount: "4000000"
    },
    DEPOSIT_USER_MISMATCH: {
        code: "DEPOSIT_USER_MISMATCH", userId: userB, eventId,
        detail: "event user differs from intent user",
        eventUserId: userA, intentUserId: userB
    }
};

const screen = (finding, options = { source: SOURCE }) =>
    C.screenFinding(finding, options);

{
    for (const [type, finding] of Object.entries(FINDINGS)) {
        const r = screen(finding);
        check(`C3 ${type} screens`, r.ok === true,
            JSON.stringify(r));
    }

    const rows = Object.fromEntries(Object.entries(FINDINGS)
        .map(([type, finding]) => [type, screen(finding).row]));

    check("C3a class and severity come from the TYPE",
        Object.entries(rows).every(([type, row]) =>
            row.incident_class === C.TYPE_SPEC[type].incidentClass &&
            row.severity === C.TYPE_SPEC[type].severity));

    check("C3b a finding's own severity is ignored (derived, not trusted)",
        screen({ ...FINDINGS.DEPOSIT_CREDITED_WITHOUT_LEDGER,
            severity: "INFO" }).row.severity === "CRITICAL");

    const ev = rows.DEPOSIT_CREDITED_WITHOUT_LEDGER;
    check("C3c event subject: key, subject column, user and amount",
        ev.incident_key ===
            `incident::PAYMENT_EVENT::${eventId}::DEPOSIT_CREDITED_WITHOUT_LEDGER` &&
        ev.subject_payment_event_id === eventId &&
        ev.affected_user_id === userA &&
        ev.detected_event_amount === "5000000" &&
        ev.subject_ledger_entry_id === null &&
        ev.event_user_id === null && ev.intent_user_id === null);

    const lg = rows.DEPOSIT_LEDGER_WITHOUT_EVENT;
    check("C3d ledger subject comes from the STRUCTURED id, not the " +
        "detail text",
        lg.subject_ledger_entry_id === ledgerId &&
        lg.detected_ledger_amount === "5000000" &&
        screen({ ...FINDINGS.DEPOSIT_LEDGER_WITHOUT_EVENT,
            ledgerEntryId: null }).ok === false);

    const dc = rows.DEPOSIT_DOUBLE_CREDIT;
    const expectedHash = C.externalIdentityHash("SECRETRAIL", "tx_SECRET_1");
    check("C3e double credit: external subject, hash, row count, key",
        dc.subject_external_provider === "SECRETRAIL" &&
        dc.subject_external_id === "tx_SECRET_1" &&
        dc.subject_external_hash === expectedHash &&
        dc.detected_row_count === 2 &&
        dc.incident_key ===
            `incident::EXTERNAL_PAYMENT_IDENTITY::EXT_PAYMENT::v1:${expectedHash}::DEPOSIT_DOUBLE_CREDIT`);

    check("C3f NO key holds a raw provider id, a user id or an amount",
        Object.values(rows).every((r) =>
            !r.incident_key.includes("SECRETRAIL") &&
            !r.incident_key.includes("tx_SECRET_1") &&
            !r.incident_key.includes(userA) &&
            !r.incident_key.includes(userB) &&
            !/5000000|4000000/.test(r.incident_key)));

    const um = rows.DEPOSIT_USER_MISMATCH;
    check("C3g user mismatch keeps the event's user and the intent's " +
        "user SEPARATELY and has no affected user",
        um.event_user_id === userA && um.intent_user_id === userB &&
        um.affected_user_id === null);

    const am = rows.DEPOSIT_AMOUNT_MISMATCH;
    check("C3h amount mismatch carries both amounts as exact strings",
        am.detected_event_amount === "5000000" &&
        am.detected_ledger_amount === "4000000" &&
        typeof am.detected_event_amount === "string");

    check("C3i the same finding always derives the same key",
        screen(FINDINGS.DEPOSIT_AMOUNT_MISMATCH).row.incident_key ===
        screen({ ...FINDINGS.DEPOSIT_AMOUNT_MISMATCH,
            userId: uuid() }).row.incident_key);

    check("C3j evidence that does not belong to a type is not stored: " +
        "no ledger amount on a credited-without-ledger finding, no " +
        "row count outside a double credit",
        screen({ ...FINDINGS.DEPOSIT_CREDITED_WITHOUT_LEDGER,
            ledgerAmount: "9", rowCount: 7 }).row.detected_ledger_amount
                === null &&
        screen({ ...FINDINGS.DEPOSIT_CREDITED_WITHOUT_LEDGER,
            rowCount: 7 }).row.detected_row_count === null);

    check("C3k a finding with no user is fine for the types that allow it",
        screen({ ...FINDINGS.DEPOSIT_CREDITED_WITHOUT_LEDGER,
            userId: null }).row.affected_user_id === null);
}

// ============================================================
section("C4. screening refuses what the database would refuse");
// ============================================================

{
    const refused = (finding, options) => {
        const r = screen(finding, options);
        return r.ok === false && r.reason === "INVALID_FINDING";
    };

    const base = FINDINGS.DEPOSIT_AMOUNT_MISMATCH;

    check("C4a not an object / unknown code / the 033 code",
        refused(null) && refused(undefined) && refused("x") &&
        refused({}) && refused({ code: "NOPE", eventId }) &&
        refused({ code: "DEPOSIT_RETRY_EXHAUSTED", eventId }));

    check("C4b a missing or malformed subject id",
        refused({ ...base, eventId: null }) &&
        refused({ ...base, eventId: "not-a-uuid" }) &&
        refused({ ...base, eventId: `${eventId}x` }) &&
        refused({ ...FINDINGS.DEPOSIT_LEDGER_WITHOUT_EVENT,
            ledgerEntryId: "x" }) &&
        refused({ ...FINDINGS.DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT,
            intentId: null }));

    for (const bad of ["1.5", "-5", "abc", "", "1e3", " 5",
        "12345678901234567890", 5000000, 5000000n, 0.5, true, {}]) {
        check(`C4c amount ${JSON.stringify(typeof bad === "bigint"
            ? String(bad) + "n" : bad)} is refused (exact digit ` +
            "strings only, at most nineteen)",
            refused({ ...base, eventAmount: bad }) ||
            // an unused amount field is ignored, not refused: only the
            // amount-bearing type is checked
            false);
    }

    check("C4d nineteen digits are accepted, and zero",
        screen({ ...base, eventAmount: "9223372036854775807" }).ok &&
        screen({ ...base, eventAmount: "0" }).ok);

    const dc = FINDINGS.DEPOSIT_DOUBLE_CREDIT;

    check("C4e a double credit needs provider, id and two or more rows",
        refused({ ...dc, rowCount: 1 }) &&
        refused({ ...dc, rowCount: 0 }) &&
        refused({ ...dc, rowCount: null }) &&
        refused({ ...dc, rowCount: 2.5 }) &&
        refused({ ...dc, rowCount: "2" }) &&
        refused({ ...dc, externalProvider: null }) &&
        refused({ ...dc, externalProvider: "" }) &&
        refused({ ...dc, externalId: "" }) &&
        refused({ ...dc, externalId: "a\u0000b" }) &&
        refused({ ...dc, externalProvider: "p".repeat(31) }) &&
        refused({ ...dc, externalId: "x".repeat(256) }));

    const um = FINDINGS.DEPOSIT_USER_MISMATCH;

    check("C4f a user mismatch needs BOTH users, as UUIDs",
        refused({ ...um, eventUserId: null }) &&
        refused({ ...um, intentUserId: null }) &&
        refused({ ...um, eventUserId: "x" }) &&
        refused({ ...um, intentUserId: "x" }));

    check("C4g a malformed affected user is refused; a user that is " +
        "simply not in users is NOT (no foreign key since 035)",
        refused({ ...base, userId: "not-a-uuid" }) &&
        screen({ ...base, userId: uuid() }).ok);

    check("C4h a NUL in the detail is refused; the detail is bounded",
        refused({ ...base, detail: "a\u0000b" }) &&
        refused({ ...base, detail: 5 }) &&
        screen({ ...base, detail: null }).row.detected_detail === null);

    check("C4i a blank source or a NUL correlation id is refused",
        refused(base, { source: "" }) &&
        refused(base, { source: "   " }) &&
        refused(base, {}) &&
        refused(base, { source: SOURCE, correlationId: "a\u0000b" }) &&
        refused(base, { source: SOURCE, correlationId: 5 }));

    const longDetail = "\u{1F600}".repeat(250);
    const bounded = screen({ ...base, detail: longDetail }).row;

    check("C4j a long detail is cut to 200 CHARACTERS, never in the " +
        "middle of a surrogate pair",
        Array.from(bounded.detected_detail).length === 200 &&
        !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(bounded.detected_detail));

    // CP641: an over-long source or correlation id is REFUSED, never cut.
    check("C4k source: 60 characters are accepted exactly as given, " +
        "61 and 100 are REFUSED",
        screen(base, { source: "s".repeat(60) }).ok &&
        screen(base, { source: "s".repeat(60) }).row.source ===
            "s".repeat(60) &&
        refused(base, { source: "s".repeat(61) }) &&
        refused(base, { source: "s".repeat(100) }));

    check("C4l correlation id: 80 characters are accepted exactly as " +
        "given, 81 and 200 are REFUSED",
        screen(base, { source: SOURCE,
            correlationId: "c".repeat(80) }).row.correlation_id ===
            "c".repeat(80) &&
        refused(base, { source: SOURCE, correlationId: "c".repeat(81) }) &&
        refused(base, { source: SOURCE, correlationId: "c".repeat(200) }));

    check("C4m the limits count CHARACTERS, as the VARCHAR columns do: " +
        "60 astral characters are accepted, 61 are refused; the same " +
        "for 80 and 81 in a correlation id",
        screen(base, { source: "\u{1F600}".repeat(60) }).ok &&
        refused(base, { source: "\u{1F600}".repeat(61) }) &&
        screen(base, { source: SOURCE,
            correlationId: "\u{1F600}".repeat(80) }).ok &&
        refused(base, { source: SOURCE,
            correlationId: "\u{1F600}".repeat(81) }));
}

// ============================================================
section("C5. an operator's words");
// ============================================================

{
    check("C5a notes: absent and blank become null; text is trimmed",
        C.screenNote(undefined).value === null &&
        C.screenNote(null).value === null &&
        C.screenNote("   ").value === null &&
        C.screenNote("  hello  ").value === "hello");

    check("C5b notes: over 500 characters, NUL and non-strings refused",
        C.screenNote("n".repeat(501)).ok === false &&
        C.screenNote("n".repeat(500)).ok === true &&
        C.screenNote("a\u0000b").ok === false &&
        C.screenNote(5).ok === false &&
        C.screenNote({}).reason === "INVALID_NOTE");

    const valid = ["CASE:CP-631.1_a", "TICKET:ABC-123", "AB:1",
        `${"S".repeat(15)}:${"a".repeat(64)}`,
        `${"S".repeat(16)}:${"a".repeat(63)}`, "OPS_2:x"];
    const invalid = ["https://cases.example/1", "case:123", "A:123",
        "SYSTEM_NAME_TOO_LONG:1", "CASE:", "CASE:has space", "CASE:a/b",
        "CASE:ops@example.com", `CASE:${"a".repeat(65)}`,
        `${"S".repeat(16)}:${"a".repeat(64)}`, "free prose here",
        "CASE123", "", null, undefined, 5, ":123", "1CASE:1",
        "CASE:1\n", "CASE-X:1"];

    check("C5c evidence references: the approved <SYSTEM>:<ID> format",
        valid.every((v) => C.isEvidenceReference(v)),
        valid.filter((v) => !C.isEvidenceReference(v)).join(","));

    check("C5d evidence references: everything else is refused",
        invalid.every((v) => !C.isEvidenceReference(v)),
        invalid.filter((v) => C.isEvidenceReference(v)).join(","));

    check("C5e the format hardcodes no evidence system: any well-formed " +
        "token is accepted",
        C.isEvidenceReference("ANYTHING_AT_ALL:1") &&
        !/CASE|TICKET|JIRA|ZENDESK/.test(
            withoutComments(read(
                "server/reconciliation/DepositIncidentContract.js"))));

    check("C5f resolution reasons: the four words, nothing else",
        Object.values(C.RESOLUTION_REASON).every(C.isResolutionReason) &&
        !C.isResolutionReason("APPROVED") &&
        !C.isResolutionReason("false_positive") &&
        !C.isResolutionReason(null));

    // ---- CP641: the shared screens for source and correlation id ----
    const corr = C.screenCorrelationId;

    check("C5h screenCorrelationId: absent is null; up to 80 characters " +
        "pass through UNCHANGED; over 80, NUL and non-strings are " +
        "refused INVALID_CORRELATION_ID",
        corr(null).ok && corr(null).value === null &&
        corr(undefined).ok && corr(undefined).value === null &&
        corr("c".repeat(80)).value === "c".repeat(80) &&
        corr("").ok && corr("").value === "" &&
        [corr("c".repeat(81)), corr("a\u0000b"), corr(5), corr({}),
            corr(true)].every((r) =>
            r.ok === false && r.reason === "INVALID_CORRELATION_ID"));

    const src = C.screenSource;

    check("C5i screenSource: non-blank, at most 60 characters, no NUL; " +
        "anything else is refused INVALID_FINDING and nothing is cut",
        src("s".repeat(60)).value === "s".repeat(60) &&
        [src(""), src("  "), src("s".repeat(61)), src("a\u0000b"),
            src(null), src(undefined), src(5)].every((r) =>
            r.ok === false && r.reason === "INVALID_FINDING"));

    check("C5g isUuid",
        C.isUuid(uuid()) && !C.isUuid("x") && !C.isUuid(null) &&
        !C.isUuid(`${uuid()} `));
}

// ============================================================
section("C6. the operator projection (decision D11)");
// ============================================================

{
    const HIDDEN = ["subject_external_provider", "subject_external_id",
        "detected_event_amount", "detected_ledger_amount",
        "detected_detail", "last_observed_detail"];

    check("C6a the hidden incident columns are exactly the six",
        JSON.stringify([...C.INCIDENT_HIDDEN_FIELDS].sort()) ===
        JSON.stringify([...HIDDEN].sort()));

    check("C6b none of them is in the public columns, as a whole word",
        HIDDEN.every((h) => !C.INCIDENT_PUBLIC_FIELDS.includes(h) &&
            !new RegExp(`\\b${h}\\b`).test(C.INCIDENT_PUBLIC_COLUMNS)));

    check("C6c the public list is explicit and has no star",
        !C.INCIDENT_PUBLIC_COLUMNS.includes("*") &&
        !C.AUDIT_PUBLIC_COLUMNS.includes("*") &&
        C.INCIDENT_PUBLIC_FIELDS.length ===
            new Set(C.INCIDENT_PUBLIC_FIELDS).size);

    check("C6d the derived hash is shown (it is in the key already) but " +
        "the raw identity is not",
        C.INCIDENT_PUBLIC_FIELDS.includes("subject_external_hash") &&
        !C.INCIDENT_PUBLIC_FIELDS.includes("subject_external_id"));

    check("C6e every hidden column, in snake_case and camelCase, is " +
        "detected",
        [...HIDDEN, "detectedEventAmount", "subjectExternalId",
            "subjectExternalProvider", "DETECTED_DETAIL",
            "lastObservedDetail"]
            .every((k) => C.exposesHiddenIncidentField({ [k]: 1 }) === k));

    check("C6f the existing NEVER_VISIBLE names stay forbidden here too",
        ["amount", "email", "secret", "walletAddress", "api_key"]
            .every((k) => C.exposesHiddenIncidentField({ [k]: 1 }) === k));

    check("C6g a record made of the public fields exposes nothing",
        C.exposesHiddenIncidentField(Object.fromEntries(
            [...C.INCIDENT_PUBLIC_FIELDS, ...C.AUDIT_PUBLIC_FIELDS]
                .map((k) => [k, 1]))) === null &&
        C.exposesHiddenIncidentField(null) === null);

    check("C6h the audit projection holds no amount and no free text " +
        "from the detection",
        !C.AUDIT_PUBLIC_FIELDS.some((f) => /amount|detail|provider/
            .test(f)));
}

// ============================================================
section("C7. classifying PostgreSQL errors");
// ============================================================

{
    const err = (code, constraint) => ({ code, constraint });

    check("C7a only 23505 on the three exact indexes is retryable",
        C.RETRY.INDEXES.every((i) =>
            C.isRetryableRace(err("23505", i))) &&
        !C.isRetryableRace(err("23505", "idx_deposit_incident_audit_key")) &&
        !C.isRetryableRace(err("23505", "deposit_incidents_pkey")) &&
        !C.isRetryableRace(err("23505", "idx_deposit_incidents_chain")) &&
        !C.isRetryableRace(err("23505", undefined)) &&
        !C.isRetryableRace(null) && !C.isRetryableRace(undefined));

    check("C7b the index name is matched EXACTLY, never as a substring",
        !C.isRetryableRace(err("23505", "idx_deposit_incidents_live_x")) &&
        !C.isRetryableRace(err("23505", "x_idx_deposit_incidents_live")) &&
        !C.isRetryableRace(err("23505", "IDX_DEPOSIT_INCIDENTS_LIVE")));

    check("C7c the right name with the wrong SQLSTATE is not retryable " +
        "(a trigger refusal 23001, a deadlock 40P01, a serialization " +
        "failure 40001)",
        ["23001", "40P01", "40001", "23503", "23514", "22001", "08006"]
            .every((code) => !C.isRetryableRace(
                err(code, "idx_deposit_incidents_live"))));

    check("C7d the duplicate audit key is its own, non-retryable case",
        C.isDuplicateAuditKey(
            err("23505", "idx_deposit_incident_audit_key")) &&
        !C.isDuplicateAuditKey(err("23505", "idx_deposit_incidents_live")) &&
        !C.isRetryableRace(
            err("23505", "idx_deposit_incident_audit_key")));

    check("C7e refused by the data: classes 22 and 23, EXCEPT 23505 and " +
        "23001",
        ["22001", "22P02", "22003", "23502", "23503", "23514"]
            .every((c) => C.isRefusedByData(err(c))) &&
        ["23505", "23001"].every((c) => !C.isRefusedByData(err(c))));

    check("C7f the store failing is never 'refused by the data'",
        ["40001", "40P01", "08006", "08001", "57P01", "53300", "42P01",
            "25P02", "", undefined]
            .every((c) => !C.isRefusedByData(err(c))) &&
        !C.isRefusedByData(null));

    check("C7g an actor foreign key violation is recognised by name",
        C.ACTOR_FOREIGN_KEYS.every((n) =>
            C.isActorForeignKeyViolation(err("23503", n))) &&
        !C.isActorForeignKeyViolation(
            err("23503", "deposit_incidents_event_fk")) &&
        !C.isActorForeignKeyViolation(
            err("23505", "deposit_incidents_resolved_by_fk")));

    check("C7h the three user-evidence foreign keys are NOT actor keys " +
        "(035 removes them)",
        !C.ACTOR_FOREIGN_KEYS.some((n) =>
            /affected_user|event_user|intent_user/.test(n)));
}

// ============================================================
section("C8. batch status");
// ============================================================

{
    // (attempted, opened, observed, recurred, skipped, failed)
    const s = (attempted, opened, observed, recurred, skipped, failed) =>
        C.batchStatus({ attempted, opened, observed, recurred, skipped,
            failed });

    check("C8a zero findings is CLEAN", s(0, 0, 0, 0, 0, 0) === "CLEAN");

    check("C8b everything stored is FINDINGS_RECORDED",
        s(3, 1, 1, 1, 0, 0) === "FINDINGS_RECORDED" &&
        s(1, 0, 0, 1, 0, 0) === "FINDINGS_RECORDED");

    check("C8c some stored and some skipped, none failed, is " +
        "FINDINGS_RECORDED - a skipped finding alone never makes a " +
        "batch PARTIAL",
        s(3, 1, 0, 0, 2, 0) === "FINDINGS_RECORDED" &&
        s(3, 0, 1, 0, 2, 0) === "FINDINGS_RECORDED" &&
        s(4, 0, 0, 1, 3, 0) === "FINDINGS_RECORDED");

    check("C8c-i nothing stored, nothing failed, at least one skipped " +
        "is NOTHING_STORED - NOT FINDINGS_RECORDED",
        s(2, 0, 0, 0, 2, 0) === "NOTHING_STORED" &&
        s(1, 0, 0, 0, 1, 0) === "NOTHING_STORED" &&
        s(5, 0, 0, 0, 5, 0) === "NOTHING_STORED");

    check("C8d at least one stored and at least one failed is PARTIAL",
        s(3, 1, 0, 0, 1, 1) === "PARTIAL" &&
        s(3, 0, 0, 1, 0, 2) === "PARTIAL" &&
        s(3, 0, 1, 0, 1, 1) === "PARTIAL");

    check("C8e none stored and at least one failed is PERSISTENCE_FAILURE, " +
        "whether or not some were also skipped",
        s(2, 0, 0, 0, 0, 2) === "PERSISTENCE_FAILURE" &&
        s(3, 0, 0, 0, 0, 1) === "PERSISTENCE_FAILURE" &&
        s(3, 0, 0, 0, 2, 1) === "PERSISTENCE_FAILURE");

    // Every combination with no failure: a skip can NEVER yield PARTIAL
    // or PERSISTENCE_FAILURE, and nothing stored is never "recorded".
    let grid = true;
    let seen = 0;

    for (let opened = 0; opened <= 2; opened += 1) {
        for (let observed = 0; observed <= 2; observed += 1) {
            for (let recurred = 0; recurred <= 2; recurred += 1) {
                for (let skipped = 0; skipped <= 3; skipped += 1) {
                    const stored = opened + observed + recurred;
                    const attempted = stored + skipped;
                    const status = s(attempted, opened, observed,
                        recurred, skipped, 0);
                    seen += 1;

                    const expected = attempted === 0 ? "CLEAN"
                        : stored === 0 ? "NOTHING_STORED"
                            : "FINDINGS_RECORDED";

                    if (status !== expected) { grid = false; }
                }
            }
        }
    }

    // ---- CP652: findings that REMAIN (a bounded run) ----
    const sr = (attempted, opened, observed, recurred, skipped, failed,
        remaining) => C.batchStatus({ attempted, opened, observed,
        recurred, skipped, failed, remaining });

    check("C8g findings remaining with nothing failed is INCOMPLETE - " +
        "never CLEAN, NOTHING_STORED or FINDINGS_RECORDED, whatever " +
        "the processed ones looked like",
        sr(3, 3, 0, 0, 0, 0, 2) === "INCOMPLETE" &&
        sr(2, 0, 0, 0, 2, 0, 1) === "INCOMPLETE" &&
        sr(2, 1, 0, 0, 1, 0, 1) === "INCOMPLETE" &&
        sr(1, 0, 1, 0, 0, 0, 9) === "INCOMPLETE" &&
        sr(0, 0, 0, 0, 0, 0, 5) === "INCOMPLETE");

    check("C8h a failure outranks incompleteness: PARTIAL and " +
        "PERSISTENCE_FAILURE keep alarming when findings also remain",
        sr(3, 1, 0, 0, 1, 1, 4) === "PARTIAL" &&
        sr(2, 0, 0, 0, 0, 2, 3) === "PERSISTENCE_FAILURE");

    check("C8i nothing remaining (or no `remaining` given at all) leaves " +
        "every existing status exactly as it was",
        sr(3, 1, 1, 1, 0, 0, 0) === "FINDINGS_RECORDED" &&
        sr(2, 0, 0, 0, 2, 0, 0) === "NOTHING_STORED" &&
        sr(0, 0, 0, 0, 0, 0, 0) === "CLEAN" &&
        C.batchStatus({ attempted: 2, opened: 1, observed: 0, recurred: 0,
            skipped: 1, failed: 0 }) === "FINDINGS_RECORDED");

    check("C8f over all 108 combinations with no failure, the status is " +
        "exactly CLEAN, NOTHING_STORED or FINDINGS_RECORDED by the rules",
        grid && seen === 108, String(seen));
}

// ============================================================
section("C9. the source files obey their boundary");
// ============================================================

{
    const contractSrc = read(
        "server/reconciliation/DepositIncidentContract.js");
    const storeSrc = read("server/reconciliation/DepositIncidentStore.js");
    const contractCode = withoutComments(contractSrc);
    const storeCode = withoutComments(storeSrc);

    const importsOf = (src) => [...src.matchAll(
        /^import[\s\S]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

    check("C9a the contract imports no database, service or provider",
        importsOf(contractSrc).every((spec) =>
            spec === "node:crypto" ||
            spec === "./ReviewIntegrityContract.js"),
        importsOf(contractSrc).join(","));

    check("C9b the store imports only the pool and the contract - no " +
        "wallet, ledger, payment, recovery, provider or route module",
        JSON.stringify(importsOf(storeSrc).sort()) === JSON.stringify([
            "../config/database.js",
            "./DepositIncidentContract.js"]),
        importsOf(storeSrc).join(","));

    check("C9c no SELECT * and no RETURNING * in the store or contract",
        !/SELECT\s+\*/i.test(storeCode + contractCode) &&
        !/RETURNING\s+\*/i.test(storeCode + contractCode));

    check("C9d no Number() anywhere: a BIGINT amount can exceed 2^53",
        !/\bNumber\s*\(/.test(storeCode + contractCode) &&
        !/\bparseInt\s*\(|\bparseFloat\s*\(/.test(
            storeCode + contractCode));

    const writtenTables = [...storeCode.matchAll(
        /(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+([a-z_]+)/gi)]
        .map((m) => m[1].toLowerCase());

    check("C9e the store writes ONLY deposit_incidents and " +
        "deposit_incident_audit",
        writtenTables.length > 0 &&
        writtenTables.every((t) =>
            t === "deposit_incidents" || t === "deposit_incident_audit"),
        [...new Set(writtenTables)].join(","));

    check("C9f the store never deletes or truncates",
        !/\bDELETE\b|\bTRUNCATE\b/i.test(storeCode));

    check("C9g the store never reads a wallet, ledger, escrow, " +
        "withdrawal, payment-event or intent table",
        !/FROM\s+(wallets|wallet_transactions|escrows|withdrawals|payment_events|deposit_intents)\b/i
            .test(storeCode));

    check("C9h the audit insert is on the transaction's own client, " +
        "before the COMMIT, in every state change",
        /insertAudit\(client,/.test(storeCode) &&
        !/db\.query\(\s*`[^`]*INSERT\s+INTO\s+deposit_incident_audit/
            .test(storeCode));

    check("C9i retries are bounded by the contract's constant, with " +
        "a full ROLLBACK before each",
        /attempt\s*<=\s*RETRY\.MAX_ATTEMPTS/.test(storeCode) &&
        /ROLLBACK/.test(storeCode));

    check("C9j the store is wired to nothing: no other server module " +
        "imports it",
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
                        /froms+"[^"]*DepositIncidentStore.js"/.test(read(rel)) &&
                        !rel.endsWith("DepositIncidentStore.js")) {
                        hits.push(rel);
                    }
                }
            };
            walk("server");
            return hits.length === 0;
        })());
}

// ============================================================
section("C10. the detector's enrichment is additive");
// ============================================================

{
    const detector = read("server/reconciliation/DepositReconciliation.js");
    const code = withoutComments(detector);

    check("C10a every existing detail string is unchanged",
        detector.includes("detail: String(row.id)") &&
        detector.includes("`${row.n} rows for one external payment`") &&
        detector.includes("detail: `event=${row.event_amount} `") &&
        detector.includes("+ `ledger=${row.ledger_amount}`") &&
        detector.includes('detail: "event user differs from intent user"') &&
        detector.includes("`${row.attempt_count} attempts, ceiling `"));

    check("C10b the original finding fields are still all there",
        /code,\s*severity: DEPOSIT_SEVERITY\[code\] \|\| "WARNING",\s*userId,\s*eventId,\s*intentId,\s*detail,/
            .test(code));

    check("C10c the structured fields are present",
        ["ledgerEntryId", "eventAmount", "ledgerAmount",
            "externalProvider", "externalId", "rowCount",
            "eventUserId", "intentUserId"]
            .every((f) => new RegExp(`\\b${f}\\b`).test(code)));

    check("C10d the detector still only reads: no INSERT, UPDATE or " +
        "DELETE, and no wallet or recovery import",
        !/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i
            .test(code) &&
        !/WalletService|PaymentCreditProcessor/.test(code));

    check("C10e amounts go through String(), never Number()",
        /decimalString/.test(code) && !/\bNumber\s*\(/.test(code));
}

// ============================================================
section("C11. migration 035 and the frozen migrations");
// ============================================================

{
    const m035 = withoutComments(read(
        "database/migrations/035_deposit_incident_user_fk_relax.sql")
        .replace(/^--.*$/gm, ""));

    const drops = [...m035.matchAll(
        /DROP\s+CONSTRAINT\s+(IF\s+EXISTS\s+)?(\w+)/gi)];

    check("C11a 035 drops exactly the three user-evidence foreign keys",
        JSON.stringify(drops.map((d) => d[2]).sort()) === JSON.stringify([
            "deposit_incidents_affected_user_fk",
            "deposit_incidents_event_user_fk",
            "deposit_incidents_intent_user_fk"]));

    check("C11b it has no IF EXISTS on a drop: an unexpected schema " +
        "fails the migration",
        drops.every((d) => d[1] === undefined) &&
        /RAISE EXCEPTION/.test(m035));

    check("C11c it touches no operator foreign key, subject foreign key, " +
        "CHECK, index, trigger or column",
        !/acknowledged_by_fk|resolved_by_fk|audit_actor_fk|_event_fk|_ledger_fk|_intent_fk|previous_fk/
            .test(m035.replace(/deposit_incidents_(affected|event|intent)_user_fk/g, "")) &&
        !/DROP\s+(TABLE|COLUMN|INDEX|TRIGGER)|ADD\s+CONSTRAINT|ALTER\s+COLUMN|CREATE\s+/i
            .test(m035));

    const sha = (relative) => crypto.createHash("sha256")
        .update(fs.readFileSync(path.join(ROOT, relative)))
        .digest("hex");

    check("C11d migrations 033 and 034 are unchanged",
        sha("database/migrations/033_deposit_disposition_subject.sql")
            .startsWith("0df65908") &&
        sha("database/migrations/034_deposit_incidents.sql")
            .startsWith("8b7ae0da"));
}

// ============================================================
section("C12. bounded processing - the two limits (CP652, decision D6)");
// ============================================================

{
    const ok = (o) => C.screenBounds(o);

    check("C12a valid limits are accepted exactly as given",
        ok({ maxFindings: 1, budgetMs: 1 }).ok &&
        ok({ maxFindings: 500, budgetMs: 250.5 }).maxFindings === 500 &&
        ok({ maxFindings: 500, budgetMs: 250.5 }).budgetMs === 250.5);

    const badCounts = [undefined, null, 0, -1, -0.5, NaN, Infinity,
        -Infinity, 1.5, "5", true, {}, [], 2 ** 53];

    check("C12b maxFindings is refused unless a positive integer",
        badCounts.every((v) => ok({ maxFindings: v, budgetMs: 100 }).ok
            === false &&
            /maxFindings/.test(ok({ maxFindings: v, budgetMs: 100 })
                .message)),
        badCounts.filter((v) => ok({ maxFindings: v, budgetMs: 100 }).ok)
            .map(String).join(","));

    const badBudgets = [undefined, null, 0, -1, -0.5, NaN, Infinity,
        -Infinity, "100", false, {}, []];

    check("C12c budgetMs is refused unless a positive finite number",
        badBudgets.every((v) => ok({ maxFindings: 5, budgetMs: v }).ok
            === false &&
            /budgetMs/.test(ok({ maxFindings: 5, budgetMs: v }).message)),
        badBudgets.filter((v) => ok({ maxFindings: 5, budgetMs: v }).ok)
            .map(String).join(","));

    check("C12d NO defaults exist: neither limit may be omitted, and " +
        "calling with nothing at all is refused",
        ok().ok === false && ok({}).ok === false &&
        ok({ maxFindings: 5 }).ok === false &&
        ok({ budgetMs: 100 }).ok === false);

    check("C12e the store exports the bounded batch and no module " +
        "calls it (it is wired to nothing)",
        /export async function recordIncidentObservationsBounded/
            .test(read("server/reconciliation/DepositIncidentStore.js")) &&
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
                        /recordIncidentObservationsBounded/
                            .test(read(rel)) &&
                        !rel.endsWith("DepositIncidentStore.js")) {
                        hits.push(rel);
                    }
                }
            };
            walk("server");
            return hits.length === 0;
        })());
}

// ============================================================
section("C13. bounded detection metadata (CP656)");
// ============================================================

{
    const NAMES = ["A", "B", "C"];
    const good = (over = {}) => ({
        outcome: "INCOMPLETE", complete: false, limit: "DETECTION_CAP",
        failed: [], overflowed: ["B"], detectorsRun: 3, detectorsTotal: 3,
        detectors: Object.fromEntries(NAMES.map((n) => [n, {
            ok: true, returned: 1, overflow: n === "B", limit: 1,
            failure: null }])), ...over });

    check("C13a the detection outcomes and limit are named and the " +
        "detection limit is not a processing limit",
        JSON.stringify(Object.values(C.DETECTION_OUTCOME).sort()) ===
            JSON.stringify(["COMPLETE", "DETECTION_FAILED", "INCOMPLETE"]) &&
        C.DETECTION_LIMIT.DETECTION_CAP === "DETECTION_CAP" &&
        !Object.values(C.BOUNDED_LIMIT).includes("DETECTION_CAP"));

    check("C13b coherent metadata is accepted: incomplete by overflow, " +
        "complete, and a failed detector",
        C.screenDetectionMetadata(good()).ok &&
        C.screenDetectionMetadata(good({ outcome: "COMPLETE",
            complete: true, limit: null, overflowed: [],
            detectors: Object.fromEntries(NAMES.map((n) => [n, {
                ok: true, returned: 1, overflow: false, limit: 1,
                failure: null }])) })).ok &&
        C.screenDetectionMetadata(good({ failed: ["C"], overflowed: [],
            detectorsRun: 2, limit: null,
            detectors: Object.fromEntries(NAMES.map((n) => [n, {
                ok: n !== "C", returned: n === "C" ? 0 : 1,
                overflow: false, limit: 1,
                failure: n === "C" ? "QUERY_FAILED" : null }])) })).ok);

    const bad = [
        ["complete true despite an overflow", good({ complete: true })],
        ["outcome says COMPLETE despite an overflow",
            good({ outcome: "COMPLETE" })],
        ["the limit missing despite an overflow", good({ limit: null })],
        ["a processing limit instead of DETECTION_CAP",
            good({ limit: "MAX_FINDINGS" })],
        ["detectorsRun not total minus failed", good({ detectorsRun: 2 })],
        ["a name both failed and overflowed",
            good({ failed: ["B"], detectorsRun: 2 })],
        ["failed not an array", good({ failed: "B" })],
        ["null", null], ["a number", 5]
    ];

    check("C13c anything self-contradictory or malformed is refused",
        bad.every(([, meta]) => C.screenDetectionMetadata(meta).ok === false),
        bad.filter(([, meta]) => C.screenDetectionMetadata(meta).ok)
            .map(([label]) => label).join(" | "));
}

console.log(
    `\n  ${passed} passed, ${failed} failed, 0 skipped\n`
);

process.exit(failed > 0 ? 1 : 0);
