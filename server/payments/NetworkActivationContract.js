// ============================================================
// NETWORK ACTIVATION CONTRACT - CP229
// ============================================================
//
// The single boundary a future approved USDT network must cross
// to become live, and the exact place it stops today.
//
// ---- IT ACTIVATES NOTHING ----
//
// No network is enabled, no provider is selected, no credential
// exists, and nothing here writes to a configuration. It reads
// evidence and derives a state. The day somebody enables a
// chain, this is the contract that says whether they finished -
// and, if not, which of the eight rungs they stopped on.
//
// ---- WHY EIGHT STATES AND NOT A BOOLEAN ----
//
// `networkEnabled = true` is the shape that produces a
// half-enabled rail. A validator without a provider, a provider
// without the selected network, and a provider with the network
// but no credential are three different half-finished
// integrations, and each one looks like progress from the
// inside. Naming the rungs is what makes "we are nearly there"
// a checkable claim rather than a feeling.
//
// ---- THE ORDER IS THE POINT ----
//
//   KNOWN               the registry can name it
//     -> VALIDATOR_AVAILABLE    a validator is registered
//     -> VALIDATOR_VERIFIED     it satisfies the interface
//     -> NETWORK_CONFIGURED     it is on the allowlist
//     -> PROVIDER_SUPPORTED     a provider handles THIS chain
//     -> PROVIDER_CONFIGURED    with a credential present
//     -> PROVIDER_VERIFIED      and the credential checked out
//     -> PRODUCTION_ENABLED     and the rail constant is true
//
// Each rung is reachable only from the one below. A deployment
// cannot arrive at PROVIDER_VERIFIED with no validator, however
// complete its provider is, because the ladder has no such
// shortcut.
//
// ---- THIS MODULE MOVES NO MONEY AND WRITES NO CONFIG ----
//
// No pool, no SQL, no HTTP, no filesystem, no process.env write.
// A readiness calculation that can also change what it measures
// is one that can be wrong in both directions at once.

import {
    ASSET,
    KNOWN_NETWORKS,
    NETWORK_VALIDATOR_INTERFACE,
    canonicalNetwork,
    isKnownNetwork,
    isSupportedNetwork,
    validatorRecordFor
} from "./NetworkRegistry.js";

import {
    classifyProductionValidator
} from "./ValidatorAttestation.js";

import {
    SUPPORTED_DEPOSIT_NETWORKS,
    DEPOSIT_RAIL_IMPLEMENTED,
    SUPPORTED_DEPOSIT_ASSET
} from "../config/deposits.js";

import {
    SUPPORTED_PAYOUT_NETWORKS
} from "./PayoutProviderContract.js";

import {
    WITHDRAWAL_SEND_IMPLEMENTED,
    webhookSecret
} from "../config/payments.js";

import {
    isTestProviderName,
    RAIL_STATE
} from "./MoneyRailReadiness.js";


/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;

/** Strictly true. Not truthy, not inherited, not "true". */
const yes = (source, key) => own(source, key) === true;


// ============================================================
// THE LADDER
// ============================================================

/**
 * The eight rungs, in order.
 *
 * Exported as an ordered array rather than a frozen object so
 * "which rung did we reach" and "what comes next" are both
 * answerable, and so the ordering itself is a testable fact
 * rather than a convention in somebody's head.
 */
export const ACTIVATION_STATE = Object.freeze([
    /** The registry can name this chain. Says nothing else. */
    "KNOWN",

    /** A validator is registered for it. CP228. */
    "VALIDATOR_AVAILABLE",

    /** That validator satisfies the interface and is not a stub. */
    "VALIDATOR_VERIFIED",

    /** The chain is on the allowlist for this rail. */
    "NETWORK_CONFIGURED",

    /** A provider handles USDT on THIS chain specifically. */
    "PROVIDER_SUPPORTED",

    /** That provider has a credential present. */
    "PROVIDER_CONFIGURED",

    /** The credential was checked and works. */
    "PROVIDER_VERIFIED",

    /** The reviewed rail constant is true. Live. */
    "PRODUCTION_ENABLED"
]);


/** Nothing at all is established. Below the first rung. */
export const NOT_KNOWN = "NOT_KNOWN";


/** Why the ladder stopped where it did. Bounded codes. */
export const ACTIVATION_BLOCKER = Object.freeze({
    NETWORK_NOT_A_STRING: "NETWORK_NOT_A_STRING",
    NETWORK_NOT_CANONICAL: "NETWORK_NOT_CANONICAL",
    NETWORK_NOT_KNOWN: "NETWORK_NOT_KNOWN",
    NETWORK_DUPLICATED: "NETWORK_DUPLICATED",
    ASSET_MISMATCH: "ASSET_MISMATCH",
    TOKEN_STANDARD_MISSING: "TOKEN_STANDARD_MISSING",

    VALIDATOR_NOT_REGISTERED: "VALIDATOR_NOT_REGISTERED",
    VALIDATOR_INCOMPLETE: "VALIDATOR_INCOMPLETE",
    VALIDATOR_IS_TEST_ONLY: "VALIDATOR_IS_TEST_ONLY",
    VALIDATOR_NOT_VERIFIED: "VALIDATOR_NOT_VERIFIED",

    NETWORK_NOT_ON_ALLOWLIST: "NETWORK_NOT_ON_ALLOWLIST",

    PROVIDER_ABSENT: "PROVIDER_ABSENT",
    PROVIDER_IS_TEST_DOUBLE: "PROVIDER_IS_TEST_DOUBLE",
    PROVIDER_ASSET_UNSUPPORTED: "PROVIDER_ASSET_UNSUPPORTED",
    PROVIDER_NETWORK_UNSUPPORTED: "PROVIDER_NETWORK_UNSUPPORTED",
    PROVIDER_MISSING_OBSERVATION: "PROVIDER_MISSING_OBSERVATION",
    PROVIDER_MISSING_SUBMISSION: "PROVIDER_MISSING_SUBMISSION",
    PROVIDER_MISSING_LOOKUP: "PROVIDER_MISSING_LOOKUP",
    PROVIDER_MISSING_IDEMPOTENCY: "PROVIDER_MISSING_IDEMPOTENCY",
    PROVIDER_MISSING_RECOVERY: "PROVIDER_MISSING_RECOVERY",

    CREDENTIAL_NOT_CONFIGURED: "CREDENTIAL_NOT_CONFIGURED",
    CREDENTIAL_NOT_VERIFIED: "CREDENTIAL_NOT_VERIFIED",

    WEBHOOK_SECRET_ABSENT: "WEBHOOK_SECRET_ABSENT",

    RAIL_NOT_IMPLEMENTED: "RAIL_NOT_IMPLEMENTED",
    COMPLIANCE_NOT_CONFIGURED: "COMPLIANCE_NOT_CONFIGURED"
});


/**
 * Credential posture. Three states, not two.
 *
 * ---- PRESENT IS NOT VALID ----
 *
 * A credential in an environment variable is a string somebody
 * pasted. Whether the provider accepts it is a different fact,
 * established by using it once and seeing what happens. CONFIGURED
 * says the first; VERIFIED says the second; and a deployment that
 * conflates them discovers the difference during its first real
 * payout.
 */
export const CREDENTIAL_POSTURE = Object.freeze({
    NOT_CONFIGURED: "NOT_CONFIGURED",
    CONFIGURED: "CONFIGURED",
    VERIFIED: "VERIFIED"
});


/**
 * Classifies a credential WITHOUT ever reading one.
 *
 * Takes two booleans - present, verified - and never a secret.
 * This module must be safe to log in full, and a function that
 * accepts a credential is a function that can put one in a stack
 * trace.
 */
export function classifyCredential({
    present = false,
    verified = false
} = {}) {

    if (present !== true) {
        return CREDENTIAL_POSTURE.NOT_CONFIGURED;
    }

    if (verified !== true) {
        return CREDENTIAL_POSTURE.CONFIGURED;
    }

    return CREDENTIAL_POSTURE.VERIFIED;

}


// ============================================================
// NETWORK CONFIGURATION
// ============================================================

/**
 * The token standard each known chain carries USDT on.
 *
 * Declared so a configuration must NAME one and be checked
 * against it, rather than carrying a free-text label nobody
 * validates. It is descriptive, not permissive: every entry here
 * is still unsupported, and this table enables nothing.
 */
export const TOKEN_STANDARD = Object.freeze({
    USDT_TRON: "TRC20",
    USDT_ETHEREUM: "ERC20",
    USDT_BSC: "BEP20",
    USDT_POLYGON: "ERC20",
    USDT_SOLANA: "SPL",
    USDT_ARBITRUM: "ERC20"
});


/**
 * Validates a proposed network configuration.
 *
 * ---- AN ALIAS IS NOT A NETWORK ----
 *
 * "TRON", "TRC20", "ERC20" and "BSC" are names people use in
 * conversation. They are not canonical identifiers, they resolve
 * to null, and a configuration carrying one is refused rather
 * than guessed at. The token standard is checked SEPARATELY, so
 * naming the standard where the network belongs cannot smuggle
 * a chain in.
 *
 * @param {object} configuration {asset, network, tokenStandard}
 * @returns {{valid: boolean, blocker?: string, network?: string}}
 */
export function validateNetworkConfiguration(configuration) {

    const refuse = (blocker) => Object.freeze({
        valid: false, blocker
    });

    const raw = own(configuration, "network");

    if (typeof raw !== "string" || raw.trim() === "") {
        return refuse(ACTIVATION_BLOCKER.NETWORK_NOT_A_STRING);
    }

    const canonical = canonicalNetwork(raw);

    if (canonical === null) {
        return refuse(ACTIVATION_BLOCKER.NETWORK_NOT_CANONICAL);
    }

    if (!isKnownNetwork(canonical)) {
        return refuse(ACTIVATION_BLOCKER.NETWORK_NOT_KNOWN);
    }

    // The asset is named explicitly and must match. The two
    // halves of the repository disagreeing about which asset
    // this is would be a silent mis-credit.
    const asset = own(configuration, "asset");

    if (asset !== ASSET || SUPPORTED_DEPOSIT_ASSET !== ASSET) {
        return refuse(ACTIVATION_BLOCKER.ASSET_MISMATCH);
    }

    // The standard must be named AND correct for this chain.
    // Naming it is not enough: "USDT_TRON" with "ERC20" is a
    // configuration somebody wrote from memory.
    const standard = own(configuration, "tokenStandard");

    if (typeof standard !== "string" ||
        standard !== TOKEN_STANDARD[canonical]) {
        return refuse(ACTIVATION_BLOCKER.TOKEN_STANDARD_MISSING);
    }

    return Object.freeze({ valid: true, network: canonical });

}


/**
 * Validates a whole allowlist.
 *
 * ---- EMPTY MEANS NOBODY ----
 *
 * Restated here because this is the function a future activation
 * will call, and reading an empty allowlist as "no restriction"
 * is the single most expensive misreading available anywhere in
 * this repository.
 *
 * Duplicates are refused rather than deduplicated. A list naming
 * one chain twice is a configuration somebody edited without
 * reading, and quietly fixing it hides that.
 */
export function validateAllowlist(list) {

    const refuse = (blocker) => Object.freeze({
        valid: false, blocker, networks: Object.freeze([])
    });

    if (!Array.isArray(list)) {
        return refuse(ACTIVATION_BLOCKER.NETWORK_NOT_A_STRING);
    }

    if (list.length === 0) {
        // Not an error. The production state, and it means
        // NOBODY - never everybody.
        return refuse(ACTIVATION_BLOCKER.NETWORK_NOT_ON_ALLOWLIST);
    }

    const canonical = [];

    for (const entry of list) {

        const name = canonicalNetwork(entry);

        if (name === null) {
            return refuse(ACTIVATION_BLOCKER.NETWORK_NOT_CANONICAL);
        }

        if (!isKnownNetwork(name)) {
            return refuse(ACTIVATION_BLOCKER.NETWORK_NOT_KNOWN);
        }

        if (canonical.includes(name)) {
            return refuse(ACTIVATION_BLOCKER.NETWORK_DUPLICATED);
        }

        canonical.push(name);

    }

    return Object.freeze({
        valid: true,
        blocker: null,
        networks: Object.freeze(canonical)
    });

}


// ============================================================
// VALIDATOR PREREQUISITE
// ============================================================

/**
 * Is this validator fit for production?
 *
 * Three separate questions: does it exist, does it satisfy the
 * interface, and was it verified. CP228 answers the first two
 * for address checking; the third is a deployment fact nobody
 * has established, so it is supplied as evidence and defaults to
 * false.
 *
 * A validator flagged `testOnly` is refused outright. CP228's
 * registration hook is test-only by construction, and this is
 * the second lock: even if a hook is reached, a validator that
 * admits what it is cannot activate a chain.
 */
export function classifyValidator({
    validator = null,
    verified = false
} = {}) {

    const refuse = (blocker) => Object.freeze({
        available: false, verifiedOk: false, blocker
    });

    if (validator === null || typeof validator !== "object") {
        return refuse(ACTIVATION_BLOCKER.VALIDATOR_NOT_REGISTERED);
    }

    for (const method of NETWORK_VALIDATOR_INTERFACE.methods) {
        if (typeof own(validator, method) !== "function") {
            return refuse(ACTIVATION_BLOCKER.VALIDATOR_INCOMPLETE);
        }
    }

    // A test double that says so, and one that says so in its
    // name. Both refused, for the CP227 reason: what this
    // catches is the accident of a fixture left wired.
    if (yes(validator, "testOnly") ||
        isTestProviderName(own(validator, "name")) === true &&
        typeof own(validator, "name") === "string") {
        return refuse(ACTIVATION_BLOCKER.VALIDATOR_IS_TEST_ONLY);
    }

    if (verified !== true) {
        return Object.freeze({
            available: true,
            verifiedOk: false,
            blocker: ACTIVATION_BLOCKER.VALIDATOR_NOT_VERIFIED
        });
    }

    return Object.freeze({
        available: true, verifiedOk: true, blocker: null
    });

}


// ============================================================
// PROVIDER PREREQUISITE
// ============================================================

/**
 * The capabilities a rail needs, per direction.
 *
 * Deposit and payout are listed separately because they are
 * genuinely different integrations. A provider that can observe
 * incoming transfers but cannot send is a perfectly coherent
 * deposit-only rail, and the contract must be able to say so
 * rather than failing both.
 */
export const DEPOSIT_CAPABILITIES = Object.freeze([
    "verify",
    "normalise",
    "capability"
]);

export const PAYOUT_CAPABILITIES = Object.freeze([
    "submit",
    "lookup",
    "status"
]);


/**
 * Does this provider support THIS chain, for THIS direction?
 *
 * ---- SUPPORTING USDT IS NOT SUPPORTING USDT HERE ----
 *
 * A provider that handles USDT on one chain and not another is
 * the normal case, not an edge case. So the check is the pair -
 * asset AND canonical network - read from the provider's own
 * declared capability list, and a provider that declares nothing
 * supports nothing.
 */
export function classifyProviderForNetwork({
    provider = null,
    network = null,
    direction = "PAYOUT",
    credentialPresent = false,
    credentialVerified = false,
    recoveryAvailable = false
} = {}) {

    const refuse = (blocker) => Object.freeze({
        supported: false,
        configured: false,
        verifiedOk: false,
        blocker
    });

    if (provider === null || typeof provider !== "object") {
        return refuse(ACTIVATION_BLOCKER.PROVIDER_ABSENT);
    }

    if (isTestProviderName(own(provider, "name"))) {
        return refuse(ACTIVATION_BLOCKER.PROVIDER_IS_TEST_DOUBLE);
    }

    if (own(provider, "implemented") !== true) {
        return refuse(ACTIVATION_BLOCKER.PROVIDER_ABSENT);
    }

    // ---- THE PAIR, READ FROM THE PROVIDER'S OWN DECLARATION ----
    const rails = own(provider, "supportedRails");

    if (!Array.isArray(rails) || rails.length === 0) {
        return refuse(
            ACTIVATION_BLOCKER.PROVIDER_NETWORK_UNSUPPORTED);
    }

    const canonical = canonicalNetwork(network);

    if (canonical === null) {
        return refuse(ACTIVATION_BLOCKER.NETWORK_NOT_CANONICAL);
    }

    const handlesAsset = rails.some(
        (rail) => own(rail, "asset") === ASSET);

    if (!handlesAsset) {
        return refuse(ACTIVATION_BLOCKER.PROVIDER_ASSET_UNSUPPORTED);
    }

    const handlesPair = rails.some((rail) =>
        own(rail, "asset") === ASSET &&
        canonicalNetwork(own(rail, "network")) === canonical);

    if (!handlesPair) {
        return refuse(
            ACTIVATION_BLOCKER.PROVIDER_NETWORK_UNSUPPORTED);
    }

    // ---- CAPABILITIES, BY DIRECTION ----
    const required = direction === "DEPOSIT"
        ? DEPOSIT_CAPABILITIES
        : PAYOUT_CAPABILITIES;

    for (const method of required) {

        if (typeof own(provider, method) === "function") {
            continue;
        }

        if (direction === "DEPOSIT") {
            return refuse(
                ACTIVATION_BLOCKER.PROVIDER_MISSING_OBSERVATION);
        }

        return refuse(method === "submit"
            ? ACTIVATION_BLOCKER.PROVIDER_MISSING_SUBMISSION
            : method === "lookup"
                ? ACTIVATION_BLOCKER.PROVIDER_MISSING_LOOKUP
                : ACTIVATION_BLOCKER.PROVIDER_MISSING_IDEMPOTENCY);

    }

    if (direction === "PAYOUT" &&
        own(provider, "supportsIdempotency") !== true) {
        return refuse(
            ACTIVATION_BLOCKER.PROVIDER_MISSING_IDEMPOTENCY);
    }

    // ---- RECOVERY ----
    //
    // CP221's worker is lookup-only, so recovery readiness is the
    // ability to ASK what happened - never to send again. A
    // payout rail that can send but cannot answer "did that go
    // through" is a rail that loses money quietly.
    if (direction === "PAYOUT" && recoveryAvailable !== true) {
        return refuse(ACTIVATION_BLOCKER.PROVIDER_MISSING_RECOVERY);
    }

    const credential = classifyCredential({
        present: credentialPresent,
        verified: credentialVerified
    });

    if (credential === CREDENTIAL_POSTURE.NOT_CONFIGURED) {
        return Object.freeze({
            supported: true,
            configured: false,
            verifiedOk: false,
            blocker: ACTIVATION_BLOCKER.CREDENTIAL_NOT_CONFIGURED
        });
    }

    if (credential === CREDENTIAL_POSTURE.CONFIGURED) {
        return Object.freeze({
            supported: true,
            configured: true,
            verifiedOk: false,
            blocker: ACTIVATION_BLOCKER.CREDENTIAL_NOT_VERIFIED
        });
    }

    return Object.freeze({
        supported: true,
        configured: true,
        verifiedOk: true,
        blocker: null
    });

}


// ============================================================
// THE ACTIVATION CALCULATION
// ============================================================

/**
 * How far up the ladder one network has climbed, for one rail.
 *
 * ---- EVERY FIELD IS DERIVED. NONE IS DECLARED. ----
 *
 * A caller passing `enabled: true`, `ready: true` or
 * `verified: true` is ignored: those names are not read from the
 * input anywhere in this function, and the output is computed
 * from evidence. That is the difference between a readiness
 * report and an assertion somebody made about themselves.
 *
 * @param {object} input evidence, never conclusions
 * @returns {object} frozen activation
 */
export function evaluateNetworkActivation({
    network = null,
    direction = "PAYOUT",
    configuration = null,
    validator = null,
    validatorVerified = false,
    allowlist = undefined,
    provider = null,
    credentialPresent = false,
    credentialVerified = false,
    recoveryAvailable = false,
    railImplemented = undefined,
    env = undefined,
    compliancePolicyConfigured = false
} = {}) {

    const blockers = [];
    let reached = NOT_KNOWN;

    const stop = () => Object.freeze({
        network: canonicalNetwork(network),
        direction,
        state: reached,
        enabled: reached === "PRODUCTION_ENABLED",
        blockers: Object.freeze([...new Set(blockers)]),
        // Said out loud so this object cannot be mistaken for a
        // compliance answer. CP222 is independent and is NOT
        // evaluated here.
        complianceEvaluatedHere: false,
        moneyStateTouched: false,
        configurationWritten: false
    });

    // ---- RUNG 1: KNOWN ----
    const canonical = canonicalNetwork(network);

    if (canonical === null) {
        blockers.push(ACTIVATION_BLOCKER.NETWORK_NOT_CANONICAL);
        return stop();
    }

    if (!isKnownNetwork(canonical)) {
        blockers.push(ACTIVATION_BLOCKER.NETWORK_NOT_KNOWN);
        return stop();
    }

    // A configuration, when supplied, must itself be coherent.
    if (configuration !== null) {

        const configured = validateNetworkConfiguration(configuration);

        if (!configured.valid) {
            blockers.push(configured.blocker);
            return stop();
        }

        if (configured.network !== canonical) {
            blockers.push(ACTIVATION_BLOCKER.NETWORK_NOT_CANONICAL);
            return stop();
        }

    }

    reached = "KNOWN";

    // ---- RUNG 2 and 3: THE VALIDATOR ----
    //
    // ---- CP230 WIRED THE REGISTRY IN, WITHOUT CHANGING THE
    //      LADDER'S SEMANTICS ----
    //
    // CP229 took `validator` as an argument and never consulted
    // CP228's registry, so registering one changed nothing here.
    // That was a gap rather than a defect - the ladder was
    // correct about whatever it was handed - but it meant the
    // production path had no way to climb rung 2 at all.
    //
    // When no validator is passed, the registry is now consulted.
    // The record carries the posture the REGISTRY stamped at
    // registration, so a TEST fixture reaches AVAILABLE and stops
    // there. It cannot reach VERIFIED by any argument, because
    // the posture is not an argument.
    //
    // An explicitly passed validator still behaves exactly as it
    // did, which is what keeps every CP229 assertion meaningful.
    let effectiveValidator = validator;
    let effectiveVerified = validatorVerified;
    let registryBlocker = null;

    if (validator === null || validator === undefined) {

        const record = validatorRecordFor(canonical);

        if (record !== null) {

            const attested = classifyProductionValidator({
                validator: record.validator,
                identity: record.identity,
                network: record.network,
                posture: record.posture,
                evidence: record.evidence
            });

            effectiveValidator = record.validator;

            // VERIFIED only for a PRODUCTION-stamped record whose
            // bound evidence passed. Everything else is AVAILABLE
            // at best, and carries the reason it stopped.
            effectiveVerified = attested.productionEligible === true;

            if (!effectiveVerified) {
                registryBlocker = attested.reason;
            }

        }

    }

    const validatorPosture = classifyValidator({
        validator: effectiveValidator,
        verified: effectiveVerified
    });

    if (!validatorPosture.available) {
        blockers.push(validatorPosture.blocker);
        return stop();
    }

    reached = "VALIDATOR_AVAILABLE";

    if (!validatorPosture.verifiedOk) {
        // The registry's own reason when it has one - TEST
        // posture, unbound evidence, a failed verification - so
        // an operator is told WHY rather than just "unverified".
        blockers.push(registryBlocker || validatorPosture.blocker);
        return stop();
    }

    reached = "VALIDATOR_VERIFIED";

    // ---- RUNG 4: THE ALLOWLIST ----
    const list = allowlist !== undefined
        ? allowlist
        : direction === "DEPOSIT"
            ? SUPPORTED_DEPOSIT_NETWORKS
            : SUPPORTED_PAYOUT_NETWORKS;

    const allow = validateAllowlist(list);

    if (!allow.valid) {
        blockers.push(allow.blocker);
        return stop();
    }

    if (!allow.networks.includes(canonical)) {
        blockers.push(ACTIVATION_BLOCKER.NETWORK_NOT_ON_ALLOWLIST);
        return stop();
    }

    // Belt and braces: the registry must agree. Two disagreeing
    // answers about whether a chain is supported is exactly the
    // asymmetry CP219 found between the two rails.
    if (!isSupportedNetwork(canonical, { direction, allowlist: list })) {
        blockers.push(ACTIVATION_BLOCKER.NETWORK_NOT_ON_ALLOWLIST);
        return stop();
    }

    reached = "NETWORK_CONFIGURED";

    // ---- RUNG 5, 6 and 7: THE PROVIDER ----
    const providerPosture = classifyProviderForNetwork({
        provider,
        network: canonical,
        direction,
        credentialPresent,
        credentialVerified,
        recoveryAvailable
    });

    if (!providerPosture.supported) {
        blockers.push(providerPosture.blocker);
        return stop();
    }

    reached = "PROVIDER_SUPPORTED";

    if (!providerPosture.configured) {
        blockers.push(providerPosture.blocker);
        return stop();
    }

    reached = "PROVIDER_CONFIGURED";

    if (!providerPosture.verifiedOk) {
        blockers.push(providerPosture.blocker);
        return stop();
    }

    reached = "PROVIDER_VERIFIED";

    // ---- DEPOSIT ALSO NEEDS WEBHOOK AUTHENTICITY ----
    //
    // CP217/218's ordering: an observation nobody can authenticate
    // is a claim, and a rail that credits on a claim is a rail
    // anybody can print money on.
    if (direction === "DEPOSIT") {

        const secret = webhookSecret(
            env === undefined ? process.env : env);

        if (secret === null) {
            blockers.push(ACTIVATION_BLOCKER.WEBHOOK_SECRET_ABSENT);
            return stop();
        }

    }

    // ---- RUNG 8: THE REVIEWED CONSTANT ----
    //
    // Last, and separate from everything above on purpose. The
    // constant is what a human flips having checked the other
    // seven rungs; putting it anywhere but last would let it
    // carry the weight of the checks instead of confirming them.
    const implemented = railImplemented !== undefined
        ? railImplemented
        : direction === "DEPOSIT"
            ? DEPOSIT_RAIL_IMPLEMENTED
            : WITHDRAWAL_SEND_IMPLEMENTED;

    if (implemented !== true) {
        blockers.push(ACTIVATION_BLOCKER.RAIL_NOT_IMPLEMENTED);
        return stop();
    }

    // ---- AND CP222, WHICH IS NOT PART OF THE LADDER ----
    //
    // Reported as a blocker rather than a rung, because it is not
    // a fact about the network at all. A perfectly activated
    // chain with no approved compliance policy must not move
    // money, and a compliant account with no chain must not
    // either. Two independent prerequisites, both required.
    if (compliancePolicyConfigured !== true) {
        blockers.push(ACTIVATION_BLOCKER.COMPLIANCE_NOT_CONFIGURED);
        return stop();
    }

    reached = "PRODUCTION_ENABLED";

    return stop();

}


/**
 * How far along is this rung, as an index?
 *
 * Exported so the ORDER is checkable rather than implied, and so
 * a caller can ask "did we get past the validator" without
 * hard-coding a list of states that would drift.
 */
export function activationRank(state) {
    const index = ACTIVATION_STATE.indexOf(state);
    return index === -1 ? -1 : index;
}


/**
 * The whole activation picture, for every known network.
 *
 * Deposit and payout are evaluated INDEPENDENTLY and reported
 * separately, because a deposit-only posture is a real operating
 * state and the contract must be able to say so without
 * ambiguity. Nothing here couples them.
 */
export function describeNetworkActivation(input = {}) {

    const perNetwork = KNOWN_NETWORKS.map((network) => {

        const deposit = evaluateNetworkActivation({
            ...input, network, direction: "DEPOSIT"
        });

        const payout = evaluateNetworkActivation({
            ...input, network, direction: "PAYOUT"
        });

        return Object.freeze({
            network,
            tokenStandard: TOKEN_STANDARD[network],
            deposit: deposit.state,
            depositEnabled: deposit.enabled,
            payout: payout.state,
            payoutEnabled: payout.enabled
        });

    });

    return Object.freeze({
        asset: ASSET,
        knownNetworks: KNOWN_NETWORKS.length,
        supportedDepositNetworks: SUPPORTED_DEPOSIT_NETWORKS.length,
        supportedPayoutNetworks: SUPPORTED_PAYOUT_NETWORKS.length,
        anyDepositEnabled: perNetwork.some((n) => n.depositEnabled),
        anyPayoutEnabled: perNetwork.some((n) => n.payoutEnabled),

        // CP179: reservation is architecturally available and is
        // deliberately NOT gated on the payout rail. Gating it
        // would break cancellation and strand balances.
        withdrawalReservation: RAIL_STATE.ENABLED,

        networks: Object.freeze(perNetwork),
        complianceEvaluatedHere: false,
        configurationWritten: false
    });

}


export default evaluateNetworkActivation;
