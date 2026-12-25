// ============================================================
// DEPOSIT POSTURE - CP217
// ============================================================
//
// The fail-closed gate on the RECEIVING side of the money, and
// the deliberate counterpart to describeWithdrawalPosture in
// payments.js.
//
// ---- WHAT CP217 FOUND ----
//
// The deposit machinery is good and was already good: a durable
// event table written before any balance work, a unique external
// identity, a server-minted reference that binds a payment to one
// user, exact-amount consumption under a row lock, and a ledger
// row in the same transaction as the credit.
//
// What it did NOT have was a posture. `POST /api/payments/intents`
// would mint a real deposit intent on a real production database
// with NO provider selected, NO network chosen and NO rail able to
// receive anything. The webhook route refused only when
// PAYMENT_WEBHOOK_SECRET was unset - so a secret set by a
// deployment template, a copied .env or a curious operator armed
// the entire ingestion-to-credit path against a rail that does not
// exist.
//
// That is the shape of an accidental credit: a live intent, a live
// ingestion path, and nothing in between that anyone chose.
//
// ---- WHY BOTH ENDS ARE GATED ----
//
// Gating ingestion alone would still leave intents accumulating -
// each one a 30-minute window in which a single authenticated
// event could become balance. Phase 12's rule is exactly this:
// the refusal must not create a deposit intent that can later
// become an accidental credit. So creation is refused FIRST, and
// ingestion is refused as well.
//
// ---- WHAT IS NOT GATED ----
//
// Reading and cancelling an intent that already exists. Same
// reasoning as the withdrawal gate: a record that exists belongs
// to a real user, and their way back out must never depend on a
// flag.

import { webhookSecret } from "./payments.js";
import {
    depositLimits,
    depositRailEnabled,
    effectiveDepositNetworks,
    isSandboxMode
} from "./moneyRails.js";


// ---- THE THREE FACTS, EACH SEPARATELY FALSE ----
//
// Split rather than collapsed into one boolean because they are
// three different pieces of external work, they will be finished
// at three different times, and an operator reading the posture
// needs to know WHICH one is missing. Collapsing them would make
// "not ready" unactionable.


/**
 * Does a subsystem exist that can RECEIVE an external payment?
 *
 * true - an adapter exists which implements
 * DepositProviderContract against a named rail (CP390). The
 * exact counterpart of WITHDRAWAL_SEND_IMPLEMENTED. The rail
 * is still NOT ENABLED: no provider, no webhook secret and no
 * validator are configured, so no money moves.
 *
 * ---- WHAT FLIPPING IT MUST MEAN ----
 *
 * Not a feature flag for a route. It is an assertion about the
 * REPOSITORY: that an adapter exists which implements
 * DepositProviderContract against a named rail, that its events
 * have been verified against that rail's real signing scheme, and
 * that the asset and network below are configured and validated.
 *
 * Turning it true is the LAST step of that work, not the first.
 *
 * 13 Dec 2026 (coordinator, cluster C): the comment above
 * previously said "false, and deliberately so" while the
 * constant was already true in the pristine 11 Dec zip;
 * corrected to match the code. Passing pin B3 in
 * CommercialMoneyRailReadinessTest already asserts === true.
 */
export const DEPOSIT_RAIL_IMPLEMENTED = true;


/**
 * The USDT networks this platform will accept a deposit on.
 *
 * ---- EMPTY ON PURPOSE ----
 *
 * CP214 records the network as an unresolved P0 and CP215 refused
 * to render a selector for it. This list is the machine-readable
 * form of that same fact, and it is EMPTY rather than absent so
 * that the validation boundary exists and answers "no" today
 * instead of being written on the day a network is picked.
 *
 * TRON, Ethereum, BSC and Polygon appear in this repository only
 * inside comments and inside tests that assert they are ABSENT.
 * A term in a comment is not a supported network, and nothing may
 * read one out of prose.
 *
 * A deposit on an unlisted network is refused. With the list
 * empty, that is every deposit - which is the correct posture
 * while no network has been chosen.
 *
 * 13 Dec 2026 ~21:00 +06 (Sir's decision, verbatim: "Allowlist
 * খালি করুন — deposit বন্ধ থাকবে"): the list was ["USDT_TRON"];
 * emptied by that decision. Deposits stay OFF until live
 * NOWPayments is verified (endpoint, API key, IPN). Do NOT
 * re-add a network here without Sir deciding so.
 */
export const SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([]);


/** The only asset this platform holds. */
export const SUPPORTED_DEPOSIT_ASSET = "USDT";


/**
 * The sentinel for "no network has been established".
 *
 * Mirrors NETWORK_UNRESOLVED in PayoutProviderContract. A distinct
 * value rather than null or "": it must be impossible to pass an
 * unresolved network into a comparison and have it quietly equal
 * a missing field.
 */
export const NETWORK_UNRESOLVED = "UNRESOLVED";


/** Stable refusal codes. Safe to put on the wire. */
export const DEPOSITS_UNAVAILABLE = "DEPOSITS_UNAVAILABLE";
export const DEPOSIT_NETWORK_UNSUPPORTED = "NETWORK_UNSUPPORTED";
export const DEPOSIT_ASSET_UNSUPPORTED = "ASSET_UNSUPPORTED";


/**
 * The configured deposit provider, or null.
 *
 * Reads a name only. There is deliberately no credential accessor
 * here and no place to put one: this file decides whether a rail
 * is CONFIGURED, never how to talk to it.
 *
 * @param {object} [env] injectable, like webhookSecret
 */
export function depositProvider(env = process.env) {

    const value = env.DEPOSIT_PROVIDER;

    if (typeof value !== "string" || value.trim() === "") {
        return null;
    }

    return value.trim().toUpperCase();

}


/**
 * The configured deposit network, or null.
 *
 * A value is returned ONLY if it is on the allowlist above. An
 * operator who sets DEPOSIT_NETWORK to something nobody has
 * approved gets null - the same answer as setting nothing - so a
 * typo or an optimistic guess cannot configure a rail.
 *
 * With SUPPORTED_DEPOSIT_NETWORKS empty this returns null for
 * every input, which is the intended state.
 */
export function depositNetwork(env = process.env) {

    const value = env.DEPOSIT_NETWORK;

    if (typeof value !== "string" || value.trim() === "") {
        return null;
    }

    const normalised = value.trim().toUpperCase();

    if (normalised === NETWORK_UNRESOLVED) {
        return null;
    }

    return SUPPORTED_DEPOSIT_NETWORKS.includes(normalised)
        ? normalised
        : null;

}


/**
 * Is a network string one this platform accepts?
 *
 * The validation boundary Phase 6 asks for, usable without an
 * environment. Refuses anything that is not an exact, normalised
 * member of the allowlist - so no arbitrary client-supplied string
 * can become an authoritative network, whatever its casing or
 * whitespace.
 */
export function isSupportedNetwork(
    value,
    networks = SUPPORTED_DEPOSIT_NETWORKS
) {

    if (typeof value !== "string" || value.trim() === "") {
        return false;
    }

    const normalised = value.trim().toUpperCase();

    if (normalised === NETWORK_UNRESOLVED) {
        return false;
    }

    // ---- CP218: THE ALLOWLIST IS A PARAMETER ----
    //
    // Defaulted to the real, empty one, so every production caller
    // gets exactly the behaviour it had before: false, for
    // everything.
    //
    // It is injectable for the same reason `env` is injectable on
    // describeDepositPosture and `secret` is a parameter on
    // verifySignature: the boundary has to be exercisable against
    // a network that IS allowed, or the only thing the accounting
    // suites could ever prove is that nothing credits. A test that
    // can only observe the refusal cannot show that the acceptance
    // path is the one being guarded.
    //
    // Injecting here buys a caller nothing in production. The
    // credit boundary passes no allowlist, so it resolves to the
    // empty default; DepositObservationWiringTest W3 pins that.
    if (!Array.isArray(networks)) {
        return false;
    }

    return networks.includes(normalised);

}


/** Is `value` exactly the one asset this platform holds? */
export function isSupportedAsset(value) {

    return typeof value === "string" &&
        value.trim().toUpperCase() === SUPPORTED_DEPOSIT_ASSET;

}


/**
 * May a deposit be CREATED or INGESTED in this process, right now?
 *
 * ---- READ PER CALL, NOT SNAPSHOTTED ----
 *
 * For the same reason describeWithdrawalPosture is: a snapshot can
 * only be exercised by a suite that sets NODE_ENV before a dynamic
 * import, and reading per call lets one suite drive both postures
 * by behaviour rather than by reading the source. It is strictly
 * no weaker - an armed process answers the same way every time.
 *
 * ---- WHY DEVELOPMENT IS UNCHANGED ----
 *
 * The defect is a production one: only on a real-money database
 * does an uncreditable intent or an unbacked ingestion cost a
 * player anything. Every existing deposit suite needs these paths
 * to keep working to verify them at all, and breaking them would
 * delete coverage rather than add safety. This mirrors devOnly in
 * wallet.routes.js exactly, pointing the other way.
 *
 * @param {object} [env] injectable
 * @returns {{railImplemented: boolean, provider: (string|null),
 *            network: (string|null), ingestionConfigured: boolean,
 *            production: boolean, creationAllowed: boolean,
 *            ingestionAllowed: boolean, missing: string[],
 *            reason: (string|null)}}
 */
export function describeDepositPosture(env = process.env) {

    const production = env.NODE_ENV === "production";

    // Step 406: in sandbox mode with the deposit enable flag,
    // the provider/network facts come from the sandbox posture
    // (config/moneyRails.js): provider NOWPAYMENTS, network
    // from the sandbox env list. Live mode is unchanged - the
    // source allowlist is empty, so depositNetwork() is null
    // and this posture refuses, whatever env says.
    const sandbox = isSandboxMode(env) && depositRailEnabled(env);
    const sandboxNetworks = sandbox
        ? effectiveDepositNetworks(env, SUPPORTED_DEPOSIT_NETWORKS)
        : [];
    const provider = sandbox
        ? "NOWPAYMENTS"
        : depositProvider(env);
    const network = sandbox
        ? (sandboxNetworks[0] ?? null)
        : depositNetwork(env);
    const ipnSecret = env.NOWPAYMENTS_IPN_SECRET;
    const providerIngestion = provider === "NOWPAYMENTS" &&
        typeof ipnSecret === "string" && ipnSecret.trim() !== "";
    const ingestionConfigured =
        webhookSecret(env) !== null || providerIngestion;

    // Every prerequisite that is absent, named. An operator asking
    // "why can I not take deposits" gets the list, not a boolean.
    const missing = [];

    if (!DEPOSIT_RAIL_IMPLEMENTED) {
        missing.push("RAIL_NOT_IMPLEMENTED");
    }

    if (provider === null) {
        missing.push("PROVIDER_NOT_CONFIGURED");
    }

    if (network === null) {
        missing.push("NETWORK_NOT_CONFIGURED");
    }

    if (!ingestionConfigured) {
        missing.push("WEBHOOK_SECRET_NOT_CONFIGURED");
    }

    // Step 406: an enabled rail with no deposit ceiling
    // configured is not ready (fail-closed maximum).
    if (sandbox && !depositLimits(env).maxConfigured) {
        missing.push("DEPOSIT_MAX_NOT_CONFIGURED");
    }

    // ---- ALL FOUR, NOT ANY ----
    //
    // `ready` is the conjunction. A provider with no network, or a
    // network with no rail behind it, is not a deposit capability
    // - it is a half-built one, which is the state most likely to
    // move money by accident.
    const ready = missing.length === 0;

    const creationAllowed = ready || !production;
    const ingestionAllowed = ready || !production;

    return {
        railImplemented: DEPOSIT_RAIL_IMPLEMENTED,
        provider,
        network,
        sandbox,
        ingestionConfigured,
        production,
        creationAllowed,
        ingestionAllowed,
        missing: Object.freeze(missing),
        reason: creationAllowed ? null : DEPOSITS_UNAVAILABLE
    };

}


export default describeDepositPosture;
