// ============================================================
// DEPOSIT INCIDENT CONTRACT - CP639 (Phase B)
// ============================================================
//
// The PURE half of the deposit incident store: vocabulary, key and
// hash derivation, screening of a detector finding into an incident
// row, screening of an operator's words, the operator-facing column
// allowlist, and the classification of PostgreSQL errors.
//
// It imports no database and no service and issues no query, so
// everything here is testable without PostgreSQL. DepositIncidentStore
// is the half that talks to the database; this file is what it is
// allowed to say.
//
// ---- WHAT IT IS NOT ----
//
// It moves no money, reads no wallet and decides nothing about which
// record is right. An incident RECORDS that two records disagree.
// It says nothing about payment finality, credit, or whether any
// deposit rail is enabled.
//
// ---- THE KEY ----
//
//     incident::<SUBJECT_KIND>::<SUBJECT_REF>::<INCIDENT_TYPE>
//
// SUBJECT_REF is the record's own UUID for an internal subject. For an
// external payment identity it is
//
//     EXT_PAYMENT::v1:<64 lowercase hex>
//
// where the hex is SHA-256 over
//
//     4-byte big-endian length of the provider's UTF-8 bytes
//     || the provider's UTF-8 bytes
//     || the external id's UTF-8 bytes
//
// This is the encoding migration 034 recomputes in
// deposit_incidents_external_hash_matches. The two must agree byte
// for byte: the integration test proves it by letting the database
// refuse a row whose hash this module got wrong.
//
// No raw provider id, no user id and no amount is ever part of a key.

import crypto from "node:crypto";

import {
    NEVER_VISIBLE_FIELDS
} from "./ReviewIntegrityContract.js";


// ------------------------------------------------------------
// vocabulary (mirrors migration 034's CHECK constraints)
// ------------------------------------------------------------

export const INCIDENT_TYPE = Object.freeze({
    DEPOSIT_CREDITED_WITHOUT_LEDGER: "DEPOSIT_CREDITED_WITHOUT_LEDGER",
    DEPOSIT_LEDGER_WITHOUT_EVENT: "DEPOSIT_LEDGER_WITHOUT_EVENT",
    DEPOSIT_DOUBLE_CREDIT: "DEPOSIT_DOUBLE_CREDIT",
    DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT:
        "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT",
    DEPOSIT_AMOUNT_MISMATCH: "DEPOSIT_AMOUNT_MISMATCH",
    DEPOSIT_USER_MISMATCH: "DEPOSIT_USER_MISMATCH"
});

export const INCIDENT_CLASS = Object.freeze({
    MONEY: "MONEY",
    INTEGRITY: "INTEGRITY"
});

export const INCIDENT_SEVERITY = Object.freeze({
    INFO: "INFO",
    WARNING: "WARNING",
    HIGH: "HIGH",
    CRITICAL: "CRITICAL"
});

export const INCIDENT_STATUS = Object.freeze({
    OPEN: "OPEN",
    ACKNOWLEDGED: "ACKNOWLEDGED",
    RESOLVED: "RESOLVED"
});

export const SUBJECT_KIND = Object.freeze({
    PAYMENT_EVENT: "PAYMENT_EVENT",
    LEDGER_ENTRY: "LEDGER_ENTRY",
    DEPOSIT_INTENT: "DEPOSIT_INTENT",
    EXTERNAL_PAYMENT_IDENTITY: "EXTERNAL_PAYMENT_IDENTITY"
});

/** The closed vocabulary. None of these words means "approved". */
export const RESOLUTION_REASON = Object.freeze({
    FALSE_POSITIVE: "FALSE_POSITIVE",
    REMEDIATED_EXTERNALLY: "REMEDIATED_EXTERNALLY",
    SUPERSEDED: "SUPERSEDED",
    DUPLICATE: "DUPLICATE"
});

export const AUDIT_ACTION = Object.freeze({
    OPEN: "OPEN",
    ACKNOWLEDGE: "ACKNOWLEDGE",
    RESOLVE: "RESOLVE"
});

/**
 * What each type names, and how it is classed. The class and the
 * severity are a function of the TYPE and never a free choice: the
 * schema checks the class, and the severity is fixed at open (it is
 * immutable, so a later observation cannot escalate it).
 *
 * The severities equal DEPOSIT_SEVERITY in DepositReconciliation.js;
 * this module cannot import that one (it builds a database pool), so
 * the test asserts they agree.
 */
export const TYPE_SPEC = Object.freeze({
    [INCIDENT_TYPE.DEPOSIT_CREDITED_WITHOUT_LEDGER]: Object.freeze({
        subjectKind: SUBJECT_KIND.PAYMENT_EVENT,
        incidentClass: INCIDENT_CLASS.MONEY,
        severity: INCIDENT_SEVERITY.CRITICAL
    }),
    [INCIDENT_TYPE.DEPOSIT_LEDGER_WITHOUT_EVENT]: Object.freeze({
        subjectKind: SUBJECT_KIND.LEDGER_ENTRY,
        incidentClass: INCIDENT_CLASS.MONEY,
        severity: INCIDENT_SEVERITY.CRITICAL
    }),
    [INCIDENT_TYPE.DEPOSIT_DOUBLE_CREDIT]: Object.freeze({
        subjectKind: SUBJECT_KIND.EXTERNAL_PAYMENT_IDENTITY,
        incidentClass: INCIDENT_CLASS.MONEY,
        severity: INCIDENT_SEVERITY.CRITICAL
    }),
    [INCIDENT_TYPE.DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT]:
        Object.freeze({
            subjectKind: SUBJECT_KIND.DEPOSIT_INTENT,
            incidentClass: INCIDENT_CLASS.INTEGRITY,
            severity: INCIDENT_SEVERITY.WARNING
        }),
    [INCIDENT_TYPE.DEPOSIT_AMOUNT_MISMATCH]: Object.freeze({
        subjectKind: SUBJECT_KIND.PAYMENT_EVENT,
        incidentClass: INCIDENT_CLASS.MONEY,
        severity: INCIDENT_SEVERITY.CRITICAL
    }),
    [INCIDENT_TYPE.DEPOSIT_USER_MISMATCH]: Object.freeze({
        subjectKind: SUBJECT_KIND.PAYMENT_EVENT,
        incidentClass: INCIDENT_CLASS.MONEY,
        severity: INCIDENT_SEVERITY.CRITICAL
    })
});

/** Stable refusal codes. Safe to return to an authenticated caller. */
export const STORE_ERROR = Object.freeze({
    INVALID_FINDING: "INVALID_FINDING",
    INCIDENT_NOT_FOUND: "INCIDENT_NOT_FOUND",
    INVALID_ACTOR: "INVALID_ACTOR",
    INVALID_STATUS: "INVALID_STATUS",
    INVALID_REASON: "INVALID_REASON",
    INVALID_EVIDENCE_REFERENCE: "INVALID_EVIDENCE_REFERENCE",
    INVALID_NOTE: "INVALID_NOTE",
    INVALID_CORRELATION_ID: "INVALID_CORRELATION_ID",
    INVALID_KEYS: "INVALID_KEYS",
    STALE_INCIDENT_STATE: "STALE_INCIDENT_STATE",
    DUPLICATE_AUDIT: "DUPLICATE_AUDIT",
    CONTENTION_EXHAUSTED: "CONTENTION_EXHAUSTED"
});

/** What a successful observation did. */
export const OBSERVATION_OUTCOME = Object.freeze({
    OPENED: "OPENED",
    OBSERVED: "OBSERVED",
    RECURRED: "RECURRED"
});

/** How a batch ended. */
export const BATCH_STATUS = Object.freeze({
    /** Nothing to store. */
    CLEAN: "CLEAN",
    /**
     * Every finding was stored - including a batch where some were
     * stored and others refused by the data rules (skipped), provided
     * none failed. A skipped finding alone never makes a batch PARTIAL.
     */
    FINDINGS_RECORDED: "FINDINGS_RECORDED",
    /** At least one stored and at least one failed. */
    PARTIAL: "PARTIAL",
    /**
     * Findings were attempted, NONE was stored, none failed, and at
     * least one was skipped (refused by the data rules): nothing is
     * wrong with the store, and nothing was recorded.
     */
    NOTHING_STORED: "NOTHING_STORED",
    /** None stored and at least one failed. */
    PERSISTENCE_FAILURE: "PERSISTENCE_FAILURE",
    /**
     * BOUNDED processing only (decision D6): the count or time limit
     * was reached and findings remain UNPROCESSED, with no failure
     * among the ones that were processed. It is never CLEAN,
     * NOTHING_STORED or FINDINGS_RECORDED, because those describe a
     * batch that was processed in full. A failure outranks it (see
     * batchStatus); the incompleteness is then still carried by
     * `truncated`, `limit` and `remaining` on the result.
     */
    INCOMPLETE: "INCOMPLETE"
});

/** Which limit stopped a bounded batch. */
export const BOUNDED_LIMIT = Object.freeze({
    MAX_FINDINGS: "MAX_FINDINGS",
    TIME_BUDGET: "TIME_BUDGET"
});

/**
 * What bounded DETECTION reports when a detector overflowed (CP656). It is
 * deliberately NOT a BOUNDED_LIMIT: that one says findings were detected
 * and not processed (`remaining`); this one says findings may exist that
 * were never detected. The two are reported separately and never merged.
 */
export const DETECTION_LIMIT = Object.freeze({
    DETECTION_CAP: "DETECTION_CAP"
});

/** How a bounded detection ended. */
export const DETECTION_OUTCOME = Object.freeze({
    COMPLETE: "COMPLETE",
    INCOMPLETE: "INCOMPLETE",
    DETECTION_FAILED: "DETECTION_FAILED"
});

export const LIMITS = Object.freeze({
    DETAIL: 200,
    NOTE: 500,
    SOURCE: 60,
    CORRELATION_ID: 80,
    PROVIDER: 30,
    EXTERNAL_ID: 255,
    EVIDENCE_REFERENCE: 80,
    DEFAULT_PAGE_SIZE: 50,
    MAX_PAGE_SIZE: 200,
    MAX_OFFSET: 100_000
});

/**
 * The only unique-index conflicts that may be retried (decision D12):
 * the three that two overlapping observers of one key can produce.
 * Matched by EXACT name, never by substring, and only together with
 * SQLSTATE 23505.
 */
export const RETRY = Object.freeze({
    MAX_ATTEMPTS: 3,
    INDEXES: Object.freeze([
        "idx_deposit_incidents_live",
        "idx_deposit_incidents_occurrence",
        "idx_deposit_incidents_successor"
    ]),
    AUDIT_KEY_INDEX: "idx_deposit_incident_audit_key"
});

/** The operator foreign keys: an actor must be a real user. */
export const ACTOR_FOREIGN_KEYS = Object.freeze([
    "deposit_incidents_acknowledged_by_fk",
    "deposit_incidents_resolved_by_fk",
    "deposit_incident_audit_actor_fk"
]);


// ------------------------------------------------------------
// shapes
// ------------------------------------------------------------

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const AMOUNT_DIGITS = /^[0-9]{1,19}$/;

/**
 * <SYSTEM>:<ID> - the format decision D4 approved. The set of systems
 * is NOT enumerated anywhere: which evidence systems are acceptable is
 * not decided. Identical to the CHECK in migration 034.
 */
const EVIDENCE_REFERENCE =
    /^[A-Z][A-Z0-9_]{1,15}:[A-Za-z0-9._-]{1,64}$/;

export const isUuid = (value) =>
    typeof value === "string" && UUID_SHAPE.test(value);

export const isIncidentType = (value) =>
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(TYPE_SPEC, value);

export const isResolutionReason = (value) =>
    typeof value === "string" &&
    Object.values(RESOLUTION_REASON).includes(value);

export const isEvidenceReference = (value) =>
    typeof value === "string" &&
    value.length <= LIMITS.EVIDENCE_REFERENCE &&
    EVIDENCE_REFERENCE.test(value);

const hasNul = (value) => value.includes("\u0000");

/** Truncated to `max` CHARACTERS (code points), never mid-pair. */
function bounded(value, max) {
    return Array.from(value).slice(0, max).join("");
}

/**
 * The finding's source name: a non-blank string of at most 60
 * characters (the column width), no NUL. Over-long is REFUSED, never
 * cut: a silently shortened identifier can make two sources look alike.
 */
export function screenSource(source) {

    return typeof source === "string" && source.trim() !== "" &&
        !hasNul(source) &&
        Array.from(source).length <= LIMITS.SOURCE
        ? { ok: true, value: source }
        : { ok: false, reason: STORE_ERROR.INVALID_FINDING };

}

/**
 * A correlation id: absent, or a string of at most 80 characters (the
 * column width), no NUL. Over-long is REFUSED, never cut. The same
 * screen serves an observation, an acknowledgement and a resolution.
 */
export function screenCorrelationId(correlationId) {

    if (correlationId === null || correlationId === undefined) {
        return { ok: true, value: null };
    }

    return typeof correlationId === "string" &&
        !hasNul(correlationId) &&
        Array.from(correlationId).length <= LIMITS.CORRELATION_ID
        ? { ok: true, value: correlationId }
        : { ok: false, reason: STORE_ERROR.INVALID_CORRELATION_ID };

}

/** A non-blank string of at most `max` characters, no NUL. */
function isCleanText(value, max) {
    return typeof value === "string" &&
        value.trim() !== "" &&
        !hasNul(value) &&
        Array.from(value).length <= max;
}


// ------------------------------------------------------------
// the external identity hash and the key
// ------------------------------------------------------------

/**
 * SHA-256 of the length-prefixed (provider, external id) pair, as 64
 * lowercase hex characters. See the header for the exact encoding.
 *
 * @throws {Error} for a pair that is not storable
 */
export function externalIdentityHash(provider, externalId) {

    if (!isCleanText(provider, LIMITS.PROVIDER) ||
        !isCleanText(externalId, LIMITS.EXTERNAL_ID)) {
        throw new Error("externalIdentityHash: not a storable pair");
    }

    const providerBytes = Buffer.from(provider, "utf8");
    const length = Buffer.alloc(4);

    length.writeUInt32BE(providerBytes.length, 0);

    return crypto.createHash("sha256")
        .update(Buffer.concat([
            length, providerBytes, Buffer.from(externalId, "utf8")
        ]))
        .digest("hex");

}

/** EXT_PAYMENT::v1:<hash> - the subject ref of an external identity. */
export const externalSubjectRef = (hash) => `EXT_PAYMENT::v1:${hash}`;

export const deriveIncidentKey = ({ incidentType, subjectKind,
    subjectRef }) =>
    `incident::${subjectKind}::${subjectRef}::${incidentType}`;

/** audit::<incident id>::<ACTION>, as migration 034 checks it. */
export const deriveAuditKey = (incidentId, action) =>
    `audit::${incidentId}::${action}`;


// ------------------------------------------------------------
// screening a detector finding
// ------------------------------------------------------------

const refuse = () => ({ ok: false, reason: STORE_ERROR.INVALID_FINDING });

const amountOrNull = (value) => {
    if (value === null || value === undefined) {
        return { ok: true, value: null };
    }
    // A string, never a number: BIGINT can exceed 2^53.
    return typeof value === "string" && AMOUNT_DIGITS.test(value)
        ? { ok: true, value }
        : { ok: false };
};

/**
 * Turns one DepositReconciliation finding into the row an incident is
 * stored as, or refuses it.
 *
 * Everything is VALIDATED, nothing is trusted: a finding that names a
 * subject of the wrong shape, a malformed amount, a one-row "double
 * credit" or a user mismatch missing either user is refused here,
 * before PostgreSQL sees it. Class and severity come from the TYPE.
 *
 * @returns {{ok: true, row: object} | {ok: false, reason: string}}
 */
export function screenFinding(finding, { source, correlationId = null } = {}) {

    if (!finding || typeof finding !== "object" ||
        !isIncidentType(finding.code)) {
        return refuse();
    }

    // Refused, not truncated: an over-long source or correlation id is
    // a malformed finding context, and a silently shortened identifier
    // could make two different ones look alike.
    const screenedSource = screenSource(source);
    const screenedCorrelation = screenCorrelationId(correlationId);

    if (!screenedSource.ok || !screenedCorrelation.ok) {
        return refuse();
    }

    const type = finding.code;
    const spec = TYPE_SPEC[type];

    const row = {
        incident_key: null,
        incident_type: type,
        incident_class: spec.incidentClass,
        severity: spec.severity,
        subject_kind: spec.subjectKind,
        subject_payment_event_id: null,
        subject_ledger_entry_id: null,
        subject_deposit_intent_id: null,
        subject_external_provider: null,
        subject_external_id: null,
        subject_external_hash: null,
        affected_user_id: null,
        event_user_id: null,
        intent_user_id: null,
        detected_event_amount: null,
        detected_ledger_amount: null,
        detected_row_count: null,
        detected_detail: null,
        source: screenedSource.value,
        correlation_id: screenedCorrelation.value
    };

    // ---- the subject, and the evidence that belongs to this type ----
    let subjectRef;

    const eventAmount = amountOrNull(finding.eventAmount);
    const ledgerAmount = amountOrNull(finding.ledgerAmount);

    if (!eventAmount.ok || !ledgerAmount.ok) {
        return refuse();
    }

    switch (type) {

    case INCIDENT_TYPE.DEPOSIT_CREDITED_WITHOUT_LEDGER:
    case INCIDENT_TYPE.DEPOSIT_AMOUNT_MISMATCH:
    case INCIDENT_TYPE.DEPOSIT_USER_MISMATCH:

        if (!isUuid(finding.eventId)) {
            return refuse();
        }

        row.subject_payment_event_id = finding.eventId;
        subjectRef = finding.eventId;

        if (type !== INCIDENT_TYPE.DEPOSIT_USER_MISMATCH) {
            row.detected_event_amount = eventAmount.value;
        }

        if (type === INCIDENT_TYPE.DEPOSIT_AMOUNT_MISMATCH) {
            row.detected_ledger_amount = ledgerAmount.value;
        }

        break;

    case INCIDENT_TYPE.DEPOSIT_LEDGER_WITHOUT_EVENT:

        if (!isUuid(finding.ledgerEntryId)) {
            return refuse();
        }

        row.subject_ledger_entry_id = finding.ledgerEntryId;
        row.detected_ledger_amount = ledgerAmount.value;
        subjectRef = finding.ledgerEntryId;

        break;

    case INCIDENT_TYPE.DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT:

        if (!isUuid(finding.intentId)) {
            return refuse();
        }

        row.subject_deposit_intent_id = finding.intentId;
        subjectRef = finding.intentId;

        break;

    case INCIDENT_TYPE.DEPOSIT_DOUBLE_CREDIT:

        if (!isCleanText(finding.externalProvider, LIMITS.PROVIDER) ||
            !isCleanText(finding.externalId, LIMITS.EXTERNAL_ID) ||
            !Number.isInteger(finding.rowCount) ||
            finding.rowCount < 2) {
            return refuse();
        }

        row.subject_external_provider = finding.externalProvider;
        row.subject_external_id = finding.externalId;
        row.subject_external_hash = externalIdentityHash(
            finding.externalProvider, finding.externalId);
        row.detected_row_count = finding.rowCount;
        subjectRef = externalSubjectRef(row.subject_external_hash);

        break;

    default:
        return refuse();

    }

    // ---- user evidence (D5; plain UUIDs, no foreign key since 035) ----
    if (type === INCIDENT_TYPE.DEPOSIT_USER_MISMATCH) {

        if (!isUuid(finding.eventUserId) ||
            !isUuid(finding.intentUserId)) {
            return refuse();
        }

        row.event_user_id = finding.eventUserId;
        row.intent_user_id = finding.intentUserId;

    } else if (finding.userId !== null && finding.userId !== undefined) {

        if (!isUuid(finding.userId)) {
            return refuse();
        }

        row.affected_user_id = finding.userId;

    }

    // ---- the free-text detail: stored for the operator's INTERNAL
    //      use, bounded, and never projected (decision D11) ----
    if (finding.detail !== null && finding.detail !== undefined) {

        if (typeof finding.detail !== "string" || hasNul(finding.detail)) {
            return refuse();
        }

        row.detected_detail = bounded(finding.detail, LIMITS.DETAIL);

    }

    row.incident_key = deriveIncidentKey({
        incidentType: type,
        subjectKind: spec.subjectKind,
        subjectRef
    });

    return { ok: true, row };

}

/** The bounded text a repeated observation may record. */
export function observationDetail(finding) {
    return typeof finding?.detail === "string" && !hasNul(finding.detail)
        ? bounded(finding.detail, LIMITS.DETAIL)
        : null;
}


// ------------------------------------------------------------
// screening an operator's words
// ------------------------------------------------------------

/** A note: absent, or a clean string of at most 500 characters. */
export function screenNote(note) {

    if (note === null || note === undefined) {
        return { ok: true, value: null };
    }

    if (typeof note !== "string" || hasNul(note) ||
        Array.from(note).length > LIMITS.NOTE) {
        return { ok: false, reason: STORE_ERROR.INVALID_NOTE };
    }

    const trimmed = note.trim();

    return { ok: true, value: trimmed === "" ? null : trimmed };

}


// ------------------------------------------------------------
// what an operator may see (decision D11)
// ------------------------------------------------------------
//
// An explicit COLUMN list, used in every SELECT and RETURNING. There
// is no SELECT * and no RETURNING * anywhere in the store, so a column
// added to the table later is invisible until it is added HERE.
//
// Deliberately NOT in it:
//   subject_external_provider, subject_external_id   raw payment identity
//   detected_event_amount, detected_ledger_amount    amounts
//   detected_detail, last_observed_detail            free text that can
//                                                    contain amounts
//
// subject_external_hash IS in it: it is a derived pointer that is
// already part of the incident key, and it is what tells two double
// credits apart.

export const INCIDENT_PUBLIC_FIELDS = Object.freeze([
    "id", "incident_key", "occurrence_number",
    "previous_incident_id", "previous_occurrence_number",
    "incident_type", "incident_class", "severity", "status",
    "subject_kind", "subject_payment_event_id",
    "subject_ledger_entry_id", "subject_deposit_intent_id",
    "subject_external_hash",
    "affected_user_id", "event_user_id", "intent_user_id",
    "detected_row_count",
    "source", "correlation_id",
    "observation_count", "last_observed_at",
    "acknowledged_at", "acknowledged_by", "acknowledgement_note",
    "resolved_at", "resolved_by", "resolution_note",
    "resolution_reason", "evidence_reference",
    "opened_at", "created_at", "updated_at"
]);

export const INCIDENT_PUBLIC_COLUMNS = INCIDENT_PUBLIC_FIELDS.join(", ");

export const AUDIT_PUBLIC_FIELDS = Object.freeze([
    "id", "audit_key", "incident_id", "action",
    "previous_status", "new_status", "actor_type", "actor_id",
    "reason", "evidence_reference", "note", "correlation_id",
    "occurred_at"
]);

export const AUDIT_PUBLIC_COLUMNS = AUDIT_PUBLIC_FIELDS.join(", ");

/** Incident columns that must never reach an operator. */
export const INCIDENT_HIDDEN_FIELDS = Object.freeze([
    "subject_external_provider",
    "subject_external_id",
    "detected_event_amount",
    "detected_ledger_amount",
    "detected_detail",
    "last_observed_detail"
]);

const normalised = (name) => String(name).toLowerCase().replace(/_/g, "");

const HIDDEN_NORMALISED = new Set([
    ...INCIDENT_HIDDEN_FIELDS.map(normalised),
    // The existing contract's forbidden names stay forbidden here too.
    ...NEVER_VISIBLE_FIELDS.map(normalised)
]);

/** The forbidden key a record exposes, or null. */
export function exposesHiddenIncidentField(record) {

    if (record === null || typeof record !== "object") {
        return null;
    }

    for (const key of Object.keys(record)) {
        if (HIDDEN_NORMALISED.has(normalised(key))) {
            return key;
        }
    }

    return null;

}


// ------------------------------------------------------------
// classifying PostgreSQL errors
// ------------------------------------------------------------

/**
 * A unique-index race this store may retry: SQLSTATE 23505 on one of
 * the three approved indexes, matched by EXACT name.
 */
export const isRetryableRace = (error) =>
    Boolean(error) && error.code === "23505" &&
    RETRY.INDEXES.includes(error.constraint);

/** The deterministic audit-key collision. Never retried. */
export const isDuplicateAuditKey = (error) =>
    Boolean(error) && error.code === "23505" &&
    error.constraint === RETRY.AUDIT_KEY_INDEX;

/** 23503 on one of the operator foreign keys. */
export const isActorForeignKeyViolation = (error) =>
    Boolean(error) && error.code === "23503" &&
    ACTOR_FOREIGN_KEYS.includes(error.constraint);

/**
 * "This row is not acceptable": SQLSTATE class 22 (data exception) or
 * 23 (integrity violation) - EXCEPT the two that mean something else:
 *
 *   23505  a unique violation: a race (retried) or an unexpected
 *          constraint (a failure), never "bad data"
 *   23001  restrict_violation, which is how migration 034's TRIGGERS
 *          report a broken invariant - a defect, never to be skipped
 *
 * Anything else (a dropped connection, 40001, 40P01, a missing table)
 * is the STORE failing, and is not this.
 */
export const isRefusedByData = (error) => {

    const code = String(error?.code ?? "");

    // SQLSTATE characters are digits AND capital letters (22P02).
    return /^(22|23)[0-9A-Z]{3}$/.test(code) &&
        code !== "23505" && code !== "23001";

};


// ------------------------------------------------------------
// batch status
// ------------------------------------------------------------

/**
 * The status of a batch from its counters.
 *
 *   some stored, some failed                       PARTIAL
 *   none stored, some failed                       PERSISTENCE_FAILURE
 *   findings REMAIN unprocessed (bounded run),
 *     none failed                                  INCOMPLETE
 *   zero findings                                  CLEAN
 *   none stored, none failed, some skipped         NOTHING_STORED
 *   otherwise (stored, none failed - whether or
 *     not some others were skipped)                FINDINGS_RECORDED
 *
 * Skipped (refused) findings alone never make a batch PARTIAL.
 *
 * `remaining` is the number of findings a BOUNDED run did not start. It
 * defaults to 0, so every existing caller is unchanged. A failure
 * outranks incompleteness: PARTIAL and PERSISTENCE_FAILURE are already
 * "not clean" statuses and must keep alarming, and the result still
 * reports `remaining` and `truncated`. Findings that remain make the
 * batch INCOMPLETE and never CLEAN, NOTHING_STORED or FINDINGS_RECORDED,
 * whatever the processed ones looked like.
 */
export function batchStatus({ attempted, opened, observed, recurred,
    skipped = 0, failed, remaining = 0 }) {

    const stored = opened + observed + recurred;

    if (failed > 0) {
        return stored > 0
            ? BATCH_STATUS.PARTIAL
            : BATCH_STATUS.PERSISTENCE_FAILURE;
    }

    if (remaining > 0) {
        return BATCH_STATUS.INCOMPLETE;
    }

    if (stored === 0 && skipped > 0) {
        return BATCH_STATUS.NOTHING_STORED;
    }

    return attempted > 0
        ? BATCH_STATUS.FINDINGS_RECORDED
        : BATCH_STATUS.CLEAN;

}

// ------------------------------------------------------------
// bounded processing (decision D6)
// ------------------------------------------------------------

/**
 * Screens the two limits of a bounded batch. BOTH must be supplied: there
 * are deliberately NO defaults, because the numbers are not decided and a
 * default would quietly become a policy.
 *
 *   maxFindings  a positive safe INTEGER (a count of findings)
 *   budgetMs     a positive FINITE number of milliseconds
 *
 * Anything else - missing, zero, negative, fractional (for the count),
 * NaN, Infinity, a numeric string, a boolean, null - is refused with a
 * message naming the field.
 *
 * @returns {{ok: true, maxFindings: number, budgetMs: number}
 *          | {ok: false, message: string}}
 */
export function screenBounds({ maxFindings, budgetMs } = {}) {

    if (typeof maxFindings !== "number" ||
        !Number.isSafeInteger(maxFindings) || maxFindings <= 0) {
        return {
            ok: false,
            message: "maxFindings must be supplied as a positive integer"
        };
    }

    if (typeof budgetMs !== "number" ||
        !Number.isFinite(budgetMs) || budgetMs <= 0) {
        return {
            ok: false,
            message: "budgetMs must be supplied as a positive finite " +
                "number of milliseconds"
        };
    }

    return { ok: true, maxFindings, budgetMs };

}

// ------------------------------------------------------------
// bounded detection metadata (CP656)
// ------------------------------------------------------------

/**
 * Checks the `detection` object a BOUNDED detector returns, field by
 * field and against itself, so the adapter never builds a status on
 * metadata that contradicts itself:
 *
 *   complete          true only if nothing failed and nothing overflowed
 *   outcome           DETECTION_FAILED if no detector ran, COMPLETE if
 *                     complete, otherwise INCOMPLETE
 *   limit             DETECTION_CAP exactly when something overflowed
 *   failed/overflowed lists of detector names, disjoint
 *   detectorsRun      detectorsTotal - failed.length
 *   detectors         one entry per name, agreeing with both lists
 *
 * @returns {{ok: true} | {ok: false}}
 */
export function screenDetectionMetadata(detection) {

    const bad = { ok: false };

    if (detection === null || typeof detection !== "object") {
        return bad;
    }

    const { outcome, complete, limit, failed, overflowed, detectorsRun,
        detectorsTotal, detectors } = detection;

    const names = (list) => Array.isArray(list) &&
        list.every((n) => typeof n === "string" && n !== "") &&
        new Set(list).size === list.length;

    if (!Object.values(DETECTION_OUTCOME).includes(outcome) ||
        typeof complete !== "boolean" || !names(failed) ||
        !names(overflowed) || detectors === null ||
        typeof detectors !== "object" || Array.isArray(detectors) ||
        !Number.isSafeInteger(detectorsRun) ||
        !Number.isSafeInteger(detectorsTotal) || detectorsTotal <= 0) {
        return bad;
    }

    if (failed.some((n) => overflowed.includes(n)) ||
        Object.keys(detectors).length !== detectorsTotal ||
        detectorsRun !== detectorsTotal - failed.length ||
        detectorsRun < 0) {
        return bad;
    }

    if (complete !== (failed.length === 0 && overflowed.length === 0)) {
        return bad;
    }

    const expectedOutcome = detectorsRun === 0
        ? DETECTION_OUTCOME.DETECTION_FAILED
        : complete
            ? DETECTION_OUTCOME.COMPLETE
            : DETECTION_OUTCOME.INCOMPLETE;

    if (outcome !== expectedOutcome) {
        return bad;
    }

    if (limit !== (overflowed.length > 0
        ? DETECTION_LIMIT.DETECTION_CAP : null)) {
        return bad;
    }

    for (const [name, entry] of Object.entries(detectors)) {

        if (entry === null || typeof entry !== "object" ||
            typeof entry.ok !== "boolean" ||
            typeof entry.overflow !== "boolean" ||
            !Number.isSafeInteger(entry.returned) || entry.returned < 0) {
            return bad;
        }

        if (entry.ok === failed.includes(name) ||
            (entry.ok && entry.overflow) !== overflowed.includes(name)) {
            return bad;
        }

    }

    return { ok: true };

}

export default screenFinding;
