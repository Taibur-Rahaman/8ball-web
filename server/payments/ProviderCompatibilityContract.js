// ============================================================
// PROVIDER / NETWORK COMPATIBILITY - CP231
// ============================================================
//
// What a payment provider must prove before it may carry USDT on
// one specific chain, in one specific direction.
//
// ---- THE FOUR GAPS CP231 FOUND, BY RUNNING THE CODE ----
//
// 1. DECLARED WAS VERIFIED. A provider that merely listed
//    `supportedRails: [{ asset: "USDT", network: "USDT_TRON" }]`
//    and carried `credentialVerified: true` came back from
//    CP229's classifyProviderForNetwork as
//    `{ supported: true, configured: true, verifiedOk: true }`.
//    The provider's own claim about itself was the whole proof -
//    the same self-certification CP225 found in the backup
//    destination evidence, one layer up.
//
// 2. DEPOSIT RECOVERY WAS NOT REQUIRED. `recoveryAvailable:
//    false` still produced a fully verified DEPOSIT provider.
//    An observed event that cannot be recovered is an event that
//    can strand a credit.
//
// 3. IDEMPOTENCY WAS A BARE BOOLEAN. `supportsIdempotency: true`
//    with nothing said about WHAT the operation is keyed on. A
//    provider keyed on a timestamp or a random id is not
//    idempotent in the way CP219 needs.
//
// 4. THE CAPABILITY ARRAY WAS MUTABLE. Pushing a second entry
//    onto a provider's `supportedRails` after it had been
//    refused for that chain turned the refusal into an
//    acceptance. A provider object held anywhere could grow a
//    network later.
//
// ---- IT SELECTS NOTHING ----
//
// No provider is named, ranked or recommended anywhere in this
// file. It states requirements a future provider must satisfy.
// Both allowlists are still empty, no credential exists, and
// nothing here can enable a rail.
//
// ---- IT NEVER RECEIVES A SECRET ----
//
// Credential posture is computed from METADATA - which provider,
// which network, which direction, present, verified - and never
// from a key. A contract that accepts a credential is one that
// can put a credential in a stack trace.
//
// ---- THIS MODULE IMPORTS ONLY node:crypto ----
//
// It hashes and it classifies. It reads no configuration, writes
// none, opens no connection and registers nothing, which is what
// lets every other layer consult it safely.

import { createHash } from "node:crypto";

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


// ============================================================
// VOCABULARY
// ============================================================

/** The only asset this platform carries. Restated, not inferred. */
export const COMPATIBILITY_ASSET = "USDT";


/**
 * The two directions, kept apart on purpose.
 *
 * A provider can support deposits and not payouts, payouts and
 * not deposits, both, or neither. All four are real operating
 * postures - taking deposits while payouts are manual is a
 * normal way to start, and the reverse is a normal way to wind
 * down - so neither direction may imply the other.
 */
export const DIRECTION = Object.freeze({
    DEPOSIT: "DEPOSIT",
    PAYOUT: "PAYOUT"
});


/**
 * How far a capability has got.
 *
 * ---- DECLARED IS NOT CONFIGURED IS NOT VERIFIED ----
 *
 * The distinction CP231 exists for. An integration claiming a
 * capability, an integration holding the credential that
 * capability needs, and a capability somebody has actually
 * exercised are three different facts, and the gap between the
 * first and the third is where a half-finished integration
 * lives.
 */
export const CAPABILITY_STATE = Object.freeze({
    /** Nothing claims this capability. */
    ABSENT: "ABSENT",

    /** The integration claims it. Nothing has been checked. */
    DECLARED: "DECLARED",

    /** Its credential and configuration are present. */
    CONFIGURED: "CONFIGURED",

    /** Evidence says it was exercised and worked. */
    VERIFIED: "VERIFIED"
});


/** Where a provider declaration came from. Stamped, not claimed. */
export const PROVIDER_POSTURE = Object.freeze({
    PRODUCTION: "PRODUCTION",
    TEST: "TEST"
});


/** Why a capability is not production-ready. Bounded codes. */
export const COMPATIBILITY_REFUSAL = Object.freeze({
    NO_DECLARATION: "NO_DECLARATION",
    DECLARATION_MALFORMED: "DECLARATION_MALFORMED",
    DECLARATION_MUTABLE: "DECLARATION_MUTABLE",
    DECLARATION_DUPLICATED: "DECLARATION_DUPLICATED",

    POSTURE_TEST_ONLY: "POSTURE_TEST_ONLY",
    POSTURE_UNKNOWN: "POSTURE_UNKNOWN",

    ASSET_NOT_USDT: "ASSET_NOT_USDT",
    NETWORK_NOT_CANONICAL: "NETWORK_NOT_CANONICAL",
    NETWORK_NOT_DECLARED: "NETWORK_NOT_DECLARED",
    NETWORK_MULTIPLE: "NETWORK_MULTIPLE",

    DIRECTION_NOT_DECLARED: "DIRECTION_NOT_DECLARED",
    CAPABILITY_NOT_DECLARED: "CAPABILITY_NOT_DECLARED",

    IDENTITY_MALFORMED: "IDENTITY_MALFORMED",
    IDENTITY_MISMATCH: "IDENTITY_MISMATCH",

    CREDENTIAL_NOT_CONFIGURED: "CREDENTIAL_NOT_CONFIGURED",
    CREDENTIAL_NOT_VERIFIED: "CREDENTIAL_NOT_VERIFIED",
    CREDENTIAL_WRONG_PROVIDER: "CREDENTIAL_WRONG_PROVIDER",
    CREDENTIAL_WRONG_NETWORK: "CREDENTIAL_WRONG_NETWORK",
    CREDENTIAL_WRONG_DIRECTION: "CREDENTIAL_WRONG_DIRECTION",
    CREDENTIAL_IS_TEST: "CREDENTIAL_IS_TEST",
    CREDENTIAL_CARRIES_SECRET: "CREDENTIAL_CARRIES_SECRET",

    IDEMPOTENCY_NOT_DECLARED: "IDEMPOTENCY_NOT_DECLARED",
    IDEMPOTENCY_KEY_UNACCEPTABLE: "IDEMPOTENCY_KEY_UNACCEPTABLE",

    VALIDATOR_NOT_VERIFIED: "VALIDATOR_NOT_VERIFIED",

    RECOVERY_NOT_DECLARED: "RECOVERY_NOT_DECLARED",
    RECOVERY_NOT_WIRED: "RECOVERY_NOT_WIRED",
    RECOVERY_KEY_MISMATCH: "RECOVERY_KEY_MISMATCH",

    EVIDENCE_MISSING: "EVIDENCE_MISSING",
    EVIDENCE_MALFORMED: "EVIDENCE_MALFORMED",
    EVIDENCE_IDENTITY_MISMATCH: "EVIDENCE_IDENTITY_MISMATCH",
    EVIDENCE_DIRECTION_MISMATCH: "EVIDENCE_DIRECTION_MISMATCH",
    EVIDENCE_INCOMPLETE: "EVIDENCE_INCOMPLETE",
    EVIDENCE_REPORTED_FAILURE: "EVIDENCE_REPORTED_FAILURE",

    VERIFIED: "VERIFIED"
});


// ============================================================
// CAPABILITIES, BY DIRECTION
// ============================================================

/**
 * What a DEPOSIT provider must declare.
 *
 * `recovery` is here because CP231 found it was not required at
 * all: a deposit provider with no recovery came back fully
 * verified. CP217/218 make an observation durable before it is
 * credited precisely so a crash between the two can be resumed -
 * and a provider that cannot be re-asked what happened turns
 * that durable row into a permanent orphan.
 */
export const DEPOSIT_CAPABILITY = Object.freeze([
    "observation",
    "webhookAuthenticity",
    "eventIdempotency",
    "recovery"
]);


/**
 * What a PAYOUT provider must declare.
 *
 * `lookup` and `recovery` are separate entries because they are
 * separate facts: a provider may expose a query endpoint (lookup)
 * without that endpoint being usable for CP221's sweep, which
 * needs a deterministic answer keyed on OUR operation id.
 */
export const PAYOUT_CAPABILITY = Object.freeze([
    "destinationCompatibility",
    "submission",
    "lookup",
    "idempotency",
    "recovery"
]);


/** The capability list for a direction. */
export function capabilitiesFor(direction) {
    return direction === DIRECTION.DEPOSIT
        ? DEPOSIT_CAPABILITY
        : PAYOUT_CAPABILITY;
}


// ============================================================
// IDEMPOTENCY KEYS
// ============================================================

/**
 * What an operation may be keyed on, per direction.
 *
 * ---- A BOOLEAN IS NOT AN IDEMPOTENCY CONTRACT ----
 *
 * `supportsIdempotency: true` says a provider has *some* notion
 * of not doing a thing twice. It does not say what the thing is
 * keyed on, and the key is the entire question. CP219 fixed
 * `operationId = withdrawals.id` so a retry of one withdrawal is
 * recognisably the same withdrawal; CP218 fixed the deposit
 * identity as the provider/external pair.
 *
 * A key the CLIENT chooses, a timestamp, or a fresh random value
 * is not idempotency: it is a new operation every time, which is
 * how a retry becomes a second payment.
 */
export const ACCEPTABLE_IDEMPOTENCY_KEY = Object.freeze({
    DEPOSIT: Object.freeze([
        // CP218: the provider's own event identity, scoped to the
        // provider. The pair, never external_id alone - providers
        // mint ids in their own namespaces.
        "PROVIDER_EVENT_IDENTITY"
    ]),
    PAYOUT: Object.freeze([
        // CP219: our row id, which exists from the moment the
        // withdrawal does and never changes.
        "WITHDRAWAL_OPERATION_ID"
    ])
});


/**
 * Keys a provider will offer that are never acceptable.
 *
 * ---- THIS LIST IS DOCUMENTATION, NOT A SECOND GATE ----
 *
 * The allowlist above is exhaustive and closed, so every one of
 * these is already refused by not being on it. An `if
 * (REJECTED.includes(key)) return false` guard beneath it would
 * be unreachable: no string can be on both lists, so no fixture
 * could ever enter the guard, and no mutation of it could ever
 * be caught.
 *
 * CP230 removed two branches in that exact position rather than
 * leave code that reads as protection and provides none. The
 * protection this list actually offers is C15c, which asserts the
 * two sets never intersect - so if somebody later adds
 * `"TIMESTAMP"` to an allowlist, a test fails rather than a dead
 * guard silently not firing.
 */
export const REJECTED_IDEMPOTENCY_KEY = Object.freeze([
    "TIMESTAMP",
    "RANDOM",
    "CLIENT_SUPPLIED",
    "DESTINATION_ADDRESS",
    "MUTABLE_DESTINATION",
    "NONE"
]);


/** Is this key acceptable for this direction? */
export function isAcceptableIdempotencyKey(direction, key) {

    if (typeof key !== "string" || key === "") {
        return false;
    }

    const allowed = direction === DIRECTION.DEPOSIT
        ? ACCEPTABLE_IDEMPOTENCY_KEY.DEPOSIT
        : ACCEPTABLE_IDEMPOTENCY_KEY.PAYOUT;

    return allowed.includes(key);

}


// ============================================================
// PROVIDER IDENTITY
// ============================================================

export const COMPATIBILITY_LIMITS = Object.freeze({
    MAX_LABEL: 128,
    MAX_VERSION: 64
});

const SHA256_SHAPE = /^[0-9a-f]{64}$/;

const CONTROL_CHARACTERS = new RegExp(
    `[${String.fromCharCode(0)}-${String.fromCharCode(31)}`
    + `${String.fromCharCode(127)}]`);


/** A bounded, printable, trimmed, non-empty label. */
export function isCleanLabel(value, max = COMPATIBILITY_LIMITS.MAX_LABEL) {
    return typeof value === "string" &&
        value.length > 0 &&
        value.length <= max &&
        value === value.trim() &&
        !CONTROL_CHARACTERS.test(value);
}


/**
 * Field names that must NEVER appear in a declaration, evidence
 * record or credential descriptor.
 *
 * A compatibility record travels: it is logged, compared,
 * hashed and put in a status surface. A secret in one is a
 * secret in all four.
 */
export const FORBIDDEN_PROVIDER_FIELDS = Object.freeze([
    "apiKey", "api_key", "apiSecret", "secret", "secretKey",
    "privateKey", "private_key", "webhookSecret", "signingKey",
    "accessToken", "access_token", "refreshToken", "bearer",
    "password", "passphrase", "mnemonic", "seed", "seedPhrase",
    "credential", "credentials", "authorization", "custodyKey"
]);


/** Does this record carry a field it must never carry? */
export function carriesForbiddenField(record) {

    if (record === null || typeof record !== "object") {
        return null;
    }

    const lowered = new Set(
        FORBIDDEN_PROVIDER_FIELDS.map((f) => f.toLowerCase()));

    for (const key of Object.keys(record)) {
        if (lowered.has(key.toLowerCase())) {
            return key;
        }
    }

    return null;

}


/** The fields a provider identity is hashed over, in order. */
export const PROVIDER_IDENTITY_FIELDS = Object.freeze([
    "provider",
    "integrationVersion",
    "asset",
    "network",
    "direction",
    "posture"
]);


/**
 * A provider identity - non-secret, deterministic, bound to ONE
 * asset/network/direction triple.
 *
 * Bound to the direction as well as the network, so a deposit
 * integration's identity is not a payout integration's. That is
 * what stops evidence for one direction being presented for the
 * other.
 */
export function buildProviderIdentity({
    provider = null,
    integrationVersion = null,
    asset = null,
    network = null,
    direction = null,
    posture = null
} = {}) {

    const refuse = (reason) => Object.freeze({
        valid: false, reason, identity: null
    });

    if (!isCleanLabel(provider)) {
        return refuse(COMPATIBILITY_REFUSAL.IDENTITY_MALFORMED);
    }

    if (!isCleanLabel(integrationVersion,
        COMPATIBILITY_LIMITS.MAX_VERSION)) {
        return refuse(COMPATIBILITY_REFUSAL.IDENTITY_MALFORMED);
    }

    if (asset !== COMPATIBILITY_ASSET) {
        return refuse(COMPATIBILITY_REFUSAL.ASSET_NOT_USDT);
    }

    // One network, as a string. An array here would be a
    // declaration that can grow after the fact - gap 4.
    if (Array.isArray(network)) {
        return refuse(COMPATIBILITY_REFUSAL.NETWORK_MULTIPLE);
    }

    if (!isCleanLabel(network)) {
        return refuse(COMPATIBILITY_REFUSAL.IDENTITY_MALFORMED);
    }

    if (direction !== DIRECTION.DEPOSIT &&
        direction !== DIRECTION.PAYOUT) {
        return refuse(
            COMPATIBILITY_REFUSAL.DIRECTION_NOT_DECLARED);
    }

    if (posture !== PROVIDER_POSTURE.PRODUCTION &&
        posture !== PROVIDER_POSTURE.TEST) {
        return refuse(COMPATIBILITY_REFUSAL.POSTURE_UNKNOWN);
    }

    const values = {
        provider, integrationVersion, asset, network,
        direction, posture
    };

    const canonicalForm = PROVIDER_IDENTITY_FIELDS
        .map((field) => String(values[field]))
        .map((value) => value.replace(/[|\n\r]/g, " "))
        .join("|");

    return Object.freeze({
        valid: true,
        reason: null,
        identity: createHash("sha256")
            .update(canonicalForm, "utf8")
            .digest("hex"),
        provider,
        asset,
        network,
        direction,
        posture
    });

}


// ============================================================
// THE CAPABILITY DECLARATION
// ============================================================

/**
 * Validates what an integration CLAIMS, before anything is
 * checked against it.
 *
 * ---- THE DECLARATION MUST BE FROZEN ----
 *
 * Gap 4, and the reason it is worth its own rule. A provider was
 * refused for USDT_BSC, a second entry was pushed onto its
 * `supportedRails`, and the same provider was then accepted for
 * USDT_BSC. A capability list that can grow after it is read is
 * not a declaration; it is a variable.
 *
 * So the declaration and its rails must both be frozen, and a
 * duplicate entry is refused rather than deduplicated - a list
 * naming one chain twice was edited without being read.
 */
export function validateCapabilityDeclaration(declaration, {
    canonicaliseNetwork = (value) => value
} = {}) {

    const refuse = (reason) => Object.freeze({
        valid: false, reason, rails: Object.freeze([])
    });

    if (declaration === null || typeof declaration !== "object" ||
        Array.isArray(declaration)) {
        return refuse(COMPATIBILITY_REFUSAL.NO_DECLARATION);
    }

    if (carriesForbiddenField(declaration) !== null) {
        return refuse(COMPATIBILITY_REFUSAL.CREDENTIAL_CARRIES_SECRET);
    }

    if (!Object.isFrozen(declaration)) {
        return refuse(COMPATIBILITY_REFUSAL.DECLARATION_MUTABLE);
    }

    const rails = own(declaration, "rails");

    if (!Array.isArray(rails) || rails.length === 0) {
        return refuse(COMPATIBILITY_REFUSAL.DECLARATION_MALFORMED);
    }

    if (!Object.isFrozen(rails)) {
        return refuse(COMPATIBILITY_REFUSAL.DECLARATION_MUTABLE);
    }

    const seen = [];

    for (const rail of rails) {

        if (rail === null || typeof rail !== "object" ||
            !Object.isFrozen(rail)) {
            return refuse(COMPATIBILITY_REFUSAL.DECLARATION_MUTABLE);
        }

        if (own(rail, "asset") !== COMPATIBILITY_ASSET) {
            return refuse(COMPATIBILITY_REFUSAL.ASSET_NOT_USDT);
        }

        const network = own(rail, "network");

        // The canonical form, via CP220's own function - injected
        // so this module keeps its single-import property and
        // cannot become a second network vocabulary.
        const canonical = canonicaliseNetwork(network);

        if (canonical === null || canonical === undefined ||
            canonical !== network) {
            return refuse(
                COMPATIBILITY_REFUSAL.NETWORK_NOT_CANONICAL);
        }

        const direction = own(rail, "direction");

        if (direction !== DIRECTION.DEPOSIT &&
            direction !== DIRECTION.PAYOUT) {
            return refuse(
                COMPATIBILITY_REFUSAL.DIRECTION_NOT_DECLARED);
        }

        const key = `${canonical}|${direction}`;

        if (seen.includes(key)) {
            return refuse(
                COMPATIBILITY_REFUSAL.DECLARATION_DUPLICATED);
        }

        seen.push(key);

    }

    return Object.freeze({
        valid: true,
        reason: null,
        rails: Object.freeze([...seen])
    });

}


/**
 * Does the declaration cover THIS asset, network and direction,
 * with all the capabilities that direction requires?
 */
export function declaredCapability(declaration, {
    network = null,
    direction = null,
    canonicaliseNetwork = (value) => value
} = {}) {

    const refuse = (reason) => Object.freeze({
        declared: false, reason, missing: Object.freeze([])
    });

    const checked = validateCapabilityDeclaration(declaration, {
        canonicaliseNetwork
    });

    if (!checked.valid) {
        return refuse(checked.reason);
    }

    const canonical = canonicaliseNetwork(network);

    if (canonical === null || canonical === undefined) {
        return refuse(COMPATIBILITY_REFUSAL.NETWORK_NOT_CANONICAL);
    }

    const onNetwork = declaration.rails.filter((entry) =>
        own(entry, "network") === canonical);

    if (onNetwork.length === 0) {
        return refuse(COMPATIBILITY_REFUSAL.NETWORK_NOT_DECLARED);
    }

    const rail = onNetwork.find((entry) =>
        own(entry, "direction") === direction);

    // The chain is declared; this direction on it is not. A
    // distinct answer, because it is a distinct situation - a
    // deposit-only integration is a normal thing to be, and
    // telling its operator "network not declared" would send
    // them to look at the wrong half of the config.
    if (rail === undefined) {
        return refuse(
            COMPATIBILITY_REFUSAL.DIRECTION_NOT_DECLARED);
    }

    // ---- EVERY CAPABILITY FOR THE DIRECTION, AS LITERAL true ----
    const required = capabilitiesFor(direction);
    const missing = [];

    for (const capability of required) {
        if (own(rail, capability) !== true) {
            missing.push(capability);
        }
    }

    if (missing.length > 0) {
        return Object.freeze({
            declared: false,
            // Recovery gets its own code in BOTH directions. It is
            // the capability CP231 found was not required at all
            // for deposits, and a generic "something is missing"
            // is exactly how it stayed unnoticed.
            reason: missing.includes("recovery")
                ? COMPATIBILITY_REFUSAL.RECOVERY_NOT_DECLARED
                : COMPATIBILITY_REFUSAL.CAPABILITY_NOT_DECLARED,
            missing: Object.freeze(missing)
        });
    }

    // ---- THE IDEMPOTENCY KEY, NOT JUST A FLAG ----
    const key = own(rail, "idempotencyKey");

    if (typeof key !== "string" || key === "") {
        return refuse(
            COMPATIBILITY_REFUSAL.IDEMPOTENCY_NOT_DECLARED);
    }

    if (!isAcceptableIdempotencyKey(direction, key)) {
        return refuse(
            COMPATIBILITY_REFUSAL.IDEMPOTENCY_KEY_UNACCEPTABLE);
    }

    return Object.freeze({
        declared: true,
        reason: null,
        missing: Object.freeze([]),
        idempotencyKey: key
    });

}


// ============================================================
// CREDENTIAL POSTURE - METADATA ONLY
// ============================================================

/**
 * Classifies a credential WITHOUT receiving one.
 *
 * The descriptor carries which provider, which network, which
 * direction, whether it is present, whether it was verified, and
 * whether it is a test credential. It carries no value, and a
 * descriptor that smuggles one in under a forbidden field name is
 * refused outright.
 *
 * Bound to the provider/network/direction triple, so a credential
 * configured for one integration cannot silently satisfy another.
 */
export function classifyCredentialPosture(descriptor, {
    provider = null,
    network = null,
    direction = null,
    allowTestCredential = false
} = {}) {

    const refuse = (reason) => Object.freeze({
        state: CAPABILITY_STATE.ABSENT, reason
    });

    if (descriptor === null || typeof descriptor !== "object" ||
        Array.isArray(descriptor)) {
        return refuse(
            COMPATIBILITY_REFUSAL.CREDENTIAL_NOT_CONFIGURED);
    }

    const smuggled = carriesForbiddenField(descriptor);

    if (smuggled !== null) {
        return refuse(
            COMPATIBILITY_REFUSAL.CREDENTIAL_CARRIES_SECRET);
    }

    if (own(descriptor, "provider") !== provider) {
        return refuse(
            COMPATIBILITY_REFUSAL.CREDENTIAL_WRONG_PROVIDER);
    }

    if (own(descriptor, "network") !== network) {
        return refuse(
            COMPATIBILITY_REFUSAL.CREDENTIAL_WRONG_NETWORK);
    }

    if (own(descriptor, "direction") !== direction) {
        return refuse(
            COMPATIBILITY_REFUSAL.CREDENTIAL_WRONG_DIRECTION);
    }

    // A test credential is never production, and says so itself.
    if (own(descriptor, "testOnly") === true &&
        allowTestCredential !== true) {
        return refuse(COMPATIBILITY_REFUSAL.CREDENTIAL_IS_TEST);
    }

    if (own(descriptor, "present") !== true) {
        return refuse(
            COMPATIBILITY_REFUSAL.CREDENTIAL_NOT_CONFIGURED);
    }

    if (own(descriptor, "verified") !== true) {
        return Object.freeze({
            state: CAPABILITY_STATE.CONFIGURED,
            reason: COMPATIBILITY_REFUSAL.CREDENTIAL_NOT_VERIFIED
        });
    }

    return Object.freeze({
        state: CAPABILITY_STATE.VERIFIED,
        reason: COMPATIBILITY_REFUSAL.VERIFIED
    });

}


// ============================================================
// PROVIDER VERIFICATION EVIDENCE
// ============================================================

/** What a verification may conclude. The exact string, or not. */
export const PROVIDER_VERIFICATION_RESULT = Object.freeze({
    PASSED: "PASSED",
    FAILED: "FAILED"
});


/**
 * The checks evidence must cover, per direction.
 *
 * Deposit does not require payout submission, and payout does not
 * require webhook authenticity - forcing false symmetry would
 * mean demanding evidence nobody could ever produce.
 */
export const REQUIRED_EVIDENCE_CHECKS = Object.freeze({
    DEPOSIT: Object.freeze([
        "observation",
        "webhookAuthenticity",
        "eventIdempotency",
        "recovery"
    ]),
    PAYOUT: Object.freeze([
        "submission",
        "lookup",
        "idempotency",
        "recovery"
    ])
});


/**
 * Is this evidence structurally valid, complete for its
 * direction, and about THIS integration?
 */
export function verifyProviderEvidence(evidence, {
    providerIdentity = null,
    direction = null
} = {}) {

    const refuse = (reason, missing) => Object.freeze({
        verified: false,
        reason,
        missing: Object.freeze(missing || [])
    });

    if (evidence === null || typeof evidence !== "object" ||
        Array.isArray(evidence)) {
        return refuse(COMPATIBILITY_REFUSAL.EVIDENCE_MISSING);
    }

    if (carriesForbiddenField(evidence) !== null) {
        return refuse(
            COMPATIBILITY_REFUSAL.CREDENTIAL_CARRIES_SECRET);
    }

    if (!SHA256_SHAPE.test(String(providerIdentity))) {
        return refuse(COMPATIBILITY_REFUSAL.IDENTITY_MALFORMED);
    }

    if (own(evidence, "providerIdentity") !== providerIdentity) {
        return refuse(
            COMPATIBILITY_REFUSAL.EVIDENCE_IDENTITY_MISMATCH);
    }

    if (own(evidence, "direction") !== direction) {
        return refuse(
            COMPATIBILITY_REFUSAL.EVIDENCE_DIRECTION_MISMATCH);
    }

    const result = own(evidence, "result");

    if (result === PROVIDER_VERIFICATION_RESULT.FAILED) {
        return refuse(
            COMPATIBILITY_REFUSAL.EVIDENCE_REPORTED_FAILURE);
    }

    if (result !== PROVIDER_VERIFICATION_RESULT.PASSED) {
        return refuse(COMPATIBILITY_REFUSAL.EVIDENCE_MALFORMED);
    }

    const checks = own(evidence, "checks");

    if (checks === null || typeof checks !== "object" ||
        Array.isArray(checks)) {
        return refuse(COMPATIBILITY_REFUSAL.EVIDENCE_MALFORMED);
    }

    const required = direction === DIRECTION.DEPOSIT
        ? REQUIRED_EVIDENCE_CHECKS.DEPOSIT
        : REQUIRED_EVIDENCE_CHECKS.PAYOUT;

    const missing = required.filter(
        (check) => own(checks, check) !== true);

    if (missing.length > 0) {
        return refuse(
            COMPATIBILITY_REFUSAL.EVIDENCE_INCOMPLETE, missing);
    }

    if (!isIsoTimestamp(own(evidence, "verifiedAt"))) {
        return refuse(COMPATIBILITY_REFUSAL.EVIDENCE_MALFORMED);
    }

    if (!isCleanLabel(own(evidence, "verifiedBy"))) {
        return refuse(COMPATIBILITY_REFUSAL.EVIDENCE_MALFORMED);
    }

    return Object.freeze({
        verified: true,
        reason: COMPATIBILITY_REFUSAL.VERIFIED,
        missing: Object.freeze([])
    });

}


/** A strict ISO-8601 instant, round-tripped. */
export function isIsoTimestamp(value) {

    if (typeof value !== "string" || value.length > 32) {
        return false;
    }

    const at = Date.parse(value);

    if (!Number.isFinite(at)) {
        return false;
    }

    return new Date(at).toISOString() === value;

}


// ============================================================
// THE COMPATIBILITY EVALUATION
// ============================================================

/**
 * How compatible is this provider with this chain, in this
 * direction?
 *
 * ---- THE RESULT IS DERIVED, NEVER DECLARED ----
 *
 * A caller passing `verified: true`, `compatible: true` or
 * `state: "VERIFIED"` is ignored: none of those names is read
 * from the input. The state is computed from the declaration,
 * the credential metadata, the evidence and the recovery facts.
 *
 * ---- IT CANNOT ENABLE ANYTHING ----
 *
 * The answer is a description. Nothing here writes an allowlist,
 * flips a rail constant, registers a validator or configures a
 * provider. CP229's ladder consumes this; it does not obey it.
 *
 * @returns {object} frozen compatibility
 */
export function evaluateProviderCompatibility({
    provider = null,
    integrationVersion = null,
    network = null,
    direction = null,
    posture = null,
    declaration = null,
    credential = null,
    evidence = null,
    validatorVerified = false,
    recoveryWired = false,
    recoveryKey = null,
    canonicaliseNetwork = (value) => value,
    allowTestCredential = false
} = {}) {

    const blockers = [];
    let state = CAPABILITY_STATE.ABSENT;

    // Canonicalised once. A function called repeatedly is a
    // function that can answer differently each time, and a
    // network that changes mid-evaluation is gap 4 wearing a
    // different hat.
    const rawCanonical = canonicaliseNetwork(network);

    const canonical = (rawCanonical === null ||
        rawCanonical === undefined) ? null : rawCanonical;

    const stop = () => Object.freeze({
        provider: typeof provider === "string" ? provider : null,
        network: canonical,
        direction,
        posture,
        state,
        compatible: state === CAPABILITY_STATE.VERIFIED,
        blockers: Object.freeze([...new Set(blockers)]),
        // Said out loud so this object cannot be mistaken for
        // more than it is.
        providerSelected: false,
        networkEnabled: false,
        credentialsConfiguredHere: false,
        complianceEvaluatedHere: false
    });

    // ---- THE NETWORK MUST BE CANONICAL, AND SAY SO ----
    //
    // Before identity, so an alias reports NETWORK_NOT_CANONICAL
    // rather than the misleading IDENTITY_MALFORMED it would get
    // from a null network.
    if (canonical === null || canonical !== network) {
        blockers.push(
            COMPATIBILITY_REFUSAL.NETWORK_NOT_CANONICAL);
        return stop();
    }

    // ---- IDENTITY ----
    const identity = buildProviderIdentity({
        provider,
        integrationVersion,
        asset: COMPATIBILITY_ASSET,
        network: canonical,
        direction,
        posture
    });

    if (!identity.valid) {
        blockers.push(identity.reason);
        return stop();
    }

    // ---- POSTURE: TEST IS A DEAD END ----
    //
    // Checked before anything else about capability, because a
    // test integration's declaration being complete is not
    // interesting. CP230 learned this the other way round and
    // reported a test fixture's missing identity instead of its
    // posture; the reason an operator needs is the posture.
    if (posture === PROVIDER_POSTURE.TEST) {
        state = CAPABILITY_STATE.DECLARED;
        blockers.push(COMPATIBILITY_REFUSAL.POSTURE_TEST_ONLY);
        return stop();
    }

    // ---- DECLARATION ----
    const declared = declaredCapability(declaration, {
        network: canonical,
        direction,
        canonicaliseNetwork
    });

    if (!declared.declared) {
        blockers.push(declared.reason);
        return stop();
    }

    state = CAPABILITY_STATE.DECLARED;

    // ---- THE VALIDATOR IS A PREREQUISITE, NOT A CAPABILITY ----
    //
    // CP228/CP230 own address validation. A payout provider that
    // can submit to an address nobody can check is not compatible
    // with this platform, whatever it supports. Required for
    // PAYOUT, where an address is chosen; deposits are credited
    // to an intent, not to an address we validate.
    if (direction === DIRECTION.PAYOUT &&
        validatorVerified !== true) {
        blockers.push(
            COMPATIBILITY_REFUSAL.VALIDATOR_NOT_VERIFIED);
        return stop();
    }

    // ---- CREDENTIAL ----
    const credentialPosture = classifyCredentialPosture(credential, {
        provider: identity.provider,
        network: identity.network,
        direction,
        allowTestCredential
    });

    if (credentialPosture.state === CAPABILITY_STATE.ABSENT) {
        blockers.push(credentialPosture.reason);
        return stop();
    }

    state = CAPABILITY_STATE.CONFIGURED;

    if (credentialPosture.state !== CAPABILITY_STATE.VERIFIED) {
        blockers.push(credentialPosture.reason);
        return stop();
    }

    // ---- RECOVERY: DECLARED IS NOT WIRED ----
    //
    // The provider says it supports recovery; the platform says
    // whether a recovery worker actually exists and is wired to
    // it. Both are required, and they are different facts.
    if (recoveryWired !== true) {
        blockers.push(COMPATIBILITY_REFUSAL.RECOVERY_NOT_WIRED);
        return stop();
    }

    // The recovery path must be keyed on the same identity the
    // provider claims to be idempotent on, or a retry and a
    // lookup are asking about two different things.
    //
    // Direction-scoped, because the two directions key on
    // different things by design: CP218's provider event pair
    // for deposits, CP219's withdrawal id for payouts. A single
    // string would make a both-directions provider impossible to
    // describe, which is a contract failing to model reality
    // rather than reality failing the contract.
    const wiredKey = (recoveryKey !== null &&
        typeof recoveryKey === "object")
        ? own(recoveryKey, direction)
        : recoveryKey;

    if (wiredKey !== declared.idempotencyKey) {
        blockers.push(COMPATIBILITY_REFUSAL.RECOVERY_KEY_MISMATCH);
        return stop();
    }

    // ---- EVIDENCE ----
    const checked = verifyProviderEvidence(evidence, {
        providerIdentity: identity.identity,
        direction
    });

    if (!checked.verified) {
        blockers.push(checked.reason);
        return stop();
    }

    state = CAPABILITY_STATE.VERIFIED;

    return stop();

}


/**
 * Both directions at once, evaluated INDEPENDENTLY.
 *
 * Deposit compatibility says nothing about payout compatibility
 * and vice versa. The evaluator runs twice over the same
 * declaration and reports two answers, because a provider that
 * takes deposits and cannot pay out is a coherent integration
 * and the contract must be able to say so.
 */
export function describeProviderCompatibility(input = {}) {

    const deposit = evaluateProviderCompatibility({
        ...input, direction: DIRECTION.DEPOSIT
    });

    const payout = evaluateProviderCompatibility({
        ...input, direction: DIRECTION.PAYOUT
    });

    return Object.freeze({
        asset: COMPATIBILITY_ASSET,
        network: deposit.network,
        deposit: deposit.state,
        depositCompatible: deposit.compatible,
        depositBlockers: deposit.blockers,
        payout: payout.state,
        payoutCompatible: payout.compatible,
        payoutBlockers: payout.blockers,
        // Neither direction may imply the other, and saying so
        // in the output makes a reader check.
        directionsIndependent: true,
        providerSelected: false,
        networkEnabled: false
    });

}


export default evaluateProviderCompatibility;
