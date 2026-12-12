// ============================================================
// PRODUCTION INTEGRATION EVIDENCE & APPROVAL - CP232
// ============================================================
//
// Everything that has to be true - and everyone who has to have
// said so - before a real USDT rail could ever be switched on.
//
// ---- THE FIVE GAPS CP232 FOUND, BY RUNNING THE CODE ----
//
// 1. COMPLIANCE WAS A CALLER-SUPPLIED BOOLEAN. CP229's ladder
//    reached PRODUCTION_ENABLED on `compliancePolicyConfigured:
//    true` passed in as an argument. CP222's actual state was
//    never consulted. The one gate whose whole purpose is to be
//    non-negotiable was an argument.
//
// 2. OPERATIONS WERE NOT PREREQUISITES AT ALL. Backup readiness
//    reports `ready: false` with all nine dimensions blocking,
//    and NOTHING in the money path imports it. A rail could go
//    live with no backups, no off-host copy, no alerting
//    destination, no restore rehearsal and nobody on call.
//
// 3. THERE WAS NO APPROVAL AUTHORITY. The operator vocabulary
//    holds two capabilities - RECONCILIATION_OPERATOR and
//    WITHDRAWAL_REVIEW_OPERATOR - and neither approves an
//    integration. No human was anywhere in the path from "the
//    code is satisfied" to "money moves".
//
// 4. THERE WAS NO COMMERCIAL OR LEGAL GATE. No licensing, no
//    permitted jurisdictions for the PLATFORM, no geofencing, no
//    provider KYB, no custody approval, no payment-rail
//    approval. CP222's eight checks are per-USER; none of them
//    asks whether this business may operate at all.
//
// 5. NO EVIDENCE HAD PROVENANCE OR FRESHNESS. Every "verified"
//    in CP228-231 is a boolean. Once a fact becomes `verified:
//    true`, a passing unit test and an external audit are
//    indistinguishable, and neither ever expires.
//
// ---- WHAT THIS MODULE IS NOT ----
//
// It selects no network and no provider. It enables nothing,
// writes no allowlist, holds no credential and moves no money.
// It cannot: it imports only node:crypto, and every fact it
// reasons about arrives as an argument.
//
// ACTIVATION_ELIGIBLE IS NOT ACTIVATED. The most this contract
// can ever say is "everything required has been established and
// approved". Turning a rail on remains CP229's job and a
// deliberate human act.
//
// ---- IT DOES NOT ESTABLISH LEGAL FACTS ----
//
// Licensing, jurisdiction, KYC/AML/sanctions certification,
// custody approval and provider KYB are INPUTS here. This file
// has slots for them and defaults every one to unresolved. A
// slot is not an approval, and no test can fill one.

import { createHash } from "node:crypto";

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


// ============================================================
// PHASE 3 - PROVENANCE
// ============================================================

/**
 * Where a fact came from. A closed vocabulary.
 *
 * ---- GAP 5, AND THE REASON IT MATTERS MOST ----
 *
 * A boolean records that something was established. It does not
 * record HOW, and the how is what decides whether the fact is
 * worth anything for a money rail.
 *
 * "Our test suite passes" and "an external auditor examined this
 * and signed a report" are both `verified: true` in every
 * contract before CP232. They are not the same claim, and the
 * gap between them is precisely where a team convinces itself it
 * is ready.
 */
export const PROVENANCE = Object.freeze({
    /** Read off reviewed source. A constant, an interface shape. */
    CODE: "CODE",

    /** Read off deployed configuration. What is set, not what works. */
    CONFIGURATION: "CONFIGURATION",

    /** This repository's own tests. Says nothing about the world. */
    TEST: "TEST",

    /** Someone outside this repository checked and reported. */
    EXTERNAL_VERIFICATION: "EXTERNAL_VERIFICATION",

    /** An authorized human decided. Never derived. */
    OPERATOR_APPROVAL: "OPERATOR_APPROVAL"
});


export const ALL_PROVENANCE = Object.freeze(
    Object.values(PROVENANCE));


/**
 * Provenance classes that may NEVER satisfy a production
 * requirement, whatever else is true of the record.
 *
 * TEST is here for the obvious reason. CODE and CONFIGURATION
 * are here for the less obvious one: they are statements about
 * this repository, and every requirement in the required set
 * below is a statement about the WORLD - that a provider works,
 * that a regulator permitted something, that a restore actually
 * ran. A constant in a file cannot establish any of those.
 *
 * CODE and CONFIGURATION provenance is still worth recording,
 * because it is how a posture gets reported. It just cannot
 * carry a production requirement on its own.
 */
export const NON_QUALIFYING_PROVENANCE = Object.freeze([
    PROVENANCE.CODE,
    PROVENANCE.CONFIGURATION,
    PROVENANCE.TEST
]);


/** Does this provenance class qualify a production requirement? */
export function isQualifyingProvenance(provenance) {
    return ALL_PROVENANCE.includes(provenance) &&
        !NON_QUALIFYING_PROVENANCE.includes(provenance);
}




// ============================================================
// PHASE 1 - WHAT EVIDENCE IS ABOUT
// ============================================================

/** The only asset. Restated, not inferred. */
export const APPROVAL_ASSET = "USDT";


/** The two directions, kept apart end to end. */
export const APPROVAL_DIRECTION = Object.freeze({
    DEPOSIT: "DEPOSIT",
    PAYOUT: "PAYOUT"
});


/**
 * Every kind of fact an activation decision rests on.
 *
 * Grouped by who owns the decision. CP232 owns none of them: for
 * each, an existing contract either already decides it or an
 * outside party does, and this list is how CP232 asks.
 */
export const EVIDENCE_TYPE = Object.freeze({

    // ---- NETWORK. CP220 / CP229 ----
    NETWORK_SELECTION: "NETWORK_SELECTION",
    NETWORK_CONFIGURATION: "NETWORK_CONFIGURATION",

    // ---- VALIDATOR. CP228 / CP230 ----
    VALIDATOR_REGISTRATION: "VALIDATOR_REGISTRATION",
    VALIDATOR_VERIFICATION: "VALIDATOR_VERIFICATION",

    // ---- PROVIDER. CP231 ----
    PROVIDER_SELECTION: "PROVIDER_SELECTION",
    PROVIDER_COMPATIBILITY: "PROVIDER_COMPATIBILITY",
    PROVIDER_CREDENTIAL: "PROVIDER_CREDENTIAL",

    // ---- RAIL. CP217 / CP218 / CP219 / CP221 ----
    DEPOSIT_CAPABILITY: "DEPOSIT_CAPABILITY",
    PAYOUT_CAPABILITY: "PAYOUT_CAPABILITY",
    RECOVERY_CAPABILITY: "RECOVERY_CAPABILITY",

    // ---- COMPLIANCE. CP222 ----
    COMPLIANCE_POLICY: "COMPLIANCE_POLICY",

    // ---- OPERATIONS. CP223 / CP226 / reconciliation ----
    BACKUP_OPERATIONS: "BACKUP_OPERATIONS",
    RESTORE_REHEARSAL: "RESTORE_REHEARSAL",
    ALERTING: "ALERTING",
    RECONCILIATION: "RECONCILIATION",
    ON_CALL: "ON_CALL",

    // ---- COMMERCIAL AND LEGAL. Nobody, yet. ----
    LICENSING: "LICENSING",
    JURISDICTION: "JURISDICTION",
    GEOFENCING: "GEOFENCING",
    AGE_ASSURANCE: "AGE_ASSURANCE",
    KYC_PROGRAMME: "KYC_PROGRAMME",
    AML_PROGRAMME: "AML_PROGRAMME",
    SANCTIONS_SCREENING: "SANCTIONS_SCREENING",
    SELF_EXCLUSION: "SELF_EXCLUSION",
    RESPONSIBLE_GAMING: "RESPONSIBLE_GAMING",
    TERMS_OF_SERVICE: "TERMS_OF_SERVICE",
    PRIVACY_POLICY: "PRIVACY_POLICY",
    PROVIDER_KYB: "PROVIDER_KYB",
    CUSTODY_APPROVAL: "CUSTODY_APPROVAL",
    PAYMENT_RAIL_APPROVAL: "PAYMENT_RAIL_APPROVAL",

    // ---- APPROVAL. A human. ----
    INDEPENDENT_REVIEW: "INDEPENDENT_REVIEW",
    OPERATIONAL_APPROVAL: "OPERATIONAL_APPROVAL"

});


export const ALL_EVIDENCE_TYPES = Object.freeze(
    Object.values(EVIDENCE_TYPE));


/**
 * PHASE 12 - the commercial and legal slots.
 *
 * ---- THESE ARE INPUTS, NOT CONCLUSIONS ----
 *
 * Every one is a question somebody outside this repository has
 * to answer: a regulator, a lawyer, a bank, a screening vendor,
 * a custodian. This file records whether an answer has arrived.
 * It does not have opinions about what the answer should be, and
 * nothing in this repository can produce one.
 *
 * Each defaults to unresolved, and unresolved fails closed.
 */
export const COMMERCIAL_LEGAL_EVIDENCE = Object.freeze([
    EVIDENCE_TYPE.LICENSING,
    EVIDENCE_TYPE.JURISDICTION,
    EVIDENCE_TYPE.GEOFENCING,
    EVIDENCE_TYPE.AGE_ASSURANCE,
    EVIDENCE_TYPE.KYC_PROGRAMME,
    EVIDENCE_TYPE.AML_PROGRAMME,
    EVIDENCE_TYPE.SANCTIONS_SCREENING,
    EVIDENCE_TYPE.SELF_EXCLUSION,
    EVIDENCE_TYPE.RESPONSIBLE_GAMING,
    EVIDENCE_TYPE.TERMS_OF_SERVICE,
    EVIDENCE_TYPE.PRIVACY_POLICY,
    EVIDENCE_TYPE.PROVIDER_KYB,
    EVIDENCE_TYPE.CUSTODY_APPROVAL,
    EVIDENCE_TYPE.PAYMENT_RAIL_APPROVAL
]);


/** Operational evidence. CP223, CP226 and reconciliation own these. */
export const OPERATIONAL_EVIDENCE = Object.freeze([
    EVIDENCE_TYPE.BACKUP_OPERATIONS,
    EVIDENCE_TYPE.RESTORE_REHEARSAL,
    EVIDENCE_TYPE.ALERTING,
    EVIDENCE_TYPE.RECONCILIATION,
    EVIDENCE_TYPE.ON_CALL
]);


/** The two slots that record a human decision rather than a fact. */
export const APPROVAL_EVIDENCE = Object.freeze([
    EVIDENCE_TYPE.INDEPENDENT_REVIEW,
    EVIDENCE_TYPE.OPERATIONAL_APPROVAL
]);


/**
 * The provenance a particular KIND of fact demands.
 *
 * ---- A TICKED BOX IS NOT A LICENCE ----
 *
 * `isQualifyingProvenance` admits both EXTERNAL_VERIFICATION and
 * OPERATOR_APPROVAL, which is right in general and wrong for the
 * commercial and legal slots. An operator recording "we are
 * licensed" is an assertion by the party that benefits from it -
 * the self-certification CP225 and CP231 both found, in the one
 * place where the consequence is a regulator rather than a bug.
 *
 * So licensing, jurisdiction, KYB, custody and the rest demand
 * EXTERNAL_VERIFICATION specifically: somebody outside this
 * organization looked and said so.
 *
 * The approval slots are the mirror image. A review and an
 * authorization are DECISIONS, not observations, and no external
 * party can make them on this organization's behalf. They demand
 * OPERATOR_APPROVAL, and an external report offered in their
 * place is refused.
 *
 * Everything else takes either: a provider integration can be
 * established by an external verification report or signed off
 * by an accountable operator, and both are honest answers.
 *
 * Built from the lists above rather than written out, so a new
 * commercial slot cannot be added without inheriting the
 * requirement - the way this kind of table usually rots.
 */
export const REQUIRED_PROVENANCE = Object.freeze(
    Object.fromEntries([
        ...COMMERCIAL_LEGAL_EVIDENCE.map((type) =>
            [type, PROVENANCE.EXTERNAL_VERIFICATION]),
        ...APPROVAL_EVIDENCE.map((type) =>
            [type, PROVENANCE.OPERATOR_APPROVAL])
    ]));


/** Does this record's provenance satisfy THIS kind of fact? */
export function provenanceSatisfies(evidenceType, provenance) {

    const demanded = own(REQUIRED_PROVENANCE, evidenceType);

    if (demanded !== undefined) {
        return provenance === demanded;
    }

    return isQualifyingProvenance(provenance);

}


// ============================================================
// PHASE 4 - FRESHNESS
// ============================================================

/**
 * Whether a fact is still true today.
 *
 * ---- NO UNIVERSAL EXPIRY IS INVENTED ----
 *
 * A sanctions screening programme review and a restore rehearsal
 * do not go stale on the same schedule, and a network's
 * canonical identifier does not go stale at all. Picking one
 * period for all of them would be inventing a policy nobody set.
 *
 * So freshness is a property of the RECORD: an evidence item
 * says when it was observed and, if its kind expires, when it
 * expires. `PERMANENT` is stated explicitly rather than
 * represented by a date far in the future, because a date is a
 * claim somebody chose and PERMANENT is a claim about the kind
 * of fact.
 */
export const FRESHNESS = Object.freeze({
    /** No observation timestamp at all. */
    UNDATED: "UNDATED",

    /** Observed, within its own expiry. */
    CURRENT: "CURRENT",

    /** Observed, past its own expiry. */
    STALE: "STALE",

    /** Observed, and this kind of fact does not expire. */
    PERMANENT: "PERMANENT"
});


/** Freshness states that may satisfy a production requirement. */
export const ACCEPTABLE_FRESHNESS = Object.freeze([
    FRESHNESS.CURRENT,
    FRESHNESS.PERMANENT
]);


export const FRESHNESS_REFUSAL = Object.freeze({
    NO_OBSERVATION: "NO_OBSERVATION",
    OBSERVED_NOT_ISO: "OBSERVED_NOT_ISO",
    EXPIRES_NOT_ISO: "EXPIRES_NOT_ISO",
    EXPIRES_BEFORE_OBSERVED: "EXPIRES_BEFORE_OBSERVED",
    OBSERVED_IN_FUTURE: "OBSERVED_IN_FUTURE",
    EXPIRY_AMBIGUOUS: "EXPIRY_AMBIGUOUS"
});


const SHA256_SHAPE = /^[0-9a-f]{64}$/;

const CONTROL_CHARACTERS = new RegExp(
    `[${String.fromCharCode(0)}-${String.fromCharCode(31)}`
    + `${String.fromCharCode(127)}]`);


/** A strict ISO-8601 instant, round-tripped. */
export function isIsoInstant(value) {

    if (typeof value !== "string" || value.length > 32) {
        return false;
    }

    const at = Date.parse(value);

    if (!Number.isFinite(at)) {
        return false;
    }

    return new Date(at).toISOString() === value;

}


/**
 * Classify a record's freshness against an explicit clock.
 *
 * ---- `now` IS AN ARGUMENT, NEVER Date.now() ----
 *
 * Reading the wall clock inside a classifier makes the answer
 * depend on when it is asked, which makes it untestable at the
 * boundaries and makes an identity computed from it
 * non-deterministic. PHASE 4 forbids wall-clock time in identity
 * calculations, and the cheapest way to keep that promise is for
 * this module never to call the clock at all.
 *
 * @param {object} record  observedAt, expiresAt, neverExpires
 * @param {string} now     ISO instant supplied by the caller
 */
export function classifyFreshness(record, now) {

    const refuse = (reason) => Object.freeze({
        freshness: FRESHNESS.UNDATED, reason, acceptable: false
    });

    if (record === null || typeof record !== "object") {
        return refuse(FRESHNESS_REFUSAL.NO_OBSERVATION);
    }

    const observedAt = own(record, "observedAt");

    if (observedAt === null || observedAt === undefined) {
        return refuse(FRESHNESS_REFUSAL.NO_OBSERVATION);
    }

    if (!isIsoInstant(observedAt)) {
        return refuse(FRESHNESS_REFUSAL.OBSERVED_NOT_ISO);
    }

    if (!isIsoInstant(now)) {
        return refuse(FRESHNESS_REFUSAL.NO_OBSERVATION);
    }

    const observed = Date.parse(observedAt);
    const at = Date.parse(now);

    // An observation dated in the future is not an observation.
    // Either a clock is wrong or the record was written ahead of
    // the thing it describes, and both mean it cannot be trusted
    // to say the thing has happened.
    if (observed > at) {
        return refuse(FRESHNESS_REFUSAL.OBSERVED_IN_FUTURE);
    }

    const neverExpires = own(record, "neverExpires") === true;
    const expiresAt = own(record, "expiresAt");
    const hasExpiry = expiresAt !== null && expiresAt !== undefined;

    // Both, or neither, is a record whose author did not decide.
    if (neverExpires && hasExpiry) {
        return refuse(FRESHNESS_REFUSAL.EXPIRY_AMBIGUOUS);
    }

    if (neverExpires) {
        return Object.freeze({
            freshness: FRESHNESS.PERMANENT,
            reason: null,
            acceptable: true
        });
    }

    if (!hasExpiry) {
        // Silence is not permanence. A record that says nothing
        // about expiry has not claimed to be either, and gap 5 is
        // exactly this silence being read as "still true".
        return refuse(FRESHNESS_REFUSAL.EXPIRY_AMBIGUOUS);
    }

    if (!isIsoInstant(expiresAt)) {
        return refuse(FRESHNESS_REFUSAL.EXPIRES_NOT_ISO);
    }

    const expires = Date.parse(expiresAt);

    if (expires <= observed) {
        return refuse(FRESHNESS_REFUSAL.EXPIRES_BEFORE_OBSERVED);
    }

    if (at >= expires) {
        return Object.freeze({
            freshness: FRESHNESS.STALE,
            reason: null,
            acceptable: false
        });
    }

    return Object.freeze({
        freshness: FRESHNESS.CURRENT,
        reason: null,
        acceptable: true
    });

}


// ============================================================
// PHASE 2 - EVIDENCE IDENTITY
// ============================================================

export const APPROVAL_LIMITS = Object.freeze({
    MAX_LABEL: 128,
    MAX_SUBJECT: 256
});


/** A bounded, printable, trimmed, non-empty label. */
export function isCleanLabel(value, max = APPROVAL_LIMITS.MAX_LABEL) {
    return typeof value === "string" &&
        value.length > 0 &&
        value.length <= max &&
        value === value.trim() &&
        !CONTROL_CHARACTERS.test(value);
}


/**
 * Field names that may never appear in an evidence record.
 *
 * An evidence record is the most travelled object in this
 * system: it is hashed, logged, compared, stored and served to
 * an operator. A secret in one is a secret in all five.
 */
export const FORBIDDEN_EVIDENCE_FIELDS = Object.freeze([
    "apiKey", "api_key", "apiSecret", "secret", "secretKey",
    "privateKey", "private_key", "webhookSecret", "signingKey",
    "accessToken", "access_token", "refreshToken", "bearer",
    "password", "passphrase", "mnemonic", "seed", "seedPhrase",
    "credential", "credentials", "authorization", "custodyKey",
    "walletKey", "keystore"
]);


/** The forbidden field this record carries, or null. */
export function carriesForbiddenField(record) {

    if (record === null || typeof record !== "object") {
        return null;
    }

    const lowered = new Set(
        FORBIDDEN_EVIDENCE_FIELDS.map((f) => f.toLowerCase()));

    for (const key of Object.keys(record)) {
        if (lowered.has(key.toLowerCase())) {
            return key;
        }
    }

    return null;

}


/** The fields an evidence identity is hashed over, in order. */
export const IDENTITY_FIELDS = Object.freeze([
    "environment",
    "asset",
    "network",
    "direction",
    "evidenceType",
    "subjectIdentity",
    "provenance"
]);


/**
 * The environment an evidence record belongs to.
 *
 * In the identity, so a record produced against a staging
 * deployment cannot be presented for production. That is not a
 * hypothetical: staging is where evidence is easy to produce.
 */
export const ENVIRONMENT = Object.freeze({
    PRODUCTION: "PRODUCTION",
    NON_PRODUCTION: "NON_PRODUCTION"
});


export const IDENTITY_REFUSAL = Object.freeze({
    ENVIRONMENT_UNKNOWN: "ENVIRONMENT_UNKNOWN",
    ASSET_NOT_USDT: "ASSET_NOT_USDT",
    NETWORK_MALFORMED: "NETWORK_MALFORMED",
    NETWORK_MULTIPLE: "NETWORK_MULTIPLE",
    DIRECTION_UNKNOWN: "DIRECTION_UNKNOWN",
    EVIDENCE_TYPE_UNKNOWN: "EVIDENCE_TYPE_UNKNOWN",
    SUBJECT_MALFORMED: "SUBJECT_MALFORMED",
    PROVENANCE_UNKNOWN: "PROVENANCE_UNKNOWN"
});


/**
 * A deterministic identity for one evidence record.
 *
 * ---- THIS IS NOT AN ATTESTATION, AND SAYING SO IS THE POINT ----
 *
 * There is no signing key in this repository, no external
 * auditor and no chain of trust. This digest detects a record
 * that CHANGED. It proves nothing about who wrote it, and a
 * party who can write a record can write its identity too.
 *
 * The distinction matters because a 64-character hex string
 * looks like proof. It is a checksum over declared fields, and a
 * later reader who assumes otherwise will trust an evidence
 * record exactly as far as they trust whoever handed it over -
 * which is the same distance as before it was hashed.
 *
 * Never JSON.stringify: stringify preserves insertion order, so
 * a caller controlling key order would control the identity, and
 * two identities for one record is the same as none. CP211.
 */
export function buildEvidenceIdentity({
    environment = null,
    asset = null,
    network = null,
    direction = null,
    evidenceType = null,
    subjectIdentity = null,
    provenance = null
} = {}) {

    const refuse = (reason) => Object.freeze({
        valid: false, reason, identity: null
    });

    if (environment !== ENVIRONMENT.PRODUCTION &&
        environment !== ENVIRONMENT.NON_PRODUCTION) {
        return refuse(IDENTITY_REFUSAL.ENVIRONMENT_UNKNOWN);
    }

    if (asset !== APPROVAL_ASSET) {
        return refuse(IDENTITY_REFUSAL.ASSET_NOT_USDT);
    }

    // An array can be pushed to after the identity is computed.
    // A network that can grow later is the CP231 gap-4 mistake
    // wearing an evidence record.
    if (Array.isArray(network)) {
        return refuse(IDENTITY_REFUSAL.NETWORK_MULTIPLE);
    }

    if (!isCleanLabel(network)) {
        return refuse(IDENTITY_REFUSAL.NETWORK_MALFORMED);
    }

    // Some evidence is direction-independent - a licence is not
    // a deposit licence. Those records say so with the literal
    // "BOTH" rather than by omitting the field, because an
    // omitted field is indistinguishable from a forgotten one.
    if (direction !== APPROVAL_DIRECTION.DEPOSIT &&
        direction !== APPROVAL_DIRECTION.PAYOUT &&
        direction !== "BOTH") {
        return refuse(IDENTITY_REFUSAL.DIRECTION_UNKNOWN);
    }

    if (!ALL_EVIDENCE_TYPES.includes(evidenceType)) {
        return refuse(IDENTITY_REFUSAL.EVIDENCE_TYPE_UNKNOWN);
    }

    if (!isCleanLabel(subjectIdentity, APPROVAL_LIMITS.MAX_SUBJECT)) {
        return refuse(IDENTITY_REFUSAL.SUBJECT_MALFORMED);
    }

    if (!ALL_PROVENANCE.includes(provenance)) {
        return refuse(IDENTITY_REFUSAL.PROVENANCE_UNKNOWN);
    }

    const values = {
        environment, asset, network, direction,
        evidenceType, subjectIdentity, provenance
    };

    const canonicalForm = IDENTITY_FIELDS
        .map((field) => String(values[field]))
        .map((value) => value.replace(/[|\n\r]/g, " "))
        .join("|");

    return Object.freeze({
        valid: true,
        reason: null,
        identity: createHash("sha256")
            .update(canonicalForm, "utf8")
            .digest("hex"),
        environment,
        network,
        direction,
        evidenceType,
        subjectIdentity,
        provenance
    });

}


// ============================================================
// PHASE 5 - EVIDENCE IMMUTABILITY
// ============================================================

export const EVIDENCE_REFUSAL = Object.freeze({
    ABSENT: "ABSENT",
    MALFORMED: "MALFORMED",
    MUTABLE: "MUTABLE",
    CARRIES_SECRET: "CARRIES_SECRET",
    IDENTITY_MISMATCH: "IDENTITY_MISMATCH",
    RESULT_NOT_SATISFIED: "RESULT_NOT_SATISFIED",
    RESULT_MALFORMED: "RESULT_MALFORMED",
    PROVENANCE_NOT_QUALIFYING: "PROVENANCE_NOT_QUALIFYING",
    FRESHNESS_UNACCEPTABLE: "FRESHNESS_UNACCEPTABLE",
    ENVIRONMENT_NOT_PRODUCTION: "ENVIRONMENT_NOT_PRODUCTION",
    TEST_MARKED: "TEST_MARKED",
    ATTESTOR_MALFORMED: "ATTESTOR_MALFORMED",
    SUBJECT_MISMATCH: "SUBJECT_MISMATCH",
    NETWORK_MISMATCH: "NETWORK_MISMATCH",
    DIRECTION_MISMATCH: "DIRECTION_MISMATCH",
    TYPE_MISMATCH: "TYPE_MISMATCH"
});


/** What an evidence record may conclude. The literal, or not. */
export const EVIDENCE_RESULT = Object.freeze({
    SATISFIED: "SATISFIED",
    NOT_SATISFIED: "NOT_SATISFIED"
});


/**
 * Frozen all the way down?
 *
 * A shallow freeze is the mistake this checks for. `Object.freeze`
 * on a record whose `checks` object is mutable leaves every fact
 * inside it editable after the record was read and approved.
 */
export function isDeeplyFrozen(value, depth = 0) {

    if (value === null || typeof value !== "object") {
        return true;
    }

    if (depth > 8) {
        // A structure this deep is not an evidence record. Refuse
        // rather than recurse, so a cyclic input cannot hang the
        // classifier.
        return false;
    }

    if (!Object.isFrozen(value)) {
        return false;
    }

    for (const key of Object.keys(value)) {
        if (!isDeeplyFrozen(value[key], depth + 1)) {
            return false;
        }
    }

    return true;

}


/**
 * Is this a well-formed, immutable, production-qualifying piece
 * of evidence about the subject we asked about?
 *
 * Every check here is a separate refusal code, because an
 * operator who is told "evidence rejected" learns nothing and an
 * operator who is told STALE, TEST_MARKED or SUBJECT_MISMATCH
 * knows exactly what to go and fix.
 */
export function validateEvidence(record, {
    environment = ENVIRONMENT.PRODUCTION,
    network = null,
    direction = null,
    evidenceType = null,
    subjectIdentity = null,
    now = null,
    requireQualifyingProvenance = true
} = {}) {

    const refuse = (reason) => Object.freeze({
        valid: false,
        reason,
        identity: null,
        provenance: null,
        freshness: FRESHNESS.UNDATED
    });

    if (record === null || typeof record !== "object" ||
        Array.isArray(record)) {
        return refuse(EVIDENCE_REFUSAL.ABSENT);
    }

    if (carriesForbiddenField(record) !== null) {
        return refuse(EVIDENCE_REFUSAL.CARRIES_SECRET);
    }

    // ---- PHASE 5: IMMUTABLE, ALL THE WAY DOWN ----
    if (!isDeeplyFrozen(record)) {
        return refuse(EVIDENCE_REFUSAL.MUTABLE);
    }

    // ---- THE RECORD IS ABOUT WHAT WE ASKED ABOUT ----
    if (own(record, "evidenceType") !== evidenceType) {
        return refuse(EVIDENCE_REFUSAL.TYPE_MISMATCH);
    }

    if (own(record, "network") !== network) {
        return refuse(EVIDENCE_REFUSAL.NETWORK_MISMATCH);
    }

    const recordDirection = own(record, "direction");

    // "BOTH" answers either direction. A licence covers deposits
    // and payouts alike, and requiring two identical records
    // would be paperwork rather than assurance.
    if (recordDirection !== direction && recordDirection !== "BOTH") {
        return refuse(EVIDENCE_REFUSAL.DIRECTION_MISMATCH);
    }

    if (own(record, "subjectIdentity") !== subjectIdentity) {
        return refuse(EVIDENCE_REFUSAL.SUBJECT_MISMATCH);
    }

    // ---- THE ENVIRONMENT IT WAS PRODUCED IN ----
    if (own(record, "environment") !== environment) {
        return refuse(
            EVIDENCE_REFUSAL.ENVIRONMENT_NOT_PRODUCTION);
    }

    // ---- PHASE 10: A FIXTURE SAYING SO ----
    //
    // Belt and braces alongside provenance. A record that marks
    // itself test-only is refused even if it claims
    // EXTERNAL_VERIFICATION, because the two together describe a
    // fixture somebody mislabelled.
    if (own(record, "testOnly") === true) {
        return refuse(EVIDENCE_REFUSAL.TEST_MARKED);
    }

    // ---- PHASE 3: PROVENANCE ----
    const provenance = own(record, "provenance");

    if (!ALL_PROVENANCE.includes(provenance)) {
        return refuse(EVIDENCE_REFUSAL.MALFORMED);
    }

    if (requireQualifyingProvenance &&
        !provenanceSatisfies(evidenceType, provenance)) {
        return refuse(
            EVIDENCE_REFUSAL.PROVENANCE_NOT_QUALIFYING);
    }

    // ---- THE CONCLUSION ----
    const result = own(record, "result");

    if (result === EVIDENCE_RESULT.NOT_SATISFIED) {
        return refuse(EVIDENCE_REFUSAL.RESULT_NOT_SATISFIED);
    }

    if (result !== EVIDENCE_RESULT.SATISFIED) {
        return refuse(EVIDENCE_REFUSAL.RESULT_MALFORMED);
    }

    // ---- WHO SAYS SO ----
    if (!isCleanLabel(own(record, "attestedBy"))) {
        return refuse(EVIDENCE_REFUSAL.ATTESTOR_MALFORMED);
    }

    // ---- PHASE 4: FRESHNESS ----
    const fresh = classifyFreshness(record, now);

    if (!fresh.acceptable) {
        return Object.freeze({
            valid: false,
            reason: EVIDENCE_REFUSAL.FRESHNESS_UNACCEPTABLE,
            identity: null,
            provenance,
            freshness: fresh.freshness,
            freshnessReason: fresh.reason
        });
    }

    // ---- PHASE 2: AND ITS IDENTITY IS THE ONE IT CLAIMS ----
    const built = buildEvidenceIdentity({
        environment,
        asset: APPROVAL_ASSET,
        network,
        direction: recordDirection,
        evidenceType,
        subjectIdentity,
        provenance
    });

    if (!built.valid) {
        return refuse(EVIDENCE_REFUSAL.MALFORMED);
    }

    if (own(record, "identity") !== built.identity) {
        return refuse(EVIDENCE_REFUSAL.IDENTITY_MISMATCH);
    }

    return Object.freeze({
        valid: true,
        reason: null,
        identity: built.identity,
        provenance,
        freshness: fresh.freshness
    });

}


// ============================================================
// PHASE 6 - THE APPROVAL STATE MACHINE
// ============================================================

/**
 * How far an integration has got.
 *
 * ---- ACTIVATION_ELIGIBLE IS NOT ACTIVATED ----
 *
 * The last rung says every requirement is met and everyone who
 * had to agree has agreed. It does not say a rail is on, and
 * nothing in this module can turn one on. Activation stays with
 * CP229 and with a person.
 *
 * The distinction is the whole reason this state machine has a
 * top rung at all: without it, "we have finished the work" and
 * "money is moving" would be the same fact, and the gap between
 * them is the last place anybody gets to change their mind.
 */
export const APPROVAL_STATE = Object.freeze({
    /** The production default, and where everything sits today. */
    NOT_READY: "NOT_READY",

    /** Every required piece of evidence is present and valid. */
    EVIDENCE_COMPLETE: "EVIDENCE_COMPLETE",

    /** Someone independent of the work reviewed it. */
    INDEPENDENTLY_REVIEWED: "INDEPENDENTLY_REVIEWED",

    /** The organization authorized it. */
    OPERATIONALLY_APPROVED: "OPERATIONALLY_APPROVED",

    /** Derived. Still not activated. */
    ACTIVATION_ELIGIBLE: "ACTIVATION_ELIGIBLE"
});


export const APPROVAL_RANK = Object.freeze([
    APPROVAL_STATE.NOT_READY,
    APPROVAL_STATE.EVIDENCE_COMPLETE,
    APPROVAL_STATE.INDEPENDENTLY_REVIEWED,
    APPROVAL_STATE.OPERATIONALLY_APPROVED,
    APPROVAL_STATE.ACTIVATION_ELIGIBLE
]);


export function approvalRank(state) {
    return APPROVAL_RANK.indexOf(state);
}


// ============================================================
// PHASE 16 - BLOCKING REASONS
// ============================================================

/**
 * Stable, machine-readable, operator-safe.
 *
 * Each names a RULE, never a finding. "LICENSING_NOT_APPROVED"
 * tells an operator what to go and get; it does not say what a
 * regulator said, which vendor flagged what, or anything about
 * an individual. Safe to log and safe to put on a status page.
 */
export const APPROVAL_BLOCKER = Object.freeze({

    // Selection
    NO_NETWORK_SELECTED: "NO_NETWORK_SELECTED",
    NO_PROVIDER_SELECTED: "NO_PROVIDER_SELECTED",
    NETWORK_NOT_CANONICAL: "NETWORK_NOT_CANONICAL",
    NETWORK_NOT_SUPPORTED: "NETWORK_NOT_SUPPORTED",
    NETWORK_NOT_VERIFIED: "NETWORK_NOT_VERIFIED",

    // Validator
    VALIDATOR_NOT_VERIFIED: "VALIDATOR_NOT_VERIFIED",

    // Provider
    PROVIDER_NOT_VERIFIED: "PROVIDER_NOT_VERIFIED",
    CREDENTIALS_NOT_VERIFIED: "CREDENTIALS_NOT_VERIFIED",

    // Rails
    DEPOSIT_CAPABILITY_NOT_VERIFIED:
        "DEPOSIT_CAPABILITY_NOT_VERIFIED",
    PAYOUT_CAPABILITY_NOT_VERIFIED:
        "PAYOUT_CAPABILITY_NOT_VERIFIED",
    RECOVERY_NOT_VERIFIED: "RECOVERY_NOT_VERIFIED",

    // Compliance
    COMPLIANCE_NOT_CONFIGURED: "COMPLIANCE_NOT_CONFIGURED",

    // Commercial and legal
    LICENSING_NOT_APPROVED: "LICENSING_NOT_APPROVED",
    JURISDICTION_NOT_APPROVED: "JURISDICTION_NOT_APPROVED",
    GEOFENCE_NOT_CONFIGURED: "GEOFENCE_NOT_CONFIGURED",
    AGE_ASSURANCE_NOT_APPROVED: "AGE_ASSURANCE_NOT_APPROVED",
    KYC_PROGRAMME_NOT_APPROVED: "KYC_PROGRAMME_NOT_APPROVED",
    AML_PROGRAMME_NOT_APPROVED: "AML_PROGRAMME_NOT_APPROVED",
    SANCTIONS_SCREENING_NOT_APPROVED:
        "SANCTIONS_SCREENING_NOT_APPROVED",
    SELF_EXCLUSION_NOT_APPROVED: "SELF_EXCLUSION_NOT_APPROVED",
    RESPONSIBLE_GAMING_NOT_APPROVED:
        "RESPONSIBLE_GAMING_NOT_APPROVED",
    TERMS_NOT_APPROVED: "TERMS_NOT_APPROVED",
    PRIVACY_NOT_APPROVED: "PRIVACY_NOT_APPROVED",
    PROVIDER_KYB_NOT_APPROVED: "PROVIDER_KYB_NOT_APPROVED",
    CUSTODY_NOT_APPROVED: "CUSTODY_NOT_APPROVED",
    PAYMENT_RAIL_NOT_APPROVED: "PAYMENT_RAIL_NOT_APPROVED",

    // Operations
    BACKUP_OPERATIONS_NOT_READY: "BACKUP_OPERATIONS_NOT_READY",
    ALERTING_NOT_READY: "ALERTING_NOT_READY",
    RESTORE_REHEARSAL_NOT_READY: "RESTORE_REHEARSAL_NOT_READY",
    RECONCILIATION_NOT_READY: "RECONCILIATION_NOT_READY",
    ON_CALL_NOT_CONFIGURED: "ON_CALL_NOT_CONFIGURED",

    // Approval
    INDEPENDENT_REVIEW_REQUIRED: "INDEPENDENT_REVIEW_REQUIRED",
    OPERATOR_APPROVAL_REQUIRED: "OPERATOR_APPROVAL_REQUIRED",
    APPROVAL_AUTHORITY_NOT_PROVISIONED:
        "APPROVAL_AUTHORITY_NOT_PROVISIONED"

});


/** Which blocker an unmet evidence type produces. */
export const BLOCKER_FOR_EVIDENCE = Object.freeze({
    NETWORK_SELECTION: APPROVAL_BLOCKER.NO_NETWORK_SELECTED,
    NETWORK_CONFIGURATION: APPROVAL_BLOCKER.NETWORK_NOT_VERIFIED,
    VALIDATOR_REGISTRATION: APPROVAL_BLOCKER.VALIDATOR_NOT_VERIFIED,
    VALIDATOR_VERIFICATION: APPROVAL_BLOCKER.VALIDATOR_NOT_VERIFIED,
    PROVIDER_SELECTION: APPROVAL_BLOCKER.NO_PROVIDER_SELECTED,
    PROVIDER_COMPATIBILITY: APPROVAL_BLOCKER.PROVIDER_NOT_VERIFIED,
    PROVIDER_CREDENTIAL: APPROVAL_BLOCKER.CREDENTIALS_NOT_VERIFIED,
    DEPOSIT_CAPABILITY:
        APPROVAL_BLOCKER.DEPOSIT_CAPABILITY_NOT_VERIFIED,
    PAYOUT_CAPABILITY:
        APPROVAL_BLOCKER.PAYOUT_CAPABILITY_NOT_VERIFIED,
    RECOVERY_CAPABILITY: APPROVAL_BLOCKER.RECOVERY_NOT_VERIFIED,
    COMPLIANCE_POLICY: APPROVAL_BLOCKER.COMPLIANCE_NOT_CONFIGURED,
    BACKUP_OPERATIONS: APPROVAL_BLOCKER.BACKUP_OPERATIONS_NOT_READY,
    RESTORE_REHEARSAL: APPROVAL_BLOCKER.RESTORE_REHEARSAL_NOT_READY,
    ALERTING: APPROVAL_BLOCKER.ALERTING_NOT_READY,
    RECONCILIATION: APPROVAL_BLOCKER.RECONCILIATION_NOT_READY,
    ON_CALL: APPROVAL_BLOCKER.ON_CALL_NOT_CONFIGURED,
    LICENSING: APPROVAL_BLOCKER.LICENSING_NOT_APPROVED,
    JURISDICTION: APPROVAL_BLOCKER.JURISDICTION_NOT_APPROVED,
    GEOFENCING: APPROVAL_BLOCKER.GEOFENCE_NOT_CONFIGURED,
    AGE_ASSURANCE: APPROVAL_BLOCKER.AGE_ASSURANCE_NOT_APPROVED,
    KYC_PROGRAMME: APPROVAL_BLOCKER.KYC_PROGRAMME_NOT_APPROVED,
    AML_PROGRAMME: APPROVAL_BLOCKER.AML_PROGRAMME_NOT_APPROVED,
    SANCTIONS_SCREENING:
        APPROVAL_BLOCKER.SANCTIONS_SCREENING_NOT_APPROVED,
    SELF_EXCLUSION: APPROVAL_BLOCKER.SELF_EXCLUSION_NOT_APPROVED,
    RESPONSIBLE_GAMING:
        APPROVAL_BLOCKER.RESPONSIBLE_GAMING_NOT_APPROVED,
    TERMS_OF_SERVICE: APPROVAL_BLOCKER.TERMS_NOT_APPROVED,
    PRIVACY_POLICY: APPROVAL_BLOCKER.PRIVACY_NOT_APPROVED,
    PROVIDER_KYB: APPROVAL_BLOCKER.PROVIDER_KYB_NOT_APPROVED,
    CUSTODY_APPROVAL: APPROVAL_BLOCKER.CUSTODY_NOT_APPROVED,
    PAYMENT_RAIL_APPROVAL:
        APPROVAL_BLOCKER.PAYMENT_RAIL_NOT_APPROVED,
    INDEPENDENT_REVIEW:
        APPROVAL_BLOCKER.INDEPENDENT_REVIEW_REQUIRED,
    OPERATIONAL_APPROVAL:
        APPROVAL_BLOCKER.OPERATOR_APPROVAL_REQUIRED
});


// ============================================================
// PHASE 7 - WHAT EACH DIRECTION REQUIRES
// ============================================================

/** Required regardless of direction. */
const SHARED_REQUIREMENTS = Object.freeze([
    EVIDENCE_TYPE.NETWORK_SELECTION,
    EVIDENCE_TYPE.NETWORK_CONFIGURATION,
    EVIDENCE_TYPE.VALIDATOR_REGISTRATION,
    EVIDENCE_TYPE.VALIDATOR_VERIFICATION,
    EVIDENCE_TYPE.PROVIDER_SELECTION,
    EVIDENCE_TYPE.PROVIDER_COMPATIBILITY,
    EVIDENCE_TYPE.PROVIDER_CREDENTIAL,
    EVIDENCE_TYPE.RECOVERY_CAPABILITY,
    EVIDENCE_TYPE.COMPLIANCE_POLICY,
    ...OPERATIONAL_EVIDENCE,
    ...COMMERCIAL_LEGAL_EVIDENCE
]);


/**
 * Everything a DEPOSIT rail requires.
 *
 * Note what is NOT here: PAYOUT_CAPABILITY. PHASE 14 - a
 * platform may take deposits while payouts stay manual, and a
 * contract that could not express that would be describing a
 * system nobody runs.
 */
export const DEPOSIT_REQUIREMENTS = Object.freeze([
    ...SHARED_REQUIREMENTS,
    EVIDENCE_TYPE.DEPOSIT_CAPABILITY,
    EVIDENCE_TYPE.INDEPENDENT_REVIEW,
    EVIDENCE_TYPE.OPERATIONAL_APPROVAL
]);


/** Everything a PAYOUT rail requires. */
export const PAYOUT_REQUIREMENTS = Object.freeze([
    ...SHARED_REQUIREMENTS,
    EVIDENCE_TYPE.PAYOUT_CAPABILITY,
    EVIDENCE_TYPE.INDEPENDENT_REVIEW,
    EVIDENCE_TYPE.OPERATIONAL_APPROVAL
]);


export function requirementsFor(direction) {
    return direction === APPROVAL_DIRECTION.DEPOSIT
        ? DEPOSIT_REQUIREMENTS
        : PAYOUT_REQUIREMENTS;
}


// ============================================================
// PHASE 9 - THE AUTHORIZATION BOUNDARY
// ============================================================

/**
 * The capability an approval decision must be attributable to.
 *
 * ---- IT DOES NOT EXIST, AND CP232 DOES NOT CREATE IT ----
 *
 * The operator vocabulary holds RECONCILIATION_OPERATOR (which
 * resolves a discrepancy and moves no money) and
 * WITHDRAWAL_REVIEW_OPERATOR (a money capability, in the
 * vocabulary and granted to nobody). Neither approves an
 * integration.
 *
 * CP232 names the capability it WOULD require and asserts it is
 * absent. That is the CP217-A31 binding pattern: bind "X does
 * not exist" to something checkable, so the day somebody adds X
 * the binding fails and has to be narrowed deliberately, in a
 * diff, by a person who read this comment.
 *
 * Adding it here would be broadening operator permissions, which
 * this checkpoint is explicitly not for. Approval is therefore
 * unreachable today, and the blocker says exactly that.
 */
export const REQUIRED_APPROVAL_AUTHORITY =
    "PRODUCTION_ACTIVATION_APPROVER";


/** Shapes that are never a valid approval authorization. */
export const AUTHORITY_SOURCE_REFUSAL = Object.freeze({
    CLIENT_SUPPLIED: "CLIENT_SUPPLIED",
    NOT_PROVISIONED: "NOT_PROVISIONED",
    WRONG_AUTHORITY: "WRONG_AUTHORITY",
    ACTOR_MALFORMED: "ACTOR_MALFORMED",
    SELF_APPROVAL: "SELF_APPROVAL"
});


/**
 * Is this approval attributable to an authorized actor?
 *
 * ---- NOTHING A REQUEST CARRIES IS AUTHORITY ----
 *
 * `approved: true` in a body, a query string, a socket frame, a
 * provider callback or an environment variable is a claim by
 * whoever sent it. The only thing that counts is a durable grant
 * this platform issued, looked up by the caller and passed in as
 * `grantedAuthorities` - the same shape the reconciliation
 * review path already uses.
 *
 * @param {object} approval        the decision record
 * @param {string[]} grantedAuthorities  looked up, never claimed
 */
export function authorizeApproval(approval, {
    grantedAuthorities = [],
    requiredAuthority = REQUIRED_APPROVAL_AUTHORITY,
    reviewerIdentity = null
} = {}) {

    const refuse = (reason) => Object.freeze({
        authorized: false, reason
    });

    if (approval === null || typeof approval !== "object") {
        return refuse(AUTHORITY_SOURCE_REFUSAL.NOT_PROVISIONED);
    }

    // A record that tries to carry its own verdict is refused on
    // sight. This is not defensive typing: it is the single most
    // likely way an approval gets forged, and a silent ignore
    // would leave the forger believing it worked.
    if (own(approval, "authorized") !== undefined ||
        own(approval, "approved") !== undefined) {
        return refuse(AUTHORITY_SOURCE_REFUSAL.CLIENT_SUPPLIED);
    }

    const actor = own(approval, "actorIdentity");

    if (!isCleanLabel(actor, APPROVAL_LIMITS.MAX_SUBJECT)) {
        return refuse(AUTHORITY_SOURCE_REFUSAL.ACTOR_MALFORMED);
    }

    if (own(approval, "authority") !== requiredAuthority) {
        return refuse(AUTHORITY_SOURCE_REFUSAL.WRONG_AUTHORITY);
    }

    if (!Array.isArray(grantedAuthorities) ||
        !grantedAuthorities.includes(requiredAuthority)) {
        return refuse(AUTHORITY_SOURCE_REFUSAL.NOT_PROVISIONED);
    }

    // ---- PHASE 8: INDEPENDENT MEANS A DIFFERENT PERSON ----
    //
    // One human doing the review and the approval is one human's
    // judgement recorded twice. The separation is the entire
    // value of having two steps.
    if (reviewerIdentity !== null && reviewerIdentity === actor) {
        return refuse(AUTHORITY_SOURCE_REFUSAL.SELF_APPROVAL);
    }

    return Object.freeze({ authorized: true, reason: null });

}


// ============================================================
// PHASE 7, 13, 14 - THE EVALUATION
// ============================================================

/**
 * How close is this network/provider pair to being eligible for
 * activation, in this direction?
 *
 * ---- FAIL-CLOSED, EVERY RUNG ----
 *
 * The default is NOT_READY and every missing fact keeps it
 * there. There is no argument that skips a requirement and no
 * combination of inputs that reaches the top rung without every
 * item in `requirementsFor(direction)` being satisfied by valid,
 * fresh, qualifying evidence.
 *
 * ---- IT SELECTS NOTHING ----
 *
 * `network` and `provider` arrive as arguments. CP232 holds no
 * default for either, and passing neither is the production
 * case: NO_NETWORK_SELECTED, NO_PROVIDER_SELECTED.
 *
 * @returns {object} frozen, side-effect-free eligibility
 */
export function evaluateApproval({
    network = null,
    provider = null,
    direction = APPROVAL_DIRECTION.PAYOUT,
    environment = ENVIRONMENT.PRODUCTION,
    evidence = null,
    now = null,
    grantedAuthorities = [],
    approval = null,
    review = null,
    canonicaliseNetwork = (value) => value,
    isSupportedNetwork = () => false,
    complianceConfigured = false,
    backupOperations = null,
    reconciliationProvisioned = false
} = {}) {

    const blockers = [];
    const identities = [];
    let state = APPROVAL_STATE.NOT_READY;

    const canonical = (() => {
        const c = canonicaliseNetwork(network);
        return (c === null || c === undefined) ? null : c;
    })();

    const stop = () => Object.freeze({
        network: canonical,
        provider: typeof provider === "string" ? provider : null,
        direction,
        environment,
        state,
        eligible: state === APPROVAL_STATE.ACTIVATION_ELIGIBLE,
        blockers: Object.freeze([...new Set(blockers)]),
        evidenceIdentities: Object.freeze([...identities]),

        // Said out loud, so this object cannot be mistaken for
        // an activation or for a legal opinion.
        activated: false,
        networkSelectedHere: false,
        providerSelectedHere: false,
        credentialsConfiguredHere: false,
        legalApprovalEstablishedHere: false,
        configurationWritten: false,
        moneyStateTouched: false
    });

    // ---- PHASE 13: SELECTION IS EXTERNAL ----
    if (network === null || network === undefined) {
        blockers.push(APPROVAL_BLOCKER.NO_NETWORK_SELECTED);
    } else if (canonical === null || canonical !== network) {
        blockers.push(APPROVAL_BLOCKER.NETWORK_NOT_CANONICAL);
    } else if (isSupportedNetwork(canonical, direction) !== true) {
        // Selected is not supported. A chain somebody chose that
        // is not on the relevant allowlist is a decision that was
        // not carried through to configuration.
        blockers.push(APPROVAL_BLOCKER.NETWORK_NOT_SUPPORTED);
    }

    if (!isCleanLabel(provider)) {
        blockers.push(APPROVAL_BLOCKER.NO_PROVIDER_SELECTED);
    }

    if (direction !== APPROVAL_DIRECTION.DEPOSIT &&
        direction !== APPROVAL_DIRECTION.PAYOUT) {
        blockers.push(APPROVAL_BLOCKER.NO_NETWORK_SELECTED);
        return stop();
    }

    // ---- CONSUMED, NOT RECREATED ----
    //
    // CP222 decides compliance and CP226 decides operations. This
    // reads their answers. Gap 1 was CP229 accepting a caller's
    // boolean in place of CP222's state; the fix is not a better
    // boolean, it is asking the contract that knows.
    if (complianceConfigured !== true) {
        blockers.push(APPROVAL_BLOCKER.COMPLIANCE_NOT_CONFIGURED);
    }

    if (backupOperations === null ||
        typeof backupOperations !== "object" ||
        own(backupOperations, "ready") !== true) {
        blockers.push(
            APPROVAL_BLOCKER.BACKUP_OPERATIONS_NOT_READY);
    }

    if (reconciliationProvisioned !== true) {
        blockers.push(APPROVAL_BLOCKER.RECONCILIATION_NOT_READY);
    }

    // ---- EVERY REQUIRED PIECE OF EVIDENCE ----
    const required = requirementsFor(direction);
    const supplied = (evidence !== null && typeof evidence === "object")
        ? evidence
        : {};

    const subjectFor = (evidenceType) => {
        // What each piece of evidence is ABOUT. Binding the
        // record to its subject is what stops a provider's
        // compatibility evidence satisfying the validator
        // requirement, or one chain's licence covering another.
        if (evidenceType === EVIDENCE_TYPE.PROVIDER_SELECTION ||
            evidenceType === EVIDENCE_TYPE.PROVIDER_COMPATIBILITY ||
            evidenceType === EVIDENCE_TYPE.PROVIDER_CREDENTIAL ||
            evidenceType === EVIDENCE_TYPE.PROVIDER_KYB) {
            return isCleanLabel(provider) ? provider : null;
        }
        return canonical;
    };

    for (const evidenceType of required) {

        const subject = subjectFor(evidenceType);

        if (subject === null) {
            // Its subject was never selected. The selection
            // blocker above already says so; adding an evidence
            // blocker too would report one problem twice.
            continue;
        }

        const record = own(supplied, evidenceType);

        const checked = validateEvidence(record, {
            environment,
            network: canonical,
            direction,
            evidenceType,
            subjectIdentity: subject,
            now
        });

        if (!checked.valid) {
            blockers.push(BLOCKER_FOR_EVIDENCE[evidenceType]);
            continue;
        }

        identities.push(checked.identity);

    }

    if (blockers.length > 0) {
        return stop();
    }

    state = APPROVAL_STATE.EVIDENCE_COMPLETE;

    // ---- PHASE 8: EVIDENCE COMPLETE IS NOT APPROVED ----
    //
    // The software has established everything it can establish.
    // That is a different sentence from "a person who is
    // accountable for this decided it should happen", and
    // collapsing the two is how an automated system talks itself
    // into moving money.

    const reviewer = (review !== null && typeof review === "object")
        ? own(review, "actorIdentity")
        : null;

    if (!isCleanLabel(reviewer, APPROVAL_LIMITS.MAX_SUBJECT)) {
        blockers.push(
            APPROVAL_BLOCKER.INDEPENDENT_REVIEW_REQUIRED);
        return stop();
    }

    state = APPROVAL_STATE.INDEPENDENTLY_REVIEWED;

    const authorized = authorizeApproval(approval, {
        grantedAuthorities,
        reviewerIdentity: reviewer
    });

    if (!authorized.authorized) {
        blockers.push(
            authorized.reason ===
                AUTHORITY_SOURCE_REFUSAL.NOT_PROVISIONED
                ? APPROVAL_BLOCKER
                    .APPROVAL_AUTHORITY_NOT_PROVISIONED
                : APPROVAL_BLOCKER.OPERATOR_APPROVAL_REQUIRED);
        return stop();
    }

    state = APPROVAL_STATE.OPERATIONALLY_APPROVED;

    // ---- DERIVED, AND STILL NOT ACTIVATED ----
    state = APPROVAL_STATE.ACTIVATION_ELIGIBLE;

    return stop();

}


// ============================================================
// PHASE 15 - THE ACTIVATION HANDOFF
// ============================================================

/**
 * What CP229 would be handed, if any of this were ever true.
 *
 * ---- IT IS AN ARTIFACT, NOT AN ACTION ----
 *
 * It mutates no allowlist, enables no rail, starts no provider,
 * sends no transaction, creates no wallet, derives no deposit
 * address and submits no payout. It is a frozen description that
 * a human reads before doing any of those things by hand.
 *
 * The two directions are evaluated independently and reported
 * separately, so a future deployment can be deposit-eligible
 * while payouts stay manual - PHASE 14.
 */
export function buildActivationHandoff(input = {}) {

    const deposit = evaluateApproval({
        ...input, direction: APPROVAL_DIRECTION.DEPOSIT
    });

    const payout = evaluateApproval({
        ...input, direction: APPROVAL_DIRECTION.PAYOUT
    });

    return Object.freeze({
        asset: APPROVAL_ASSET,
        selectedNetwork: deposit.network,
        selectedProvider: deposit.provider,

        depositState: deposit.state,
        depositEligible: deposit.eligible,
        depositBlockers: deposit.blockers,
        depositEvidenceIdentities: deposit.evidenceIdentities,

        payoutState: payout.state,
        payoutEligible: payout.eligible,
        payoutBlockers: payout.blockers,
        payoutEvidenceIdentities: payout.evidenceIdentities,

        // PHASE 14, stated rather than implied.
        directionsIndependent: true,

        // CP179: reservation never depended on the payout rail
        // and does not start now.
        withdrawalReservationIndependent: true,

        // What this artifact is not.
        activated: false,
        allowlistsMutated: false,
        railEnabled: false,
        providerStarted: false,
        transactionSent: false,
        walletCreated: false,
        depositAddressCreated: false,
        payoutSubmitted: false
    });

}


/**
 * The production posture, with nothing supplied.
 *
 * Exists so a status surface can ask "where are we" without
 * constructing a hypothetical, and so the answer is computed by
 * the same code path a real evaluation would take.
 */
export function describeApprovalPosture(input = {}) {

    const handoff = buildActivationHandoff(input);

    return Object.freeze({
        asset: APPROVAL_ASSET,
        networkSelected: handoff.selectedNetwork !== null,
        providerSelected: handoff.selectedProvider !== null,
        depositState: handoff.depositState,
        payoutState: handoff.payoutState,
        anyEligible: handoff.depositEligible ||
            handoff.payoutEligible,
        requiredApprovalAuthority: REQUIRED_APPROVAL_AUTHORITY,
        commercialLegalRequirements:
            COMMERCIAL_LEGAL_EVIDENCE.length,
        operationalRequirements: OPERATIONAL_EVIDENCE.length,

        // Restated here because a posture object is the thing
        // that ends up on a dashboard, and a dashboard is where
        // a caveat is most likely to be needed and least likely
        // to be read elsewhere.
        legalApprovalEstablishedHere: false,
        complianceEvaluatedHere: false,
        activated: false
    });

}


export default evaluateApproval;
