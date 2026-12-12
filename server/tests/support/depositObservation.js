// ============================================================
// DEPOSIT OBSERVATION TEST SUPPORT - CP218
// ============================================================
//
// CP218 wired the provider-independent deposit contract into the
// durable credit boundary. The contract refuses every network,
// because SUPPORTED_DEPOSIT_NETWORKS is empty and no chain has
// been chosen.
//
// ---- WHY A TEST NETWORK EXISTS AT ALL ----
//
// With the real allowlist, the only thing any accounting suite
// could ever observe is a refusal. That would delete the coverage
// that proves the ACCEPTANCE path is correct - one credit, one
// ledger row, the right beneficiary, the right amount - and a
// boundary only ever seen refusing has not been shown to be the
// thing doing the guarding.
//
// So the suites inject an allowlist containing one network that
// exists nowhere else. It is not a chain. It cannot be configured:
// depositNetwork() reads the real constant, so setting
// DEPOSIT_NETWORK=TESTNET in any environment still returns null.
//
// ---- WHAT THIS DOES NOT DO ----
//
// It does not mock, stub or replace the contract. `forTests` below
// passes the REAL creditPaymentEvent through with one extra
// argument; every rule the contract enforces still runs, over the
// same stored row, in the same order. Only the membership of the
// network allowlist differs.
//
// Not a *Test.js file, so the runner does not execute it.

/**
 * The network these suites pretend has been approved.
 *
 * Deliberately not the name of any real chain. If this string ever
 * appears in production configuration it is a bug, and
 * DepositObservationWiringTest W4 asserts it appears in no
 * production file.
 */
export const TEST_NETWORK = "TESTNET";

/** The injected allowlist. One entry, and nothing real. */
export const TEST_NETWORKS = Object.freeze([TEST_NETWORK]);

/**
 * Wraps the REAL credit function with the test allowlist.
 *
 * @param {Function} creditPaymentEvent the production function,
 *   imported by the suite after redirectProcessToScratch
 */
export const forTests = (creditPaymentEvent) =>
    (event, client) =>
        creditPaymentEvent(event, client, {
            networks: TEST_NETWORKS,

            // ---- CP252 ----
            //
            // Added so that every suite already using `forTests`
            // keeps reaching the acceptance path after the
            // execution gate was wired in. It supplies GENUINE
            // evidence and lets the real gate decide; it cannot
            // fabricate a permission.
            compliance: permittingCompliance()
        });

/**
 * The columns an authentic, finalised observation needs, as they
 * are stored by migration 019.
 *
 * Suites build fixture rows with these so their events look like
 * what the webhook route actually writes after verifying a
 * signature. A fixture that omits them is refused by the contract,
 * which is the correct answer and is asserted directly rather than
 * worked around.
 */
export const AUTHENTIC = Object.freeze({
    network: TEST_NETWORK,
    finalised: true,
    signatureVerified: true
});


// ============================================================
// CP252: THE COMPLIANCE INJECTION
// ============================================================
//
// CP252 wired CP250's execution gate into the durable credit
// boundary. The production gate refuses everything, because no
// compliance evidence store exists - so with it alone, the only
// thing any accounting suite could observe is a refusal, and
// the coverage proving the ACCEPTANCE path is correct would be
// deleted rather than protected.
//
// That is the same argument, and the same remedy, as
// TEST_NETWORKS above: inject through the existing deps seam so
// the acceptance path stays reachable.
//
// ---- IT CANNOT FAKE A DECISION ----
//
// `executionPermitted` checks a module-private brand inside
// CP250. This helper therefore cannot return `{permitted:
// true}`; it has to build GENUINE evidence and let the real
// gate decide. Every rule CP249 and CP250 enforce still runs.
//
// ---- IT CANNOT LEAK INTO PRODUCTION ----
//
// Nothing here is imported by any production module, the
// subject is a fixed test string, and the production default
// remains `productionExecutionGate`, which supplies an empty
// evidence set.

import {
    DECISION,
    ALL_DIMENSIONS,
    REQUIRED_PROVENANCE,
    FRESHNESS_POLICY,
    FRESHNESS_REQUIREMENT,
    dimensionApplies
} from "../../compliance/ComplianceDecisionContract.js";

import {
    MONITORING_RESULT
} from "../../compliance/TransactionMonitoringContract.js";

import {
    evaluateExecution
} from "../../compliance/ExecutionComplianceGate.js";

/** A fixed instant, so freshness is deterministic. */
export const TEST_NOW = Date.parse("2026-09-23T00:00:00.000Z");

const OBSERVED_AT = "2026-09-01T00:00:00.000Z";
const EXPIRES_AT = "2027-01-01T00:00:00.000Z";

/** One genuine PASS record for a dimension, for a subject. */
export function complianceEvidence(subjectId, dimension, over = {}) {

    const record = {
        dimension,
        subjectId,
        subjectKind: "INDIVIDUAL",
        decision: DECISION.PASS,
        provenance: REQUIRED_PROVENANCE[dimension],
        source: "test-verifier",
        observedAt: OBSERVED_AT
    };

    if (FRESHNESS_POLICY[dimension].requirement ===
        FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED) {
        record.expiresAt = EXPIRES_AT;
    }

    return { ...record, ...over };

}

/** A complete, genuinely passing evidence set for a subject. */
export function passingEvidence(subjectId) {
    return ALL_DIMENSIONS
        .filter((d) => dimensionApplies(d, "INDIVIDUAL"))
        .map((d) => complianceEvidence(subjectId, d));
}

/** A genuine, current, CLEAR monitoring result for a subject. */
export function clearMonitoring(subjectId) {
    return {
        resultId: `result-${subjectId}`,
        eventId: `event-${subjectId}`,
        subjectId,
        result: MONITORING_RESULT.CLEAR,
        source: "test-monitor",
        provenance: "VENDOR_SCREENING",
        observedAt: OBSERVED_AT
    };
}

/**
 * A compliance dep that PERMITS, by supplying real evidence.
 *
 * `over` lets a suite degrade exactly one thing - a dimension's
 * decision, the clock, the monitoring result - and watch the
 * gate refuse for that reason and no other.
 */
export const permittingCompliance = (over = {}) =>
    ({ intent }) => {

        const subjectId = String(intent?.user_id ?? "");

        return evaluateExecution({
            action: "DEPOSIT_CREDIT",
            subjectId,
            subjectKind: "INDIVIDUAL",
            evidence: over.evidence
                ? over.evidence(subjectId)
                : passingEvidence(subjectId),
            // `hasOwnProperty`, not `=== undefined`: a suite
            // that wants to test ABSENT monitoring passes
            // `{ monitoring: undefined }`, and a default keyed on
            // `=== undefined` would silently hand it a CLEAR
            // result instead - testing the opposite of what was
            // asked for.
            monitoring: Object.prototype.hasOwnProperty.call(
                over, "monitoring")
                ? over.monitoring
                : clearMonitoring(subjectId)
        }, { now: over.now ?? TEST_NOW });

    };

/**
 * The REAL credit function with the test allowlist AND a
 * permitting compliance dep.
 *
 * Both injections go through the same `deps` object the
 * production signature already has.
 */
export const forTestsWithCompliance = (creditPaymentEvent, over = {}) =>
    (event, client) =>
        creditPaymentEvent(event, client, {
            networks: TEST_NETWORKS,
            compliance: permittingCompliance(over)
        });
