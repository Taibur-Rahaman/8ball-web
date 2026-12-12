import {
    PAYOUT_OUTCOME,
    PAYOUT_FAILURE,
    NETWORK_UNRESOLVED,
    PAYOUT_ASSET
} from "../../payments/PayoutProviderContract.js";

// ============================================================
// MOCK PAYOUT PROVIDER - TEST ONLY, NEVER PRODUCTION
// ============================================================
//
// CP185. A scripted rail, so the contract's shapes and the
// recovery worker's branches can be exercised without a real
// provider existing.
//
// ---- WHY IT LIVES UNDER server/tests/ ----
//
// payoutProvider.js records the reason a stub is dangerous:
// "A stub that returned a fabricated success would be the single
// most dangerous object in this repository: every caller above it
// would record a payout that never happened, and the withdrawal
// would reach PAID with a made-up identifier."
//
// This object is exactly that stub. It returns fabricated
// successes, because that is what a test needs. So it is placed
// where production cannot reach it by accident: nothing under
// server/payments/ or server/wallet/ imports from server/tests/,
// the module inventory scanners census server/payments/ as an
// exact list, and PaymentSecurityScannerTest walks production
// sources only.
//
// CP185's brief offered server/payments/MockPayoutProvider.js or
// "another clearly named mock implementation". This is the second
// option, chosen because a mock inside the production tree would
// make "zero executable submit calls in production" a claim that
// needed an exclusion clause, and a safety count with an
// exception is weaker than one without.
//
// ---- IT CANNOT BECOME THE PRODUCTION PROVIDER ----
//
// Three independent reasons, none of which relies on the others:
//
//   1. resolveProvider() takes no argument, reads no environment
//      and has no branch that can return anything but
//      NullPayoutProvider. PaymentSecurityScannerTest F4c pins
//      the absence of process.env in that file.
//   2. Production code would have to add an import that crosses
//      from server/payments/ into server/tests/ - a line that
//      cannot be written by accident and cannot be set by config.
//   3. The factory below REFUSES to construct when NODE_ENV is
//      "production". Belt and braces, and testable.
//
// ---- IT MOVES NOTHING ----
// No database client, no pool, no wallet, no ledger, no HTTP, no
// credential, no timer, no filesystem. It is a switch statement
// over a script the test wrote.

/** Loud enough to notice in a log or a stack trace. */
export const MOCK_PROVIDER_NAME = "MOCK_NOT_A_REAL_RAIL";

export const MOCK_REFUSAL = "MOCK_PROVIDER_REFUSED_IN_PRODUCTION";

/**
 * The scripted behaviours a test may ask for.
 *
 * Named rather than passed as raw result objects so a test states
 * an INTENT - "this operation times out" - and the mock owns the
 * shape that intent produces. A test that hand-rolled the result
 * could accidentally build one the contract would reject, and
 * then prove nothing.
 */
export const MOCK_SCENARIO = Object.freeze({
    SUBMIT_ACCEPTED: "SUBMIT_ACCEPTED",
    SUBMIT_REJECTED: "SUBMIT_REJECTED",
    SUBMIT_TIMEOUT: "SUBMIT_TIMEOUT",
    LOOKUP_PAID: "LOOKUP_PAID",
    LOOKUP_FAILED: "LOOKUP_FAILED",
    LOOKUP_UNKNOWN: "LOOKUP_UNKNOWN",
    THROW: "THROW"
});

/**
 * A fixed instant, so a result is byte-identical across runs.
 *
 * Deliberately not Date.now(): a test that asserts on a whole
 * result object cannot do so if one field moves. Tests that care
 * about ordering pass their own.
 */
export const MOCK_INSTANT = "2026-01-31T12:00:00.000Z";

const coded = (message, code) => {
    const error = new Error(message);
    error.code = code;
    return error;
};

/**
 * Builds a scripted rail.
 *
 * @param {object} [options]
 * @param {object} [options.script] operationId -> MOCK_SCENARIO,
 *   plus an optional `default`.
 * @param {string} [options.instant] timestamp for every result.
 * @param {object} [env] injectable, so the production refusal
 *   below is testable without mutating the real process.
 * @returns {object} frozen, satisfying the provider contract
 */
export function createMockPayoutProvider(options = {}, env = process.env) {

    // ---- THE THIRD GUARD ----
    //
    // Nothing should ever reach this. It exists so that if
    // something does, it fails loudly at construction rather than
    // quietly returning a fabricated PAID on a host holding real
    // balances.
    if (env.NODE_ENV === "production") {
        throw coded(
            "MockPayoutProvider must never be constructed in " +
            "production.",
            MOCK_REFUSAL);
    }

    const {
        script = {},
        instant = MOCK_INSTANT
    } = options;

    // Every call, recorded - so a test can assert what was NOT
    // called, which is how "the worker never submits" is a
    // measurement rather than an assumption.
    const calls = { submit: [], lookup: [], status: [] };

    const scenarioFor = (operationId) =>
        Object.prototype.hasOwnProperty.call(script, operationId)
            ? script[operationId]
            : script.default;

    const reference = (operationId) =>
        `mockref_${operationId}`;

    const txId = (operationId) => `mocktx_${operationId}`;

    return Object.freeze({

        name: MOCK_PROVIDER_NAME,

        // True so the recovery worker proceeds past its
        // no-rail short circuit. This is a property of the
        // OBJECT, not of the repository: resolveProvider() still
        // returns NullPayoutProvider, whose implemented is false.
        implemented: true,

        /** Test-only marker. Production has no equivalent. */
        isMock: true,

        calls,

        submit(request) {

            calls.submit.push(request);

            const scenario = scenarioFor(
                request && request.operationId);

            if (scenario === MOCK_SCENARIO.THROW) {
                throw coded("mock transport failure",
                    PAYOUT_FAILURE.UNAVAILABLE);
            }

            if (scenario === MOCK_SCENARIO.SUBMIT_REJECTED) {

                // A DETERMINISTIC rejection: the rail refused
                // before taking the request, so FAILED is honest.
                return {
                    outcome: PAYOUT_OUTCOME.FAILED,
                    operationId: request.operationId,
                    provider: MOCK_PROVIDER_NAME,
                    providerReference: null,
                    submittedAt: null
                };

            }

            if (scenario === MOCK_SCENARIO.SUBMIT_TIMEOUT) {

                // AMBIGUOUS. UNKNOWN, never FAILED - the request
                // may have been received and acted on.
                return {
                    outcome: PAYOUT_OUTCOME.UNKNOWN,
                    operationId: request.operationId,
                    provider: MOCK_PROVIDER_NAME,
                    providerReference: null,
                    submittedAt: null
                };

            }

            // Accepted. SUBMITTED, and deliberately never PAID:
            // a rail accepting a request has settled nothing.
            return {
                outcome: PAYOUT_OUTCOME.SUBMITTED,
                operationId: request.operationId,
                provider: MOCK_PROVIDER_NAME,
                providerReference: reference(request.operationId),
                submittedAt: instant
            };

        },

        lookup(operationId) {

            calls.lookup.push(operationId);

            const scenario = scenarioFor(operationId);

            if (scenario === MOCK_SCENARIO.THROW) {
                throw coded("mock transport failure",
                    PAYOUT_FAILURE.TIMEOUT);
            }

            if (scenario === MOCK_SCENARIO.LOOKUP_PAID) {

                return {
                    outcome: PAYOUT_OUTCOME.PAID,
                    operationId,
                    providerReference: reference(operationId),
                    providerTxId: txId(operationId),
                    observedAt: instant,
                    failureCode: null
                };

            }

            if (scenario === MOCK_SCENARIO.LOOKUP_FAILED) {

                return {
                    outcome: PAYOUT_OUTCOME.FAILED,
                    operationId,
                    providerReference: reference(operationId),
                    providerTxId: null,
                    observedAt: instant,
                    failureCode: PAYOUT_FAILURE.DESTINATION_REJECTED
                };

            }

            // The default is UNKNOWN, and that is the safe
            // default: a mock that answered PAID unless told
            // otherwise would make every unconfigured test assert
            // a settlement.
            return {
                outcome: PAYOUT_OUTCOME.UNKNOWN,
                operationId,
                providerReference: null,
                providerTxId: null,
                observedAt: instant,
                failureCode: null
            };

        },

        status(providerReference) {

            calls.status.push(providerReference);

            return {
                outcome: PAYOUT_OUTCOME.UNKNOWN,
                providerReference: providerReference || "unknown",
                providerTxId: null,
                observedAt: instant,
                failureCode: null
            };

        }

    });

}

/**
 * A request shaped for the mock.
 *
 * network is NETWORK_UNRESOLVED on purpose - it is the value that
 * proves a fixture cannot become a production payout, because
 * isLiveSubmittable() refuses it.
 */
export function mockPayoutRequest(overrides = {}) {

    return {
        operationId: "11111111-1111-4111-8111-111111111111",
        userId: "22222222-2222-4222-8222-222222222222",
        amount: 10_000_000,
        currency: PAYOUT_ASSET,
        destinationId: "33333333-3333-4333-8333-333333333333",
        network: NETWORK_UNRESOLVED,
        asset: PAYOUT_ASSET,
        ...overrides
    };

}

export default createMockPayoutProvider;
