// ============================================================
// CANONICAL NETWORK REGISTRY - CP220
// ============================================================
//
// One vocabulary for "which chain", shared by the receiving side
// (config/deposits.js) and the sending side
// (PayoutProviderContract.js).
//
// ---- WHY THIS FILE EXISTS ----
//
// Before CP220 there were two empty allowlists in two files with
// two copies of the normalisation rules, and no statement anywhere
// of what a network identifier IS. An operator could have put
// "TRON" in one and "USDT_TRON" in the other and nothing would
// have noticed, because neither list had any notion of a name
// being well-formed - only of a name being present.
//
// ---- KNOWN IS NOT SUPPORTED ----
//
// This is the distinction the whole file turns on.
//
//   KNOWN      a canonical identifier this codebase can spell.
//              Naming one costs nothing and enables nothing.
//   SUPPORTED  a network money may actually move on. That lives
//              in SUPPORTED_DEPOSIT_NETWORKS and
//              SUPPORTED_PAYOUT_NETWORKS, and BOTH ARE EMPTY.
//
// Writing the names down is what makes "TRON is not supported" a
// checkable statement rather than a silence. A typo'd or invented
// name is refused for being unknown; a known name is still refused
// for being unsupported. Two different refusals, because they are
// two different mistakes.
//
// ---- ASSET + NETWORK IS THE RAIL IDENTITY ----
//
// "USDT" alone is not a payment rail. USDT on one chain and USDT
// on another are different money with different addresses, and a
// transfer between them is not a transfer. Every identity in this
// file is the PAIR.
//
// ---- NO CHAIN CODE, NO RPC, NO EXPLORER ----
//
// Nothing here connects to anything. There is no network client,
// no address-derivation code and no checksum implementation for
// any real chain. Address validation is a CONTRACT with no
// production implementations registered, and it refuses by
// default.

// ---- CP397: THE CANONICAL VOCABULARY MOVED OUT ----
//
// ASSET, KNOWN_NETWORKS, NETWORK_UNRESOLVED, canonicalNetwork and
// isKnownNetwork are now declared ONCE, in
// server/network/CanonicalNetworkDefinitions.js, and re-exported
// below so every existing importer of this module keeps working
// unchanged. There is exactly one declaration of each; this file
// holds none of them.
//
// The reason is CP394's finding: the deposit path needed only
// canonicalNetwork() and KNOWN_NETWORKS, but importing them from
// here dragged in the payout allowlist that a SIBLING function
// needed, and with it the payout contract, the withdrawal state
// machine and the payout provider.
import {
    ASSET,
    KNOWN_NETWORKS,
    NETWORK_UNRESOLVED,
    canonicalNetwork,
    isKnownNetwork
} from "../network/CanonicalNetworkDefinitions.js";

// ---- CP397: ONE IMPLEMENTATION PER DIRECTION ----
//
// This module no longer reads either allowlist itself. Each
// direction has its own registry and this file asks the right one,
// which is what removed the `direction = "PAYOUT"` default.
import {
    isDepositNetworkSupported
} from "../network/DepositNetworkRegistry.js";
import {
    isPayoutNetworkSupported
} from "../network/PayoutNetworkRegistry.js";

// CP230. The production registration gate consults this before
// writing anything. It is a pure classifier - it imports only
// node:crypto, registers nothing and cannot reach this map - so
// there is no cycle and no second authority.
import {
    buildValidatorIdentity,
    classifyProductionValidator
} from "./ValidatorAttestation.js";


// ---- CP397: re-exported, NOT re-declared ----
//
// The canonical module owns these. Re-exporting keeps every
// existing `import { KNOWN_NETWORKS } from "./NetworkRegistry.js"`
// working while leaving exactly ONE declaration in the tree - the
// property NetworkActivationReadinessTest asserts.
export {
    ASSET,
    KNOWN_NETWORKS,
    NETWORK_UNRESOLVED,
    canonicalNetwork,
    isKnownNetwork
};


/** Stable refusal codes. Safe to put on the wire. */
export const NETWORK_ERROR = Object.freeze({
    NOT_A_STRING: "NETWORK_NOT_A_STRING",
    MALFORMED: "NETWORK_MALFORMED",
    UNKNOWN: "NETWORK_UNKNOWN",
    UNSUPPORTED: "NETWORK_UNSUPPORTED",
    UNRESOLVED: "NETWORK_UNRESOLVED",
    ASSET_MISMATCH: "NETWORK_ASSET_MISMATCH",
    ADDRESS_NOT_A_STRING: "ADDRESS_NOT_A_STRING",
    ADDRESS_EMPTY: "ADDRESS_EMPTY",
    ADDRESS_TOO_LONG: "ADDRESS_TOO_LONG",
    ADDRESS_HAS_WHITESPACE: "ADDRESS_HAS_WHITESPACE",
    ADDRESS_CHARSET: "ADDRESS_CHARSET",
    NO_VALIDATOR: "NETWORK_HAS_NO_VALIDATOR"
});


/**
 * The stored bound on an address.
 *
 * withdrawal_destinations.address is VARCHAR(128). Checked here so
 * an over-long value is refused with a named reason rather than by
 * a database truncation error, and so the two cannot drift: A22
 * asserts this constant against the column.
 */
export const MAX_ADDRESS_LENGTH = 128;

/**
 * The floor, deliberately generous.
 *
 * No real chain has an address this short. It is here to refuse
 * obvious junk, NOT to approximate any chain's real format - that
 * is a network validator's job, and none is registered.
 */
export const MIN_ADDRESS_LENGTH = 16;


/** Own, enumerable properties only. Never inherited. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


/**
 * Is this network one money may actually move on, for `direction`?
 *
 * ---- TWO GATES, BOTH OF WHICH MUST OPEN ----
 *
 * Known AND on the direction's allowlist. The first refuses a name
 * nobody has defined; the second refuses a name nobody has
 * approved. Today the second refuses everything, because both
 * allowlists are empty.
 *
 * `allowlist` is injectable for the same reason the deposit and
 * payout ones are: a boundary that can only ever be observed
 * refusing has not been shown to be the thing doing the guarding.
 * Injecting buys nothing in production - no production caller
 * passes one, and a synthetic name is still refused by the KNOWN
 * gate above, which no injection can reach.
 *
 * ============================================================
 * CP397: THERE IS NO LONGER A DEFAULT DIRECTION
 * ============================================================
 *
 * This parameter used to read `direction = "PAYOUT"`. Three
 * production call sites omitted it, and one of them -
 * ProductionActivationService.readWorld - had `direction` in
 * scope, used it for the adjacent rail flag, and did not pass it
 * here. A DEPOSIT question was therefore answered against the
 * PAYOUT allowlist. Both lists are empty, so the wrong answer and
 * the right answer were both `false` and nothing was observable.
 *
 * An omitted direction now answers FALSE rather than silently
 * meaning PAYOUT. That is fail-closed and it is not a new
 * refusal: every current caller already received `false`, because
 * both allowlists are empty. What changed is that the answer no
 * longer comes from a direction nobody asked for.
 *
 * The two directions are answered by the two directional
 * registries, so each allowlist has exactly ONE reader and this
 * function holds no allowlist of its own.
 */
export function isSupportedNetwork(value, {
    direction = undefined,
    allowlist = undefined
} = {}) {

    const canonical = canonicalNetwork(value);

    if (canonical === null) {
        return false;
    }

    // An explicitly injected allowlist answers directly - it is
    // the test seam, and it names the list rather than a
    // direction, so there is nothing to default.
    if (allowlist !== undefined) {

        return Array.isArray(allowlist) &&
            allowlist.includes(canonical);

    }

    if (direction === "DEPOSIT") {
        return isDepositNetworkSupported(canonical);
    }

    if (direction === "PAYOUT") {
        return isPayoutNetworkSupported(canonical);
    }

    // ---- NO DIRECTION NAMED, NO ANSWER GIVEN ----
    //
    // Deliberately not PAYOUT, and deliberately not a throw: a
    // throw would change the behaviour of callers that currently
    // receive a boolean, and this function is read by activation
    // posture code. False is the fail-closed answer, and
    // "unsupported" is the honest one for a question that did not
    // say which rail it was about.
    return false;

}


/**
 * Checks a network name and says WHY it was refused.
 *
 * @returns {{valid: boolean, reason?: string, network?: string}}
 */
export function checkNetwork(value, options = {}) {

    if (typeof value !== "string") {
        return { valid: false, reason: NETWORK_ERROR.NOT_A_STRING };
    }

    if (value.trim() === "") {
        return { valid: false, reason: NETWORK_ERROR.MALFORMED };
    }

    if (value.trim().toUpperCase() === NETWORK_UNRESOLVED) {
        return { valid: false, reason: NETWORK_ERROR.UNRESOLVED };
    }

    const canonical = canonicalNetwork(value);

    if (canonical === null) {
        return { valid: false, reason: NETWORK_ERROR.UNKNOWN };
    }

    if (!isSupportedNetwork(canonical, options)) {

        // Known, spelled correctly, and still refused. This is the
        // answer CP214's open P0 produces, and it is a different
        // fact from "I have never heard of that".
        return {
            valid: false,
            reason: NETWORK_ERROR.UNSUPPORTED,
            network: canonical
        };

    }

    return { valid: true, network: canonical };

}


// ============================================================
// THE ADDRESS VALIDATION CONTRACT
// ============================================================
//
// ---- SYNTAX IS NOT OWNERSHIP ----
//
// Nothing in this file can tell whether an address exists, is
// controlled by anyone, or has ever received funds. A validator
// registered here answers ONE question: is this string well formed
// for this chain. Calling that "verified" would be the most
// expensive wording mistake in the file.
//
// ---- THE REGISTRY IS EMPTY ----
//
// No production network has a validator, because no production
// network is supported. `validateAddress` therefore refuses every
// address with NO_VALIDATOR, which is the correct fail-closed
// answer and not a gap.

/**
 * Structural checks every address must pass, whatever the chain.
 *
 * Deliberately conservative and network-AGNOSTIC: length bounds, a
 * printable-ASCII charset, and no surrounding or internal
 * whitespace. It does NOT approximate any chain's format.
 *
 * ---- WHITESPACE IS REFUSED, NOT TRIMMED ----
 *
 * Trimming would mean two strings that differ become one stored
 * value, and the unique index on (user_id, network, address) would
 * then depend on which spelling arrived first. An address with a
 * space in it is a mistake the person should see, not one the
 * server should quietly repair.
 *
 * ---- WHAT THIS DOES NOT CLAIM ----
 *
 * No Unicode confusable protection. The charset below is ASCII, so
 * a confusable character is refused as a charset violation rather
 * than by any homoglyph analysis - and this file does not claim
 * such analysis. A chain whose addresses are case-sensitive is
 * served by its own validator, when one exists; nothing here
 * case-folds an address.
 */
export function checkAddressShape(address) {

    if (typeof address !== "string") {
        return {
            valid: false,
            reason: NETWORK_ERROR.ADDRESS_NOT_A_STRING
        };
    }

    if (address === "") {
        return { valid: false, reason: NETWORK_ERROR.ADDRESS_EMPTY };
    }

    if (address !== address.trim() || /\s/.test(address)) {
        return {
            valid: false,
            reason: NETWORK_ERROR.ADDRESS_HAS_WHITESPACE
        };
    }

    if (address.length > MAX_ADDRESS_LENGTH) {
        return {
            valid: false,
            reason: NETWORK_ERROR.ADDRESS_TOO_LONG
        };
    }

    if (address.length < MIN_ADDRESS_LENGTH) {
        return { valid: false, reason: NETWORK_ERROR.ADDRESS_CHARSET };
    }

    // Base58 and hex both fit inside this; it is a floor, not a
    // format. A chain's own validator narrows it.
    if (!/^[0-9A-Za-z]+$/.test(address)) {
        return { valid: false, reason: NETWORK_ERROR.ADDRESS_CHARSET };
    }

    return { valid: true, address };

}


/**
 * The interface a future network adapter implements.
 *
 * Documented as data so an adapter can be checked mechanically,
 * exactly as DEPOSIT_ADAPTER_INTERFACE and PROVIDER_METHODS are.
 */
export const NETWORK_VALIDATOR_INTERFACE = Object.freeze({
    name: "NetworkAddressValidator",

    methods: Object.freeze([
        // (address: string) => boolean
        // Syntax only. Must NOT perform I/O.
        "isWellFormed",

        // (address: string) => string
        // The canonical stored form. Must be idempotent.
        "canonicalise"
    ]),

    mustNotDo: Object.freeze([
        "network I/O", "RPC calls", "explorer queries",
        "ownership claims", "balance lookups"
    ])
});


/**
 * Registered per-network validators.
 *
 * A Map for the CP167 reason: a frozen object literal keeps its
 * prototype, so `VALIDATORS["constructor"]` would answer with a
 * function rather than undefined - and that answer would be a
 * validator this platform never registered.
 *
 * EMPTY. No production network has one, because no production
 * network is supported.
 */
const VALIDATORS = new Map();


/**
 * THE ONLY WRITER. Everything else routes through here.
 *
 * ---- CP230: POSTURE IS STAMPED, NOT CLAIMED ----
 *
 * The registry used to store the bare validator object, so how it
 * arrived was not recorded anywhere. CP229 checked
 * `validator.testOnly`, which only fired if the CALLER
 * volunteered the flag - and a fixture that did not think to
 * mark itself was production-grade by omission. Proven by
 * running it: a plain object through the test hook came back
 * from classifyValidator as `available: true, verifiedOk: true`.
 *
 * Wrong default, for the one decision that says whether an
 * address is real. So the record now carries the posture the
 * REGISTRY wrote at registration time, and no later caller can
 * talk it out of that.
 *
 * Private. The two entry points below are the only ways in, and
 * they differ in exactly one respect: which posture they pass.
 */
function writeValidatorRecord(network, validator, posture, extra) {

    const canonical = canonicalNetwork(network);

    if (canonical === null) {
        throw new Error(
            "Refusing to register a validator for an unknown " +
            "network. Add the canonical identifier first.");
    }

    // A network may hold exactly one validator. A second
    // registration is a conflict, not an update: silently
    // replacing one would mean the address rules changed under a
    // destination that was already validated.
    if (VALIDATORS.has(canonical)) {
        return {
            registered: false,
            reason: "VALIDATOR_ALREADY_REGISTERED",
            network: canonical
        };
    }

    VALIDATORS.set(canonical, Object.freeze({
        validator,
        network: canonical,
        posture,
        identity: (extra && extra.identity) || null,
        evidence: (extra && extra.evidence) || null
    }));

    return { registered: true, reason: null, network: canonical };

}


/**
 * Registers a validator for TESTS.
 *
 * Stamps posture TEST, and that stamp is what makes a test
 * fixture permanently distinguishable from a production
 * registration. Nothing a caller passes can change it.
 */
export function __registerValidatorForTests(network, validator) {

    const written = writeValidatorRecord(
        network, validator, "TEST", null);

    if (!written.registered) {
        throw new Error(
            `Refusing to register a second validator for ` +
            `${written.network}.`);
    }

}

/** Removes one, so a suite cannot leak into the next. */
export function __clearValidatorsForTests() {
    VALIDATORS.clear();
}

/** How many validators are registered, of any posture. */
export function registeredValidatorCount() {
    return VALIDATORS.size;
}

/** How many carry the PRODUCTION stamp. Zero today. */
export function productionValidatorCount() {

    let count = 0;

    for (const record of VALIDATORS.values()) {
        if (record.posture === "PRODUCTION") {
            count += 1;
        }
    }

    return count;

}

/**
 * The record for one network, or null.
 *
 * Returns the stored record - validator, posture, identity,
 * evidence - rather than the bare validator, so a caller
 * deciding anything about production has the posture in hand and
 * cannot accidentally reason without it.
 */
export function validatorRecordFor(network) {

    const canonical = canonicalNetwork(network);

    if (canonical === null) {
        return null;
    }

    return VALIDATORS.get(canonical) || null;

}


/**
 * Registers a validator on the PRODUCTION path.
 *
 * ---- THIS IS NOT NETWORK ACTIVATION ----
 *
 * A registered, verified validator means this platform can tell
 * a well-formed address for that chain from a malformed one. It
 * does NOT mean the chain is supported, that a provider exists,
 * that a credential works, or that any money may move. CP229's
 * ladder still has five rungs above this one, and both
 * allowlists are still empty.
 *
 * Registering therefore leaves SUPPORTED_DEPOSIT_NETWORKS,
 * SUPPORTED_PAYOUT_NETWORKS, DEPOSIT_RAIL_IMPLEMENTED and
 * WITHDRAWAL_SEND_IMPLEMENTED exactly as they were - which the
 * suite asserts before and after a thousand evaluations.
 *
 * ---- IT REFUSES BY DEFAULT ----
 *
 * Every prerequisite is checked by the attestation contract
 * before anything is written. There is no argument that skips
 * them, and `posture` is not one of the parameters: this
 * function passes PRODUCTION itself, having earned it.
 *
 * @param {object} request
 * @returns {{registered: boolean, reason: string, state: string}}
 */
export function registerProductionValidator({
    network = null,
    validator = null,
    implementation = null,
    version = null,
    evidence = null
} = {}) {

    const refuse = (reason, state) => Object.freeze({
        registered: false,
        reason,
        state: state || "UNAVAILABLE"
    });

    const canonical = canonicalNetwork(network);

    // canonicalNetwork returns non-null ONLY for members of
    // KNOWN_NETWORKS, so this single check carries both
    // questions. A separate isKnownNetwork call here would be
    // unreachable, and CP230's mutation run confirmed it: no
    // input separates the two. The relationship they rest on is
    // asserted directly instead, by R11.
    if (canonical === null) {
        return refuse("NETWORK_NOT_CANONICAL");
    }

    const built = buildValidatorIdentity({
        implementation,
        version,
        network: canonical,
        posture: "PRODUCTION"
    });

    if (!built.valid) {
        return refuse(built.reason);
    }

    // ---- NO "IDENTITY NAMES A DIFFERENT NETWORK" CHECK ----
    //
    // There was one, and CP230's own mutation run showed it was
    // DEAD: buildValidatorIdentity is called above with
    // `network: canonical` and returns that value unchanged, so
    // the comparison could never differ. No fixture could make
    // it fire.
    //
    // Deleted rather than kept. Unreachable defensive code is
    // worse than none: it reads as protection, provides nothing,
    // and the next person to touch this function will trust it.
    // The binding that DOES matter - evidence naming this
    // identity and this network - is checked below and is
    // reachable, which R6 proves in both directions.

    const classified = classifyProductionValidator({
        validator,
        identity: built.identity,
        network: canonical,
        posture: "PRODUCTION",
        evidence
    });

    if (!classified.productionEligible) {
        return refuse(classified.reason, classified.state);
    }

    const written = writeValidatorRecord(
        canonical, validator, "PRODUCTION",
        { identity: built.identity, evidence });

    if (!written.registered) {
        return refuse(written.reason, "AVAILABLE");
    }

    return Object.freeze({
        registered: true,
        reason: "VERIFIED",
        state: "VERIFIED"
    });

}


/**
 * Validates an address FOR a network.
 *
 * The pair, never the address alone: the same string can be
 * well-formed on one chain and meaningless on another, and
 * accepting it without saying which chain it is for is how funds
 * reach an address nobody controls.
 *
 * @returns {{valid: boolean, reason?: string,
 *            network?: string, address?: string}}
 */
export function validateAddress(network, address, options = {}) {

    // The network is judged FIRST. An address cannot be
    // well-formed for a chain that is not supported, and
    // validating it first would answer a question nobody may ask.
    const net = checkNetwork(network, options);

    if (!net.valid) {
        return { valid: false, reason: net.reason };
    }

    const shape = checkAddressShape(address);

    if (!shape.valid) {
        return { valid: false, reason: shape.reason };
    }

    // CP230: the map stores a RECORD, not a bare validator, so
    // the posture that came with it travels with it. Address
    // validation itself does not care about posture - a test
    // validator still answers its own network's question
    // correctly - but everything that decides about PRODUCTION
    // reads the record rather than the function.
    const record = VALIDATORS.get(net.network);

    const validator = record ? record.validator : null;

    if (!validator ||
        typeof validator.isWellFormed !== "function") {

        // Supported but with no validator registered. Fail-closed:
        // a supported network with no way to check its addresses
        // must refuse, not wave them through on the shared shape
        // rules alone.
        return { valid: false, reason: NETWORK_ERROR.NO_VALIDATOR };

    }

    if (!validator.isWellFormed(shape.address)) {
        return { valid: false, reason: NETWORK_ERROR.ADDRESS_CHARSET };
    }

    const canonical = typeof validator.canonicalise === "function"
        ? validator.canonicalise(shape.address)
        : shape.address;

    return {
        valid: true,
        network: net.network,
        address: canonical
    };

}


/**
 * Do two rail identities name the same money?
 *
 * The cross-network replay guard. USDT on one chain is not USDT on
 * another, so a comparison that looked only at the asset would
 * call them equal - which is the confusion CP220 exists to
 * prevent.
 *
 * Own properties only, so a prototype cannot supply either half.
 */
export function sameRail(a, b) {

    const assetA = own(a, "asset");
    const assetB = own(b, "asset");
    const netA = canonicalNetwork(own(a, "network"));
    const netB = canonicalNetwork(own(b, "network"));

    if (assetA !== ASSET || assetB !== ASSET) {
        return false;
    }

    if (netA === null || netB === null) {
        return false;
    }

    return netA === netB;

}


export default canonicalNetwork;
