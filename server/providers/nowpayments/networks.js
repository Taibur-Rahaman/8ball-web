// ============================================================
// NOWPAYMENTS USDT NETWORK MAP (CP390)
// ============================================================
//
// One explicit table from NOWPayments' USDT currency codes to
// this codebase's canonical network identifiers.
//
// ---- WHY A TABLE AND NOT STRING SURGERY ----
//
// "usdttrc20" could be turned into a network by stripping "usdt"
// and upper-casing the rest, which yields "TRC20". That is a
// TOKEN STANDARD, not a chain, and NetworkRegistry refuses it:
// canonicalNetwork("TRC20") returns null, because CP220 asked not
// to collapse TRON with TRC20, Ethereum with ERC20 or BSC with
// BEP20. The registry's comment says why - "TRC20 is a token
// standard: it says how a contract behaves, not which chain it is
// deployed on. A network identifier has to name the CHAIN,
// because that is what decides where funds land and which address
// format is meaningful."
//
// A provider code and a canonical network are therefore two
// different vocabularies, and translating between them is a
// lookup that somebody wrote down, not a transformation.
//
// ---- THE CODES ARE CLAIMED, NOT VERIFIED ----
//
// CP184 rates NOWPayments `I` (INSUFFICIENT_EVIDENCE) on exactly
// this question, because its published asset tables are
// JavaScript-rendered and cannot be read from static
// documentation. api.nowpayments.io is unreachable from the build
// environment. So every key below is UNVERIFIED and is listed in
// config.js's UNVERIFIED_PROVIDER_FACTS.
//
// CP390 requires the table to exist and to be explicit. It does
// not make it true, and a wrong key fails CLOSED: an unmatched
// code resolves to NETWORK_UNRESOLVED, which
// DepositProviderContract refuses with NETWORK_UNRESOLVED before
// it ever reaches the allowlist.
//
// ---- THIS TABLE ACTIVATES NOTHING ----
//
// Mapping a code to "USDT_TRON" says only that the two names
// refer to the same chain. Whether that chain may receive a
// deposit is decided by SUPPORTED_DEPOSIT_NETWORKS in
// config/deposits.js, which is Object.freeze([]) and is not
// touched here. NetworkActivationContract's TOKEN_STANDARD table
// carries the same disclaimer: "It is descriptive, not
// permissive: every entry here is still unsupported, and this
// table enables nothing."

// ---- CP397: CANONICAL DEFINITIONS, NOT THE REGISTRY ----
//
// This used to import from server/payments/NetworkRegistry.js.
// That module also held a bidirectional support predicate which
// read the PAYOUT allowlist, so importing three names from it
// pulled the payout contract, the withdrawal state machine and
// the payout provider into the inbound deposit route's import
// closure - CP394's finding.
//
// The names this file actually needs are pure vocabulary, and
// they now live in a module that imports nothing at all.
import {
    KNOWN_NETWORKS,
    NETWORK_UNRESOLVED,
    canonicalNetwork
} from "../../network/CanonicalNetworkDefinitions.js";


/**
 * NOWPayments currency code -> canonical network identifier.
 *
 * Keys are lower case, which is the form the provider is claimed
 * to use; lookup lower-cases its input so a code arriving in any
 * case still resolves.
 *
 * Two spellings are accepted for Polygon. The chain was renamed
 * from MATIC and providers have carried both; accepting both is a
 * lookup, while guessing at a third would not be.
 */
export const NOWPAYMENTS_USDT_NETWORKS = Object.freeze({
    usdttrc20: "USDT_TRON",
    usdterc20: "USDT_ETHEREUM",
    usdtbsc: "USDT_BSC",
    usdtmatic: "USDT_POLYGON",
    usdtpolygon: "USDT_POLYGON",
    usdtsol: "USDT_SOLANA",
    usdtarb: "USDT_ARBITRUM"
});


/**
 * The reverse direction, for creating a payment.
 *
 * Built from the table above rather than written twice, so the
 * two cannot disagree. Where a canonical network has more than
 * one accepted code, the FIRST declared spelling wins - chosen
 * explicitly because iteration order of a frozen object literal
 * is the declaration order, so "usdtmatic" is what this platform
 * sends for Polygon.
 */
export const CANONICAL_TO_NOWPAYMENTS_CODE = Object.freeze(
    Object.entries(NOWPAYMENTS_USDT_NETWORKS).reduce(
        (accumulator, [code, network]) => {

            if (!Object.prototype.hasOwnProperty.call(
                accumulator, network)) {

                accumulator[network] = code;

            }

            return accumulator;

        },
        {}
    )
);


/**
 * Every canonical network this map can name.
 *
 * Asserted against KNOWN_NETWORKS by the test matrix: a table
 * entry pointing at a network the registry cannot spell is a
 * typo that would otherwise surface as a refused deposit in
 * production.
 */
export const MAPPED_NETWORKS = Object.freeze(
    Object.keys(CANONICAL_TO_NOWPAYMENTS_CODE).sort()
);


/** Own, enumerable properties only. Never inherited. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


/**
 * The canonical network for a NOWPayments pay_currency code.
 *
 * Returns a canonical identifier, or NETWORK_UNRESOLVED.
 *
 * ---- WHY THE SENTINEL AND NOT null ----
 *
 * NETWORK_UNRESOLVED is what DepositProviderContract checks for
 * FIRST, ahead of the allowlist, and it refuses it with its own
 * distinct reason. Returning null would make an unknown code
 * indistinguishable from a missing field and would reach the
 * allowlist check instead, reporting NETWORK_UNSUPPORTED - which
 * says "we know that chain and do not accept it" when the truth
 * is "we could not tell which chain this is". Those need
 * different answers, because the second one is an operator
 * problem.
 *
 * ---- WHY THE RESULT IS RE-CHECKED ----
 *
 * The table's value is passed through canonicalNetwork() rather
 * than trusted. The registry is the authority on what a network
 * identifier is, and a hand-written table is exactly the kind of
 * thing that acquires a typo.
 */
export function networkForPayCurrency(payCurrency) {

    if (typeof payCurrency !== "string") {
        return NETWORK_UNRESOLVED;
    }

    const code = payCurrency.trim().toLowerCase();

    if (code === "") {
        return NETWORK_UNRESOLVED;
    }

    const mapped = own(NOWPAYMENTS_USDT_NETWORKS, code);

    if (typeof mapped !== "string") {
        return NETWORK_UNRESOLVED;
    }

    const canonical = canonicalNetwork(mapped);

    return canonical === null ? NETWORK_UNRESOLVED : canonical;

}


/**
 * The NOWPayments code for a canonical network, or null.
 *
 * Used when ASKING for a payment address, never when reading one.
 * A null here is a configuration fault - this platform cannot
 * request a deposit on a chain it has no code for - and it is
 * reported rather than defaulted, because defaulting would ask
 * for an address on the wrong chain.
 */
export function payCurrencyForNetwork(network) {

    const canonical = canonicalNetwork(network);

    if (canonical === null) {
        return null;
    }

    const code = own(CANONICAL_TO_NOWPAYMENTS_CODE, canonical);

    return typeof code === "string" ? code : null;

}


/** Does the registry know every network this table names? */
export function mapTargetsAreKnown() {
    return MAPPED_NETWORKS.every(
        (network) => KNOWN_NETWORKS.includes(network));
}


export default networkForPayCurrency;
