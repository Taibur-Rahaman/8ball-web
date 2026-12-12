// ============================================================
// CANONICAL NETWORK DEFINITIONS (CP397)
// ============================================================
//
// THE one source of truth for which networks this codebase can
// NAME, and for turning a written name into a canonical one.
//
// ---- WHY THIS MODULE EXISTS ----
//
// It used to live inside server/payments/NetworkRegistry.js,
// alongside a BIDIRECTIONAL support predicate that imported both
// the deposit and the payout allowlist. That made the payout
// contract, the withdrawal state machine and the payout provider
// part of the import closure of the INBOUND deposit route -
// CP394's finding. The deposit path only ever needed
// canonicalNetwork() and KNOWN_NETWORKS, neither of which has
// anything to do with payouts.
//
// So the pure vocabulary moved here, and the two DIRECTIONAL
// registries sit above it:
//
//     CanonicalNetworkDefinitions   (this file - names only)
//            |
//            +-- DepositNetworkRegistry  (+ deposit allowlist)
//            +-- PayoutNetworkRegistry   (+ payout allowlist)
//
// ---- WHAT THIS FILE MUST NEVER IMPORT ----
//
// Either registry. Any allowlist. Any provider. Any state
// machine. Any wallet, ledger, settlement or database module.
// It has NO imports at all, which is the cheapest possible proof
// of that and is asserted by the boundary tests.
//
// ---- KNOWN IS NOT SUPPORTED ----
//
// This file answers "can we spell it". Whether a network may
// receive a deposit, or send a payout, is a different question
// with a different owner and a different answer per direction.
// Nothing here activates anything, and there is deliberately no
// allowlist in this file to activate.
//
// ---- MOVED VERBATIM ----
//
// The definitions and their reasoning are CP220's, carried across
// unchanged. No network was added, removed or renamed; no value,
// order or normalisation behaviour changed. CP397 moved text, it
// did not rewrite it.


/** The only asset this platform holds. */
export const ASSET = "USDT";


/**
 * Canonical network identifiers this codebase can NAME.
 *
 * ---- THE SHAPE, AND WHY ----
 *
 * `USDT_<CHAIN>`, not `<CHAIN>` and not the token standard.
 *
 * CP220 asks not to collapse TRON with TRC20, Ethereum with ERC20,
 * or BSC with BEP20 - and the reason is that they are answers to
 * different questions. TRC20 is a token standard: it says how a
 * contract behaves, not which chain it is deployed on. A network
 * identifier has to name the CHAIN, because that is what decides
 * where funds land and which address format is meaningful.
 *
 * So the canonical form names the asset and the chain, and the
 * token standard appears nowhere. If a future rail genuinely needs
 * the standard - two USDT contracts on one chain, say - it is
 * added then, with the reason recorded, and not guessed at now.
 *
 * ---- NAMING ONE ENABLES NOTHING ----
 *
 * Every identifier below is KNOWN and NOT SUPPORTED. The
 * allowlists are empty, they live in the two registries above
 * this file, and this list is not one of them.
 */
export const KNOWN_NETWORKS = Object.freeze([
    "USDT_TRON",
    "USDT_ETHEREUM",
    "USDT_BSC",
    "USDT_POLYGON",
    "USDT_SOLANA",
    "USDT_ARBITRUM"
]);


/**
 * The sentinel for "no network has been established".
 *
 * Distinct from null, "" and any canonical name: it must be
 * impossible to pass an unresolved network into a comparison and
 * have it quietly equal a missing field, and equally impossible
 * for it to be mistaken for a chain.
 */
export const NETWORK_UNRESOLVED = "UNRESOLVED";


/**
 * The canonical form of a network name, or null.
 *
 * ---- NORMALISATION IS EXPLICIT ----
 *
 * Trim, then upper-case, then check against the known set. Both
 * steps are stated rather than implied, because a rule nobody
 * wrote down is a rule two call sites will implement differently -
 * which is exactly what CP220 found between the two allowlists.
 *
 * Returns null for anything not KNOWN. A network this codebase
 * cannot spell is not a network, whatever an environment variable
 * says.
 */
export function canonicalNetwork(value) {

    if (typeof value !== "string") {
        return null;
    }

    const trimmed = value.trim();

    if (trimmed === "") {
        return null;
    }

    const upper = trimmed.toUpperCase();

    if (upper === NETWORK_UNRESOLVED) {
        return null;
    }

    return KNOWN_NETWORKS.includes(upper) ? upper : null;

}


/** Is this a canonical identifier this codebase knows? */
export function isKnownNetwork(value) {
    return canonicalNetwork(value) !== null;
}


export default canonicalNetwork;
