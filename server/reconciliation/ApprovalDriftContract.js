// ============================================================
// APPROVAL DRIFT FINDINGS - CP235
// ============================================================
//
// Turns a CP234 verification result into findings the existing
// discrepancy system can store, triage and review.
//
// ---- IT DETECTS NOTHING ITSELF ----
//
// CP234 is the sole verification authority. This module receives
// a verification result and translates it; it does not re-check
// a network, re-classify a validator, or form an opinion about
// whether an approval is valid. A second detector would be a
// second answer, and the whole point of CP234 was to have one.
//
// ---- AND IT REPAIRS NOTHING ----
//
// A finding is a report. Nothing here revokes an approval,
// disables a rail, mutates a registry or moves money - and the
// module imports nothing that could.
//
// ---- THE FOUR GAPS CP235 FOUND, BY RUNNING THE CODE ----
//
// 1. `discrepancyIdFor` returned NULL for an approval. Its
//    subject must be a withdrawal or a user, and an approval is
//    neither - so `openDiscrepancy` refused the finding outright
//    rather than inventing an id. Approval drift was not
//    awkward to store; it was unstorable.
//
// 2. `discrepancy_type` was CHECK-constrained to five ledger
//    codes. Any CP234 drift code was 23514.
//
// 3. There was no approval subject column.
//
// 4. `severity` allowed INFO, WARNING and CRITICAL. `HIGH` was
//    23514.
//
// Migration 023 closed all four by widening CP189's table rather
// than adding a second one.

import {
    DRIFT,
    DRIFT_ORDER,
    VERIFICATION_STATUS,
    COMMERCIAL_DRIFT_FOR,
    VERIFIER_VERSION
} from "../audit/ApprovalVerificationContract.js";

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;

const SHA256_SHAPE = /^[0-9a-f]{64}$/;


// ============================================================
// PHASE 1 - CATEGORIES
// ============================================================

/**
 * The triage categories, matching migration 023's CHECK.
 *
 * ---- TEN, BECAUSE TEN IS THE NUMBER OF RESPONSES ----
 *
 * CP234 has forty-six drift codes and migration 016's comment
 * says its type CHECK exists "so a direct INSERT cannot invent a
 * category nobody triages". Forty-six values in a triage column
 * is not triage.
 *
 * So the category answers "who is woken and what do they do":
 * audit integrity is a security incident, compliance is a legal
 * escalation, operations is an infrastructure ticket, lifecycle
 * is usually nothing. The precise code travels beside it.
 */
export const FINDING_CATEGORY = Object.freeze({
    AUDIT_INTEGRITY: "APPROVAL_AUDIT_INTEGRITY",
    EVIDENCE: "APPROVAL_EVIDENCE_DRIFT",
    NETWORK: "APPROVAL_NETWORK_DRIFT",
    VALIDATOR: "APPROVAL_VALIDATOR_DRIFT",
    PROVIDER: "APPROVAL_PROVIDER_DRIFT",
    COMPLIANCE: "APPROVAL_COMPLIANCE_DRIFT",
    COMMERCIAL: "APPROVAL_COMMERCIAL_DRIFT",
    OPERATIONS: "APPROVAL_OPERATIONS_DRIFT",
    AUTHORITY: "APPROVAL_AUTHORITY_DRIFT",
    LIFECYCLE: "APPROVAL_LIFECYCLE"
});


export const ALL_CATEGORIES = Object.freeze(
    Object.values(FINDING_CATEGORY));


/**
 * Which category each drift code belongs to.
 *
 * Built from CP234's own lists where CP234 has one - the
 * commercial slots especially - so a new slot there arrives here
 * categorised rather than uncategorised. The rest are written
 * out, because they genuinely differ one by one.
 *
 * Total over DRIFT_ORDER, and `categoryFor` refuses a code it
 * does not know rather than guessing.
 */
const CATEGORY_BY_CODE = new Map([

    [DRIFT.APPROVAL_NOT_FOUND, FINDING_CATEGORY.AUDIT_INTEGRITY],
    [DRIFT.AUDIT_INTEGRITY_FAILURE,
        FINDING_CATEGORY.AUDIT_INTEGRITY],

    [DRIFT.EVIDENCE_NOT_SUPPLIED, FINDING_CATEGORY.EVIDENCE],
    [DRIFT.EVIDENCE_IDENTITY_CHANGED, FINDING_CATEGORY.EVIDENCE],
    [DRIFT.EVIDENCE_DIGEST_CHANGED, FINDING_CATEGORY.EVIDENCE],
    [DRIFT.EVIDENCE_STALE, FINDING_CATEGORY.EVIDENCE],
    [DRIFT.EVIDENCE_HISTORICALLY_INVALID,
        FINDING_CATEGORY.EVIDENCE],
    [DRIFT.EVIDENCE_ENVIRONMENT_CHANGED,
        FINDING_CATEGORY.EVIDENCE],

    [DRIFT.NETWORK_CHANGED, FINDING_CATEGORY.NETWORK],
    [DRIFT.NETWORK_NO_LONGER_KNOWN, FINDING_CATEGORY.NETWORK],
    [DRIFT.NETWORK_NO_LONGER_SUPPORTED, FINDING_CATEGORY.NETWORK],

    [DRIFT.VALIDATOR_MISSING, FINDING_CATEGORY.VALIDATOR],
    [DRIFT.VALIDATOR_CHANGED, FINDING_CATEGORY.VALIDATOR],
    [DRIFT.VALIDATOR_NO_LONGER_VERIFIED,
        FINDING_CATEGORY.VALIDATOR],
    [DRIFT.VALIDATOR_BOUND_ELSEWHERE, FINDING_CATEGORY.VALIDATOR],

    [DRIFT.PROVIDER_CHANGED, FINDING_CATEGORY.PROVIDER],
    [DRIFT.PROVIDER_NO_LONGER_COMPATIBLE,
        FINDING_CATEGORY.PROVIDER],
    [DRIFT.CREDENTIALS_NO_LONGER_VERIFIED,
        FINDING_CATEGORY.PROVIDER],
    [DRIFT.DEPOSIT_CAPABILITY_LOST, FINDING_CATEGORY.PROVIDER],
    [DRIFT.PAYOUT_CAPABILITY_LOST, FINDING_CATEGORY.PROVIDER],
    [DRIFT.RECOVERY_CAPABILITY_LOST, FINDING_CATEGORY.PROVIDER],

    [DRIFT.COMPLIANCE_NO_LONGER_PASS,
        FINDING_CATEGORY.COMPLIANCE],

    [DRIFT.BACKUP_OPERATIONS_NOT_READY,
        FINDING_CATEGORY.OPERATIONS],
    [DRIFT.ALERTING_NOT_READY, FINDING_CATEGORY.OPERATIONS],
    [DRIFT.RESTORE_REHEARSAL_NOT_READY,
        FINDING_CATEGORY.OPERATIONS],
    [DRIFT.ON_CALL_NOT_CONFIGURED, FINDING_CATEGORY.OPERATIONS],
    [DRIFT.RECONCILIATION_NOT_READY, FINDING_CATEGORY.OPERATIONS],

    [DRIFT.APPROVAL_AUTHORITY_INVALID,
        FINDING_CATEGORY.AUTHORITY],
    [DRIFT.APPROVAL_AUTHORITY_NOT_PROVISIONED,
        FINDING_CATEGORY.AUTHORITY],

    [DRIFT.APPROVAL_SUPERSEDED, FINDING_CATEGORY.LIFECYCLE],
    [DRIFT.APPROVAL_REVOKED, FINDING_CATEGORY.LIFECYCLE],
    [DRIFT.APPROVAL_EXPIRED, FINDING_CATEGORY.LIFECYCLE],

    // Every commercial slot, from CP234's own map, so a
    // fifteenth legal requirement added there cannot arrive here
    // uncategorised.
    ...Object.values(COMMERCIAL_DRIFT_FOR).map(
        (code) => [code, FINDING_CATEGORY.COMMERCIAL])

]);


/**
 * @returns {string|null} the category, or null for a code this
 *   module does not know. Null rather than a default, because a
 *   finding nobody has categorised must not be filed under
 *   whichever category happened to be first.
 */
export function categoryFor(driftCode) {
    return CATEGORY_BY_CODE.get(driftCode) || null;
}


// ============================================================
// PHASE 3 - SEVERITY
// ============================================================

/**
 * How loud is each finding?
 *
 * ---- FOUR VALUES, NOT FIVE ----
 *
 * The brief offers CRITICAL/HIGH/MEDIUM/LOW/INFO and permits the
 * lower two "only where the condition genuinely does not
 * invalidate the approval".
 *
 * Every CP234 drift code invalidates the approval - that is what
 * INVALID means. The only findings that do not are the lifecycle
 * ones, and a revoked approval is not a defect, so those are
 * INFO. MEDIUM and LOW would be values nothing can produce, and
 * dead vocabulary in a constraint is what this repository removes
 * rather than accumulates.
 *
 * WARNING is kept because the ledger codes already use it, and
 * because one severity column with one widened vocabulary is
 * better than a second scale beside it.
 *
 * ---- SEVERITY IS DESCRIPTIVE ----
 *
 * CP186's rule, restated because it matters more here. CRITICAL
 * means "wake someone". It does not mean revoke, disable,
 * refund or freeze. Nothing in CP235 can do any of those, and
 * `severityFor` returns a string.
 */
export const FINDING_SEVERITY = Object.freeze({
    CRITICAL: "CRITICAL",
    HIGH: "HIGH",
    WARNING: "WARNING",
    INFO: "INFO"
});


/**
 * CRITICAL - a previously approved money rail cannot safely be
 * considered valid.
 *
 * The record was edited, the rail is not what was approved, the
 * law no longer permits it, or nobody was entitled to approve it.
 * Each of these means the approval itself is void, not merely
 * degraded.
 */
const CRITICAL_CODES = Object.freeze([
    DRIFT.APPROVAL_NOT_FOUND,
    DRIFT.AUDIT_INTEGRITY_FAILURE,

    // The identity of what was approved changed.
    DRIFT.EVIDENCE_IDENTITY_CHANGED,
    DRIFT.EVIDENCE_DIGEST_CHANGED,
    DRIFT.EVIDENCE_HISTORICALLY_INVALID,
    DRIFT.EVIDENCE_ENVIRONMENT_CHANGED,
    DRIFT.NETWORK_CHANGED,
    DRIFT.NETWORK_NO_LONGER_KNOWN,
    DRIFT.NETWORK_NO_LONGER_SUPPORTED,
    DRIFT.VALIDATOR_CHANGED,
    DRIFT.VALIDATOR_BOUND_ELSEWHERE,
    DRIFT.PROVIDER_CHANGED,

    // The law, and who was entitled to say so.
    DRIFT.COMPLIANCE_NO_LONGER_PASS,
    DRIFT.APPROVAL_AUTHORITY_INVALID,
    DRIFT.APPROVAL_AUTHORITY_NOT_PROVISIONED,

    // Every commercial and legal slot. A lapsed licence is not a
    // degraded rail; it is an unlawful one.
    ...Object.values(COMMERCIAL_DRIFT_FOR)
]);


/**
 * HIGH - a capability the approval depended on is gone.
 *
 * The approval is still about the right rail, approved by the
 * right authority, under a licence that still holds - and
 * something it needs no longer works. Different response time,
 * same direction of travel.
 */
const HIGH_CODES = Object.freeze([
    DRIFT.VALIDATOR_MISSING,
    DRIFT.VALIDATOR_NO_LONGER_VERIFIED,
    DRIFT.PROVIDER_NO_LONGER_COMPATIBLE,
    DRIFT.CREDENTIALS_NO_LONGER_VERIFIED,
    DRIFT.DEPOSIT_CAPABILITY_LOST,
    DRIFT.PAYOUT_CAPABILITY_LOST,
    DRIFT.RECOVERY_CAPABILITY_LOST,
    DRIFT.BACKUP_OPERATIONS_NOT_READY,
    DRIFT.RESTORE_REHEARSAL_NOT_READY,
    DRIFT.EVIDENCE_NOT_SUPPLIED,
    DRIFT.EVIDENCE_STALE
]);


/**
 * WARNING - real, and not a reason the rail is unsafe today.
 *
 * Alerting and on-call being unconfigured means a future
 * incident is less likely to be noticed. That is serious and it
 * is not the same as the approval being void.
 */
const WARNING_CODES = Object.freeze([
    DRIFT.ALERTING_NOT_READY,
    DRIFT.ON_CALL_NOT_CONFIGURED,
    DRIFT.RECONCILIATION_NOT_READY
]);


/** INFO - a decision somebody took, recorded for the history. */
const INFO_CODES = Object.freeze([
    DRIFT.APPROVAL_SUPERSEDED,
    DRIFT.APPROVAL_REVOKED,
    DRIFT.APPROVAL_EXPIRED
]);


const SEVERITY_BY_CODE = new Map([
    ...CRITICAL_CODES.map((c) => [c, FINDING_SEVERITY.CRITICAL]),
    ...HIGH_CODES.map((c) => [c, FINDING_SEVERITY.HIGH]),
    ...WARNING_CODES.map((c) => [c, FINDING_SEVERITY.WARNING]),
    ...INFO_CODES.map((c) => [c, FINDING_SEVERITY.INFO])
]);


/**
 * The codes this module has EXPLICITLY classified.
 *
 * ---- WHY THIS IS EXPORTED, AND NOT JUST INTERNAL ----
 *
 * `severityFor` defaults to CRITICAL, which is right - a finding
 * nobody has classified is the last thing that should be quiet -
 * and it has a cost: it makes membership of CRITICAL_CODES
 * behaviourally invisible. Deleting a code from that list leaves
 * it CRITICAL anyway, via the default, so no fixture could tell.
 * Two mutants survived on exactly that.
 *
 * PayoutObservability hit the same shape and solved it the same
 * way: export the classified set and have the test assert it is
 * TOTAL and EXACT over the vocabulary. The default then covers
 * only what it should - a code added to CP234 between
 * checkpoints - and deleting a deliberate classification turns
 * the suite red.
 */
export const CLASSIFIED_DRIFT_CODES = Object.freeze(
    [...SEVERITY_BY_CODE.keys()]);


/**
 * @returns {string} a FINDING_SEVERITY. An unrecognised code is
 *   CRITICAL, not INFO: CP186's rule, and a finding nobody has
 *   classified is the last thing that should be quiet.
 *
 *   `Do not silently downgrade a blocker merely to avoid an
 *   alert` - so the default is the loud one.
 */
export function severityFor(driftCode) {
    return SEVERITY_BY_CODE.get(driftCode) ||
        FINDING_SEVERITY.CRITICAL;
}


/** Severities that make a finding worth waking somebody for. */
export const ALERTING_SEVERITIES = Object.freeze([
    FINDING_SEVERITY.CRITICAL,
    FINDING_SEVERITY.HIGH
]);


// ============================================================
// PHASE 2 - FINDING IDENTITY
// ============================================================

/**
 * The deterministic identity of one logical finding.
 *
 * ---- THE SAME DRIFT A HUNDRED TIMES IS ONE FINDING ----
 *
 * Bound to the approval, the direction and the drift code, and
 * to nothing else. Not `checkedAt`, not the occurrence count,
 * not a random value, not an exception message - any of those
 * would make every sweep produce a new finding, and a hundred
 * identical rows is not a hundred problems.
 *
 * The direction is in the key even though CP233's approval id
 * already encodes it, because reading the key should not require
 * knowing that. A key that has to be decoded to be understood is
 * a key somebody will mis-decode.
 *
 * Shaped like CP186's `discrepancy::<subject>::<type>` so the
 * two kinds of finding sit in one column without a reader having
 * to guess which they are looking at.
 *
 * @returns {string|null} null for anything it cannot name
 */
export function approvalFindingIdFor({
    approvalId = null,
    direction = null,
    driftCode = null
} = {}) {

    if (typeof approvalId !== "string" ||
        !SHA256_SHAPE.test(approvalId)) {
        return null;
    }

    if (direction !== "DEPOSIT" && direction !== "PAYOUT") {
        return null;
    }

    if (!DRIFT_ORDER.includes(driftCode)) {
        return null;
    }

    return `discrepancy::approval::${approvalId}::` +
        `${direction}::${driftCode}`;

}


// ============================================================
// PHASE 1 - THE FINDING
// ============================================================

/**
 * Fields a finding must never carry.
 *
 * A finding is read by whoever is on call, stored indefinitely,
 * and shown in an operator list. The same reasoning as CP233's
 * audit record, and the same list, because the failure mode is
 * identical: the natural mistake is to put "the evidence" in the
 * finding rather than its identity.
 */
export const FORBIDDEN_FINDING_FIELDS = Object.freeze([
    "apiKey", "api_key", "secret", "secretKey", "privateKey",
    "private_key", "webhookSecret", "accessToken", "password",
    "passphrase", "mnemonic", "seed", "credential", "credentials",
    "authorization", "amount", "balance", "walletAddress",
    "destinationAddress", "userId", "user_id", "email",
    "dateOfBirth", "nationalId", "passportNumber", "kycDocument",
    "fullName", "providerResponse", "rawResponse"
]);


/** The forbidden field this object carries, or null. */
export function carriesForbiddenField(record) {

    if (record === null || typeof record !== "object") {
        return null;
    }

    const lowered = new Set(
        FORBIDDEN_FINDING_FIELDS.map((f) => f.toLowerCase()));

    for (const key of Object.keys(record)) {
        if (lowered.has(key.toLowerCase())) {
            return key;
        }
    }

    return null;

}


/**
 * Verification statuses that produce findings at all.
 *
 * VALID produces none - there is nothing wrong, and a "finding"
 * saying so would be a row per approval per sweep forever.
 *
 * Everything else does, including the lifecycle states: an
 * operator asking "why is this rail not live" six months later
 * is better served by a row than by silence.
 */
export const FINDING_STATUSES = Object.freeze([
    VERIFICATION_STATUS.INVALID,
    VERIFICATION_STATUS.CORRUPTED,
    VERIFICATION_STATUS.SUPERSEDED,
    VERIFICATION_STATUS.REVOKED,
    VERIFICATION_STATUS.EXPIRED,
    VERIFICATION_STATUS.NOT_FOUND
]);


/**
 * Translates one CP234 result into findings.
 *
 * ---- ONE FINDING PER DRIFT CODE ----
 *
 * Not one per verification. An approval with twenty-six
 * blockers has twenty-six things wrong with it, each with its
 * own severity, its own category, its own lifecycle and its own
 * fix. Collapsing them into one row would mean resolving the
 * licence also resolves the missing validator.
 *
 * ---- A VALID RESULT PRODUCES NOTHING ----
 *
 * Deliberately, and it is the difference between a monitor and a
 * log. `findings: []` is the answer for a healthy approval.
 *
 * @returns {object} frozen { findings, skipped }
 */
export function findingsFromVerification(result, {
    maxFindings = 100
} = {}) {

    const findings = [];
    const skipped = [];

    if (result === null || typeof result !== "object") {
        return Object.freeze({
            findings: Object.freeze([]),
            skipped: Object.freeze([]),
            status: null
        });
    }

    const status = own(result, "currentState");

    if (!FINDING_STATUSES.includes(status)) {
        return Object.freeze({
            findings: Object.freeze([]),
            skipped: Object.freeze([]),
            status: status || null
        });
    }

    const approvalId = own(result, "approvalId");
    const direction = own(result, "direction");
    const drift = own(result, "drift");

    for (const driftCode of Array.isArray(drift) ? drift : []) {

        if (findings.length >= maxFindings) {
            skipped.push(driftCode);
            continue;
        }

        const key = approvalFindingIdFor({
            approvalId, direction, driftCode
        });

        const category = categoryFor(driftCode);

        // A finding this model cannot name or categorise is
        // SKIPPED, not given a default. CP189 made the same call
        // about findings it could not name: a random id is not an
        // identity, and an arbitrary category is not triage.
        if (key === null || category === null) {
            skipped.push(driftCode);
            continue;
        }

        findings.push(Object.freeze({
            key,
            code: category,
            driftCode,
            severity: severityFor(driftCode),
            approvalId,
            direction,
            network: own(result, "network"),
            provider: own(result, "provider"),
            verificationResult: status,
            verifierVersion: own(result, "verifierVersion") ||
                VERIFIER_VERSION,
            // The evidence IDENTITY where one is safe to carry -
            // never evidence contents. CP233's reasoning.
            evidenceIdentity: own(result, "evidenceStatus") || null
        }));

    }

    return Object.freeze({
        findings: Object.freeze(findings),
        skipped: Object.freeze(skipped),
        status
    });

}


/**
 * Every category a set of findings touches, deterministically
 * ordered.
 *
 * Used by the run summary and the alert decision. Ordered by
 * ALL_CATEGORIES rather than alphabetically so the loudest
 * categories read first, the same choice CP234 made about its
 * drift ordering.
 */
export function categoriesOf(findings) {

    const seen = new Set(
        (Array.isArray(findings) ? findings : [])
            .map((finding) => own(finding, "code")));

    return Object.freeze(
        ALL_CATEGORIES.filter((category) => seen.has(category)));

}


/** The highest severity present, or null for none. */
export function highestSeverity(findings) {

    const order = [
        FINDING_SEVERITY.CRITICAL, FINDING_SEVERITY.HIGH,
        FINDING_SEVERITY.WARNING, FINDING_SEVERITY.INFO
    ];

    const present = new Set(
        (Array.isArray(findings) ? findings : [])
            .map((finding) => own(finding, "severity")));

    return order.find((severity) => present.has(severity)) || null;

}


export default findingsFromVerification;
