// ============================================================
// TRANSACTION MONITORING CONTRACT - CP249
// ============================================================
//
// The technical boundary a future monitoring system plugs
// into: what it is told about a money movement, what it may
// answer, and what its answer is allowed to cause.
//
// ---- IT CONTAINS NO RULES AND NO THRESHOLDS ----
//
// Not one. CP248 recorded every monitoring threshold as
// EXTERNAL_VERIFICATION_REQUIRED and CP249 keeps it that way,
// because a threshold is a risk decision that depends on the
// jurisdiction, the licence, the user base and the regulator -
// none of which this repository knows.
//
// A number invented here would be indistinguishable in the
// code from one a compliance officer set. That is the specific
// danger: not that the number is wrong, but that nobody can
// tell it was never right. `noThresholdPresent()` asserts the
// absence over this module's own source.
//
// CP249 Phase 7 searched the whole repository and found zero
// AML, velocity, suspicious-activity or risk-score thresholds
// in production code. The only numeric limits that exist are
// `MAX_ACTIVE_WITHDRAWALS = 3`, which bounds concurrent
// in-flight requests against a stuck rail and is an
// operational control rather than a risk decision about a
// person, and `UNITS_PER_USDT`, which is a unit scale.
//
// ---- WHAT A MONITORING RESULT MAY AND MAY NOT CAUSE ----
//
// May:   block a movement, hold it, require review, create
//        durable evidence, emit an operational alert.
//
// May NOT: decide that conduct is legally suspicious, decide
//        that a regulatory filing is required, decide that a
//        licence exists, decide that a jurisdiction permits
//        the activity, or - most importantly - ALLOW anything.
//
// That last one is the asymmetry the whole file is built
// around. A monitoring system is a brake. `CLEAR` means "this
// brake is not applying", not "proceed": permission comes from
// the compliance aggregate, and a CLEAR result with no
// compliance evidence still moves no money.
//
// ---- PURE ----
//
// node:crypto only. No database, no network, no filesystem, no
// environment, no clock of its own.

import { createHash } from "node:crypto";

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;

export const EXTERNAL_VERIFICATION_REQUIRED =
    "EXTERNAL_VERIFICATION_REQUIRED";

/** Measured: no monitoring engine exists in this repository. */
export const MONITORING_IMPLEMENTED = false;

/** The posture CP248 recorded and CP249 preserves. */
export const MONITORING_POSTURE = "NOT_CONFIGURED";

const ISSUED = new WeakSet();

const issue = (value) => {
    const frozen = Object.freeze(value);
    ISSUED.add(frozen);
    return frozen;
};


// ============================================================
// THE EVENT
// ============================================================
//
// What the monitoring system is told. Derived from what the
// platform actually holds, not from what a vendor might like:
// every field below corresponds to something this codebase can
// supply today, or is explicitly optional.

export const EVENT_FIELDS = Object.freeze([
    "eventId",
    "subjectId",
    "subjectKind",
    "action",
    "direction",
    "asset",
    "network",
    "amountUnits",
    "currency",
    "occurredAt",
    "destinationId",
    "reference",
    "matchId",
    "tournamentId",
    "accountAgeDays",
    "priorActivityCount",
    "providerReference"
]);

export const REQUIRED_EVENT_FIELDS = Object.freeze([
    "eventId",
    "subjectId",
    "action",
    "direction",
    "amountUnits",
    "occurredAt"
]);

export const DIRECTION = Object.freeze({
    INBOUND: "INBOUND",
    OUTBOUND: "OUTBOUND",
    INTERNAL: "INTERNAL"
});

/**
 * Fields a monitoring event may NEVER carry.
 *
 * Two groups, for two different reasons.
 *
 * Personal data, because a monitoring event is routed to an
 * external system and copied into alerts and logs. The
 * vendor's own record is where a date of birth belongs; here,
 * `subjectId` is an opaque handle the vendor resolves on its
 * side.
 *
 * Conclusions, because an event is an observation. An event
 * that carries `riskScore` has already answered the question
 * it was supposed to ask, and a caller who can set the score
 * can set the outcome.
 */
export const FORBIDDEN_EVENT_FIELDS = Object.freeze([
    "riskScore", "risk_score", "score",
    "clear", "cleared", "blocked", "suspicious",
    "decision", "verdict", "result", "outcome",
    "approved", "allowed", "permitted",
    "dateOfBirth", "date_of_birth", "dob",
    "fullName", "full_name", "legalName",
    "email", "emailAddress",
    "phone", "phoneNumber",
    "address", "homeAddress",
    "nationalId", "passportNumber", "ssn",
    "ipAddress", "ip_address",
    "apiKey", "api_key", "secret", "privateKey", "private_key",
    "password", "token", "accessToken",
    "walletPrivateKey", "mnemonic", "seedPhrase"
]);

export const EVENT_REFUSAL = Object.freeze({
    NOT_AN_OBJECT: "NOT_AN_OBJECT",
    UNKNOWN_FIELD: "UNKNOWN_FIELD",
    MISSING_FIELD: "MISSING_FIELD",
    INHERITED_FIELD: "INHERITED_FIELD",
    FORBIDDEN_FIELD: "FORBIDDEN_FIELD",
    NOT_A_STRING: "NOT_A_STRING",
    LABEL_NOT_CLEAN: "LABEL_NOT_CLEAN",
    LABEL_TOO_LONG: "LABEL_TOO_LONG",
    UNKNOWN_DIRECTION: "UNKNOWN_DIRECTION",
    UNKNOWN_ACTION: "UNKNOWN_ACTION",
    AMOUNT_NOT_INTEGER: "AMOUNT_NOT_INTEGER",
    AMOUNT_NOT_POSITIVE: "AMOUNT_NOT_POSITIVE",
    AMOUNT_NOT_SAFE: "AMOUNT_NOT_SAFE",
    COUNT_NOT_INTEGER: "COUNT_NOT_INTEGER",
    COUNT_NEGATIVE: "COUNT_NEGATIVE",
    TIMESTAMP_NOT_ISO: "TIMESTAMP_NOT_ISO",
    OCCURRED_IN_FUTURE: "OCCURRED_IN_FUTURE",
    ASSET_MISMATCH: "ASSET_MISMATCH"
});

export const EVENT_LIMITS = Object.freeze({
    MAX_LABEL: 120
});

/** The only asset this platform carries. */
export const MONITORED_ASSET = "USDT";

export function isCleanLabel(value, max = EVENT_LIMITS.MAX_LABEL) {

    if (typeof value !== "string") {
        return false;
    }

    if (value.length === 0 || value.length > max) {
        return false;
    }

    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(value)) {
        return false;
    }

    return value.trim() === value;

}

export function isIsoInstant(value) {

    if (typeof value !== "string") {
        return false;
    }

    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
        return false;
    }

    const parsed = Date.parse(value);

    return Number.isFinite(parsed) &&
        new Date(parsed).toISOString() === value;

}

/**
 * A stable identity for one monitored event.
 *
 * Built from what the event IS, not from when it was seen, so
 * that re-submitting the same movement after a vendor timeout
 * is recognisably the same event rather than a second one.
 */
export function buildEventIdentity(event) {

    const source = Object(event);

    const canonical = [
        String(own(source, "eventId") ?? ""),
        String(own(source, "subjectId") ?? ""),
        String(own(source, "action") ?? ""),
        String(own(source, "direction") ?? ""),
        String(own(source, "amountUnits") ?? ""),
        String(own(source, "occurredAt") ?? "")
    ].join("␟");

    return createHash("sha256").update(canonical).digest("hex");

}

/**
 * Validates a monitoring event.
 *
 * `knownAction` is injected so this module needs no import
 * from the aggregator and so a test can prove the check is
 * consulted. It defaults to a rejector.
 */
export function validateMonitoringEvent(event, options = {}) {

    const refusals = [];
    const add = (code, field, detail) =>
        refusals.push(Object.freeze({ code, field, detail }));

    if (event === null || typeof event !== "object" ||
        Array.isArray(event)) {
        return Object.freeze({
            ok: false,
            refusals: Object.freeze([
                Object.freeze({
                    code: EVENT_REFUSAL.NOT_AN_OBJECT,
                    field: null,
                    detail: "event must be a plain object"
                })
            ])
        });
    }

    const knownAction = typeof options.knownAction === "function"
        ? options.knownAction
        : () => false;

    for (const key of Object.keys(event)) {
        if (!EVENT_FIELDS.includes(key)) {
            add(EVENT_REFUSAL.UNKNOWN_FIELD, key,
                "not an event field");
        }
    }

    for (const field of EVENT_FIELDS) {
        const inherited =
            !Object.prototype.hasOwnProperty.call(event, field) &&
            event[field] !== undefined;
        if (inherited) {
            add(EVENT_REFUSAL.INHERITED_FIELD, field,
                "inherited from the prototype");
        }
    }

    for (const name of FORBIDDEN_EVENT_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(event, name)) {
            add(EVENT_REFUSAL.FORBIDDEN_FIELD, name,
                "an event is an observation, not a conclusion, " +
                "and never carries personal data or a secret");
        }
    }

    for (const field of REQUIRED_EVENT_FIELDS) {
        if (own(event, field) === undefined) {
            add(EVENT_REFUSAL.MISSING_FIELD, field, "required");
        }
    }

    for (const field of ["eventId", "subjectId", "destinationId",
        "reference", "matchId", "tournamentId",
        "providerReference", "network", "currency"]) {
        const value = own(event, field);
        if (value === undefined) {
            continue;
        }
        if (typeof value !== "string") {
            add(EVENT_REFUSAL.NOT_A_STRING, field, typeof value);
        } else if (value.length > EVENT_LIMITS.MAX_LABEL) {
            add(EVENT_REFUSAL.LABEL_TOO_LONG, field,
                `${value.length} > ${EVENT_LIMITS.MAX_LABEL}`);
        } else if (!isCleanLabel(value)) {
            add(EVENT_REFUSAL.LABEL_NOT_CLEAN, field,
                "empty, padded or contains a control character");
        }
    }

    const direction = own(event, "direction");
    if (direction !== undefined &&
        own(DIRECTION, direction) !== direction) {
        add(EVENT_REFUSAL.UNKNOWN_DIRECTION, "direction",
            "not INBOUND, OUTBOUND or INTERNAL");
    }

    const action = own(event, "action");
    if (action !== undefined && !knownAction(action)) {
        add(EVENT_REFUSAL.UNKNOWN_ACTION, "action",
            "not a known money action");
    }

    const asset = own(event, "asset");
    if (asset !== undefined && asset !== MONITORED_ASSET) {
        add(EVENT_REFUSAL.ASSET_MISMATCH, "asset",
            `only ${MONITORED_ASSET} is carried`);
    }

    // Amounts are integer minor units. A float amount is how a
    // rounding difference becomes a reconciliation discrepancy.
    const amount = own(event, "amountUnits");
    if (amount !== undefined) {
        if (typeof amount !== "number" ||
            !Number.isInteger(amount)) {
            add(EVENT_REFUSAL.AMOUNT_NOT_INTEGER, "amountUnits",
                "expected an integer number of minor units");
        } else if (!Number.isSafeInteger(amount)) {
            add(EVENT_REFUSAL.AMOUNT_NOT_SAFE, "amountUnits",
                "outside the safe integer range");
        } else if (!(amount > 0)) {
            add(EVENT_REFUSAL.AMOUNT_NOT_POSITIVE, "amountUnits",
                "a monitored movement has a positive amount");
        }
    }

    for (const field of ["accountAgeDays", "priorActivityCount"]) {
        const value = own(event, field);
        if (value === undefined) {
            continue;
        }
        if (typeof value !== "number" || !Number.isInteger(value)) {
            add(EVENT_REFUSAL.COUNT_NOT_INTEGER, field,
                "expected an integer");
        } else if (value < 0) {
            add(EVENT_REFUSAL.COUNT_NEGATIVE, field,
                "cannot be negative");
        }
    }

    const occurredAt = own(event, "occurredAt");
    if (occurredAt !== undefined && !isIsoInstant(occurredAt)) {
        add(EVENT_REFUSAL.TIMESTAMP_NOT_ISO, "occurredAt",
            "not an ISO-8601 UTC millisecond instant");
    }

    if (isIsoInstant(occurredAt) && Number.isFinite(options.now) &&
        Date.parse(occurredAt) > options.now) {
        add(EVENT_REFUSAL.OCCURRED_IN_FUTURE, "occurredAt",
            "occurred after the current instant");
    }

    return Object.freeze({
        ok: refusals.length === 0,
        refusals: Object.freeze(refusals)
    });

}


// ============================================================
// THE RESULT
// ============================================================

export const MONITORING_RESULT = Object.freeze({

    /** No monitoring ran. The state today, for everything. */
    NOT_AVAILABLE: "NOT_AVAILABLE",

    /** Monitoring ran and is not applying a brake. */
    CLEAR: "CLEAR",

    /** A human must look before this movement proceeds. */
    REVIEW_REQUIRED: "REVIEW_REQUIRED",

    /** Monitoring says stop. */
    BLOCKED: "BLOCKED",

    /** It was CLEAR once, and that answer is too old. */
    EXPIRED: "EXPIRED"

});

export const ALL_RESULTS = Object.freeze(
    Object.keys(MONITORING_RESULT));

/**
 * The only result that does not apply a brake.
 *
 * Named `NON_BLOCKING` rather than `PASSING` on purpose. CLEAR
 * does not permit anything; it declines to stop it.
 */
export const NON_BLOCKING_RESULT = MONITORING_RESULT.CLEAR;

export const RESULT_FIELDS = Object.freeze([
    "resultId",
    "eventId",
    "subjectId",
    "result",
    "source",
    "provenance",
    "observedAt",
    "expiresAt",
    "correlationId",
    "scope"
]);

export const REQUIRED_RESULT_FIELDS = Object.freeze([
    "resultId",
    "eventId",
    "subjectId",
    "result",
    "source",
    "provenance",
    "observedAt"
]);

/**
 * Provenance for a monitoring result.
 *
 * Deliberately narrower than the compliance ladder: a
 * monitoring answer either came from a system that ran rules,
 * or from a human who looked, or it did not come from
 * anywhere. There is no "the user says they are low risk".
 */
export const RESULT_PROVENANCE = Object.freeze({
    NOT_PROVIDED: "NOT_PROVIDED",
    CALLER_ASSERTED: "CALLER_ASSERTED",
    VENDOR_SCREENING: "VENDOR_SCREENING",
    OPERATOR_REVIEW: "OPERATOR_REVIEW"
});

/** Provenance that can never make a result authoritative. */
export const NEVER_QUALIFYING_RESULT_PROVENANCE = Object.freeze([
    RESULT_PROVENANCE.NOT_PROVIDED,
    RESULT_PROVENANCE.CALLER_ASSERTED
]);

export const RESULT_REFUSAL = Object.freeze({
    NOT_AN_OBJECT: "NOT_AN_OBJECT",
    UNKNOWN_FIELD: "UNKNOWN_FIELD",
    MISSING_FIELD: "MISSING_FIELD",
    INHERITED_FIELD: "INHERITED_FIELD",
    FORBIDDEN_FIELD: "FORBIDDEN_FIELD",
    UNKNOWN_RESULT: "UNKNOWN_RESULT",
    UNKNOWN_PROVENANCE: "UNKNOWN_PROVENANCE",
    PROVENANCE_NOT_QUALIFYING: "PROVENANCE_NOT_QUALIFYING",
    NOT_A_STRING: "NOT_A_STRING",
    LABEL_NOT_CLEAN: "LABEL_NOT_CLEAN",
    LABEL_TOO_LONG: "LABEL_TOO_LONG",
    TIMESTAMP_NOT_ISO: "TIMESTAMP_NOT_ISO",
    EXPIRY_BEFORE_OBSERVATION: "EXPIRY_BEFORE_OBSERVATION",
    EVENT_MISMATCH: "EVENT_MISMATCH"
});

/** Conclusions and scores a caller may never supply. */
export const FORBIDDEN_RESULT_FIELDS = Object.freeze([
    "riskScore", "risk_score", "score",
    "clear", "cleared", "blocked",
    "approved", "allowed", "permitted", "override",
    "apiKey", "secret", "token", "password"
]);

export function buildResultIdentity(result) {

    const source = Object(result);

    const canonical = [
        String(own(source, "resultId") ?? ""),
        String(own(source, "eventId") ?? ""),
        String(own(source, "subjectId") ?? ""),
        String(own(source, "source") ?? ""),
        String(own(source, "provenance") ?? ""),
        String(own(source, "scope") ?? "")
    ].join("␟");

    return createHash("sha256").update(canonical).digest("hex");

}

/** Validates a monitoring result record. */
export function validateMonitoringResult(record, options = {}) {

    const refusals = [];
    const add = (code, field, detail) =>
        refusals.push(Object.freeze({ code, field, detail }));

    if (record === null || typeof record !== "object" ||
        Array.isArray(record)) {
        return Object.freeze({
            ok: false,
            refusals: Object.freeze([
                Object.freeze({
                    code: RESULT_REFUSAL.NOT_AN_OBJECT,
                    field: null,
                    detail: "result must be a plain object"
                })
            ])
        });
    }

    for (const key of Object.keys(record)) {
        if (!RESULT_FIELDS.includes(key)) {
            add(RESULT_REFUSAL.UNKNOWN_FIELD, key,
                "not a result field");
        }
    }

    for (const field of RESULT_FIELDS) {
        const inherited =
            !Object.prototype.hasOwnProperty.call(record, field) &&
            record[field] !== undefined;
        if (inherited) {
            add(RESULT_REFUSAL.INHERITED_FIELD, field,
                "inherited from the prototype");
        }
    }

    for (const name of FORBIDDEN_RESULT_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(record, name)) {
            add(RESULT_REFUSAL.FORBIDDEN_FIELD, name,
                "a caller may not supply a score or a conclusion");
        }
    }

    for (const field of REQUIRED_RESULT_FIELDS) {
        if (own(record, field) === undefined) {
            add(RESULT_REFUSAL.MISSING_FIELD, field, "required");
        }
    }

    const result = own(record, "result");
    if (result !== undefined &&
        own(MONITORING_RESULT, result) !== result) {
        add(RESULT_REFUSAL.UNKNOWN_RESULT, "result",
            "not a monitoring result state");
    }

    const provenance = own(record, "provenance");
    if (provenance !== undefined) {
        if (own(RESULT_PROVENANCE, provenance) !== provenance) {
            add(RESULT_REFUSAL.UNKNOWN_PROVENANCE, "provenance",
                "not a result provenance");
        } else if (
            result === MONITORING_RESULT.CLEAR &&
            NEVER_QUALIFYING_RESULT_PROVENANCE.includes(provenance)
        ) {
            // The floor binds on CLEAR only. A caller asserting
            // BLOCKED is applying a brake to themselves, which
            // is always allowed; a caller asserting CLEAR is
            // releasing one, which never is.
            add(RESULT_REFUSAL.PROVENANCE_NOT_QUALIFYING,
                "provenance",
                "a CLEAR result requires vendor screening or " +
                "operator review");
        }
    }

    for (const field of ["resultId", "eventId", "subjectId",
        "source", "correlationId", "scope"]) {
        const value = own(record, field);
        if (value === undefined) {
            continue;
        }
        if (typeof value !== "string") {
            add(RESULT_REFUSAL.NOT_A_STRING, field, typeof value);
        } else if (value.length > EVENT_LIMITS.MAX_LABEL) {
            add(RESULT_REFUSAL.LABEL_TOO_LONG, field,
                `${value.length} > ${EVENT_LIMITS.MAX_LABEL}`);
        } else if (!isCleanLabel(value)) {
            add(RESULT_REFUSAL.LABEL_NOT_CLEAN, field,
                "empty, padded or contains a control character");
        }
    }

    for (const field of ["observedAt", "expiresAt"]) {
        const value = own(record, field);
        if (value !== undefined && !isIsoInstant(value)) {
            add(RESULT_REFUSAL.TIMESTAMP_NOT_ISO, field,
                "not an ISO-8601 UTC millisecond instant");
        }
    }

    const observedAt = own(record, "observedAt");
    const expiresAt = own(record, "expiresAt");

    if (isIsoInstant(observedAt) && isIsoInstant(expiresAt) &&
        Date.parse(expiresAt) <= Date.parse(observedAt)) {
        add(RESULT_REFUSAL.EXPIRY_BEFORE_OBSERVATION, "expiresAt",
            "expiry is not after the observation");
    }

    // A result must be about the event it claims to be about.
    if (options.event &&
        own(options.event, "eventId") !== undefined &&
        own(options.event, "eventId") !== own(record, "eventId")) {
        add(RESULT_REFUSAL.EVENT_MISMATCH, "eventId",
            "result is for a different event");
    }

    return Object.freeze({
        ok: refusals.length === 0,
        refusals: Object.freeze(refusals)
    });

}

/**
 * The EFFECTIVE result at an instant.
 *
 * Invalid collapses to NOT_AVAILABLE, never to CLEAR. An
 * expiring CLEAR with no clock to check it against becomes
 * EXPIRED, so a caller cannot obtain a CLEAR by omitting `now`.
 */
export function effectiveResult(record, options = {}) {

    const validation = validateMonitoringResult(record, options);

    if (!validation.ok) {
        return MONITORING_RESULT.NOT_AVAILABLE;
    }

    const claimed = own(record, "result");

    if (claimed !== MONITORING_RESULT.CLEAR) {
        return claimed;
    }

    const expiresAt = own(record, "expiresAt");

    if (isIsoInstant(expiresAt)) {

        if (!Number.isFinite(options.now)) {
            return MONITORING_RESULT.EXPIRED;
        }

        if (Date.parse(expiresAt) <= options.now) {
            return MONITORING_RESULT.EXPIRED;
        }

    }

    return MONITORING_RESULT.CLEAR;

}

/**
 * Does monitoring object to this movement?
 *
 * True for EVERYTHING except a genuine, current CLEAR. The
 * default is objection, which is what makes an absent
 * monitoring system safe rather than invisible.
 */
export function monitoringObjects(record, options = {}) {
    return effectiveResult(record, options) !== NON_BLOCKING_RESULT;
}

/**
 * A monitoring result NEVER permits a movement.
 *
 * Stated as a function so a mutation flipping it fails a test.
 * CLEAR is the absence of a brake, not the presence of
 * permission: permission comes from the compliance aggregate.
 */
export const monitoringPermits = () => false;


// ============================================================
// CASE LIFECYCLE
// ============================================================

export const CASE_STATE = Object.freeze({
    OPEN: "OPEN",
    REVIEW: "REVIEW",
    RESOLVED: "RESOLVED"
});

/**
 * The only permitted transitions.
 *
 * There is no AUTO_APPROVED, and no transition that reaches
 * RESOLVED without passing through REVIEW. A case that can
 * resolve itself is a monitoring system that can dismiss its
 * own findings.
 */
export const CASE_TRANSITIONS = Object.freeze({
    OPEN: Object.freeze(["REVIEW"]),
    REVIEW: Object.freeze(["RESOLVED"]),
    RESOLVED: Object.freeze([])
});

/** A state this lifecycle must never gain. */
export const FORBIDDEN_CASE_STATE = "AUTO_APPROVED";

export function caseTransitionAllowed(from, to) {
    const allowed = own(CASE_TRANSITIONS, from);
    return Array.isArray(allowed) && allowed.includes(to);
}

/** RESOLVED is terminal: history is never erased. */
export function caseIsTerminal(state) {
    return state === CASE_STATE.RESOLVED;
}

/**
 * A resolved case still blocks until compliance says otherwise.
 *
 * Resolving a monitoring case closes the OPERATIONAL item. It
 * does not grant permission, and this function says so rather
 * than leaving it to a caller's assumption.
 */
export const resolvedCasePermitsMovement = () => false;


// ============================================================
// SUSPICIOUS ACTIVITY
// ============================================================

/** What the technical system may do with a suspicious result. */
export const SYSTEM_MAY = Object.freeze([
    "block the movement",
    "hold the movement",
    "require operator review",
    "create durable evidence",
    "emit an operational alert"
]);

/**
 * What it may never decide.
 *
 * These are legal determinations. A system that decides a
 * filing is required has replaced a compliance officer with
 * an if-statement.
 */
export const SYSTEM_MAY_NEVER_DECIDE = Object.freeze([
    "whether conduct is legally suspicious",
    "whether a regulatory filing is required",
    "whether a licence exists",
    "whether a jurisdiction permits the activity"
]);

/** Every one of those, permanently. */
export const legalDeterminationAvailable = () => false;

export const SUSPICIOUS_ACTIVITY_FILING =
    EXTERNAL_VERIFICATION_REQUIRED;


// ============================================================
// SIGNALS AND THRESHOLDS
// ============================================================

/** What a future engine must be able to evaluate. CP248's twelve. */
export const MONITORING_SIGNAL = Object.freeze({
    VELOCITY: "VELOCITY",
    CUMULATIVE_AMOUNT: "CUMULATIVE_AMOUNT",
    UNUSUAL_WITHDRAWAL: "UNUSUAL_WITHDRAWAL",
    DEPOSIT_WITHDRAWAL_MISMATCH: "DEPOSIT_WITHDRAWAL_MISMATCH",
    RAPID_IN_OUT: "RAPID_IN_OUT",
    ACCOUNT_RELATIONSHIP: "ACCOUNT_RELATIONSHIP",
    SANCTIONS_SCREENING_RESULT: "SANCTIONS_SCREENING_RESULT",
    SUSPICIOUS_ACTIVITY: "SUSPICIOUS_ACTIVITY",
    PROVIDER_RISK_SIGNAL: "PROVIDER_RISK_SIGNAL",
    OPERATOR_REVIEW: "OPERATOR_REVIEW",
    ESCALATION: "ESCALATION",
    AUDIT_TRAIL: "AUDIT_TRAIL"
});

export const ALL_SIGNALS = Object.freeze(
    Object.keys(MONITORING_SIGNAL));

/** Every threshold, external. No number appears here. */
export const SIGNAL_THRESHOLD = Object.freeze(
    Object.fromEntries(
        ALL_SIGNALS.map((s) => [s, EXTERNAL_VERIFICATION_REQUIRED])));

/** True when no signal carries a numeric threshold. */
export function noThresholdInvented() {
    return ALL_SIGNALS.every(
        (s) => own(SIGNAL_THRESHOLD, s) ===
            EXTERNAL_VERIFICATION_REQUIRED &&
            typeof own(SIGNAL_THRESHOLD, s) !== "number");
}

export function describeMonitoringPosture() {

    return Object.freeze({
        posture: MONITORING_POSTURE,
        implemented: MONITORING_IMPLEMENTED,
        signals: ALL_SIGNALS.length,
        thresholdsSet: 0,
        thresholdsExternal: ALL_SIGNALS.length,
        resultStates: ALL_RESULTS.length,
        nonBlockingStates: 1,
        caseStates: Object.keys(CASE_STATE).length,
        casesOpen: 0,
        eventsEmitted: 0,
        resultsHeld: 0,
        canPermitMovement: monitoringPermits(),
        makesLegalDeterminations: legalDeterminationAvailable(),
        storesPersonalData: false
    });

}

export default {
    EXTERNAL_VERIFICATION_REQUIRED,
    MONITORING_IMPLEMENTED,
    MONITORING_POSTURE,
    EVENT_FIELDS,
    REQUIRED_EVENT_FIELDS,
    DIRECTION,
    FORBIDDEN_EVENT_FIELDS,
    EVENT_REFUSAL,
    EVENT_LIMITS,
    MONITORED_ASSET,
    MONITORING_RESULT,
    ALL_RESULTS,
    NON_BLOCKING_RESULT,
    RESULT_FIELDS,
    REQUIRED_RESULT_FIELDS,
    RESULT_PROVENANCE,
    NEVER_QUALIFYING_RESULT_PROVENANCE,
    RESULT_REFUSAL,
    FORBIDDEN_RESULT_FIELDS,
    CASE_STATE,
    CASE_TRANSITIONS,
    FORBIDDEN_CASE_STATE,
    SYSTEM_MAY,
    SYSTEM_MAY_NEVER_DECIDE,
    SUSPICIOUS_ACTIVITY_FILING,
    MONITORING_SIGNAL,
    ALL_SIGNALS,
    SIGNAL_THRESHOLD,
    isCleanLabel,
    isIsoInstant,
    buildEventIdentity,
    validateMonitoringEvent,
    buildResultIdentity,
    validateMonitoringResult,
    effectiveResult,
    monitoringObjects,
    monitoringPermits,
    caseTransitionAllowed,
    caseIsTerminal,
    resolvedCasePermitsMovement,
    legalDeterminationAvailable,
    noThresholdInvented,
    describeMonitoringPosture
};
