// ============================================================
// MONEY RAIL READINESS - CP227
// ============================================================
//
// One place that answers "can this deployment move real money,
// and if not, exactly what is missing".
//
// ---- IT DECIDES NOTHING AND ENABLES NOTHING ----
//
// Every gate this module reads already exists and already fails
// closed: DEPOSIT_RAIL_IMPLEMENTED, WITHDRAWAL_SEND_IMPLEMENTED,
// the two network allowlists, NullPayoutProvider, the webhook
// secret, the destination validator registry. CP227 did not add
// a gate, move one, or soften one. It reads them, and it reads
// them in one place so that the answer cannot be assembled
// differently by two callers.
//
// The value of centralising is not convenience. It is that
// "which of the eight things is missing" was previously a
// question you answered by reading eight files, and an answer
// you have to assemble by hand is one people stop assembling.
//
// ---- EIGHT DIMENSIONS, NOT ONE BOOLEAN ----
//
// `moneyEnabled = true` would be the wrong shape. A deposit rail
// with no payout provider, a payout provider with no approved
// network, and a network with no address validator are three
// different outages with three different owners, and collapsing
// them loses the only information an operator wants.
//
// ---- THIS MODULE TOUCHES NO MONEY ----
//
// No database pool, no SQL, no wallet, no escrow, no ledger, no
// HTTP. It reads configuration and returns a description. A
// readiness check that can also move money is a readiness check
// that can be wrong expensively.

import {
    DEPOSIT_RAIL_IMPLEMENTED,
    SUPPORTED_DEPOSIT_NETWORKS,
    SUPPORTED_DEPOSIT_ASSET
} from "../config/deposits.js";

import {
    WITHDRAWAL_SEND_IMPLEMENTED,
    webhookSecret
} from "../config/payments.js";

import {
    SUPPORTED_PAYOUT_NETWORKS
} from "./PayoutProviderContract.js";

import {
    resolveProvider,
    isSendAvailable
} from "./payoutProvider.js";

import {
    ASSET,
    KNOWN_NETWORKS,
    canonicalNetwork,
    isKnownNetwork,
    isSupportedNetwork,
    registeredValidatorCount
} from "./NetworkRegistry.js";


/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


// ============================================================
// VOCABULARY
// ============================================================

/**
 * What is known about one dimension of the rail.
 *
 * ---- CONFIGURED DOES NOT IMPLY ENABLED ----
 *
 * The distinction CP225 drew for backups, and it matters more
 * here. A provider can be named in configuration, hold a
 * credential, and still not be permitted to send - because the
 * reviewed source constant that authorises sending is separate
 * and is flipped by a human who has checked the rest. Two edits,
 * both reviewed, is the design; one field that means both would
 * undo it.
 *
 * BLOCKED is distinct from NOT_CONFIGURED: "somebody set this up
 * wrongly" and "nobody has set this up" call for different
 * responses, and reporting the first as the second hides a
 * mistake behind an absence.
 */
export const RAIL_STATE = Object.freeze({
    /** Nobody has set this up. The production state. */
    NOT_CONFIGURED: "NOT_CONFIGURED",

    /** Set up, not yet proven to work. */
    CONFIGURED: "CONFIGURED",

    /** Proven, but not authorised to run. */
    VERIFIED: "VERIFIED",

    /** Authorised and able to run. */
    ENABLED: "ENABLED",

    /** Set up wrongly. A finding, not an absence. */
    BLOCKED: "BLOCKED"
});


/**
 * The dimensions of the rail, named so they cannot be collapsed.
 *
 * Deposit and withdrawal are separate rails with separate
 * providers and separate networks, because a deployment may
 * legitimately have one and not the other - taking deposits while
 * payouts are manual is a real operating posture, and so is the
 * reverse during a wind-down.
 */
export const RAIL_DIMENSION = Object.freeze([
    "DEPOSIT_RAIL",
    "DEPOSIT_PROVIDER",
    "DEPOSIT_NETWORK",
    "WITHDRAWAL_RAIL",
    "WITHDRAWAL_PROVIDER",
    "WITHDRAWAL_NETWORK",
    "PAYOUT_EXECUTION",
    "DESTINATION_VALIDATION"
]);


/** Why a dimension is not enabled. Bounded codes, never text. */
export const RAIL_REASON = Object.freeze({
    RAIL_NOT_IMPLEMENTED: "RAIL_NOT_IMPLEMENTED",
    PROVIDER_NOT_CONFIGURED: "PROVIDER_NOT_CONFIGURED",
    PROVIDER_NOT_IMPLEMENTED: "PROVIDER_NOT_IMPLEMENTED",
    PROVIDER_IS_TEST_DOUBLE: "PROVIDER_IS_TEST_DOUBLE",
    PROVIDER_MISSING_SUBMIT: "PROVIDER_MISSING_SUBMIT",
    PROVIDER_MISSING_LOOKUP: "PROVIDER_MISSING_LOOKUP",
    PROVIDER_MISSING_IDEMPOTENCY: "PROVIDER_MISSING_IDEMPOTENCY",
    CREDENTIAL_NOT_CONFIGURED: "CREDENTIAL_NOT_CONFIGURED",
    AUTHENTICITY_NOT_CONFIGURED: "AUTHENTICITY_NOT_CONFIGURED",
    NETWORK_NOT_CONFIGURED: "NETWORK_NOT_CONFIGURED",
    NETWORK_NOT_KNOWN: "NETWORK_NOT_KNOWN",
    NETWORK_NOT_SUPPORTED: "NETWORK_NOT_SUPPORTED",
    ASSET_MISMATCH: "ASSET_MISMATCH",
    NO_ADDRESS_VALIDATOR: "NO_ADDRESS_VALIDATOR",
    SEND_NOT_AVAILABLE: "SEND_NOT_AVAILABLE",
    READY: "READY"
});


/**
 * Names that mark a provider or transport as a test double.
 *
 * ---- WHY A NAME CHECK IS ENOUGH, AND WHY IT IS NOT ----
 *
 * It is not a security boundary. A determined test double that
 * renames itself to "acme-payments" defeats it, and that is
 * accepted: the rail is additionally gated by a reviewed source
 * constant that no test sets, so a renamed double still cannot
 * send.
 *
 * What this catches is the accident - a recording provider left
 * wired while somebody was debugging, a fixture promoted to a
 * config file. That accident is common and the name is the
 * cheapest place to catch it. The same reasoning as CP226's
 * alert-transport markers, and the same list.
 */
export const TEST_PROVIDER_MARKERS = Object.freeze([
    "mock",
    "fake",
    "stub",
    "test",
    "double",
    "recording",
    "null",
    "none",
    "sandbox",
    "dummy",
    "example"
]);


/**
 * Does this name mark a test double?
 *
 * Case-insensitive substring, because `MockProvider`,
 * `provider-mock` and `MOCK` are the same mistake.
 */
export function isTestProviderName(name) {

    if (typeof name !== "string" || name.trim() === "") {
        // An unnamed provider is not trusted either. A provider
        // that will not say what it is has not been configured.
        return true;
    }

    const lowered = name.toLowerCase();

    return TEST_PROVIDER_MARKERS.some(
        (marker) => lowered.includes(marker));

}


// ============================================================
// NETWORK POSTURE
// ============================================================

/**
 * Classifies one rail's network allowlist.
 *
 * ---- EMPTY MEANS NOBODY, NOT EVERYBODY ----
 *
 * The single most dangerous misreading available here. An empty
 * allowlist is the state this repository is in, and reading it
 * as "no restriction" rather than "nothing approved" would turn
 * the safest posture into the most dangerous one in a single
 * line. CP220 got this right; this module restates it rather
 * than re-deriving it, and the test pins both halves.
 *
 * KNOWN and SUPPORTED stay distinct. Six networks are known -
 * the registry can name and reason about them - and none is
 * supported, because supporting one is a decision nobody has
 * made.
 *
 * @param {"DEPOSIT"|"PAYOUT"} direction
 * @returns {{state: string, reason: string, supported: number}}
 */
export function classifyNetworkPosture(direction, {
    depositNetworks = SUPPORTED_DEPOSIT_NETWORKS,
    payoutNetworks = SUPPORTED_PAYOUT_NETWORKS
} = {}) {

    const list = direction === "DEPOSIT"
        ? depositNetworks
        : payoutNetworks;

    if (!Array.isArray(list) || list.length === 0) {
        return Object.freeze({
            state: RAIL_STATE.NOT_CONFIGURED,
            reason: RAIL_REASON.NETWORK_NOT_CONFIGURED,
            supported: 0
        });
    }

    // Every entry must be a canonical, KNOWN network. An
    // allowlist containing "TRON" is misconfiguration, not
    // permission - and it is BLOCKED rather than NOT_CONFIGURED
    // because somebody did something and got it wrong.
    const canonical = list.map(canonicalNetwork);

    if (canonical.some((n) => n === null || !isKnownNetwork(n))) {
        return Object.freeze({
            state: RAIL_STATE.BLOCKED,
            reason: RAIL_REASON.NETWORK_NOT_KNOWN,
            supported: 0
        });
    }

    return Object.freeze({
        state: RAIL_STATE.CONFIGURED,
        reason: RAIL_REASON.READY,
        supported: canonical.length
    });

}


// ============================================================
// PROVIDER POSTURE
// ============================================================

/**
 * The capabilities a payout provider must actually have.
 *
 * `implementsContract() === true` is not this list. A provider
 * can satisfy an interface check and still have no credential,
 * no approved network and no way to look up what it did - and
 * the third is the one that matters, because a rail that can
 * send but cannot report is a rail that loses money silently.
 */
export const PROVIDER_CAPABILITIES = Object.freeze([
    "submit",
    "lookup",
    "status"
]);


/**
 * Classifies a payout provider.
 *
 * Seven independent facts, all required: configured, not a test
 * double, implemented, credentialed, able to submit, able to
 * look up, and idempotent. Any one missing is NOT_CONFIGURED or
 * BLOCKED, never ENABLED.
 *
 * `credentialPresent` is passed in rather than read here on
 * purpose: this module must never touch a credential, and a
 * function that reads one is a function that can log one.
 *
 * @returns {{state: string, reason: string, name: string|null}}
 */
export function classifyProvider({
    provider = null,
    credentialPresent = false,
    sendAuthorised = WITHDRAWAL_SEND_IMPLEMENTED
} = {}) {

    const refuse = (reason, state) => Object.freeze({
        state: state || RAIL_STATE.NOT_CONFIGURED,
        reason,
        // The NAME is safe to report - it is a provider label,
        // never a credential - and an operator needs it to know
        // which integration is half-finished.
        name: typeof own(provider, "name") === "string"
            ? provider.name
            : null
    });

    if (provider === null || typeof provider !== "object") {
        return refuse(RAIL_REASON.PROVIDER_NOT_CONFIGURED);
    }

    // ---- IMPLEMENTED IS CHECKED FIRST, AND THE ORDER MATTERS
    //
    // NullPayoutProvider is named "NONE", which matches a test
    // marker. Checking the name first reported the deliberate,
    // correct production state as BLOCKED - "somebody set this
    // up wrongly" - when in fact nobody has set anything up at
    // all. Those are different operator responses, and getting
    // the common case wrong is how a status surface stops being
    // read.
    //
    // So: an unimplemented provider is NOT_CONFIGURED whatever
    // it is called. The test-double check below then fires only
    // for a provider that CLAIMS to be implemented while being
    // named like a double - which is precisely the accident
    // worth catching, and no longer fires on the honest default.
    if (own(provider, "implemented") !== true) {
        return refuse(RAIL_REASON.PROVIDER_NOT_IMPLEMENTED);
    }

    if (isTestProviderName(own(provider, "name"))) {
        // BLOCKED, not NOT_CONFIGURED: something IS wired and
        // claims to work, and the thing that is wired must never
        // be this.
        return refuse(RAIL_REASON.PROVIDER_IS_TEST_DOUBLE,
            RAIL_STATE.BLOCKED);
    }

    for (const capability of PROVIDER_CAPABILITIES) {
        if (typeof own(provider, capability) !== "function") {
            return refuse(capability === "submit"
                ? RAIL_REASON.PROVIDER_MISSING_SUBMIT
                : capability === "lookup"
                    ? RAIL_REASON.PROVIDER_MISSING_LOOKUP
                    : RAIL_REASON.PROVIDER_MISSING_IDEMPOTENCY,
            RAIL_STATE.BLOCKED);
        }
    }

    if (own(provider, "supportsIdempotency") !== true) {
        // A payout rail without idempotency is one where a retry
        // is a second payment. CP221's recovery worker exists
        // precisely because that must never happen.
        return refuse(RAIL_REASON.PROVIDER_MISSING_IDEMPOTENCY,
            RAIL_STATE.BLOCKED);
    }

    if (credentialPresent !== true) {
        return refuse(RAIL_REASON.CREDENTIAL_NOT_CONFIGURED);
    }

    // ---- CONFIGURED AND CREDENTIALED IS STILL NOT ENABLED ----
    if (sendAuthorised !== true) {
        return Object.freeze({
            state: RAIL_STATE.VERIFIED,
            reason: RAIL_REASON.SEND_NOT_AVAILABLE,
            name: provider.name
        });
    }

    return Object.freeze({
        state: RAIL_STATE.ENABLED,
        reason: RAIL_REASON.READY,
        name: provider.name
    });

}


// ============================================================
// DESTINATION POSTURE
// ============================================================

/**
 * Can a payout destination be validated for an approved network?
 *
 * Consumes CP220's registry. No second address validator is
 * written here: one validator that is wrong is a bug, two that
 * disagree is a payout to an address nobody checked.
 */
export function classifyDestinationValidation({
    payoutNetworks = SUPPORTED_PAYOUT_NETWORKS,
    validatorCount = null
} = {}) {

    const count = validatorCount === null
        ? registeredValidatorCount()
        : validatorCount;

    if (!Array.isArray(payoutNetworks) ||
        payoutNetworks.length === 0) {
        return Object.freeze({
            state: RAIL_STATE.NOT_CONFIGURED,
            reason: RAIL_REASON.NETWORK_NOT_CONFIGURED
        });
    }

    if (!Number.isInteger(count) || count <= 0) {
        // An approved network with no validator for it would
        // accept any string as an address.
        return Object.freeze({
            state: RAIL_STATE.NOT_CONFIGURED,
            reason: RAIL_REASON.NO_ADDRESS_VALIDATOR
        });
    }

    return Object.freeze({
        state: RAIL_STATE.CONFIGURED,
        reason: RAIL_REASON.READY
    });

}


// ============================================================
// THE READINESS CALCULATION
// ============================================================

/**
 * The whole money-rail posture.
 *
 * ---- EVERY FIELD IS DERIVED, NONE IS DECLARED ----
 *
 * A caller cannot pass `ready: true`, or any per-dimension
 * state. It passes the facts - a provider object, an allowlist,
 * whether a credential exists - and this function computes the
 * answer. That is the difference between a status report and an
 * assertion.
 *
 * ---- RESERVATION IS DELIBERATELY SEPARATE FROM PAYOUT ----
 *
 * `withdrawalReservation` is ENABLED today and `withdrawalPayout`
 * is not, and that is correct rather than an inconsistency. CP179
 * established that a user may reserve a withdrawal - moving their
 * own funds available -> locked, which they can cancel and get
 * back - while nothing in this repository can send those funds
 * anywhere. Gating reservation on the payout rail would break
 * cancellation and strand balances; the two are different
 * operations with different risk.
 *
 * @param {object} [input] facts, never conclusions
 * @returns {object} frozen posture
 */
export function describeMoneyRails({
    depositRailImplemented = DEPOSIT_RAIL_IMPLEMENTED,
    withdrawalSendImplemented = WITHDRAWAL_SEND_IMPLEMENTED,
    depositNetworks = SUPPORTED_DEPOSIT_NETWORKS,
    payoutNetworks = SUPPORTED_PAYOUT_NETWORKS,
    provider = undefined,
    depositProvider = null,
    providerCredentialPresent = false,
    depositCredentialPresent = false,
    env = undefined,
    validatorCount = null,
    recoveryLookupAvailable = null
} = {}) {

    // ---- DEPOSIT AUTHENTICITY ----
    //
    // Read through config/payments.js rather than process.env
    // directly, so there is one reader and it is the one the
    // ingress boundary uses. The SECRET ITSELF never leaves that
    // module - only whether one exists.
    const authenticityConfigured =
        webhookSecret(env === undefined ? process.env : env) !== null;

    // ---- NETWORKS ----
    const depositNetwork = classifyNetworkPosture("DEPOSIT", {
        depositNetworks, payoutNetworks
    });

    const payoutNetwork = classifyNetworkPosture("PAYOUT", {
        depositNetworks, payoutNetworks
    });

    // ---- PAYOUT PROVIDER ----
    const resolved = provider === undefined
        ? resolveProvider()
        : provider;

    const providerPosture = classifyProvider({
        provider: resolved,
        credentialPresent: providerCredentialPresent,
        sendAuthorised: withdrawalSendImplemented
    });

    // ---- DEPOSIT PROVIDER ----
    const depositProviderPosture = classifyProvider({
        provider: depositProvider,
        credentialPresent: depositCredentialPresent,
        sendAuthorised: depositRailImplemented
    });

    // ---- DESTINATION ----
    const destination = classifyDestinationValidation({
        payoutNetworks, validatorCount
    });

    // ---- THE CONJUNCTIONS ----
    //
    // Written out rather than folded into a helper so a reader
    // can see exactly which facts each rail requires, and so
    // removing one is a visible edit.
    const depositBlockers = [];

    if (depositRailImplemented !== true) {
        depositBlockers.push(RAIL_REASON.RAIL_NOT_IMPLEMENTED);
    }

    if (depositProviderPosture.state !== RAIL_STATE.ENABLED) {
        depositBlockers.push(depositProviderPosture.reason);
    }

    if (!authenticityConfigured) {
        depositBlockers.push(
            RAIL_REASON.AUTHENTICITY_NOT_CONFIGURED);
    }

    if (depositNetwork.state !== RAIL_STATE.CONFIGURED) {
        depositBlockers.push(depositNetwork.reason);
    }

    if (SUPPORTED_DEPOSIT_ASSET !== ASSET) {
        // The two halves of the repository disagreeing about
        // which asset this is would be a silent mis-credit.
        depositBlockers.push(RAIL_REASON.ASSET_MISMATCH);
    }

    const payoutBlockers = [];

    if (withdrawalSendImplemented !== true) {
        payoutBlockers.push(RAIL_REASON.RAIL_NOT_IMPLEMENTED);
    }

    if (providerPosture.state !== RAIL_STATE.ENABLED) {
        payoutBlockers.push(providerPosture.reason);
    }

    if (payoutNetwork.state !== RAIL_STATE.CONFIGURED) {
        payoutBlockers.push(payoutNetwork.reason);
    }

    if (destination.state !== RAIL_STATE.CONFIGURED) {
        payoutBlockers.push(destination.reason);
    }

    // ---- RECOVERY ----
    //
    // CP221's worker is wired and safe, and it is LOOKUP-ONLY:
    // it never submits. So its readiness is the provider's
    // ability to LOOK UP, never to send, and it is reported
    // NOT_ENABLED while no provider exists rather than being
    // called live.
    const lookupAvailable = recoveryLookupAvailable === null
        ? typeof own(resolved, "lookup") === "function" &&
            own(resolved, "implemented") === true
        : recoveryLookupAvailable === true;

    const recoveryState = lookupAvailable
        ? RAIL_STATE.ENABLED
        : RAIL_STATE.NOT_CONFIGURED;

    const dedupe = (list) => Object.freeze([...new Set(list)]);

    return Object.freeze({
        // ---- PHASE 9 DIMENSIONS ----
        deposit: depositBlockers.length === 0
            ? RAIL_STATE.ENABLED
            : RAIL_STATE.NOT_CONFIGURED,

        // CP179: architecturally available, and deliberately not
        // gated on the payout rail.
        withdrawalReservation: RAIL_STATE.ENABLED,

        withdrawalPayout: payoutBlockers.length === 0
            ? RAIL_STATE.ENABLED
            : RAIL_STATE.NOT_CONFIGURED,

        depositNetwork: depositNetwork.state,
        payoutNetwork: payoutNetwork.state,
        provider: providerPosture.state,
        depositProvider: depositProviderPosture.state,
        destination: destination.state,
        recovery: recoveryState,

        // ---- WHY, BY BOUNDED CODE ----
        depositBlockers: dedupe(depositBlockers),
        payoutBlockers: dedupe(payoutBlockers),

        providerName: providerPosture.name,
        depositProviderName: depositProviderPosture.name,
        authenticityConfigured,

        // Counts, never contents.
        knownNetworks: KNOWN_NETWORKS.length,
        supportedDepositNetworks: depositNetwork.supported,
        supportedPayoutNetworks: payoutNetwork.supported,
        addressValidators: validatorCount === null
            ? registeredValidatorCount()
            : validatorCount,

        asset: ASSET,

        // ---- SAID OUT LOUD ----
        //
        // So a reader of this object cannot mistake it for a
        // compliance answer. CP222 is an INDEPENDENT prerequisite
        // and this module deliberately does not read it: a
        // configured rail must not be able to imply an eligible
        // account, and an eligible account must not imply a rail.
        complianceEvaluatedHere: false,
        moneyStateTouched: false
    });

}


/**
 * The bounded operator view.
 *
 * States and counts only: no credential, no address, no secret,
 * no provider response, no user id, no amount. Safe for an
 * authenticated operator surface.
 */
export function describeMoneyRailStatus(input = {}) {

    const r = describeMoneyRails(input);

    return Object.freeze({
        depositRail: r.deposit,
        depositNetwork: r.depositNetwork,
        withdrawalReservation: r.withdrawalReservation,
        withdrawalPayout: r.withdrawalPayout,
        payoutProvider: r.provider,
        payoutNetwork: r.payoutNetwork,
        destinationValidation: r.destination,
        recovery: r.recovery,
        asset: r.asset,
        knownNetworks: r.knownNetworks,
        supportedDepositNetworks: r.supportedDepositNetworks,
        supportedPayoutNetworks: r.supportedPayoutNetworks,
        addressValidators: r.addressValidators
    });

}


/** Is any real-money movement possible in this process at all? */
export function isAnyMoneyMovementEnabled(input = {}) {

    const r = describeMoneyRails(input);

    return r.deposit === RAIL_STATE.ENABLED ||
        r.withdrawalPayout === RAIL_STATE.ENABLED;

}


export default describeMoneyRails;
