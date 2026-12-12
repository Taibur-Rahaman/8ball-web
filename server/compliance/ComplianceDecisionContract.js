// ============================================================
// COMPLIANCE DECISION CONTRACT - CP249
// ============================================================
//
// How externally supplied compliance evidence becomes a
// decision about one dimension for one subject.
//
// This is NOT a claim of legal compliance. It is the shape the
// answer must have when a vendor, an operator process and a
// lawyer have each done their part. No vendor is selected, no
// vendor is contacted, no threshold is invented, and no
// jurisdiction is allowed.
//
// ---- WHAT CP222 ALREADY DOES, MEASURED ----
//
// `EligibilityService.requireRealMoneyEligibility` is already
// THE single guard, and it already fails closed at four
// heights: no policy, no requirements, no freshness policy, no
// record. It is called exactly once per money action, from
// four places, and there are exactly four money actions:
//
//   DEPOSIT_INTENT     paymentIntents.routes.js
//   WITHDRAWAL_CREATE  withdrawals.routes.js
//   TOURNAMENT_ENTRY   tournament.routes.js
//   MATCH_ENTRY        server.js
//
// CP249 does not add a fifth guard to any of those. Doing so
// would be the duplication the brief forbids, and a boundary
// that exists in two places is one that will eventually
// disagree with itself.
//
// ---- WHERE CP249's VOCABULARY DIFFERS, AND WHY ----
//
// CP222 `CHECK_STATE` is PASS / FAIL / PENDING / UNKNOWN /
// REVIEW_REQUIRED. CP249 needs six, and the two differences
// are deliberate:
//
//   UNKNOWN  ->  NOT_AVAILABLE
//        "we have no answer" is better named for a boundary
//        that has to explain itself to an operator. The
//        mapping is explicit in CHECK_STATE_TO_DECISION and
//        is asserted, so the two vocabularies cannot drift.
//
//   EXPIRED  is NEW
//        CP222 handles staleness once, for the whole record,
//        via `checkedAt` and `DECISION_MAX_AGE_MS`. That is
//        correct for a record-level freshness policy and
//        insufficient per dimension: a sanctions screen from
//        this morning and an identity check from two years ago
//        are not equally current, and collapsing them means
//        the oldest evidence silently inherits the newest
//        timestamp.
//
// EXPIRED is kept distinct from FAIL because they are
// different facts with different remedies. FAIL means the
// check ran and the subject did not pass. EXPIRED means the
// check ran, the subject passed, and the answer is too old to
// rely on. Both refuse. Only one of them is a statement about
// the person.
//
// ---- NO EXPIRY PERIOD IS INVENTED HERE ----
//
// Every dimension's freshness requirement is recorded; no
// dimension carries a number. `DECISION_MAX_AGE_MS` is
// measured null in ComplianceModel today, and CP248 recorded
// that as a finding rather than filling it in. CP249 does the
// same: a TTL invented here would be indistinguishable in the
// code from one a compliance officer set.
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

/** CP247's marker for a question this repository cannot answer. */
export const EXTERNAL_VERIFICATION_REQUIRED =
    "EXTERNAL_VERIFICATION_REQUIRED";


// ============================================================
// DECISION STATES
// ============================================================

export const DECISION = Object.freeze({

    /** No evidence exists. The state of every dimension today. */
    NOT_AVAILABLE: "NOT_AVAILABLE",

    /** Evidence was requested; no answer yet. */
    PENDING: "PENDING",

    /** The check ran and the subject satisfied it. */
    PASS: "PASS",

    /** The check ran and the subject did not satisfy it. */
    FAIL: "FAIL",

    /** A human must look before this can proceed. */
    REVIEW_REQUIRED: "REVIEW_REQUIRED",

    /** It passed once, and that answer is too old to rely on. */
    EXPIRED: "EXPIRED"

});

export const ALL_DECISIONS = Object.freeze(Object.keys(DECISION));

/**
 * The ONLY state that satisfies a positive requirement.
 *
 * Exported as a single value rather than a set so that
 * widening it is a one-line diff someone has to justify.
 */
export const SATISFYING_DECISION = DECISION.PASS;

/** True only for PASS. Everything else refuses. */
export function satisfies(decision) {
    return decision === SATISFYING_DECISION;
}

/**
 * Non-PASS states that a human can act on, as distinct from
 * states that describe the subject.
 *
 * REVIEW_REQUIRED and PENDING are process states: the platform
 * owes someone an action. FAIL is a finding about the subject.
 * EXPIRED and NOT_AVAILABLE are statements about the evidence.
 * Keeping them apart is what lets an operator queue exist
 * without telling a user that a person is looking at them.
 */
export const ACTIONABLE_DECISIONS = Object.freeze([
    DECISION.PENDING,
    DECISION.REVIEW_REQUIRED
]);

export function isDecision(value) {
    return typeof value === "string" &&
        own(DECISION, value) === value;
}

/**
 * CP222 CHECK_STATE -> CP249 DECISION.
 *
 * Total over CP222's five states, and asserted to be so. A
 * CP222 state with no mapping would silently become undefined
 * and then not-PASS, which is safe but unexplainable.
 */
export const CHECK_STATE_TO_DECISION = Object.freeze({
    PASS: DECISION.PASS,
    FAIL: DECISION.FAIL,
    PENDING: DECISION.PENDING,
    REVIEW_REQUIRED: DECISION.REVIEW_REQUIRED,
    UNKNOWN: DECISION.NOT_AVAILABLE
});

/**
 * Translates a CP222 check state.
 *
 * An unrecognised input becomes NOT_AVAILABLE, never PASS.
 */
export function decisionFromCheckState(state) {
    const mapped = own(CHECK_STATE_TO_DECISION, state);
    return isDecision(mapped) ? mapped : DECISION.NOT_AVAILABLE;
}


// ============================================================
// DIMENSIONS
// ============================================================
//
// Derived from what the code actually carries, not from a
// wish-list:
//
//   * CP222 REQUIRED_CHECKS has eight and GATES on them.
//   * CP248 named fourteen at the programme layer.
//   * The CP249 brief lists twelve.
//
// The union is what appears below, with one rule that is not
// negotiable: CP249's required set must be a SUPERSET of
// CP222's. TERMS is not in the CP249 brief's list, and
// dropping it would make this aggregate weaker than the gate
// it sits beside - a checkpoint that quietly removes a
// requirement is worse than one that adds none.

export const DIMENSION = Object.freeze({

    // ---- the eight CP222 already gates on ----
    IDENTITY: "IDENTITY",
    AGE: "AGE",
    AML: "AML",
    SANCTIONS: "SANCTIONS",
    JURISDICTION: "JURISDICTION",
    GEOLOCATION: "GEOLOCATION",
    SELF_EXCLUSION: "SELF_EXCLUSION",
    TERMS: "TERMS",

    // ---- the five CP248 measured as absent ----
    KYC: "KYC",
    KYB: "KYB",
    PEP: "PEP",
    RESPONSIBLE_GAMBLING: "RESPONSIBLE_GAMBLING",
    TRANSACTION_MONITORING: "TRANSACTION_MONITORING"

});

export const ALL_DIMENSIONS = Object.freeze(Object.keys(DIMENSION));

/**
 * CP222's own eight, under CP249 names.
 *
 * GEO is CP222's name; GEOLOCATION is CP248's and the brief's.
 * The rename is recorded here rather than applied to CP222,
 * because renaming a member of a gate that four routes call is
 * a change to the gate, and CP249 is not authorised to make
 * one.
 */
export const CP222_CHECK_FOR_DIMENSION = Object.freeze({
    IDENTITY: "IDENTITY",
    AGE: "AGE",
    AML: "AML",
    SANCTIONS: "SANCTIONS",
    JURISDICTION: "JURISDICTION",
    GEOLOCATION: "GEO",
    SELF_EXCLUSION: "SELF_EXCLUSION",
    TERMS: "TERMS"
});

/** Dimensions CP222 already gates on. */
export const CP222_ENFORCED_DIMENSIONS = Object.freeze(
    Object.keys(CP222_CHECK_FOR_DIMENSION));

/**
 * Dimensions no check in this repository can evaluate.
 *
 * Recorded, not patched. Adding KYC to CP222's REQUIRED_CHECKS
 * would make a live gate depend on a check nothing can answer,
 * turning a documented gap into an outage. CP248 reached the
 * same conclusion and this restates it as data.
 */
export const UNEVALUABLE_DIMENSIONS = Object.freeze(
    ALL_DIMENSIONS.filter(
        (d) => own(CP222_CHECK_FOR_DIMENSION, d) === undefined));

/**
 * Whether a dimension applies to a natural person, a business,
 * or both.
 *
 * KYB is the only business-only dimension: requiring it of
 * every individual player would make the aggregate
 * permanently unsatisfiable, which looks like strictness and
 * behaves like a bug.
 */
export const SUBJECT_KIND = Object.freeze({
    INDIVIDUAL: "INDIVIDUAL",
    BUSINESS: "BUSINESS"
});

export const DIMENSION_APPLIES_TO = Object.freeze({
    IDENTITY: Object.freeze(["INDIVIDUAL", "BUSINESS"]),
    AGE: Object.freeze(["INDIVIDUAL"]),
    AML: Object.freeze(["INDIVIDUAL", "BUSINESS"]),
    SANCTIONS: Object.freeze(["INDIVIDUAL", "BUSINESS"]),
    JURISDICTION: Object.freeze(["INDIVIDUAL", "BUSINESS"]),
    GEOLOCATION: Object.freeze(["INDIVIDUAL", "BUSINESS"]),
    SELF_EXCLUSION: Object.freeze(["INDIVIDUAL"]),
    TERMS: Object.freeze(["INDIVIDUAL", "BUSINESS"]),
    KYC: Object.freeze(["INDIVIDUAL"]),
    KYB: Object.freeze(["BUSINESS"]),
    PEP: Object.freeze(["INDIVIDUAL"]),
    RESPONSIBLE_GAMBLING: Object.freeze(["INDIVIDUAL"]),
    TRANSACTION_MONITORING: Object.freeze(["INDIVIDUAL", "BUSINESS"])
});

/** Does this dimension apply to this kind of subject? */
export function dimensionApplies(dimension, subjectKind) {
    const applies = own(DIMENSION_APPLIES_TO, dimension);
    return Array.isArray(applies) && applies.includes(subjectKind);
}

export function isDimension(value) {
    return typeof value === "string" &&
        own(DIMENSION, value) === value;
}


// ============================================================
// PROVENANCE
// ============================================================
//
// CP248 built a seven-rung provenance ladder for COMMERCIAL
// evidence about a provider. This is evidence about a PERSON,
// and the sources differ: there is no "the provider told us"
// for a user's age, and there is a "the user told us" which
// has no commercial analogue and is worth naming precisely
// because it is the one everyone reaches for first.

export const PROVENANCE = Object.freeze({

    /** Nothing was supplied. */
    NOT_PROVIDED: "NOT_PROVIDED",

    /**
     * The subject asserted it about themselves. A typed date
     * of birth, a ticked box, a self-declared country.
     *
     * Never qualifying. This is the entire reason the
     * distinction exists.
     */
    SELF_ASSERTED: "SELF_ASSERTED",

    /** Derived from platform data: an IP, a device, a pattern. */
    PLATFORM_INFERENCE: "PLATFORM_INFERENCE",

    /** A document was supplied. Supplied is not verified. */
    DOCUMENT_SUBMITTED: "DOCUMENT_SUBMITTED",

    /** A named third-party vendor returned a result. */
    VENDOR_VERIFICATION: "VENDOR_VERIFICATION",

    /** A named human at this platform reviewed it. */
    OPERATOR_REVIEW: "OPERATOR_REVIEW",

    /** A regulator, auditor or court established it. */
    LEGAL_DETERMINATION: "LEGAL_DETERMINATION"

});

export const PROVENANCE_LADDER = Object.freeze([
    PROVENANCE.NOT_PROVIDED,
    PROVENANCE.SELF_ASSERTED,
    PROVENANCE.PLATFORM_INFERENCE,
    PROVENANCE.DOCUMENT_SUBMITTED,
    PROVENANCE.VENDOR_VERIFICATION,
    PROVENANCE.OPERATOR_REVIEW,
    PROVENANCE.LEGAL_DETERMINATION
]);

/**
 * Provenance that can never satisfy any dimension.
 *
 * DOCUMENT_SUBMITTED is on this list, and that is the point of
 * Phase 14: a user uploading a passport photograph is not KYC.
 * It is an input to KYC. Treating the upload as the evidence
 * is the single commonest way a KYC programme turns out to be
 * a file store.
 */
export const NEVER_QUALIFYING_PROVENANCE = Object.freeze([
    PROVENANCE.NOT_PROVIDED,
    PROVENANCE.SELF_ASSERTED,
    PROVENANCE.PLATFORM_INFERENCE,
    PROVENANCE.DOCUMENT_SUBMITTED
]);

export function provenanceRank(value) {
    if (typeof value !== "string") {
        return -1;
    }
    return PROVENANCE_LADDER.indexOf(value);
}

export function isProvenance(value) {
    return provenanceRank(value) >= 0;
}

/**
 * The minimum provenance each dimension needs.
 *
 * ---- GEOLOCATION, AND A CONTRADICTION WORTH RECORDING ----
 *
 * This table first gave GEOLOCATION a floor of
 * PLATFORM_INFERENCE, on the reasoning that an IP lookup IS
 * the mechanism. That was wrong twice over.
 *
 * Mechanically it was incoherent: PLATFORM_INFERENCE is on
 * NEVER_QUALIFYING_PROVENANCE, so the floor could never be
 * met and GEOLOCATION was permanently unsatisfiable - a
 * dimension that looks strict and behaves as a bug. The
 * aggregator found it on its first full-evidence run.
 *
 * Substantively it was worse. An IP lookup is defeated by a
 * VPN, which is one click and costs nothing. Accepting it as
 * sufficient for a money gate would mean the geolocation
 * control could be turned off by the user it constrains. The
 * floor is therefore VENDOR_VERIFICATION: a vendor that does
 * proxy and VPN detection, and says so.
 *
 * `noFloorIsNeverQualifying()` below now asserts the class of
 * mistake, so the next one fails a test rather than a run.
 */
export const REQUIRED_PROVENANCE = Object.freeze({
    IDENTITY: PROVENANCE.VENDOR_VERIFICATION,
    AGE: PROVENANCE.VENDOR_VERIFICATION,
    AML: PROVENANCE.VENDOR_VERIFICATION,
    SANCTIONS: PROVENANCE.VENDOR_VERIFICATION,
    JURISDICTION: PROVENANCE.LEGAL_DETERMINATION,
    GEOLOCATION: PROVENANCE.VENDOR_VERIFICATION,
    SELF_EXCLUSION: PROVENANCE.OPERATOR_REVIEW,
    TERMS: PROVENANCE.OPERATOR_REVIEW,
    KYC: PROVENANCE.VENDOR_VERIFICATION,
    KYB: PROVENANCE.VENDOR_VERIFICATION,
    PEP: PROVENANCE.VENDOR_VERIFICATION,
    RESPONSIBLE_GAMBLING: PROVENANCE.OPERATOR_REVIEW,
    TRANSACTION_MONITORING: PROVENANCE.VENDOR_VERIFICATION
});

/** Does this provenance meet the floor for this dimension? */
export function provenanceSatisfies(dimension, provenance) {

    if (!isDimension(dimension)) {
        return false;
    }

    if (NEVER_QUALIFYING_PROVENANCE.includes(provenance)) {
        return false;
    }

    const floor = provenanceRank(own(REQUIRED_PROVENANCE, dimension));
    const actual = provenanceRank(provenance);

    if (floor < 0 || actual < 0) {
        return false;
    }

    return actual >= floor;

}


// ============================================================
// FRESHNESS
// ============================================================

export const FRESHNESS_REQUIREMENT = Object.freeze({
    /** True once, true forever. Nothing here qualifies. */
    IMMUTABLE: "IMMUTABLE",
    /** Must carry its own expiry, which must not have passed. */
    EXPIRY_REQUIRED: "EXPIRY_REQUIRED",
    /** Must have been observed recently. Period external. */
    RECENCY_REQUIRED: "RECENCY_REQUIRED",
    /** Must be re-run when a named event occurs. */
    EVENT_REVERIFICATION: "EVENT_REVERIFICATION"
});

/**
 * Per-dimension freshness. Every period is external.
 *
 * SANCTIONS is RECENCY_REQUIRED and not EXPIRY_REQUIRED for a
 * reason worth stating: sanctions lists change without warning
 * and without reference to when anyone was last screened, so a
 * screen does not "expire" on a schedule - it decays, and the
 * decay rate is a matter for a compliance programme.
 */
export const FRESHNESS_POLICY = Object.freeze({

    IDENTITY: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.EVENT_REVERIFICATION,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "name change, or a document reaching its expiry"
    }),

    AGE: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.EVENT_REVERIFICATION,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "identity re-verification"
    }),

    AML: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.RECENCY_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "risk-rating change or periodic review"
    }),

    SANCTIONS: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.RECENCY_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "any sanctions list update"
    }),

    JURISDICTION: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.EVENT_REVERIFICATION,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "licence grant, lapse or regulatory change"
    }),

    GEOLOCATION: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.RECENCY_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "each money action"
    }),

    SELF_EXCLUSION: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.RECENCY_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "any self-exclusion register update"
    }),

    TERMS: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.EVENT_REVERIFICATION,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "terms revision"
    }),

    KYC: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "periodic refresh or risk-rating change"
    }),

    KYB: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "change of control or beneficial ownership"
    }),

    PEP: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.RECENCY_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "any PEP list update"
    }),

    RESPONSIBLE_GAMBLING: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.RECENCY_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "limit change or intervention"
    }),

    TRANSACTION_MONITORING: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.RECENCY_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "each money action"
    })

});

export function freshnessPolicyFor(dimension) {
    if (!isDimension(dimension)) {
        return null;
    }
    return own(FRESHNESS_POLICY, dimension) || null;
}

/** True when every dimension has a policy. Guards drift. */
export function freshnessPolicyIsTotal() {
    return ALL_DIMENSIONS.every(
        (d) => own(FRESHNESS_POLICY, d) !== undefined);
}

/**
 * True when no dimension's floor is a provenance that can
 * never qualify.
 *
 * A floor set to a never-qualifying rung makes its dimension
 * permanently unsatisfiable. That is not strictness; it is a
 * dimension that can never be cleared, which in an aggregate
 * that requires EVERY dimension means no subject can ever
 * transact. GEOLOCATION was exactly this until the aggregator
 * caught it.
 */
export function noFloorIsNeverQualifying() {
    return ALL_DIMENSIONS.every(
        (d) => !NEVER_QUALIFYING_PROVENANCE.includes(
            own(REQUIRED_PROVENANCE, d)));
}

/**
 * True when every dimension is satisfiable in principle - that
 * is, some rung on the ladder meets its floor.
 *
 * The direct statement of the invariant GEOLOCATION broke.
 */
export function everyDimensionIsSatisfiable() {
    return ALL_DIMENSIONS.every(
        (d) => PROVENANCE_LADDER.some(
            (p) => provenanceSatisfies(d, p)));
}

/** True when no dimension carries an invented period. */
export function noExpiryPeriodInvented() {
    return ALL_DIMENSIONS.every(
        (d) => own(FRESHNESS_POLICY, d).period ===
            EXTERNAL_VERIFICATION_REQUIRED);
}


// ============================================================
// EVIDENCE SHAPE
// ============================================================

/** What a compliance evidence record may carry. */
export const EVIDENCE_FIELDS = Object.freeze([
    "dimension",
    "subjectId",
    "subjectKind",
    "decision",
    "provenance",
    "source",
    "reference",
    "observedAt",
    "expiresAt",
    "recordedBy",
    "scope"
]);

export const REQUIRED_EVIDENCE_FIELDS = Object.freeze([
    "dimension",
    "subjectId",
    "decision",
    "provenance",
    "observedAt"
]);

/**
 * Field names a caller may never supply.
 *
 * `compliancePassed` heads the list because the brief names it
 * and because it is the exact shape a future integration would
 * reach for. The bare words are here too: a boundary that
 * refuses `compliancePassed` but accepts `passed` has refused
 * a spelling, not an attack.
 */
export const FORBIDDEN_CONCLUSION_FIELDS = Object.freeze([
    "compliancePassed",
    "compliance_passed",
    "compliant",
    "allPassed",
    "all_passed",
    "kycPassed",
    "kyc_passed",
    "amlPassed",
    "aml_passed",
    "sanctionsPassed",
    "sanctions_passed",
    "jurisdictionAllowed",
    "jurisdiction_allowed",
    "ageVerified",
    "age_verified",
    "identityVerified",
    "identity_verified",
    "eligible",
    "allowed",
    "approved",
    "verified",
    "passed",
    "clear",
    "cleared",
    "whitelisted",
    "riskScore",
    "risk_score",
    "override"
]);

/** Secret-shaped names. A compliance record never carries one. */
export const FORBIDDEN_SECRET_FIELDS = Object.freeze([
    "apiKey", "api_key", "apiSecret", "api_secret",
    "secret", "secretKey", "secret_key",
    "privateKey", "private_key",
    "webhookSecret", "webhook_secret",
    "accessToken", "access_token",
    "refreshToken", "refresh_token",
    "password", "passphrase",
    "bearer", "authorization",
    "credential", "credentials",
    "mnemonic", "seed", "seedPhrase", "seed_phrase"
]);

/**
 * Field names carrying personal data this boundary refuses.
 *
 * ---- WHY A COMPLIANCE CONTRACT REFUSES PERSONAL DATA ----
 *
 * It is tempting to let the evidence record carry the date of
 * birth that proved the age, or the document number that
 * proved the identity - it is, after all, the evidence.
 *
 * It is refused for the same reason CP231 refuses credentials:
 * anything this module accepts can reach a stack trace, a log
 * line, an error response and a test fixture. A compliance
 * record's job is to say a check was performed, by whom, when,
 * and with what result. The underlying document belongs with
 * the vendor that verified it, under that vendor's retention
 * policy, not scattered through this platform's logs.
 *
 * `reference` carries the vendor's opaque case identifier,
 * which is how the underlying record is found when it is
 * genuinely needed.
 */
export const FORBIDDEN_PERSONAL_FIELDS = Object.freeze([
    "dateOfBirth", "date_of_birth", "dob",
    "nationalId", "national_id",
    "ssn", "socialSecurityNumber",
    "passportNumber", "passport_number", "passport",
    "drivingLicence", "driversLicense",
    "taxId", "tax_id",
    "address", "postalAddress", "homeAddress",
    "fullName", "full_name", "legalName",
    "email", "emailAddress",
    "phone", "phoneNumber", "telephone",
    "ipAddress", "ip_address",
    "documentImage", "documentScan", "selfie",
    "biometric", "faceScan", "fingerprint"
]);

export const EVIDENCE_REFUSAL = Object.freeze({
    NOT_AN_OBJECT: "NOT_AN_OBJECT",
    UNKNOWN_FIELD: "UNKNOWN_FIELD",
    MISSING_FIELD: "MISSING_FIELD",
    INHERITED_FIELD: "INHERITED_FIELD",
    UNKNOWN_DIMENSION: "UNKNOWN_DIMENSION",
    UNKNOWN_DECISION: "UNKNOWN_DECISION",
    UNKNOWN_PROVENANCE: "UNKNOWN_PROVENANCE",
    PROVENANCE_TOO_WEAK: "PROVENANCE_TOO_WEAK",
    FORBIDDEN_CONCLUSION: "FORBIDDEN_CONCLUSION",
    SECRET_FIELD: "SECRET_FIELD",
    PERSONAL_DATA_FIELD: "PERSONAL_DATA_FIELD",
    NOT_A_STRING: "NOT_A_STRING",
    LABEL_NOT_CLEAN: "LABEL_NOT_CLEAN",
    LABEL_TOO_LONG: "LABEL_TOO_LONG",
    TIMESTAMP_NOT_ISO: "TIMESTAMP_NOT_ISO",
    OBSERVED_IN_FUTURE: "OBSERVED_IN_FUTURE",
    EXPIRY_REQUIRED: "EXPIRY_REQUIRED",
    EXPIRY_BEFORE_OBSERVATION: "EXPIRY_BEFORE_OBSERVATION",
    UNKNOWN_SUBJECT_KIND: "UNKNOWN_SUBJECT_KIND",
    DIMENSION_NOT_APPLICABLE: "DIMENSION_NOT_APPLICABLE",
    SOURCE_REQUIRED: "SOURCE_REQUIRED"
});

export const EVIDENCE_LIMITS = Object.freeze({
    MAX_LABEL: 120,
    MAX_SCOPE: 200
});

/** A label safe to store and print. */
export function isCleanLabel(value, max = EVIDENCE_LIMITS.MAX_LABEL) {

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

/** Strict ISO-8601 instant, UTC, to the millisecond. */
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
 * A stable identity for one compliance claim.
 *
 * Includes dimension, subject, provenance and source: the same
 * dimension established by a different vendor is a different
 * claim, and collapsing them would let a weaker source occupy
 * the slot a stronger one earned.
 *
 * EXCLUDES observedAt and expiresAt - re-running the same check
 * with the same vendor is the same claim, refreshed.
 */
export function buildEvidenceIdentity(evidence) {

    const source = Object(evidence);

    const canonical = [
        String(own(source, "dimension") ?? ""),
        String(own(source, "subjectId") ?? ""),
        String(own(source, "subjectKind") ?? ""),
        String(own(source, "provenance") ?? ""),
        String(own(source, "source") ?? ""),
        String(own(source, "scope") ?? "")
    ].join("␟");

    return createHash("sha256").update(canonical).digest("hex");

}

/** The first own property matching a forbidden name, or null. */
export function carriesForbiddenField(value, names) {

    if (value === null || typeof value !== "object") {
        return null;
    }

    for (const name of names) {
        if (Object.prototype.hasOwnProperty.call(value, name)) {
            return name;
        }
    }

    return null;

}

/**
 * Validates ONE compliance evidence record.
 *
 * `now` is supplied by the caller so expiry is deterministic.
 * When it is absent, expiry is NOT evaluated - and crucially,
 * an absent clock never turns a stale record into a fresh one:
 * it simply leaves the question unanswered, and the aggregator
 * treats an unanswered freshness question as not-PASS.
 */
export function validateComplianceEvidence(evidence, options = {}) {

    const refusals = [];
    const add = (code, field, detail) =>
        refusals.push(Object.freeze({ code, field, detail }));

    if (evidence === null || typeof evidence !== "object" ||
        Array.isArray(evidence)) {
        return Object.freeze({
            ok: false,
            refusals: Object.freeze([
                Object.freeze({
                    code: EVIDENCE_REFUSAL.NOT_AN_OBJECT,
                    field: null,
                    detail: "evidence must be a plain object"
                })
            ])
        });
    }

    // ---- unknown, inherited, forbidden ----

    for (const key of Object.keys(evidence)) {
        if (!EVIDENCE_FIELDS.includes(key)) {
            add(EVIDENCE_REFUSAL.UNKNOWN_FIELD, key,
                "not an evidence field");
        }
    }

    for (const field of EVIDENCE_FIELDS) {
        const inherited =
            !Object.prototype.hasOwnProperty.call(evidence, field) &&
            evidence[field] !== undefined;
        if (inherited) {
            add(EVIDENCE_REFUSAL.INHERITED_FIELD, field,
                "inherited from the prototype");
        }
    }

    const conclusion =
        carriesForbiddenField(evidence, FORBIDDEN_CONCLUSION_FIELDS);
    if (conclusion) {
        add(EVIDENCE_REFUSAL.FORBIDDEN_CONCLUSION, conclusion,
            "a caller may not assert a compliance conclusion");
    }

    const secret =
        carriesForbiddenField(evidence, FORBIDDEN_SECRET_FIELDS);
    if (secret) {
        add(EVIDENCE_REFUSAL.SECRET_FIELD, secret,
            "a compliance record never carries a secret");
    }

    const personal =
        carriesForbiddenField(evidence, FORBIDDEN_PERSONAL_FIELDS);
    if (personal) {
        add(EVIDENCE_REFUSAL.PERSONAL_DATA_FIELD, personal,
            "personal data belongs with the verifying vendor");
    }

    for (const field of REQUIRED_EVIDENCE_FIELDS) {
        if (own(evidence, field) === undefined) {
            add(EVIDENCE_REFUSAL.MISSING_FIELD, field, "required");
        }
    }

    // ---- dimension, decision, subject kind ----

    const dimension = own(evidence, "dimension");

    if (dimension !== undefined && !isDimension(dimension)) {
        add(EVIDENCE_REFUSAL.UNKNOWN_DIMENSION, "dimension",
            "not a compliance dimension");
    }

    const decision = own(evidence, "decision");

    if (decision !== undefined && !isDecision(decision)) {
        add(EVIDENCE_REFUSAL.UNKNOWN_DECISION, "decision",
            "not a decision state");
    }

    const subjectKind = own(evidence, "subjectKind");

    if (subjectKind !== undefined) {
        if (own(SUBJECT_KIND, subjectKind) !== subjectKind) {
            add(EVIDENCE_REFUSAL.UNKNOWN_SUBJECT_KIND, "subjectKind",
                "not INDIVIDUAL or BUSINESS");
        } else if (isDimension(dimension) &&
                   !dimensionApplies(dimension, subjectKind)) {
            add(EVIDENCE_REFUSAL.DIMENSION_NOT_APPLICABLE,
                "dimension",
                `${dimension} does not apply to ${subjectKind}`);
        }
    }

    // ---- labels ----

    for (const field of ["subjectId", "source", "reference",
        "recordedBy"]) {
        const value = own(evidence, field);
        if (value === undefined) {
            continue;
        }
        if (typeof value !== "string") {
            add(EVIDENCE_REFUSAL.NOT_A_STRING, field, typeof value);
        } else if (value.length > EVIDENCE_LIMITS.MAX_LABEL) {
            add(EVIDENCE_REFUSAL.LABEL_TOO_LONG, field,
                `${value.length} > ${EVIDENCE_LIMITS.MAX_LABEL}`);
        } else if (!isCleanLabel(value)) {
            add(EVIDENCE_REFUSAL.LABEL_NOT_CLEAN, field,
                "empty, padded or contains a control character");
        }
    }

    const scope = own(evidence, "scope");
    if (scope !== undefined) {
        if (typeof scope !== "string") {
            add(EVIDENCE_REFUSAL.NOT_A_STRING, "scope", typeof scope);
        } else if (!isCleanLabel(scope, EVIDENCE_LIMITS.MAX_SCOPE)) {
            add(EVIDENCE_REFUSAL.LABEL_NOT_CLEAN, "scope",
                "empty, padded, oversized or control characters");
        }
    }

    // ---- provenance ----

    const provenance = own(evidence, "provenance");

    if (provenance !== undefined) {
        if (!isProvenance(provenance)) {
            add(EVIDENCE_REFUSAL.UNKNOWN_PROVENANCE, "provenance",
                "not on the provenance ladder");
        } else if (isDimension(dimension) &&
                   decision === DECISION.PASS &&
                   !provenanceSatisfies(dimension, provenance)) {
            // The floor binds on a PASS only. A FAIL or a
            // PENDING recorded from a weak source is still worth
            // holding: refusing to record "the user says they
            // are 12" would discard the one self-assertion that
            // should stop an account.
            add(EVIDENCE_REFUSAL.PROVENANCE_TOO_WEAK, "provenance",
                `a PASS for ${dimension} requires at least ` +
                `${REQUIRED_PROVENANCE[dimension]}`);
        }
    }

    // A qualifying provenance must name WHO. "vendor verified"
    // without a vendor is an assertion about an assertion.
    if (provenanceRank(provenance) >=
            provenanceRank(PROVENANCE.VENDOR_VERIFICATION) &&
        own(evidence, "source") === undefined) {
        add(EVIDENCE_REFUSAL.SOURCE_REQUIRED, "source",
            "evidence at this provenance must name its source");
    }

    // ---- timestamps ----

    const observedAt = own(evidence, "observedAt");
    const expiresAt = own(evidence, "expiresAt");

    if (observedAt !== undefined && !isIsoInstant(observedAt)) {
        add(EVIDENCE_REFUSAL.TIMESTAMP_NOT_ISO, "observedAt",
            "not an ISO-8601 UTC millisecond instant");
    }

    if (expiresAt !== undefined && !isIsoInstant(expiresAt)) {
        add(EVIDENCE_REFUSAL.TIMESTAMP_NOT_ISO, "expiresAt",
            "not an ISO-8601 UTC millisecond instant");
    }

    if (isIsoInstant(observedAt) && Number.isFinite(options.now) &&
        Date.parse(observedAt) > options.now) {
        add(EVIDENCE_REFUSAL.OBSERVED_IN_FUTURE, "observedAt",
            "observed after the current instant");
    }

    if (isIsoInstant(observedAt) && isIsoInstant(expiresAt) &&
        Date.parse(expiresAt) <= Date.parse(observedAt)) {
        add(EVIDENCE_REFUSAL.EXPIRY_BEFORE_OBSERVATION, "expiresAt",
            "expiry is not after the observation");
    }

    const policy = freshnessPolicyFor(dimension);

    if (policy &&
        policy.requirement ===
            FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED &&
        decision === DECISION.PASS &&
        expiresAt === undefined) {
        add(EVIDENCE_REFUSAL.EXPIRY_REQUIRED, "expiresAt",
            `a PASS for ${dimension} carries its own expiry`);
    }

    return Object.freeze({
        ok: refusals.length === 0,
        refusals: Object.freeze(refusals)
    });

}

/**
 * The EFFECTIVE decision for a validated record at an instant.
 *
 * A PASS whose expiry has passed becomes EXPIRED, not PASS.
 * This is where the difference between "it passed" and "it
 * passes" is enforced, and it is deliberately a separate
 * function from validation: a record can be perfectly
 * well-formed and still not current.
 *
 * Invalid evidence collapses to NOT_AVAILABLE - never to the
 * decision it claimed.
 */
export function effectiveDecision(evidence, options = {}) {

    const result = validateComplianceEvidence(evidence, options);

    if (!result.ok) {
        return DECISION.NOT_AVAILABLE;
    }

    const claimed = own(evidence, "decision");

    if (claimed !== DECISION.PASS) {
        return claimed;
    }

    const expiresAt = own(evidence, "expiresAt");

    if (isIsoInstant(expiresAt)) {

        if (!Number.isFinite(options.now)) {
            // An expiring record with no clock to check it
            // against is not current. Refusing here is what
            // stops a caller from obtaining a PASS simply by
            // omitting `now`.
            return DECISION.EXPIRED;
        }

        if (Date.parse(expiresAt) <= options.now) {
            return DECISION.EXPIRED;
        }

    }

    return DECISION.PASS;

}

/** What CP249 can say about compliance decisions today. */
export function describeComplianceDecisionPosture() {

    return Object.freeze({
        decisionStates: ALL_DECISIONS.length,
        satisfyingStates: 1,
        dimensions: ALL_DIMENSIONS.length,
        cp222EnforcedDimensions: CP222_ENFORCED_DIMENSIONS.length,
        unevaluableDimensions: UNEVALUABLE_DIMENSIONS.length,
        provenanceRungs: PROVENANCE_LADDER.length,
        neverQualifyingProvenance:
            NEVER_QUALIFYING_PROVENANCE.length,
        evidenceRecordsHeld: 0,
        expiryPeriodsEstablished: 0,
        expiryPeriodsExternal: ALL_DIMENSIONS.length,
        storesPersonalData: false,
        storesSecrets: false,
        contactsVendors: false,
        canEnableMoneyMovement: false
    });

}

export default {
    EXTERNAL_VERIFICATION_REQUIRED,
    DECISION,
    ALL_DECISIONS,
    SATISFYING_DECISION,
    ACTIONABLE_DECISIONS,
    CHECK_STATE_TO_DECISION,
    DIMENSION,
    ALL_DIMENSIONS,
    CP222_CHECK_FOR_DIMENSION,
    CP222_ENFORCED_DIMENSIONS,
    UNEVALUABLE_DIMENSIONS,
    SUBJECT_KIND,
    DIMENSION_APPLIES_TO,
    PROVENANCE,
    PROVENANCE_LADDER,
    NEVER_QUALIFYING_PROVENANCE,
    REQUIRED_PROVENANCE,
    FRESHNESS_REQUIREMENT,
    FRESHNESS_POLICY,
    EVIDENCE_FIELDS,
    REQUIRED_EVIDENCE_FIELDS,
    FORBIDDEN_CONCLUSION_FIELDS,
    FORBIDDEN_SECRET_FIELDS,
    FORBIDDEN_PERSONAL_FIELDS,
    EVIDENCE_REFUSAL,
    EVIDENCE_LIMITS,
    satisfies,
    isDecision,
    decisionFromCheckState,
    isDimension,
    dimensionApplies,
    isProvenance,
    provenanceRank,
    provenanceSatisfies,
    freshnessPolicyFor,
    freshnessPolicyIsTotal,
    noExpiryPeriodInvented,
    noFloorIsNeverQualifying,
    everyDimensionIsSatisfiable,
    isCleanLabel,
    isIsoInstant,
    buildEvidenceIdentity,
    carriesForbiddenField,
    validateComplianceEvidence,
    effectiveDecision,
    describeComplianceDecisionPosture
};
