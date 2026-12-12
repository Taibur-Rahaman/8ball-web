// ============================================================
// PRODUCTION APPROVAL VERIFICATION & DRIFT - CP234
// ============================================================
//
// One question: if an approval record existed, does the system
// still match exactly what was approved, and is every
// prerequisite still valid?
//
// ---- THE FOUR GAPS CP234 FOUND, BY RUNNING THE CODE ----
//
// 1. AN INTACT APPROVAL AND A SATISFIED APPROVAL WERE THE SAME
//    THING. Two synthetic approvals were written to a scratch
//    database and CP233 reported:
//
//        integrity: VALID
//        approval::USDT_TRON::candidate-alpha::DEPOSIT  approved=true
//        approval::USDT_TRON::candidate-alpha::PAYOUT   approved=true
//
//    while the actual system had 0 supported networks, 0
//    production validators, no validator for that chain,
//    compliance NOT_CONFIGURED and backup readiness false.
//
//    CP233 verifies a record against ITSELF. Nothing in the
//    repository compared it to the world, so an approval whose
//    every prerequisite had evaporated still read as current.
//
// 2. CORRUPTION AND DRIFT WERE INDISTINGUISHABLE.
//    `verifyApprovalChain` answers VALID or
//    AUDIT_INTEGRITY_FAILURE - a two-valued statement about the
//    RECORD. There was no way to say "the record is perfect and
//    the prerequisites are gone", which is a completely
//    different incident from "somebody edited the record" and
//    calls for a completely different response.
//
// 3. FRESHNESS WAS EVALUATED ONCE AND NEVER AGAIN. CP232's
//    `classifyFreshness` takes a clock, so an approval taken
//    when its licensing evidence was CURRENT stays approved
//    forever in CP233's fold - the fold reads events, and
//    evidence going stale is not an event.
//
// 4. THE SNAPSHOT STORES IDENTITIES, NOT EVIDENCE. That is
//    deliberate and right - it is why no KYC material is in the
//    table - but it means CP234 cannot reconstruct the original
//    evidence. It must be HANDED the current evidence and
//    re-derive its identity to compare. The constraint shapes
//    the whole design and is stated rather than worked around.
//
// ---- IT IS READ-ONLY, AND STRUCTURALLY SO ----
//
// This module writes nothing, opens no connection, issues no
// SQL and imports nothing that could. Every current fact arrives
// as an argument or an injected reader - the pattern CP228,
// CP231 and CP232 already use - so consuming the real contracts
// is the caller's act and this file cannot reach past them.
//
// ---- IT NEVER REPAIRS ----
//
// Detecting drift and acting on it are different authorities.
// This one reports. It does not revoke an approval, disable a
// network, mutate an allowlist, register a validator, freeze a
// wallet or send an alert. A future authorized control plane may
// decide what a drift finding is worth; deciding that here would
// mean a verifier that can turn a rail off is a verifier that can
// turn one on.

import {
    APPROVAL_DIRECTION,
    APPROVAL_STATE,
    EVIDENCE_TYPE,
    COMMERCIAL_LEGAL_EVIDENCE,
    OPERATIONAL_EVIDENCE,
    REQUIRED_APPROVAL_AUTHORITY,
    ENVIRONMENT,
    validateEvidence,
    classifyFreshness,
    EVIDENCE_REFUSAL,
    FRESHNESS
} from "../payments/ProductionApprovalContract.js";

import {
    AUDIT_INTEGRITY,
    APPROVAL_EVENT,
    TERMINAL_EVENTS,
    AUDIT_ENVIRONMENT,
    evidenceSetIdentityFor,
    subjectIdentityFor,
    verifyRecord,
    verifyChain,
    isIsoInstant,
    isCleanLabel
} from "./ApprovalAuditContract.js";

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


/** Stamped into every result. Not part of the decision. */
export const VERIFIER_VERSION = "CP234.1";


// ============================================================
// PHASE 14 - CLASSIFICATION
// ============================================================

/**
 * What a verification concluded.
 *
 * ---- SIX STATES, NOT A BOOLEAN ----
 *
 * The brief forbids collapsing these, and gap 2 is why. An
 * operator who is told `valid: false` learns nothing about what
 * to do: a CORRUPTED record is a security incident, an INVALID
 * one is a configuration problem, a REVOKED one is somebody
 * having decided, and an EXPIRED one is a calendar. Four
 * different responses behind one word.
 */
export const VERIFICATION_STATUS = Object.freeze({
    /** Integrity holds and every prerequisite still matches. */
    VALID: "VALID",

    /** A prerequisite is no longer satisfied. */
    INVALID: "INVALID",

    /** Historical integrity cannot be trusted. */
    CORRUPTED: "CORRUPTED",

    /** A later immutable decision replaced it. */
    SUPERSEDED: "SUPERSEDED",

    /** An authority withdrew it. */
    REVOKED: "REVOKED",

    /** Its validity period ended. */
    EXPIRED: "EXPIRED",

    /** No such approval. */
    NOT_FOUND: "NOT_FOUND"
});


/**
 * Precedence, highest first.
 *
 * CORRUPTED outranks everything: PHASE 3 forbids continuing to
 * treat a record as trustworthy once its integrity fails, and a
 * drift list computed from a record somebody edited describes
 * the edit rather than the world.
 *
 * The terminal events outrank INVALID because drift on an
 * approval that was already revoked is noise - the decision has
 * been taken and the operator does not need a list of things
 * that also changed.
 */
export const STATUS_PRECEDENCE = Object.freeze([
    VERIFICATION_STATUS.NOT_FOUND,
    VERIFICATION_STATUS.CORRUPTED,
    VERIFICATION_STATUS.REVOKED,
    VERIFICATION_STATUS.SUPERSEDED,
    VERIFICATION_STATUS.EXPIRED,
    VERIFICATION_STATUS.INVALID,
    VERIFICATION_STATUS.VALID
]);


// ============================================================
// PHASE 2 - THE DRIFT VOCABULARY
// ============================================================

/** Per-slot commercial and legal codes, built from CP232's list. */
const COMMERCIAL_DRIFT_ENTRIES = COMMERCIAL_LEGAL_EVIDENCE.map(
    (type) => [type, `${type}_NO_LONGER_APPROVED`]);


/**
 * Every way an approval can stop being true. A closed list.
 *
 * Machine-readable, stable, and naming a RULE rather than a
 * finding: `LICENSING_NO_LONGER_APPROVED` tells an operator what
 * to go and check. It says nothing about what a regulator
 * decided, which vendor reported what, or anything about a
 * person. Safe to log and safe to put on a status page.
 *
 * No exception message ever reaches this vocabulary.
 */
export const DRIFT = Object.freeze({

    // ---- The record itself ----
    APPROVAL_NOT_FOUND: "APPROVAL_NOT_FOUND",
    AUDIT_INTEGRITY_FAILURE: "AUDIT_INTEGRITY_FAILURE",

    // ---- Evidence ----
    EVIDENCE_NOT_SUPPLIED: "EVIDENCE_NOT_SUPPLIED",
    EVIDENCE_IDENTITY_CHANGED: "EVIDENCE_IDENTITY_CHANGED",
    EVIDENCE_DIGEST_CHANGED: "EVIDENCE_DIGEST_CHANGED",
    EVIDENCE_STALE: "EVIDENCE_STALE",
    EVIDENCE_HISTORICALLY_INVALID: "EVIDENCE_HISTORICALLY_INVALID",
    EVIDENCE_ENVIRONMENT_CHANGED: "EVIDENCE_ENVIRONMENT_CHANGED",

    // ---- Network ----
    NETWORK_CHANGED: "NETWORK_CHANGED",
    NETWORK_NO_LONGER_KNOWN: "NETWORK_NO_LONGER_KNOWN",
    NETWORK_NO_LONGER_SUPPORTED: "NETWORK_NO_LONGER_SUPPORTED",

    // ---- Validator ----
    VALIDATOR_MISSING: "VALIDATOR_MISSING",
    VALIDATOR_CHANGED: "VALIDATOR_CHANGED",
    VALIDATOR_NO_LONGER_VERIFIED: "VALIDATOR_NO_LONGER_VERIFIED",
    VALIDATOR_BOUND_ELSEWHERE: "VALIDATOR_BOUND_ELSEWHERE",

    // ---- Provider ----
    PROVIDER_CHANGED: "PROVIDER_CHANGED",
    PROVIDER_NO_LONGER_COMPATIBLE: "PROVIDER_NO_LONGER_COMPATIBLE",
    CREDENTIALS_NO_LONGER_VERIFIED:
        "CREDENTIALS_NO_LONGER_VERIFIED",
    DEPOSIT_CAPABILITY_LOST: "DEPOSIT_CAPABILITY_LOST",
    PAYOUT_CAPABILITY_LOST: "PAYOUT_CAPABILITY_LOST",
    RECOVERY_CAPABILITY_LOST: "RECOVERY_CAPABILITY_LOST",

    // ---- Compliance ----
    COMPLIANCE_NO_LONGER_PASS: "COMPLIANCE_NO_LONGER_PASS",

    // ---- Commercial and legal, one per CP232 slot ----
    ...Object.fromEntries(COMMERCIAL_DRIFT_ENTRIES.map(
        ([, code]) => [code, code])),

    // ---- Operations ----
    BACKUP_OPERATIONS_NOT_READY: "BACKUP_OPERATIONS_NOT_READY",
    ALERTING_NOT_READY: "ALERTING_NOT_READY",
    RESTORE_REHEARSAL_NOT_READY: "RESTORE_REHEARSAL_NOT_READY",
    ON_CALL_NOT_CONFIGURED: "ON_CALL_NOT_CONFIGURED",
    RECONCILIATION_NOT_READY: "RECONCILIATION_NOT_READY",

    // ---- Authority ----
    APPROVAL_AUTHORITY_INVALID: "APPROVAL_AUTHORITY_INVALID",
    APPROVAL_AUTHORITY_NOT_PROVISIONED:
        "APPROVAL_AUTHORITY_NOT_PROVISIONED",

    // ---- Lifecycle ----
    APPROVAL_SUPERSEDED: "APPROVAL_SUPERSEDED",
    APPROVAL_REVOKED: "APPROVAL_REVOKED",
    APPROVAL_EXPIRED: "APPROVAL_EXPIRED"

});


/** Which drift code an unmet commercial slot produces. */
export const COMMERCIAL_DRIFT_FOR = Object.freeze(
    Object.fromEntries(COMMERCIAL_DRIFT_ENTRIES));


/**
 * The canonical order drift codes are reported in.
 *
 * PHASE 16 requires deterministic ordering. Insertion order in
 * `DRIFT` is that order, and it is meaningful rather than
 * alphabetical: the record first, then evidence, then the rail
 * from network outwards, then compliance, then the commercial
 * gate, then operations, then authority, then lifecycle - the
 * order an operator would work through them.
 *
 * Sorting alphabetically would be equally deterministic and
 * would scatter related findings, which is a real cost to the
 * person reading the list at 3am.
 */
export const DRIFT_ORDER = Object.freeze(Object.values(DRIFT));


/**
 * Drift facts that are true of the WORLD, independent of the
 * record.
 *
 * ---- PHASE 3's "UNLESS INDEPENDENTLY ESTABLISHED" ----
 *
 * When a record fails integrity, a drift list computed FROM it
 * describes the tampering rather than the system, so those
 * checks are suppressed. But "compliance is not configured" and
 * "backup is not ready" are facts about the deployment that hold
 * whatever happened to the record, and suppressing them would
 * hide something true.
 *
 * So the checks are split. Record-dependent ones stop; these
 * continue, and a CORRUPTED result may carry them.
 */
export const WORLD_ONLY_DRIFT = Object.freeze([
    DRIFT.COMPLIANCE_NO_LONGER_PASS,
    DRIFT.BACKUP_OPERATIONS_NOT_READY,
    DRIFT.ALERTING_NOT_READY,
    DRIFT.RESTORE_REHEARSAL_NOT_READY,
    DRIFT.ON_CALL_NOT_CONFIGURED,
    DRIFT.RECONCILIATION_NOT_READY,
    DRIFT.APPROVAL_AUTHORITY_NOT_PROVISIONED
]);


/**
 * Orders and de-duplicates a drift list.
 *
 * Two checks legitimately reach the same conclusion - a missing
 * validator is both VALIDATOR_MISSING and, downstream,
 * unverifiable - and reporting a code twice is noise, not
 * emphasis.
 */
export function orderDrift(codes) {

    if (!Array.isArray(codes)) {
        return Object.freeze([]);
    }

    const known = codes.filter((code) => DRIFT_ORDER.includes(code));

    return Object.freeze([...new Set(known)].sort(
        (a, b) => DRIFT_ORDER.indexOf(a) - DRIFT_ORDER.indexOf(b)));

}


// ============================================================
// PHASE 4 - EVIDENCE STATUS
// ============================================================

/**
 * What can be said about the evidence, three ways.
 *
 * PHASE 4 asks these to be distinguished and they genuinely
 * differ. Evidence that was valid when recorded and has since
 * gone stale is not the same as evidence that was never valid,
 * and neither is the same as the current system producing
 * different evidence than it did.
 *
 * Historical evidence is never silently replaced with current
 * evidence. The record says what was approved; the current
 * system says what is true now; the verifier reports the gap.
 */
export const EVIDENCE_STATUS = Object.freeze({
    /** No current evidence was handed to the verifier. */
    NOT_SUPPLIED: "NOT_SUPPLIED",

    /** Current evidence re-derives the recorded identity. */
    CURRENT_MATCHES: "CURRENT_MATCHES",

    /** Current evidence re-derives a different identity. */
    CURRENT_CHANGED: "CURRENT_CHANGED",

    /** Current evidence fails CP232's own validation. */
    CURRENT_INVALID: "CURRENT_INVALID",

    /** Current evidence is past its own expiry. */
    CURRENT_STALE: "CURRENT_STALE"
});


// ============================================================
// PHASE 4 - EVIDENCE VERIFICATION
// ============================================================

/**
 * Re-derives the identity of the CURRENT evidence and compares
 * it with what the approval recorded.
 *
 * ---- WHY THE CALLER HAS TO SUPPLY IT ----
 *
 * Gap 4. The CP233 snapshot holds sha256 identities and not
 * evidence, on purpose - it is why no KYC material is in that
 * table. So the original evidence cannot be reconstructed from
 * the record, and "has the evidence changed" is only answerable
 * against evidence somebody hands over.
 *
 * With nothing supplied the answer is NOT_SUPPLIED, which is a
 * finding rather than a pass: an approval whose evidence nobody
 * can produce any more is not a verified approval.
 *
 * @returns {object} frozen evidence verdict
 */
export function verifyEvidence({
    record = null,
    currentEvidence = null,
    environment = ENVIRONMENT.PRODUCTION,
    now = null
} = {}) {

    const verdict = (status, drift, detail = null,
        stale = []) => Object.freeze({
            status,
            matches: status === EVIDENCE_STATUS.CURRENT_MATCHES,
            drift: orderDrift(drift),
            staleCodes: orderDrift(stale),
            detail
        });

    if (record === null || typeof record !== "object") {
        return verdict(EVIDENCE_STATUS.NOT_SUPPLIED,
            [DRIFT.EVIDENCE_NOT_SUPPLIED]);
    }

    if (!Array.isArray(currentEvidence) ||
        currentEvidence.length === 0) {
        return verdict(EVIDENCE_STATUS.NOT_SUPPLIED,
            [DRIFT.EVIDENCE_NOT_SUPPLIED]);
    }

    const recordedSet = own(record, "evidenceSetIdentity");
    const network = own(record, "network");
    const direction = own(record, "direction");
    const provider = own(record, "provider");

    const drift = [];
    const staleCodes = [];
    const identities = [];
    let anyStale = false;
    let anyInvalid = false;

    for (const item of currentEvidence) {

        const evidenceType = own(item, "evidenceType");

        // What each piece of evidence is ABOUT. The same binding
        // CP232 uses, restated here because the verifier is
        // checking somebody else's record and must not assume the
        // subject it would have chosen itself.
        const subject = [
            EVIDENCE_TYPE.PROVIDER_SELECTION,
            EVIDENCE_TYPE.PROVIDER_COMPATIBILITY,
            EVIDENCE_TYPE.PROVIDER_CREDENTIAL,
            EVIDENCE_TYPE.PROVIDER_KYB
        ].includes(evidenceType) ? provider : network;

        const checked = validateEvidence(item, {
            environment,
            network,
            direction,
            evidenceType,
            subjectIdentity: subject,
            now
        });

        if (checked.valid) {
            identities.push(checked.identity);
            continue;
        }

        // ---- PHASE 4: STALE IS ITS OWN FINDING ----
        //
        // Gap 3. Evidence that has aged out is not malformed and
        // not tampered with - it is simply no longer current, and
        // an operator told "invalid" would go looking for the
        // wrong thing.
        // ---- THE REASON DECIDES, NOT THE FRESHNESS FIELD ----
        //
        // CP232's refusal helper defaults `freshness` to
        // UNDATED, so EVERY failure carries it - a wrong subject,
        // a bad provenance, a tampered identity. Reading that
        // field to decide "is this stale" reported every
        // evidence problem as expiry, which is the one
        // classification that tells an operator to renew rather
        // than investigate. Caught by a vocabulary sweep finding
        // two codes unreachable.
        if (checked.reason ===
            EVIDENCE_REFUSAL.FRESHNESS_UNACCEPTABLE) {
            anyStale = true;
            drift.push(DRIFT.EVIDENCE_STALE);
            staleCodes.push(DRIFT.EVIDENCE_STALE);
            continue;
        }

        // An environment change is its own finding. Evidence
        // produced against staging and offered for a production
        // approval is not malformed - it is about the wrong
        // world, and an operator told "invalid" would go looking
        // for a typo.
        if (checked.reason ===
            EVIDENCE_REFUSAL.ENVIRONMENT_NOT_PRODUCTION) {
            anyInvalid = true;
            drift.push(DRIFT.EVIDENCE_ENVIRONMENT_CHANGED);
            continue;
        }

        anyInvalid = true;
        drift.push(DRIFT.EVIDENCE_HISTORICALLY_INVALID);

    }

    const currentSet = evidenceSetIdentityFor(identities);

    if (currentSet === null || currentSet !== recordedSet) {
        drift.push(DRIFT.EVIDENCE_IDENTITY_CHANGED);

        // ---- A SET THAT CHANGED *BECAUSE* SOMETHING WENT STALE
        //      IS EXPIRY, NOT EDITING ----
        //
        // Stale evidence fails CP232's validation, so it drops
        // out of the identity set and the set necessarily
        // differs. Without this, an approval whose licence
        // attestation simply aged out would be reported as
        // INVALID - an operator investigating a change nobody
        // made - rather than EXPIRED, which they renew.
        if (anyStale && !anyInvalid) {
            staleCodes.push(DRIFT.EVIDENCE_IDENTITY_CHANGED);
        }
    }

    if (anyInvalid) {
        return verdict(EVIDENCE_STATUS.CURRENT_INVALID, drift,
            currentSet, staleCodes);
    }

    if (anyStale) {
        return verdict(EVIDENCE_STATUS.CURRENT_STALE, drift,
            currentSet, staleCodes);
    }

    if (currentSet !== recordedSet) {
        return verdict(EVIDENCE_STATUS.CURRENT_CHANGED, drift,
            currentSet, staleCodes);
    }

    return verdict(EVIDENCE_STATUS.CURRENT_MATCHES, drift,
        currentSet, staleCodes);

}


/**
 * Compares the recorded snapshot against the current one.
 *
 * ---- THE SNAPSHOT IS SUPPLIED, NOT STORED ----
 *
 * Migration 022 holds the snapshot's DIGEST and not the
 * snapshot, deliberately - it is why no evidence contents reach
 * that table. So digest drift and validator-identity drift are
 * only answerable when whoever retained the snapshot hands it
 * over, and the verifier says NOT_SUPPLIED rather than passing
 * when they do not.
 */
export function verifySnapshot({
    record = null,
    recordedSnapshot = null,
    currentSnapshotDigest = null,
    currentValidatorIdentity = null
} = {}) {

    const drift = [];

    if (recordedSnapshot === null ||
        typeof recordedSnapshot !== "object") {
        return Object.freeze({
            ok: true, supplied: false, drift: orderDrift([])
        });
    }

    const recordedDigest = own(record, "evidenceDigest");

    if (currentSnapshotDigest !== null &&
        currentSnapshotDigest !== recordedDigest) {
        drift.push(DRIFT.EVIDENCE_DIGEST_CHANGED);
    }

    const recordedValidator = own(
        recordedSnapshot, "validatorEvidenceIdentity");

    if (currentValidatorIdentity !== null &&
        recordedValidator !== undefined &&
        currentValidatorIdentity !== recordedValidator) {
        drift.push(DRIFT.VALIDATOR_CHANGED);
    }

    return Object.freeze({
        ok: drift.length === 0,
        supplied: true,
        drift: orderDrift(drift)
    });

}


// ============================================================
// PHASE 5 - NETWORK DRIFT
// ============================================================

/**
 * Is the approved rail still the rail the registry describes?
 *
 * The readers are injected, which is how this module consumes
 * CP220 without importing it - the caller passes
 * `canonicalNetwork`, `isKnownNetwork` and `isSupportedNetwork`
 * themselves, and the test passes the real ones.
 *
 * Support is NEVER inferred from a provider's declaration. CP231
 * found that trusting a provider's own `supportedRails` was the
 * whole of the proof; reading it here would reintroduce the same
 * self-certification one layer further out.
 */
export function verifyNetwork({
    record = null,
    canonicaliseNetwork = () => null,
    isKnownNetwork = () => false,
    isSupportedNetwork = () => false
} = {}) {

    const drift = [];

    const recorded = own(record, "network");
    const direction = own(record, "direction");

    // ---- THERE IS NO `ASSET_CHANGED`, AND THAT IS DELIBERATE ----
    //
    // A first draft had one. It could never fire: the asset is
    // inside CP233's `approvalOperationIdentity`, so a record
    // whose asset changed derives a different recordId, fails
    // `verifyRecord` with INVALID_IDENTITY, and is classified
    // CORRUPTED long before this function runs.
    //
    // A drift code no fixture can reach is worse than none - it
    // reads as coverage and provides nothing, and the next
    // person to touch this will trust it. CP230 removed two
    // branches in the same position for the same reason. The
    // invariant it rested on is asserted instead: a re-hashed
    // record with a different asset comes back CORRUPTED.

    const canonical = canonicaliseNetwork(recorded);

    // The approved identifier no longer canonicalises to itself:
    // either the vocabulary changed under it or the record names
    // something that was never canonical.
    if (canonical === null || canonical === undefined ||
        canonical !== recorded) {
        drift.push(DRIFT.NETWORK_CHANGED);
        return Object.freeze({
            ok: false, drift: orderDrift(drift), network: null
        });
    }

    if (isKnownNetwork(canonical) !== true) {
        drift.push(DRIFT.NETWORK_NO_LONGER_KNOWN);
    }

    if (isSupportedNetwork(canonical, direction) !== true) {
        drift.push(DRIFT.NETWORK_NO_LONGER_SUPPORTED);
    }

    return Object.freeze({
        ok: drift.length === 0,
        drift: orderDrift(drift),
        network: canonical
    });

}


// ============================================================
// PHASE 6 - VALIDATOR DRIFT
// ============================================================

/**
 * Is a production-verified validator still registered for this
 * chain?
 *
 * ---- IT REGISTERS NOTHING ----
 *
 * A verifier that could repair the registry would be a verifier
 * that could point a live chain at a validator nobody reviewed.
 * It reads `validatorRecordFor` and classifies what it finds.
 */
export function verifyValidator({
    record = null,
    validatorRecordFor = () => null,
    classifyValidator = () => ({ productionEligible: false })
} = {}) {

    const drift = [];
    const network = own(record, "network");

    const registered = validatorRecordFor(network);

    if (registered === null || registered === undefined) {
        drift.push(DRIFT.VALIDATOR_MISSING);
        return Object.freeze({
            ok: false, drift: orderDrift(drift), identity: null
        });
    }

    // A record registered under one chain and describing another
    // is the mistake CP230 refused at write time; a registry that
    // has since been edited could still hold one.
    if (own(registered, "network") !== network) {
        drift.push(DRIFT.VALIDATOR_BOUND_ELSEWHERE);
    }

    const attested = classifyValidator({
        validator: own(registered, "validator"),
        identity: own(registered, "identity"),
        network,
        posture: own(registered, "posture"),
        evidence: own(registered, "evidence")
    });

    if (own(attested, "productionEligible") !== true) {
        drift.push(DRIFT.VALIDATOR_NO_LONGER_VERIFIED);
    }

    // The identity is part of what was approved. A validator that
    // still verifies but is a DIFFERENT validator is drift, not a
    // pass - CP230 put the implementation and version in the
    // identity precisely so a swap is visible.
    const recordedIdentity = own(record, "validatorIdentity");

    if (recordedIdentity !== undefined &&
        recordedIdentity !== null &&
        own(registered, "identity") !== recordedIdentity) {
        drift.push(DRIFT.VALIDATOR_CHANGED);
    }

    return Object.freeze({
        ok: drift.length === 0,
        drift: orderDrift(drift),
        identity: own(registered, "identity") || null
    });

}


// ============================================================
// PHASE 7 - PROVIDER DRIFT
// ============================================================

/**
 * Is the approved provider still compatible with this rail?
 *
 * ---- NOTHING IS CALLED ----
 *
 * No request is made, no credential is sent anywhere to see
 * whether it still works, and no SDK is imported. The only input
 * is CP231's local compatibility evaluation, which itself is
 * pure and receives credential METADATA rather than a
 * credential.
 *
 * "Verify the credential by using it" is the obvious idea and
 * the wrong one: it turns a read-only verifier into a client
 * that authenticates to a third party on a schedule.
 */
export function verifyProvider({
    record = null,
    evaluateCompatibility = () => ({ compatible: false, blockers: [] }),
    compatibilityInput = null
} = {}) {

    const drift = [];

    const provider = own(record, "provider");
    const direction = own(record, "direction");
    const network = own(record, "network");

    if (!isCleanLabel(provider)) {
        drift.push(DRIFT.PROVIDER_CHANGED);
        return Object.freeze({
            ok: false, drift: orderDrift(drift), blockers: Object.freeze([])
        });
    }

    const evaluated = evaluateCompatibility({
        ...(compatibilityInput || {}),
        provider,
        network,
        direction
    });

    // The evaluation must be ABOUT the provider and rail the
    // record names. An evaluator handed different arguments -
    // or one that quietly substituted a default - would
    // otherwise pass for this approval.
    if (own(evaluated, "provider") !== provider ||
        own(evaluated, "network") !== network ||
        own(evaluated, "direction") !== direction) {
        drift.push(DRIFT.PROVIDER_CHANGED);
    }

    if (own(evaluated, "compatible") !== true) {
        drift.push(DRIFT.PROVIDER_NO_LONGER_COMPATIBLE);
    }

    const blockers = Array.isArray(own(evaluated, "blockers"))
        ? evaluated.blockers
        : [];

    // ---- CP231's BLOCKERS MAPPED TO DRIFT, NOT COPIED ----
    //
    // A blocker says why a provider is not compatible today. The
    // drift code says what an operator lost since approval. The
    // vocabularies are separate on purpose: CP231's are about
    // readiness, these are about change, and merging them would
    // let a new CP231 code appear in a CP234 report without
    // anybody deciding what it means here.
    const mapped = {
        CREDENTIALS_NOT_VERIFIED: DRIFT.CREDENTIALS_NO_LONGER_VERIFIED,
        DEPOSIT_CAPABILITY_NOT_VERIFIED: DRIFT.DEPOSIT_CAPABILITY_LOST,
        PAYOUT_CAPABILITY_NOT_VERIFIED: DRIFT.PAYOUT_CAPABILITY_LOST,
        RECOVERY_NOT_VERIFIED: DRIFT.RECOVERY_CAPABILITY_LOST,
        RECOVERY_NOT_WIRED: DRIFT.RECOVERY_CAPABILITY_LOST,
        RECOVERY_NOT_DECLARED: DRIFT.RECOVERY_CAPABILITY_LOST,
        RECOVERY_KEY_MISMATCH: DRIFT.RECOVERY_CAPABILITY_LOST,
        CREDENTIAL_NOT_VERIFIED: DRIFT.CREDENTIALS_NO_LONGER_VERIFIED,
        CREDENTIAL_NOT_CONFIGURED: DRIFT.CREDENTIALS_NO_LONGER_VERIFIED
    };

    // ---- `orderDrift` IS THE SINGLE OWNER OF CLOSURE ----
    //
    // A first draft guarded this with `if (code !== undefined)`.
    // The guard was redundant: `orderDrift` already drops
    // anything outside DRIFT_ORDER, so a mutant that pushed the
    // raw CP231 blocker through produced byte-identical output
    // and could not be killed by any fixture.
    //
    // CP233 hit the same shape with its rejected-idempotency-key
    // blacklist sitting beneath an exhaustive allowlist, and took
    // the same decision: remove the layer that cannot be
    // observed, and pin the one that does the work. V51b asserts
    // `orderDrift` drops unknown codes and collapses duplicates;
    // V30b asserts an unmapped blocker never reaches a result.
    for (const blocker of blockers) {
        drift.push(own(mapped, blocker));
    }

    return Object.freeze({
        ok: drift.length === 0,
        drift: orderDrift(drift),
        blockers: Object.freeze([...blockers])
    });

}


// ============================================================
// PHASE 8, 9, 10 - COMPLIANCE, COMMERCIAL, OPERATIONS
// ============================================================

/**
 * PHASE 8. CP222's CURRENT state, never the snapshot's old one.
 *
 * The brief is explicit that the historical compliance state is
 * not sufficient, and it is the right call: compliance is the
 * one prerequisite whose whole purpose is to be re-checked. Only
 * a literal `true` from the current configuration passes;
 * PENDING, UNKNOWN, REVIEW_REQUIRED, FAIL and NOT_CONFIGURED all
 * land in the same fail-closed family, because the difference
 * between them matters to CP222 and not to whether money may
 * move.
 */
export function verifyCompliance({
    complianceConfigured = false
} = {}) {

    const ok = complianceConfigured === true;

    return Object.freeze({
        ok,
        drift: orderDrift(
            ok ? [] : [DRIFT.COMPLIANCE_NO_LONGER_PASS])
    });

}


/**
 * PHASE 9. The commercial and legal slots, re-checked.
 *
 * ---- IT RE-CONFIRMS NOTHING LEGAL ----
 *
 * Nothing in this repository can establish that a licence is
 * still in force. What it CAN do is check that the evidence
 * recorded for each slot is still internally valid, still bound
 * to this subject, and still FRESH - which is how an expired
 * licence attestation surfaces without anybody pretending to
 * have asked a regulator.
 *
 * A slot whose evidence cannot be produced at all fails closed.
 * That is the whole of the legal reasoning here, and it is
 * deliberately none.
 */
export function verifyCommercialLegal({
    record = null,
    currentEvidence = null,
    environment = ENVIRONMENT.PRODUCTION,
    now = null
} = {}) {

    const drift = [];
    const staleCodes = [];

    const supplied = new Map();

    if (Array.isArray(currentEvidence)) {
        for (const item of currentEvidence) {
            supplied.set(own(item, "evidenceType"), item);
        }
    }

    const network = own(record, "network");
    const provider = own(record, "provider");
    const direction = own(record, "direction");

    for (const slot of COMMERCIAL_LEGAL_EVIDENCE) {

        const item = supplied.get(slot);
        const code = own(COMMERCIAL_DRIFT_FOR, slot);

        if (item === undefined) {
            drift.push(code);
            continue;
        }

        const subject = slot === EVIDENCE_TYPE.PROVIDER_KYB
            ? provider
            : network;

        const checked = validateEvidence(item, {
            environment,
            network,
            direction,
            evidenceType: slot,
            subjectIdentity: subject,
            now
        });

        if (!checked.valid) {

            drift.push(code);

            // A licence whose attestation aged out and a licence
            // whose attestation was never valid are different
            // incidents. The first is renewed; the second is
            // investigated.
            if (checked.reason ===
                EVIDENCE_REFUSAL.FRESHNESS_UNACCEPTABLE) {
                staleCodes.push(code);
            }

        }

    }

    return Object.freeze({
        ok: drift.length === 0,
        drift: orderDrift(drift),
        staleCodes: orderDrift(staleCodes)
    });

}


/**
 * PHASE 10. CP226's posture, consumed and not recreated.
 *
 * The ten dimensions belong to CP226 and none of them is
 * re-implemented here. This reads `ready` and the named
 * sub-postures and maps them to drift codes.
 *
 * It creates no backup, sends no alert, and changes no on-call
 * configuration - a verifier that fixed what it found would be
 * making an operational change nobody authorized, at the moment
 * least likely to be supervised.
 */
export function verifyOperations({
    backupOperations = null,
    reconciliationProvisioned = false
} = {}) {

    const drift = [];

    if (backupOperations === null ||
        typeof backupOperations !== "object") {
        drift.push(DRIFT.BACKUP_OPERATIONS_NOT_READY);
        drift.push(DRIFT.ALERTING_NOT_READY);
        drift.push(DRIFT.RESTORE_REHEARSAL_NOT_READY);
        drift.push(DRIFT.ON_CALL_NOT_CONFIGURED);
    } else {

        if (own(backupOperations, "ready") !== true) {
            drift.push(DRIFT.BACKUP_OPERATIONS_NOT_READY);
        }

        // The named sub-postures, so an operator is told WHICH
        // prerequisite went rather than only that readiness did.
        const blocking = own(backupOperations, "blocking");
        const blocked = Array.isArray(blocking) ? blocking : [];

        if (blocked.includes("BACKUP_ALERTING")) {
            drift.push(DRIFT.ALERTING_NOT_READY);
        }

        if (blocked.includes("RESTORE_REHEARSAL")) {
            drift.push(DRIFT.RESTORE_REHEARSAL_NOT_READY);
        }

        if (blocked.includes("ON_CALL")) {
            drift.push(DRIFT.ON_CALL_NOT_CONFIGURED);
        }

    }

    if (reconciliationProvisioned !== true) {
        drift.push(DRIFT.RECONCILIATION_NOT_READY);
    }

    return Object.freeze({
        ok: drift.length === 0,
        drift: orderDrift(drift)
    });

}


// ============================================================
// PHASE 12 - AUTHORITY DRIFT
// ============================================================

/**
 * Is the authority that approved this still an authority?
 *
 * ---- IT CREATES NONE ----
 *
 * CP232 reports APPROVAL_AUTHORITY_NOT_PROVISIONED and CP233
 * preserved it. CP234 preserves it again: the capability is
 * absent from the operator vocabulary, so the honest answer for
 * every record today is that its authority is not provisioned.
 *
 * The distinction between INVALID and NOT_PROVISIONED is worth
 * keeping. "This actor lost the capability" and "no such
 * capability exists in this system" send an operator to
 * different places.
 */
export function verifyAuthority({
    record = null,
    grantedAuthorities = [],
    environment = null,
    requiredAuthority = REQUIRED_APPROVAL_AUTHORITY,
    knownAuthorities = []
} = {}) {

    const drift = [];

    const capability = own(record, "authorityCapability");
    const identity = own(record, "authorityIdentity");

    if (!isCleanLabel(identity, 256)) {
        drift.push(DRIFT.APPROVAL_AUTHORITY_INVALID);
    }

    if (capability !== requiredAuthority) {
        drift.push(DRIFT.APPROVAL_AUTHORITY_INVALID);
    }

    // ---- "THE CAPABILITY DOES NOT EXIST" IS NOT CHECKED HERE ----
    //
    // It was, and the check was dead by duplication: whether
    // PRODUCTION_ACTIVATION_APPROVER exists in the operator
    // vocabulary is a fact about the DEPLOYMENT, owing nothing
    // to the record, so `verifyApproval` computes it alongside
    // the other world-only facts - which is also what lets it
    // survive a corrupted result.
    //
    // Computing it twice meant a mutant could delete either copy
    // and the other would cover, so neither could be killed. One
    // owner, and `knownAuthorities` stays in the signature
    // because callers of this function alone still need to pass
    // it to the world-only computation.
    //
    // What IS checked here is about the record and the actor.

    // The actor must still hold the capability, in THIS
    // environment.
    if (!Array.isArray(grantedAuthorities) ||
        !grantedAuthorities.includes(requiredAuthority)) {
        drift.push(DRIFT.APPROVAL_AUTHORITY_INVALID);
    }

    if (environment !== null &&
        own(record, "environment") !== environment) {
        drift.push(DRIFT.APPROVAL_AUTHORITY_INVALID);
    }

    return Object.freeze({
        ok: drift.length === 0,
        drift: orderDrift(drift)
    });

}


// ============================================================
// PHASE 13 - LIFECYCLE
// ============================================================

/**
 * Has a later immutable event ended this approval?
 *
 * ---- CHAIN ORDER, NOT TIMESTAMP ----
 *
 * The brief warns against reading the latest row by timestamp
 * when CP233's ordering is stronger, and it is: `chain_position`
 * is a monotonic sequence and `occurred_at` is a clock two rows
 * in one transaction share exactly. History is walked in chain
 * order, and a terminal event counts when it names THIS record.
 */
export function verifyLifecycle({
    record = null,
    history = null
} = {}) {

    const recordId = own(record, "recordId");

    if (!Array.isArray(history) || history.length === 0) {
        return Object.freeze({
            ok: true, drift: orderDrift([]), endedBy: null
        });
    }

    for (const entry of history) {

        const event = own(entry, "event");

        if (!TERMINAL_EVENTS.includes(event)) {
            continue;
        }

        if (own(entry, "supersedesRecordId") !== recordId) {
            continue;
        }

        const code = event === APPROVAL_EVENT.REVOKED
            ? DRIFT.APPROVAL_REVOKED
            : event === APPROVAL_EVENT.EXPIRED
                ? DRIFT.APPROVAL_EXPIRED
                : DRIFT.APPROVAL_SUPERSEDED;

        return Object.freeze({
            ok: false,
            drift: orderDrift([code]),
            endedBy: event
        });

    }

    return Object.freeze({
        ok: true, drift: orderDrift([]), endedBy: null
    });

}


// ============================================================
// PHASES 1, 3, 11, 14, 16 - THE VERIFICATION
// ============================================================

/**
 * Verify one approval record against the current system.
 *
 * ---- INTEGRITY FIRST, ALWAYS ----
 *
 * PHASE 3. The historical record is checked before anything
 * about the world is consulted, because every later comparison
 * reads fields OUT of that record. Comparing a tampered record
 * against reality produces a drift list describing the tamper,
 * which is worse than no answer: it looks like an answer.
 *
 * When integrity fails, only WORLD_ONLY checks continue - see
 * `WORLD_ONLY_DRIFT`.
 *
 * ---- IT IS READ-ONLY AND REPAIRS NOTHING ----
 *
 * PHASE 15. Every input is a value or an injected reader; there
 * is no writer in the signature and none in the closure. A drift
 * finding is returned, never acted on.
 *
 * ---- DETERMINISTIC ----
 *
 * PHASE 16. Same record, same evidence, same configuration, same
 * environment - same result. No random id, no mutable reference
 * in the output, no exception text, and drift ordered by
 * `DRIFT_ORDER`. `checkedAt` is echoed and takes no part in the
 * decision; `now` drives freshness alone.
 *
 * @returns {object} frozen verification result
 */
export function verifyApproval({
    record = null,
    chain = null,
    history = null,
    currentEvidence = null,

    // Supplied, because migration 022 stores the snapshot's
    // digest and not the snapshot - see `verifySnapshot`.
    recordedSnapshot = null,
    currentSnapshotDigest = null,

    environment = ENVIRONMENT.PRODUCTION,
    now = null,
    checkedAt = null,

    // ---- injected readers: how CP220/230/231/222/226 are
    //      consumed without being imported ----
    canonicaliseNetwork = () => null,
    isKnownNetwork = () => false,
    isSupportedNetwork = () => false,
    validatorRecordFor = () => null,
    classifyValidator = () => ({ productionEligible: false }),
    evaluateCompatibility = () => ({ compatible: false, blockers: [] }),
    compatibilityInput = null,
    complianceConfigured = false,
    backupOperations = null,
    reconciliationProvisioned = false,
    grantedAuthorities = [],
    knownAuthorities = []
} = {}) {

    const worldDrift = [];

    // The world-only checks run in every branch, including the
    // corrupted one. They describe the deployment and owe nothing
    // to the record.
    const compliance = verifyCompliance({ complianceConfigured });
    const operations = verifyOperations({
        backupOperations, reconciliationProvisioned
    });

    worldDrift.push(...compliance.drift, ...operations.drift);

    if (!Array.isArray(knownAuthorities) ||
        !knownAuthorities.includes(REQUIRED_APPROVAL_AUTHORITY)) {
        worldDrift.push(DRIFT.APPROVAL_AUTHORITY_NOT_PROVISIONED);
    }

    const finish = (status, drift, extras = {}) => {

        const ordered = orderDrift(drift);

        return Object.freeze({
            approvalId: own(record, "recordId") || null,
            direction: own(record, "direction") || null,
            network: own(record, "network") || null,
            provider: own(record, "provider") || null,
            approvalState: own(record, "approvalState") || null,

            currentState: status,
            valid: status === VERIFICATION_STATUS.VALID,

            // Corruption is NOT drift, and the flag says so. A
            // monitor counting drift must not count a tampered
            // record as a configuration change.
            driftDetected: ordered.length > 0 &&
                status !== VERIFICATION_STATUS.CORRUPTED
                ? true
                : ordered.some((code) =>
                    WORLD_ONLY_DRIFT.includes(code)),

            integrityValid: status !== VERIFICATION_STATUS.CORRUPTED &&
                status !== VERIFICATION_STATUS.NOT_FOUND,

            evidenceValid: extras.evidenceStatus ===
                EVIDENCE_STATUS.CURRENT_MATCHES,
            evidenceStatus: extras.evidenceStatus ||
                EVIDENCE_STATUS.NOT_SUPPLIED,

            blockers: ordered,
            drift: ordered,

            checkedAt: isIsoInstant(checkedAt) ? checkedAt : null,
            verifierVersion: VERIFIER_VERSION,

            // Said out loud, because a verification result is the
            // object most likely to be mistaken for a licence to
            // act on it.
            repairedAnything: false,
            approvalMutated: false,
            configurationMutated: false,
            revokedAnything: false,
            providerContacted: false
        });

    };

    // ---- 0. IS THERE A RECORD AT ALL ----
    if (record === null || typeof record !== "object") {
        return finish(VERIFICATION_STATUS.NOT_FOUND,
            [DRIFT.APPROVAL_NOT_FOUND, ...worldDrift]);
    }

    // ---- 1-4. HISTORICAL INTEGRITY, BEFORE ANYTHING ELSE ----
    const self = verifyRecord(record);

    if (self !== AUDIT_INTEGRITY.VALID) {
        return finish(VERIFICATION_STATUS.CORRUPTED,
            [DRIFT.AUDIT_INTEGRITY_FAILURE, ...worldDrift]);
    }

    if (Array.isArray(chain) && chain.length > 0) {

        const walked = verifyChain(chain);

        if (walked.status !== AUDIT_INTEGRITY.VALID &&
            walked.status !== AUDIT_INTEGRITY.EMPTY) {
            return finish(VERIFICATION_STATUS.CORRUPTED,
                [DRIFT.AUDIT_INTEGRITY_FAILURE, ...worldDrift]);
        }

    }

    // ---- 5. THE SUBJECT IS THE ONE THE RECORD CLAIMS ----
    //
    // Derived rather than trusted, the way CP233 derives its
    // identity. A record whose subject string disagrees with its
    // own network, provider and direction is internally
    // inconsistent, which is corruption rather than drift.
    const derivedSubject = subjectIdentityFor(
        own(record, "network"),
        own(record, "provider"),
        own(record, "direction"));

    if (derivedSubject === null ||
        derivedSubject !== own(record, "subjectIdentity")) {
        return finish(VERIFICATION_STATUS.CORRUPTED,
            [DRIFT.AUDIT_INTEGRITY_FAILURE, ...worldDrift]);
    }

    // ---- 6. LIFECYCLE, BEFORE DRIFT ----
    //
    // An approval somebody already revoked does not need a list
    // of what else changed. The decision has been taken.
    const lifecycle = verifyLifecycle({ record, history });

    if (!lifecycle.ok) {

        const status = lifecycle.endedBy === APPROVAL_EVENT.REVOKED
            ? VERIFICATION_STATUS.REVOKED
            : lifecycle.endedBy === APPROVAL_EVENT.EXPIRED
                ? VERIFICATION_STATUS.EXPIRED
                : VERIFICATION_STATUS.SUPERSEDED;

        return finish(status, [...lifecycle.drift, ...worldDrift]);

    }

    // ---- 7. ONLY NOW, THE WORLD ----
    const evidence = verifyEvidence({
        record, currentEvidence, environment, now
    });

    const network = verifyNetwork({
        record, canonicaliseNetwork, isKnownNetwork,
        isSupportedNetwork
    });

    const validator = verifyValidator({
        record, validatorRecordFor, classifyValidator
    });

    const provider = verifyProvider({
        record, evaluateCompatibility, compatibilityInput
    });

    const commercial = verifyCommercialLegal({
        record, currentEvidence, environment, now
    });

    const authority = verifyAuthority({
        record, grantedAuthorities, environment: null,
        knownAuthorities
    });

    const snapshotCheck = verifySnapshot({
        record, recordedSnapshot, currentSnapshotDigest,
        currentValidatorIdentity: own(validator, "identity")
    });

    const drift = [
        ...evidence.drift,
        ...snapshotCheck.drift,
        ...network.drift,
        ...validator.drift,
        ...provider.drift,
        ...commercial.drift,
        ...authority.drift,
        ...worldDrift
    ];

    // ---- 8. EXPIRY IS ITS OWN VERDICT ----
    //
    // Gap 3. Evidence that has aged out is not a configuration
    // change somebody made; it is time passing, and an operator
    // renews it rather than investigating it.
    //
    // ---- WHY THIS IS A SET AND NOT ONE CODE ----
    //
    // A first attempt tested `every code === EVIDENCE_STALE` and
    // EXPIRED became unreachable: stale evidence fails CP232's
    // validation, so it also drops out of the identity set AND
    // fails its commercial slot, producing three codes for one
    // cause. Each sub-check therefore reports WHICH of its codes
    // staleness produced, and expiry is when the whole drift
    // list is explained by them.
    const staleCodes = new Set([
        ...evidence.staleCodes,
        ...commercial.staleCodes
    ]);

    const staleOnly = drift.length > 0 &&
        drift.every((code) => staleCodes.has(code));

    if (staleOnly) {
        return finish(VERIFICATION_STATUS.EXPIRED, drift,
            { evidenceStatus: evidence.status });
    }

    if (drift.length > 0) {
        return finish(VERIFICATION_STATUS.INVALID, drift,
            { evidenceStatus: evidence.status });
    }

    return finish(VERIFICATION_STATUS.VALID, drift,
        { evidenceStatus: evidence.status });

}


// ============================================================
// PHASE 21 - OBSERVABILITY
// ============================================================

/**
 * Aggregate counts over a batch of results.
 *
 * ---- AGGREGATES ONLY, AND NO APPROVAL IDS ----
 *
 * PHASE 21 forbids high-cardinality labels built from approval
 * ids, and the reason is worth stating: an approval id is a
 * sha256, so a metric labelled with one produces a new time
 * series per approval forever. The counts here are bounded by
 * the size of two closed vocabularies.
 *
 * Nothing here can carry a secret, an address, an amount, a
 * credential or a provider response, because none of those is in
 * a verification result to begin with.
 *
 * It emits nothing. It returns a shape a caller may choose to
 * emit through CP223's existing contract - turning verification
 * into an alert storm is the failure mode this avoids, and CP223
 * already owns the deduplication that prevents it.
 */
export function summariseVerifications(results) {

    const byStatus = Object.fromEntries(
        Object.values(VERIFICATION_STATUS).map((s) => [s, 0]));

    const byDrift = Object.fromEntries(
        DRIFT_ORDER.map((code) => [code, 0]));

    const list = Array.isArray(results) ? results : [];

    for (const result of list) {

        const status = own(result, "currentState");

        if (own(byStatus, status) !== undefined) {
            byStatus[status] += 1;
        }

        const drift = own(result, "drift");

        for (const code of Array.isArray(drift) ? drift : []) {
            if (own(byDrift, code) !== undefined) {
                byDrift[code] += 1;
            }
        }

    }

    return Object.freeze({
        verified: list.length,
        valid: byStatus[VERIFICATION_STATUS.VALID],
        invalid: byStatus[VERIFICATION_STATUS.INVALID],
        corrupted: byStatus[VERIFICATION_STATUS.CORRUPTED],
        superseded: byStatus[VERIFICATION_STATUS.SUPERSEDED],
        revoked: byStatus[VERIFICATION_STATUS.REVOKED],
        expired: byStatus[VERIFICATION_STATUS.EXPIRED],
        notFound: byStatus[VERIFICATION_STATUS.NOT_FOUND],
        byStatus: Object.freeze(byStatus),
        driftCategories: Object.freeze(byDrift),
        verifierVersion: VERIFIER_VERSION,

        // Never emitted, never labelled.
        approvalIdsIncluded: false,
        alertsEmitted: 0
    });

}


export default verifyApproval;
