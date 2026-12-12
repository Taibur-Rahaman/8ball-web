import { loadEnvFile } from "./loadEnvFile.js";

loadEnvFile();

// ============================================================
// PAYMENT INGESTION CONFIGURATION - PROVISIONAL
// ============================================================
//
// One value: the shared secret the webhook signature is verified
// against.
//
// ---- WHY THIS IS NOT required() ----
// config/auth.js:14-30 throws at import time for a missing token
// secret, and that is right there: a server with no signing key
// cannot authenticate anyone and must not boot.
//
// This is a different situation. No payment provider has been
// chosen, so no deployment has this value, and making it
// mandatory would stop every existing environment from starting
// in order to protect an endpoint nobody is calling yet. The
// fail-fast contract is kept where it belongs instead - the
// endpoint FAILS CLOSED without it:
//
//     secret absent -> the route answers 404
//     secret present -> every request must carry a valid
//                       signature over the exact raw bytes
//
// There is no third state. Nothing is ever ingested unverified,
// and a deployment that forgets the secret gets an endpoint that
// does not exist rather than one that trusts everybody.
//
// ---- WHY 404 AND NOT 503 ----
// Following the devOnly convention in wallet.routes.js:39-50: an
// endpoint that cannot work should not advertise that it is
// there. 503 tells a scanner it found a payment endpoint that is
// temporarily down and worth returning to.
//
// ---- THE NAME IS DELIBERATELY PROVIDER-NEUTRAL ----
// PAYMENT_WEBHOOK_SECRET names the FUNCTION, not a rail. When a
// provider is chosen it will bring its own dialect - header name,
// hex or base64, prefix, timestamp in the signed payload, key
// rotation - and that adapter is where a provider-specific
// binding belongs. Naming one here would bake a guess into the
// core boundary. The real binding is intentionally deferred.
//
// Development and test use this directly. It is not a long-term
// production credential and should not be treated as one.

/**
 * The configured signing secret, or null.
 *
 * Read through a function rather than exported as a constant so
 * tests can set the variable and observe the change without
 * module-load ordering games - the same reason
 * deployment.js takes `env` as a parameter throughout.
 *
 * @param {object} [env]
 * @returns {string|null}
 */
export function webhookSecret(env = process.env) {

    const value = env.PAYMENT_WEBHOOK_SECRET;

    if (typeof value !== "string" || value.trim() === "") {
        return null;
    }

    return value;

}


/**
 * Is payment ingestion configured at all?
 *
 * @param {object} [env]
 * @returns {boolean}
 */
export function isIngestionConfigured(env = process.env) {

    return webhookSecret(env) !== null;

}


/**
 * Header carrying the signature.
 *
 * Provider-neutral and lower-case, matching how Node normalises
 * incoming headers. A real provider will use its own name; that
 * mapping is the adapter's job, not this file's.
 */
export const SIGNATURE_HEADER = "x-payment-signature";


// ============================================================
// CAN A RESERVATION EVER BE COMPLETED?  - CP179
// ============================================================
//
// CP178 finding WD-1. POST /api/payments/withdrawals is mounted
// and live. It moves a user's funds available -> locked and
// records the request. Nothing in this repository can then send
// those funds anywhere: a repository-wide search for a writer of
// SUBMITTING, SUBMITTED, PAID, FAILED or REVIEW_REQUIRED returns
// the state CONSTANTS, the active-request query and the
// reconciliation holding set, and no UPDATE at all. Migration 012
// built the schema for the lifecycle; no code drives it.
//
// The funds are not lost - the owner can cancel and get them back
// - but a player can be shown a request that succeeds and then
// waits forever. That is the defect this constant closes.
//
// ---- WHY A SOURCE CONSTANT AND NOT AN ENVIRONMENT VARIABLE ----
//
// An env var would make the safety of a real-money deployment
// depend on a string being absent from a file nobody reads. The
// failure mode is silent and one-directional: a stray
// WITHDRAWALS_ENABLED=1 copied between environments opens the
// route on a host holding real balances, and nothing says so.
//
// A constant in reviewed source cannot be set by accident. It is
// changed by an edit, in a diff, next to this comment - and
// WithdrawalSafetyGateTest asserts it is false, so flipping it
// turns a suite red until somebody deliberately updates the test
// as well. Two acts, both visible. That is the intended cost.
//
// ---- WHAT FLIPPING IT MUST MEAN ----
//
// This is not a feature flag for the ROUTE. It is an assertion
// about the REPOSITORY: that a subsystem exists which can carry a
// reservation to a terminal state and account for it. Setting it
// true without one re-opens WD-1 exactly as CP178 found it.
//
// Turning it true is the LAST step of that work, not the first.

/**
 * Does a subsystem exist that can complete a reservation?
 *
 * false, and deliberately so. See the note above.
 */
// ---- TRUE: THE MANUAL RAIL ----
//
// The subsystem that carries a reservation to a terminal state is
// server/payments/WithdrawalReviewService.js, driven from the admin
// panel: take -> REVIEW_REQUIRED, then PAID (with the on-chain tx
// hash as evidence) or FAILED (funds released). Every balance
// movement runs through WithdrawalSettlementService under the row
// lock. There is still no automated payout provider -
// payoutProvider.js keeps returning the Null provider, so the
// recovery worker stays idle - and that is intended: nothing but a
// named operator moves a player's money off the platform.
export const WITHDRAWAL_SEND_IMPLEMENTED = true;


/**
 * Stable code for a refusal to CREATE a withdrawal.
 *
 * Re-exported into WITHDRAWAL_ERROR so the route's refusal
 * vocabulary stays in one place - this file owns the fact, that
 * object owns the taxonomy.
 */
export const WITHDRAWALS_UNAVAILABLE = "WITHDRAWALS_UNAVAILABLE";


/**
 * May a withdrawal be CREATED in this process, right now?
 *
 * ---- ONLY CREATION ----
 * Cancellation is deliberately NOT gated. A reservation that
 * already exists holds a real user's funds, and the owner's way
 * back must never depend on a flag - gating release would strand
 * the exact money this gate exists to protect.
 *
 * ---- WHY DEVELOPMENT IS UNCHANGED ----
 * The defect is a production one: it is only on a real-money
 * database that an uncompletable reservation costs a player
 * anything. Local development and every existing suite need the
 * reservation path to keep working to verify it at all, and
 * breaking them would delete coverage rather than add safety.
 * This mirrors devOnly in wallet.routes.js:39 exactly, pointing
 * the other way.
 *
 * ---- WHY THIS IS READ PER CALL ----
 * devOnly snapshots NODE_ENV into a module constant at load, and
 * that is right there: those endpoints must be shut before a
 * route is reachable, and start-production.js arms the
 * environment before a single line of server code loads.
 *
 * This is read per call instead, for a reason that is about
 * testability rather than safety. A snapshot can only be
 * exercised by a suite that sets NODE_ENV before a dynamic
 * import - the hoisting trap documented in start-production.js
 * that WalletApiSecurityTest hit on its first run. Reading it
 * here lets one suite drive both postures directly, so the
 * production refusal is proven by behaviour and not only by
 * reading the source. It is strictly no weaker: an armed process
 * answers the same way on every call.
 *
 * @param {object} [env] - injectable, like webhookSecret above.
 * @returns {{sendImplemented: boolean, production: boolean,
 *            creationAllowed: boolean, reason: (string|null)}}
 */
export function describeWithdrawalPosture(env = process.env) {

    const production = env.NODE_ENV === "production";

    const creationAllowed =
        WITHDRAWAL_SEND_IMPLEMENTED || !production;

    return {
        sendImplemented: WITHDRAWAL_SEND_IMPLEMENTED,
        production,
        creationAllowed,
        reason: creationAllowed ? null : WITHDRAWALS_UNAVAILABLE
    };

}
