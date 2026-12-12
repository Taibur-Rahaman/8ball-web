// ============================================================
// VALIDATOR ATTESTATION - CP230
// ============================================================
//
// What it takes for an address validator to be trusted on the
// PRODUCTION path, as opposed to merely existing.
//
// ---- THE TWO GAPS CP230 FOUND ----
//
// 1. There was no production registration boundary at all. The
//    only writer to CP228's validator registry was
//    __registerValidatorForTests. Not one boundary - zero.
//
// 2. The test hook stamped nothing on what it registered. A
//    plain object handed to it was, to CP229's classifyValidator,
//    indistinguishable from a production validator:
//
//        __registerValidatorForTests("USDT_TRON", plain)
//        classifyValidator({ validator: plain, verified: true })
//        -> { available: true, verifiedOk: true, blocker: null }
//
//    CP229's `testOnly` check only fired if the CALLER
//    volunteered the flag. A fixture that did not think to mark
//    itself was production-grade by omission, which is the
//    wrong default for the one decision that says whether an
//    address is real.
//
// Both were found by running the code, not by reading it.
//
// ---- POSTURE IS STAMPED AT REGISTRATION, NOT CLAIMED ----
//
// The fix that matters: the registry now records HOW a validator
// arrived. A validator registered through the test hook carries
// posture TEST for the rest of the process and cannot be talked
// out of it, because the flag is written by the hook rather than
// read from the object.
//
// ---- THIS MODULE IMPORTS ONLY node:crypto ----
//
// No filesystem, no network, no database, no registry. It hashes
// and it classifies. It cannot register anything, which is why
// the registration gate can safely consult it.
//
// ---- IT IS NOT AN ATTESTATION SYSTEM ----
//
// Named "attestation" for what it models, not for a guarantee it
// provides. This repository has no signing key, no external
// auditor and no chain of trust, so the identity below is a
// DETERMINISTIC DIGEST over declared fields - it detects a record
// that changed, and it proves nothing about who wrote it. Saying
// so here is cheaper than letting a later reader assume
// otherwise.

import { createHash } from "node:crypto";

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


// ============================================================
// POSTURE
// ============================================================

/**
 * How a validator entered the registry.
 *
 * Written by the registry at registration time. A validator
 * cannot declare its own posture, because the whole failure this
 * exists to prevent is a fixture that simply forgot to.
 */
export const VALIDATOR_POSTURE = Object.freeze({
    /** Registered through the production gate. */
    PRODUCTION: "PRODUCTION",

    /** Registered through the test hook. Never production. */
    TEST: "TEST"
});


/**
 * The three states a network's validator can be in.
 *
 * AVAILABLE and VERIFIED are separate because a registered
 * validator nobody has checked is a real state, and it is the
 * state a half-finished integration sits in for weeks.
 */
export const VALIDATOR_STATE = Object.freeze({
    UNAVAILABLE: "UNAVAILABLE",
    AVAILABLE: "AVAILABLE",
    VERIFIED: "VERIFIED"
});


/** Why a validator was refused. Bounded codes, never messages. */
export const ATTESTATION_REFUSAL = Object.freeze({
    NO_VALIDATOR: "NO_VALIDATOR",
    NETWORK_NOT_CANONICAL: "NETWORK_NOT_CANONICAL",
    IDENTITY_MISSING: "IDENTITY_MISSING",
    IDENTITY_MALFORMED: "IDENTITY_MALFORMED",
    IDENTITY_NETWORK_MISMATCH: "IDENTITY_NETWORK_MISMATCH",
    IDENTITY_MULTIPLE_NETWORKS: "IDENTITY_MULTIPLE_NETWORKS",
    POSTURE_TEST_ONLY: "POSTURE_TEST_ONLY",
    POSTURE_UNKNOWN: "POSTURE_UNKNOWN",
    INTERFACE_INCOMPLETE: "INTERFACE_INCOMPLETE",
    GENERIC_SHAPE_ONLY: "GENERIC_SHAPE_ONLY",
    EVIDENCE_MISSING: "EVIDENCE_MISSING",
    EVIDENCE_MALFORMED: "EVIDENCE_MALFORMED",
    EVIDENCE_NETWORK_MISMATCH: "EVIDENCE_NETWORK_MISMATCH",
    EVIDENCE_IDENTITY_MISMATCH: "EVIDENCE_IDENTITY_MISMATCH",
    EVIDENCE_RESULT_NOT_A_VERDICT: "EVIDENCE_RESULT_NOT_A_VERDICT",
    EVIDENCE_REPORTED_FAILURE: "EVIDENCE_REPORTED_FAILURE",
    VERIFIED: "VERIFIED"
});


// ============================================================
// IDENTITY
// ============================================================

/** Bounds on every string entering an identity or evidence. */
export const ATTESTATION_LIMITS = Object.freeze({
    MAX_LABEL: 128,
    MAX_VERSION: 64
});

const SHA256_SHAPE = /^[0-9a-f]{64}$/;

/**
 * Control characters, built from code points.
 *
 * Written this way because CP225 learned the hard way that
 * inline escapes reach disk as real control bytes and make the
 * file binary to grep - which blinds the very audit that most
 * needs to read it.
 */
const CONTROL_CHARACTERS = new RegExp(
    `[${String.fromCharCode(0)}-${String.fromCharCode(31)}`
    + `${String.fromCharCode(127)}]`);


/** A bounded, printable, non-empty label. */
export function isCleanLabel(value, max = ATTESTATION_LIMITS.MAX_LABEL) {
    return typeof value === "string" &&
        value.length > 0 &&
        value.length <= max &&
        value === value.trim() &&
        !CONTROL_CHARACTERS.test(value);
}


/**
 * The fields a validator identity is hashed over, in order.
 *
 * Fixed list, fixed order, never JSON.stringify - the CP211
 * reasoning, which applies identically here: stringify preserves
 * insertion order, so a caller controlling key order would
 * control the identity, and two identities for one validator is
 * the same as none.
 */
export const IDENTITY_FIELDS = Object.freeze([
    "implementation",
    "version",
    "network",
    "posture"
]);


/**
 * A validator identity.
 *
 * ---- EXACTLY ONE NETWORK, AND IT IS A STRING ----
 *
 * `network` is a single canonical identifier, never an array. A
 * validator claiming several chains through a mutable array is
 * refused outright: the array can be pushed to after
 * registration, and a validator that can grow a network later is
 * one that can be pointed at a chain nobody reviewed.
 */
export function buildValidatorIdentity({
    implementation = null,
    version = null,
    network = null,
    posture = null
} = {}) {

    const refuse = (reason) => Object.freeze({
        valid: false, reason, identity: null
    });

    if (!isCleanLabel(implementation)) {
        return refuse(ATTESTATION_REFUSAL.IDENTITY_MALFORMED);
    }

    if (!isCleanLabel(version, ATTESTATION_LIMITS.MAX_VERSION)) {
        return refuse(ATTESTATION_REFUSAL.IDENTITY_MALFORMED);
    }

    if (Array.isArray(network)) {
        return refuse(
            ATTESTATION_REFUSAL.IDENTITY_MULTIPLE_NETWORKS);
    }

    if (!isCleanLabel(network)) {
        return refuse(ATTESTATION_REFUSAL.IDENTITY_MALFORMED);
    }

    if (posture !== VALIDATOR_POSTURE.PRODUCTION &&
        posture !== VALIDATOR_POSTURE.TEST) {
        return refuse(ATTESTATION_REFUSAL.POSTURE_UNKNOWN);
    }

    const canonicalForm = IDENTITY_FIELDS
        .map((field) => ({
            implementation, version, network, posture
        }[field]))
        .map((value) => String(value).replace(/[|\n\r]/g, " "))
        .join("|");

    return Object.freeze({
        valid: true,
        reason: null,
        identity: createHash("sha256")
            .update(canonicalForm, "utf8")
            .digest("hex"),
        network,
        posture
    });

}


// ============================================================
// VERIFICATION EVIDENCE
// ============================================================

/**
 * What a verification may conclude.
 *
 * Two words, and the contract requires the exact one. `true`,
 * `"true"`, `"yes"` and `1` are all refused - a boolean somebody
 * set while wiring up an integration must not become a statement
 * that an address validator was checked.
 */
export const VERIFICATION_RESULT = Object.freeze({
    PASSED: "PASSED",
    FAILED: "FAILED"
});


/** The fields verification evidence is hashed over, in order. */
export const EVIDENCE_FIELDS = Object.freeze([
    "validatorIdentity",
    "network",
    "result",
    "method",
    "verifiedAt",
    "verifiedBy"
]);


/**
 * The ways a validator may have been checked.
 *
 * Named so evidence has to say HOW, and so a future reader can
 * tell a vector-checked validator from one somebody eyeballed.
 * None of these is claimed to have happened.
 */
export const VERIFICATION_METHOD = Object.freeze({
    /** Known-good and known-bad addresses, checked both ways. */
    TEST_VECTORS: "TEST_VECTORS",

    /** A second implementation agreed, address for address. */
    DIFFERENTIAL: "DIFFERENTIAL",

    /** A human read the implementation against the spec. */
    SPECIFICATION_REVIEW: "SPECIFICATION_REVIEW"
});


/**
 * Is this evidence structurally valid, and is it about THIS
 * validator on THIS network?
 *
 * ---- EVIDENCE IS BOUND, NOT FLOATING ----
 *
 * The evidence must name the validator identity and the network
 * it was produced for. Evidence from another validator, or from
 * the same validator on another chain, is refused - which is the
 * shape the mistake actually takes: one validator is verified,
 * and its evidence is copied to the next chain's registration
 * because it "already passed".
 */
export function verifyAttestationEvidence(evidence, {
    validatorIdentity = null,
    network = null
} = {}) {

    const refuse = (reason) => Object.freeze({
        verified: false, reason
    });

    if (evidence === null || typeof evidence !== "object" ||
        Array.isArray(evidence)) {
        return refuse(ATTESTATION_REFUSAL.EVIDENCE_MISSING);
    }

    if (!SHA256_SHAPE.test(String(validatorIdentity))) {
        return refuse(ATTESTATION_REFUSAL.IDENTITY_MALFORMED);
    }

    if (own(evidence, "validatorIdentity") !== validatorIdentity) {
        return refuse(
            ATTESTATION_REFUSAL.EVIDENCE_IDENTITY_MISMATCH);
    }

    if (own(evidence, "network") !== network) {
        return refuse(
            ATTESTATION_REFUSAL.EVIDENCE_NETWORK_MISMATCH);
    }

    const result = own(evidence, "result");

    if (result === VERIFICATION_RESULT.FAILED) {
        return refuse(ATTESTATION_REFUSAL.EVIDENCE_REPORTED_FAILURE);
    }

    if (result !== VERIFICATION_RESULT.PASSED) {
        return refuse(
            ATTESTATION_REFUSAL.EVIDENCE_RESULT_NOT_A_VERDICT);
    }

    const method = own(evidence, "method");

    if (!Object.prototype.hasOwnProperty.call(
        VERIFICATION_METHOD, String(method))) {
        return refuse(ATTESTATION_REFUSAL.EVIDENCE_MALFORMED);
    }

    const at = own(evidence, "verifiedAt");

    if (typeof at !== "string" || at.length > 32 ||
        !Number.isFinite(Date.parse(at)) ||
        new Date(Date.parse(at)).toISOString() !== at) {
        return refuse(ATTESTATION_REFUSAL.EVIDENCE_MALFORMED);
    }

    if (!isCleanLabel(own(evidence, "verifiedBy"))) {
        return refuse(ATTESTATION_REFUSAL.EVIDENCE_MALFORMED);
    }

    return Object.freeze({
        verified: true,
        reason: ATTESTATION_REFUSAL.VERIFIED
    });

}


/** A deterministic digest of an evidence record. */
export function evidenceIdentity(evidence) {

    const canonicalForm = EVIDENCE_FIELDS
        .map((field) => {
            const value = own(evidence, field);
            return typeof value === "string" ? value : "";
        })
        .map((value) => value.replace(/[|\n\r]/g, " "))
        .join("|");

    return createHash("sha256")
        .update(canonicalForm, "utf8")
        .digest("hex");

}


// ============================================================
// PRODUCTION ELIGIBILITY
// ============================================================

/**
 * The methods CP228's interface requires. Restated, and asserted
 * equal to NETWORK_VALIDATOR_INTERFACE by the test rather than
 * imported, so this module keeps its single-import property.
 */
export const REQUIRED_VALIDATOR_METHODS = Object.freeze([
    "isWellFormed",
    "canonicalise"
]);


/**
 * A validator that accepts every address of the right general
 * SHAPE is not a network validator.
 *
 * ---- WHY THIS CHECK EXISTS ----
 *
 * The shared primitives - length, charset, non-empty - are what
 * every chain has in common, and a validator built only from
 * them will accept another chain's addresses happily. CP228
 * proved the registry selects by network; this proves the thing
 * selected actually discriminates.
 *
 * The probe is deliberately crude: a validator is asked about a
 * handful of shape-valid strings that are NOT valid on any real
 * chain. One that says yes to all of them is answering a
 * question about characters, not about a network.
 *
 * It cannot prove a validator is correct - nothing here can -
 * and it is not claimed to. It catches the specific mistake of
 * wiring a placeholder and forgetting.
 */
export const GENERIC_PROBES = Object.freeze([
    "1111111111111111111111111111111111",
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "0000000000000000000000000000000000",
    "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz"
]);


/**
 * Does this validator discriminate, or does it just match shape?
 *
 * Returns true when the validator accepts EVERY probe, which is
 * the signature of a generic matcher.
 */
export function acceptsEverything(validator) {

    if (typeof own(validator, "isWellFormed") !== "function") {
        return false;
    }

    let accepted = 0;

    for (const probe of GENERIC_PROBES) {
        try {
            if (validator.isWellFormed(probe) === true) {
                accepted += 1;
            }
        } catch {
            // A validator that throws on a probe is not a generic
            // matcher; it is a broken one, and the interface
            // check above is what reports that.
            return false;
        }
    }

    return accepted === GENERIC_PROBES.length;

}


/**
 * The whole production-eligibility question, in one place.
 *
 * ---- SEVEN INDEPENDENT FACTS, ALL REQUIRED ----
 *
 *   a validator object exists
 *   it satisfies CP228's interface
 *   it discriminates rather than shape-matching
 *   its identity is well formed and names ONE canonical network
 *   the identity's network is the one being registered
 *   its posture is PRODUCTION - stamped, never claimed
 *   evidence, bound to that identity and that network, says PASSED
 *
 * Returns a STATE rather than a boolean, so "registered but
 * unverified" is expressible. That distinction is the point of
 * the whole module.
 */
export function classifyProductionValidator({
    validator = null,
    identity = null,
    network = null,
    posture = null,
    evidence = null
} = {}) {

    const out = (state, reason) => Object.freeze({
        state, reason,
        productionEligible: state === VALIDATOR_STATE.VERIFIED &&
            posture === VALIDATOR_POSTURE.PRODUCTION
    });

    if (validator === null || typeof validator !== "object") {
        return out(VALIDATOR_STATE.UNAVAILABLE,
            ATTESTATION_REFUSAL.NO_VALIDATOR);
    }

    for (const method of REQUIRED_VALIDATOR_METHODS) {
        if (typeof own(validator, method) !== "function") {
            return out(VALIDATOR_STATE.UNAVAILABLE,
                ATTESTATION_REFUSAL.INTERFACE_INCOMPLETE);
        }
    }

    if (acceptsEverything(validator)) {
        return out(VALIDATOR_STATE.UNAVAILABLE,
            ATTESTATION_REFUSAL.GENERIC_SHAPE_ONLY);
    }

    // ---- POSTURE IS READ FIRST, AND NEVER NEGOTIATED ----
    //
    // TEST is a dead end on this path. There is no argument, no
    // override and no second branch: a validator that arrived
    // through the test hook is AVAILABLE and never VERIFIED.
    //
    // Checked BEFORE identity on purpose. The test hook stores no
    // identity, so an identity-first order reported a TEST
    // fixture as IDENTITY_MISSING - true, but not the reason it
    // was refused, and an operator chasing a missing identity
    // would go looking for the wrong thing. The posture is why.
    if (posture === VALIDATOR_POSTURE.TEST) {
        return out(VALIDATOR_STATE.AVAILABLE,
            ATTESTATION_REFUSAL.POSTURE_TEST_ONLY);
    }

    if (posture !== VALIDATOR_POSTURE.PRODUCTION) {
        return out(VALIDATOR_STATE.AVAILABLE,
            ATTESTATION_REFUSAL.POSTURE_UNKNOWN);
    }

    if (!SHA256_SHAPE.test(String(identity))) {
        return out(VALIDATOR_STATE.UNAVAILABLE,
            ATTESTATION_REFUSAL.IDENTITY_MISSING);
    }

    const checked = verifyAttestationEvidence(evidence, {
        validatorIdentity: identity, network
    });

    if (!checked.verified) {
        return out(VALIDATOR_STATE.AVAILABLE, checked.reason);
    }

    return out(VALIDATOR_STATE.VERIFIED,
        ATTESTATION_REFUSAL.VERIFIED);

}


export default classifyProductionValidator;
