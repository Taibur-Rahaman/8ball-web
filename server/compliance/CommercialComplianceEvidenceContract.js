// ============================================================
// COMMERCIAL COMPLIANCE EVIDENCE - CP248
// ============================================================
//
// What would have to be true before this platform could
// lawfully move real money for real users.
//
// ---- THE ONE THING THIS FILE WILL NOT DO ----
//
// It will not report that the platform is compliant.
//
// Compliance is a legal state, established by regulators,
// lawyers and auditors. A module can record that evidence
// exists; it cannot manufacture the evidence, and it cannot
// substitute its own satisfaction for an external one. Every
// dimension below therefore requires at least one source that
// is NOT this codebase, and `softwareAloneSuffices()` returns
// false for every dimension, permanently.
//
// That is not defensive phrasing. It is the difference
// between a system that says "KYC: PASS" because a function
// returned true, and one that says "KYC: the vendor is
// unnamed, the programme is unwritten, and no regulator has
// seen it" - which is the truth today.
//
// ---- WHAT CP247 MEASURED, AND WHY THIS EXISTS ----
//
// CP247's second RED finding was that there is no transaction
// monitoring: no rule engine, no threshold, no velocity
// check, no suspicious-activity path. CP248 was asked to
// define the boundary without building the engine, and
// explicitly: "Do not invent thresholds."
//
// So MONITORING_SIGNAL enumerates what a future engine must
// be able to evaluate, and every threshold is
// EXTERNAL_VERIFICATION_REQUIRED. A number here - "flag
// withdrawals over 10,000 USDT" - would look like a control
// and function as a fiction. Thresholds come from a risk
// assessment this repository has not had.
//
// ---- RELATIONSHIP TO ComplianceModel.js ----
//
// ComplianceModel is the RUNTIME per-user gate: given a user
// and a money action, may it proceed? It carries eight
// CHECKs. This module is the PROGRAMME layer: does the
// platform have the apparatus to answer those checks at all?
//
// Measured, ComplianceModel has no KYC, KYB, PEP,
// TRANSACTION_MONITORING or SUSPICIOUS_ACTIVITY check, and
// DECISION_MAX_AGE_MS is null - decisions never go stale
// because no staleness period has been set. Those five gaps
// and that null are recorded here as findings rather than
// patched, because adding a check ComplianceModel cannot
// evaluate would make the gate report on something that does
// not exist.
//
// ---- PURE ----
//
// No imports beyond node:crypto. No database, no network, no
// vendor, no clock.

import { createHash } from "node:crypto";

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;

/** The marker CP247 established. Restated, not imported. */
export const EXTERNAL_VERIFICATION_REQUIRED =
    "EXTERNAL_VERIFICATION_REQUIRED";


// ============================================================
// DIMENSIONS
// ============================================================

export const COMPLIANCE_DIMENSION = Object.freeze({

    /** Is the user who they say they are. */
    IDENTITY: "IDENTITY",

    /** Are they old enough, in their jurisdiction. */
    AGE: "AGE",

    /** A documented know-your-customer programme. */
    KYC: "KYC",

    /** Know-your-business, where a counterparty is a company. */
    KYB: "KYB",

    /** An anti-money-laundering programme. */
    AML: "AML",

    /** Screening against sanctions lists. */
    SANCTIONS: "SANCTIONS",

    /** Politically exposed persons. */
    PEP: "PEP",

    /** May the platform serve this jurisdiction at all. */
    JURISDICTION: "JURISDICTION",

    /** Where is the user, and how confident are we. */
    GEOLOCATION: "GEOLOCATION",

    /** Ongoing monitoring of money movement. CP247 RED. */
    TRANSACTION_MONITORING: "TRANSACTION_MONITORING",

    /** What happens when monitoring fires. */
    SUSPICIOUS_ACTIVITY: "SUSPICIOUS_ACTIVITY",

    /** A user's right to exclude themselves, honoured. */
    SELF_EXCLUSION: "SELF_EXCLUSION",

    /** Deposit limits, cooling-off, signposting. */
    RESPONSIBLE_GAMBLING: "RESPONSIBLE_GAMBLING",

    /** Records kept, for as long as required. */
    RECORD_KEEPING: "RECORD_KEEPING"

});

export const ALL_DIMENSIONS = Object.freeze(
    Object.keys(COMPLIANCE_DIMENSION)
);

export function isComplianceDimension(value) {
    return (
        typeof value === "string" &&
        own(COMPLIANCE_DIMENSION, value) === value
    );
}


// ============================================================
// HOW A DIMENSION CAN BE SATISFIED
// ============================================================

export const SATISFACTION_SOURCE = Object.freeze({

    /** This repository can do part of the work. */
    CODE_CAPABILITY: "CODE_CAPABILITY",

    /** A third-party vendor performs the check. */
    EXTERNAL_VENDOR: "EXTERNAL_VENDOR",

    /** A documented human process at this platform. */
    OPERATOR_PROCESS: "OPERATOR_PROCESS",

    /** A lawyer, auditor or regulator has confirmed it. */
    LEGAL_EXTERNAL_VERIFICATION: "LEGAL_EXTERNAL_VERIFICATION",

    /** Nothing. The state of every dimension today. */
    NOT_CONFIGURED: "NOT_CONFIGURED"

});

export const ALL_SOURCES = Object.freeze(
    Object.keys(SATISFACTION_SOURCE)
);

/**
 * Sources that are internal to this platform.
 *
 * Named so the rule below - that internal sources alone are
 * never sufficient - can be expressed as data rather than as
 * a chain of conditionals a refactor could unpick.
 */
export const INTERNAL_SOURCES = Object.freeze([
    SATISFACTION_SOURCE.CODE_CAPABILITY,
    SATISFACTION_SOURCE.OPERATOR_PROCESS
]);

/** Sources that come from outside this platform. */
export const EXTERNAL_SOURCES = Object.freeze([
    SATISFACTION_SOURCE.EXTERNAL_VENDOR,
    SATISFACTION_SOURCE.LEGAL_EXTERNAL_VERIFICATION
]);

/**
 * The sources each dimension needs, ALL of them.
 *
 * Every entry contains at least one EXTERNAL source. That is
 * the invariant `softwareAloneSuffices` reports on, and it is
 * asserted over the whole table rather than trusted.
 */
export const REQUIRED_SOURCES = Object.freeze({

    IDENTITY: Object.freeze([
        SATISFACTION_SOURCE.EXTERNAL_VENDOR,
        SATISFACTION_SOURCE.OPERATOR_PROCESS
    ]),

    AGE: Object.freeze([
        SATISFACTION_SOURCE.EXTERNAL_VENDOR,
        SATISFACTION_SOURCE.LEGAL_EXTERNAL_VERIFICATION
    ]),

    KYC: Object.freeze([
        SATISFACTION_SOURCE.EXTERNAL_VENDOR,
        SATISFACTION_SOURCE.OPERATOR_PROCESS,
        SATISFACTION_SOURCE.LEGAL_EXTERNAL_VERIFICATION
    ]),

    KYB: Object.freeze([
        SATISFACTION_SOURCE.EXTERNAL_VENDOR,
        SATISFACTION_SOURCE.LEGAL_EXTERNAL_VERIFICATION
    ]),

    AML: Object.freeze([
        SATISFACTION_SOURCE.EXTERNAL_VENDOR,
        SATISFACTION_SOURCE.OPERATOR_PROCESS,
        SATISFACTION_SOURCE.LEGAL_EXTERNAL_VERIFICATION
    ]),

    SANCTIONS: Object.freeze([
        SATISFACTION_SOURCE.EXTERNAL_VENDOR,
        SATISFACTION_SOURCE.LEGAL_EXTERNAL_VERIFICATION
    ]),

    PEP: Object.freeze([
        SATISFACTION_SOURCE.EXTERNAL_VENDOR,
        SATISFACTION_SOURCE.OPERATOR_PROCESS
    ]),

    JURISDICTION: Object.freeze([
        SATISFACTION_SOURCE.LEGAL_EXTERNAL_VERIFICATION
    ]),

    GEOLOCATION: Object.freeze([
        SATISFACTION_SOURCE.CODE_CAPABILITY,
        SATISFACTION_SOURCE.EXTERNAL_VENDOR
    ]),

    TRANSACTION_MONITORING: Object.freeze([
        SATISFACTION_SOURCE.CODE_CAPABILITY,
        SATISFACTION_SOURCE.OPERATOR_PROCESS,
        SATISFACTION_SOURCE.LEGAL_EXTERNAL_VERIFICATION
    ]),

    SUSPICIOUS_ACTIVITY: Object.freeze([
        SATISFACTION_SOURCE.OPERATOR_PROCESS,
        SATISFACTION_SOURCE.LEGAL_EXTERNAL_VERIFICATION
    ]),

    SELF_EXCLUSION: Object.freeze([
        SATISFACTION_SOURCE.CODE_CAPABILITY,
        SATISFACTION_SOURCE.OPERATOR_PROCESS,
        SATISFACTION_SOURCE.LEGAL_EXTERNAL_VERIFICATION
    ]),

    RESPONSIBLE_GAMBLING: Object.freeze([
        SATISFACTION_SOURCE.CODE_CAPABILITY,
        SATISFACTION_SOURCE.LEGAL_EXTERNAL_VERIFICATION
    ]),

    RECORD_KEEPING: Object.freeze([
        SATISFACTION_SOURCE.CODE_CAPABILITY,
        SATISFACTION_SOURCE.LEGAL_EXTERNAL_VERIFICATION
    ])

});

/**
 * Could this dimension ever be satisfied by code alone?
 *
 * Always false. Computed from REQUIRED_SOURCES rather than
 * returned as a constant, so that a mutation which strips the
 * external source out of a dimension's requirement makes THIS
 * function start returning true and fails a test, instead of
 * quietly weakening the table.
 */
export function softwareAloneSuffices(dimension) {

    const required = own(REQUIRED_SOURCES, dimension);

    if (!Array.isArray(required) || required.length === 0) {
        return false;
    }

    return required.every((source) =>
        INTERNAL_SOURCES.includes(source)
    );

}

/** True when no dimension can be met by software alone. */
export function noDimensionIsSoftwareOnly() {
    return ALL_DIMENSIONS.every(
        (d) => softwareAloneSuffices(d) === false
    );
}


// ============================================================
// WHAT EXISTS TODAY - MEASURED
// ============================================================

/**
 * The state of each dimension in this repository.
 *
 * `present` names the sources actually in place. Every one is
 * empty. `codeSurface` records what the code can do, which is
 * sometimes non-trivial and never sufficient.
 */
export const CURRENT_STATE = Object.freeze({

    IDENTITY: Object.freeze({
        present: Object.freeze([]),
        codeSurface: "ComplianceModel CHECK.IDENTITY exists as a " +
            "vocabulary entry. Nothing populates it."
    }),

    AGE: Object.freeze({
        present: Object.freeze([]),
        codeSurface: "ComplianceModel CHECK.AGE exists. Nothing " +
            "populates it."
    }),

    KYC: Object.freeze({
        present: Object.freeze([]),
        codeSurface: "No CHECK.KYC in ComplianceModel. CP232 has " +
            "KYC_PROGRAMME as approval evidence only."
    }),

    KYB: Object.freeze({
        present: Object.freeze([]),
        codeSurface: "No CHECK.KYB. CP232 has PROVIDER_KYB as " +
            "approval evidence about the PROVIDER, not the user."
    }),

    AML: Object.freeze({
        present: Object.freeze([]),
        codeSurface: "ComplianceModel CHECK.AML exists. Nothing " +
            "populates it."
    }),

    SANCTIONS: Object.freeze({
        present: Object.freeze([]),
        codeSurface: "ComplianceModel CHECK.SANCTIONS exists. No " +
            "list, no screening, nothing populates it."
    }),

    PEP: Object.freeze({
        present: Object.freeze([]),
        codeSurface: "No CHECK.PEP anywhere."
    }),

    JURISDICTION: Object.freeze({
        present: Object.freeze([]),
        codeSurface: "ComplianceModel ALLOWED_JURISDICTIONS is [] " +
            "and isAllowedJurisdiction therefore refuses every " +
            "jurisdiction. Correct, and not the same as a " +
            "jurisdiction policy."
    }),

    GEOLOCATION: Object.freeze({
        present: Object.freeze([]),
        codeSurface: "ComplianceModel CHECK.GEO exists. No " +
            "geolocation source, no freshness, no VPN handling."
    }),

    TRANSACTION_MONITORING: Object.freeze({
        present: Object.freeze([]),
        codeSurface: "NONE. CP247 RED finding: no rule engine, no " +
            "threshold, no velocity check, no suspicious-activity " +
            "path."
    }),

    SUSPICIOUS_ACTIVITY: Object.freeze({
        present: Object.freeze([]),
        codeSurface: "NONE. No escalation path, no report, no " +
            "regulator route."
    }),

    SELF_EXCLUSION: Object.freeze({
        present: Object.freeze([]),
        codeSurface: "ComplianceModel CHECK.SELF_EXCLUSION exists. " +
            "Nothing populates it."
    }),

    RESPONSIBLE_GAMBLING: Object.freeze({
        present: Object.freeze([]),
        codeSurface: "No deposit limits, no cooling-off, no " +
            "signposting."
    }),

    RECORD_KEEPING: Object.freeze({
        present: Object.freeze([]),
        codeSurface: "Append-only audit chains exist (CP233, " +
            "CP245) and are real. No retention period is set, " +
            "and no regulator has specified one."
    })

});

/**
 * Gaps CP248 measured in ComplianceModel and did NOT patch.
 *
 * Recorded rather than fixed: adding CHECK.KYC to a gate that
 * has no way to evaluate KYC would make the gate report on
 * something that does not exist, which is worse than the gap.
 */
export const COMPLIANCE_MODEL_GAPS = Object.freeze([
    Object.freeze({
        gap: "NO_KYC_CHECK",
        detail: "ComplianceModel.CHECK has no KYC member"
    }),
    Object.freeze({
        gap: "NO_KYB_CHECK",
        detail: "ComplianceModel.CHECK has no KYB member"
    }),
    Object.freeze({
        gap: "NO_PEP_CHECK",
        detail: "ComplianceModel.CHECK has no PEP member"
    }),
    Object.freeze({
        gap: "NO_TRANSACTION_MONITORING_CHECK",
        detail: "ComplianceModel.CHECK has no " +
            "TRANSACTION_MONITORING member"
    }),
    Object.freeze({
        gap: "NO_SUSPICIOUS_ACTIVITY_CHECK",
        detail: "ComplianceModel.CHECK has no SUSPICIOUS_ACTIVITY " +
            "member"
    }),
    Object.freeze({
        gap: "DECISION_MAX_AGE_UNSET",
        detail: "ComplianceModel.DECISION_MAX_AGE_MS is null, so " +
            "a compliance decision never becomes stale. The " +
            "period is " + EXTERNAL_VERIFICATION_REQUIRED
    })
]);


// ============================================================
// TRANSACTION MONITORING - THE BOUNDARY, NOT THE ENGINE
// ============================================================

/**
 * What a future monitoring system must be able to evaluate.
 *
 * Enumerated so that a future engine can be checked against a
 * list rather than against someone's memory of this
 * conversation.
 */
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

export const ALL_MONITORING_SIGNALS = Object.freeze(
    Object.keys(MONITORING_SIGNAL)
);

/**
 * The threshold for every signal.
 *
 * All twelve are EXTERNAL_VERIFICATION_REQUIRED, and this is
 * a deliberate refusal rather than an omission. A threshold
 * is a risk decision: it depends on the jurisdiction, the
 * licence, the user base and the regulator's expectations,
 * none of which this repository knows. A number invented here
 * would be indistinguishable in the code from a number a
 * compliance officer set, and that is exactly the confusion
 * that makes a fictional control dangerous.
 */
export const MONITORING_THRESHOLD = Object.freeze(
    Object.fromEntries(
        ALL_MONITORING_SIGNALS.map(
            (signal) => [signal, EXTERNAL_VERIFICATION_REQUIRED]
        )
    )
);

/** True when no threshold has been invented. Asserted. */
export function noThresholdInvented() {
    return ALL_MONITORING_SIGNALS.every(
        (s) => own(MONITORING_THRESHOLD, s) ===
            EXTERNAL_VERIFICATION_REQUIRED
    );
}

/** Whether a monitoring engine exists. Measured: it does not. */
export const MONITORING_IMPLEMENTED = false;


// ============================================================
// JURISDICTION AND GEOLOCATION
// ============================================================

export const GEO_SOURCE = Object.freeze({
    NONE: "NONE",
    IP_INFERENCE: "IP_INFERENCE",
    DEVICE_LOCATION: "DEVICE_LOCATION",
    DOCUMENT_ADDRESS: "DOCUMENT_ADDRESS",
    PAYMENT_INSTRUMENT: "PAYMENT_INSTRUMENT",
    OPERATOR_DETERMINATION: "OPERATOR_DETERMINATION"
});

export const ALL_GEO_SOURCES = Object.freeze(
    Object.keys(GEO_SOURCE)
);

export const JURISDICTION_DECISION = Object.freeze({
    UNDETERMINED: "UNDETERMINED",
    ALLOWED: "ALLOWED",
    BLOCKED: "BLOCKED",
    REVIEW_REQUIRED: "REVIEW_REQUIRED"
});

/**
 * Fields a jurisdiction determination may carry.
 *
 * `allowed` is NOT among them, and neither is
 * `jurisdictionAllowed`. The decision is derived; it is never
 * supplied.
 */
export const JURISDICTION_FIELDS = Object.freeze([
    "jurisdiction",
    "geoSource",
    "determinedAt",
    "determinedBy",
    "proxyDetected",
    "confidence"
]);

/** Conclusions a caller may never supply. */
export const FORBIDDEN_JURISDICTION_FIELDS = Object.freeze([
    "jurisdictionAllowed",
    "jurisdiction_allowed",
    "allowed",
    "permitted",
    "blocked",
    "decision",
    "compliancePassed",
    "compliance_passed",
    "compliant",
    "kycPassed",
    "amlPassed",
    "sanctionsPassed",
    "verified",
    "approved"
]);

/**
 * Derives a jurisdiction decision.
 *
 * Returns UNDETERMINED for everything today, because the
 * allowlist is empty - but it arrives there by consulting an
 * injected allowlist, not by returning a constant.
 *
 * @param {object} determination
 * @param {object} [options]
 * @param {(j: string) => boolean} [options.isAllowed]
 * @param {number} [options.now]
 * @param {number} [options.maxAgeMs]
 */
export function determineJurisdiction(determination, options = {}) {

    const refusals = [];
    const add = (code, field, detail) =>
        refusals.push(Object.freeze({ code, field, detail }));

    const answer = (decision) =>
        Object.freeze({
            decision,
            refusals: Object.freeze(refusals)
        });

    if (determination === null ||
        typeof determination !== "object" ||
        Array.isArray(determination)) {
        add("NOT_AN_OBJECT", null, "not an object");
        return answer(JURISDICTION_DECISION.UNDETERMINED);
    }

    for (const name of FORBIDDEN_JURISDICTION_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(
            determination, name
        )) {
            add(
                "FORBIDDEN_CONCLUSION",
                name,
                "a caller may not assert a jurisdiction decision"
            );
        }
    }

    for (const key of Object.keys(determination)) {
        if (!JURISDICTION_FIELDS.includes(key)) {
            add("UNKNOWN_FIELD", key, "not a field");
        }
    }

    const jurisdiction = own(determination, "jurisdiction");
    const geoSource = own(determination, "geoSource");

    if (typeof jurisdiction !== "string" ||
        !/^[A-Z]{2}$/.test(jurisdiction)) {
        add(
            "JURISDICTION_NOT_ISO",
            "jurisdiction",
            "expected a two-letter ISO-3166-1 alpha-2 code"
        );
    }

    if (own(GEO_SOURCE, geoSource) !== geoSource) {
        add("UNKNOWN_GEO_SOURCE", "geoSource", "not a geo source");
    } else if (geoSource === GEO_SOURCE.NONE) {
        add(
            "NO_GEO_SOURCE",
            "geoSource",
            "NONE locates nobody"
        );
    }

    // A proxy or VPN does not make a determination false; it
    // makes it unreliable, which is a REVIEW, not a block and
    // certainly not an allow.
    const proxyDetected = own(determination, "proxyDetected");

    if (refusals.length > 0) {
        return answer(JURISDICTION_DECISION.UNDETERMINED);
    }

    const determinedAt = own(determination, "determinedAt");

    if (Number.isFinite(options.now) &&
        Number.isFinite(options.maxAgeMs) &&
        Number.isFinite(determinedAt) &&
        options.now - determinedAt > options.maxAgeMs) {
        add("STALE_DETERMINATION", "determinedAt", "older than the " +
            "permitted age");
        return answer(JURISDICTION_DECISION.UNDETERMINED);
    }

    if (proxyDetected === true) {
        return answer(JURISDICTION_DECISION.REVIEW_REQUIRED);
    }

    const isAllowed =
        typeof options.isAllowed === "function"
            ? options.isAllowed
            : () => false;

    return answer(
        isAllowed(jurisdiction)
            ? JURISDICTION_DECISION.ALLOWED
            : JURISDICTION_DECISION.BLOCKED
    );

}


// ============================================================
// PROGRAMME EVALUATION
// ============================================================

export const PROGRAMME_STATE = Object.freeze({
    NOT_CONFIGURED: "NOT_CONFIGURED",
    PARTIAL: "PARTIAL",
    ESTABLISHED: "ESTABLISHED"
});

/** A stable identity for one dimension's evidence. */
export function buildComplianceIdentity(record) {

    const source = Object(record);

    const canonical = [
        String(own(source, "dimension") ?? ""),
        String(own(source, "source") ?? ""),
        String(own(source, "jurisdiction") ?? "")
    ].join("␟");

    return createHash("sha256").update(canonical).digest("hex");

}

/**
 * Evaluates the compliance programme from held evidence.
 *
 * @param {Array} records - {dimension, source, jurisdiction?}
 */
export function evaluateComplianceProgramme(records) {

    const held = new Map();
    const list = Array.isArray(records) ? records : [];

    for (const record of list) {

        if (record === null || typeof record !== "object") {
            continue;
        }

        const dimension = own(record, "dimension");
        const source = own(record, "source");

        if (!isComplianceDimension(dimension)) {
            continue;
        }

        if (own(SATISFACTION_SOURCE, source) !== source ||
            source === SATISFACTION_SOURCE.NOT_CONFIGURED) {
            continue;
        }

        if (!held.has(dimension)) {
            held.set(dimension, new Set());
        }

        held.get(dimension).add(source);

    }

    const satisfied = [];
    const partial = [];
    const missing = [];

    for (const dimension of ALL_DIMENSIONS) {

        const required = own(REQUIRED_SOURCES, dimension) || [];
        const have = held.get(dimension) || new Set();

        const met = required.filter((s) => have.has(s));

        if (met.length === required.length && required.length > 0) {
            satisfied.push(dimension);
        } else if (met.length > 0) {
            partial.push(dimension);
        } else {
            missing.push(dimension);
        }

    }

    const state =
        satisfied.length === ALL_DIMENSIONS.length
            ? PROGRAMME_STATE.ESTABLISHED
            : satisfied.length > 0 || partial.length > 0
                ? PROGRAMME_STATE.PARTIAL
                : PROGRAMME_STATE.NOT_CONFIGURED;

    return Object.freeze({
        state,
        satisfied: Object.freeze(satisfied),
        partial: Object.freeze(partial),
        missing: Object.freeze(missing),

        // Stated in the output so a consumer reading only the
        // result still learns it. A programme being
        // ESTABLISHED means the evidence is on file; it does
        // not mean a regulator agrees.
        legallyCompliant: EXTERNAL_VERIFICATION_REQUIRED,
        monitoringImplemented: MONITORING_IMPLEMENTED
    });

}

/** What CP248 can say about compliance today. */
export function describeCompliancePosture() {

    return Object.freeze({
        dimensions: ALL_DIMENSIONS.length,
        dimensionsSatisfied: 0,
        dimensionsPartial: 0,
        dimensionsMissing: ALL_DIMENSIONS.length,
        softwareOnlyDimensions: ALL_DIMENSIONS.filter(
            softwareAloneSuffices
        ).length,
        monitoringSignals: ALL_MONITORING_SIGNALS.length,
        monitoringThresholdsSet: 0,
        monitoringImplemented: MONITORING_IMPLEMENTED,
        complianceModelGaps: COMPLIANCE_MODEL_GAPS.length,
        jurisdictionsAllowed: 0,
        legallyCompliant: EXTERNAL_VERIFICATION_REQUIRED,
        finding:
            "RED - no dimension has any source configured, no " +
            "monitoring engine exists, and no threshold has been " +
            "set. Software alone can never satisfy any dimension."
    });

}

export default {
    EXTERNAL_VERIFICATION_REQUIRED,
    COMPLIANCE_DIMENSION,
    ALL_DIMENSIONS,
    SATISFACTION_SOURCE,
    ALL_SOURCES,
    INTERNAL_SOURCES,
    EXTERNAL_SOURCES,
    REQUIRED_SOURCES,
    CURRENT_STATE,
    COMPLIANCE_MODEL_GAPS,
    MONITORING_SIGNAL,
    ALL_MONITORING_SIGNALS,
    MONITORING_THRESHOLD,
    MONITORING_IMPLEMENTED,
    GEO_SOURCE,
    ALL_GEO_SOURCES,
    JURISDICTION_DECISION,
    JURISDICTION_FIELDS,
    FORBIDDEN_JURISDICTION_FIELDS,
    PROGRAMME_STATE,
    isComplianceDimension,
    softwareAloneSuffices,
    noDimensionIsSoftwareOnly,
    noThresholdInvented,
    determineJurisdiction,
    buildComplianceIdentity,
    evaluateComplianceProgramme,
    describeCompliancePosture
};
