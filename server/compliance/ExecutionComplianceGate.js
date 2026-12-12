// ============================================================
// EXECUTION COMPLIANCE GATE - CP250
// ============================================================
//
// The question this module answers, and the only one:
//
//     Is this execution permitted by the compliance state
//     AS IT IS NOW?
//
// It performs no execution. It contacts no provider. It moves
// no money, enables no rail, activates no network and creates
// no approval.
//
// ---- THE INVARIANT ----
//
//     Passing compliance when an action is INITIATED must not
//     authorize platform-controlled money movement LATER.
//
// CP249 measured why this matters: CP222 guards the four
// points a user initiates, and nothing guards the two points
// the platform later acts on. A withdrawal created on Monday
// by a compliant user would be submitted on Friday by whoever
// that user is on Friday, and sanctions lists change without
// notice.
//
// ---- WHY THERE IS NO SNAPSHOT, MEASURED ----
//
// Phase 2 asked whether the execution decision should be
// persisted or computed. The measurement settles it, and the
// answer is stronger than "computed":
//
//     NO TABLE ANYWHERE RECORDS A COMPLIANCE DECISION.
//
// `withdrawals` (20 columns), `payment_events` (20),
// `deposit_intents` (10) and `withdrawal_destinations` (7)
// carry not one compliance, KYC, AML, sanctions, eligibility,
// jurisdiction, risk or monitoring column between them. There
// is no evidence store, `loadComplianceRecord` returns null
// for every user, and CP249's decision is time-sensitive by
// construction - `effectiveDecision` takes `now` and can
// return EXPIRED.
//
// So CP250 creates no snapshot, and not merely because none
// is needed. Storing the decision IS the hazard. A column
// holding "compliance: PASS" is a stale authorization waiting
// for an execution path to trust it, and the day sanctions
// change it becomes a lie that money moves on. The absence of
// that column is a safety property, and CP250 preserves it.
//
// ---- HOW A STALE DECISION IS MADE UNUSABLE ----
//
// The gate does not take a decision. It takes EVIDENCE and
// decides at `now`, through CP249's own aggregator. There is
// no verdict parameter to go stale.
//
// A caller MAY also supply a previously-issued verdict, and
// that path is deliberately hostile to itself: the verdict
// must be CP249-branded, and the gate RE-COMPUTES from the
// evidence anyway and refuses if the two disagree. A verdict
// is thereby a cross-check, never an authorization.
//
// ---- IT IS NOT WIRED, AND SAYS SO ----
//
// Both execution paths are unreachable, measured again in
// CP250: `isIngestionConfigured()` false, `depositProvider()`
// null, `isSendAvailable()` false. More than that - no
// production function anywhere writes a withdrawal to
// SUBMITTED. The payout submission path does not exist.
//
// This module is therefore CONTRACT_READY and NOT
// PRODUCTION_EXECUTION_GATED, and `describeExecutionPosture()`
// reports exactly that rather than implying an integration
// that has not happened.

import {
    DECISION,
    satisfies,
    carriesForbiddenField,
    FORBIDDEN_CONCLUSION_FIELDS
} from "./ComplianceDecisionContract.js";

import {
    MONEY_ACTION,
    ALL_MONEY_ACTIONS,
    UNGATED_ACTIONS,
    isMoneyAction,
    aggregateCompliance,
    isIssuedVerdict
} from "./ComplianceDecisionAggregator.js";

import {
    MONITORING_RESULT,
    effectiveResult,
    monitoringPermits
} from "./TransactionMonitoringContract.js";

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;

/**
 * Every decision this gate has issued.
 *
 * Module-private, never exported. CP248's `payoutPermitted`
 * was first a field read and fell to a seven-character object
 * literal; CP249's aggregator was branded from the start
 * because of it. A permission that can be typed is not a
 * permission.
 */
const ISSUED = new WeakSet();

const issue = (value) => {
    const frozen = Object.freeze(value);
    ISSUED.add(frozen);
    return frozen;
};


// ============================================================
// THE ANSWER
// ============================================================

export const EXECUTION = Object.freeze({
    PERMITTED: "PERMITTED",
    REFUSED: "REFUSED"
});

/**
 * Stable refusal reasons.
 *
 * Deliberately coarse on the compliance side. `COMPLIANCE_NOT_
 * SATISFIED` does not say which dimension failed, and there is
 * no SANCTIONS_HIT or KYC_FAILED code anywhere in this file:
 * a refusal reason travels into logs, metrics and sometimes to
 * a caller, and "this user is sanctioned" is not a fact this
 * boundary should broadcast. CP222 reached the same conclusion
 * for its client-facing reasons and this restates it.
 *
 * The codes ARE specific about the platform's own state -
 * whether monitoring ran, whether evidence expired, whether a
 * verdict was stale - because that is operational information
 * about the system rather than about the person.
 */
export const REFUSAL = Object.freeze({
    NOT_AN_OBJECT: "NOT_AN_OBJECT",
    FORBIDDEN_CONCLUSION: "FORBIDDEN_CONCLUSION",
    UNKNOWN_ACTION: "UNKNOWN_ACTION",
    MISSING_SUBJECT: "MISSING_SUBJECT",
    COMPLIANCE_NOT_SATISFIED: "COMPLIANCE_NOT_SATISFIED",
    COMPLIANCE_UNAVAILABLE: "COMPLIANCE_UNAVAILABLE",
    COMPLIANCE_EXPIRED: "COMPLIANCE_EXPIRED",
    COMPLIANCE_REVIEW_REQUIRED: "COMPLIANCE_REVIEW_REQUIRED",
    COMPLIANCE_PENDING: "COMPLIANCE_PENDING",
    VERDICT_NOT_ISSUED: "VERDICT_NOT_ISSUED",
    VERDICT_STALE: "VERDICT_STALE",
    MONITORING_NOT_CLEAR: "MONITORING_NOT_CLEAR",
    MONITORING_UNAVAILABLE: "MONITORING_UNAVAILABLE",
    DESTINATION_OWNERSHIP_NOT_PROVEN:
        "DESTINATION_OWNERSHIP_NOT_PROVEN",
    JURISDICTION_NOT_ESTABLISHED: "JURISDICTION_NOT_ESTABLISHED",
    EVALUATION_FAILED: "EVALUATION_FAILED",
    CLOCK_UNAVAILABLE: "CLOCK_UNAVAILABLE"
});

/**
 * Refusal for each non-PASS compliance decision.
 *
 * Total over CP249's six states, asserted. A state with no
 * mapping would fall through to COMPLIANCE_NOT_SATISFIED,
 * which is safe but unexplainable.
 */
export const REFUSAL_FOR_DECISION = Object.freeze({
    NOT_AVAILABLE: REFUSAL.COMPLIANCE_UNAVAILABLE,
    PENDING: REFUSAL.COMPLIANCE_PENDING,
    FAIL: REFUSAL.COMPLIANCE_NOT_SATISFIED,
    REVIEW_REQUIRED: REFUSAL.COMPLIANCE_REVIEW_REQUIRED,
    EXPIRED: REFUSAL.COMPLIANCE_EXPIRED,
    PASS: null
});

/**
 * Conclusions a caller may never supply to the gate.
 *
 * `providerReady`, `enabled` and `activate` are here on top of
 * CP249's list, because they are the shapes an execution-time
 * caller specifically would reach for.
 */
export const FORBIDDEN_EXECUTION_FIELDS = Object.freeze([
    ...FORBIDDEN_CONCLUSION_FIELDS,
    "providerReady",
    "provider_ready",
    "enabled",
    "activate",
    "activated",
    "permitted",
    "execute",
    "force",
    "skipCompliance",
    "skip_compliance",
    "bypass"
]);


// ============================================================
// WHICH DIMENSIONS AN EXECUTION REQUIRES
// ============================================================

/**
 * Execution points the platform - not the user - initiates.
 *
 * These are the two CP249 measured as ungated. They are the
 * whole reason this module exists: the other four are guarded
 * at the moment the user asks, which is also the moment the
 * decision is made, so there is no gap between check and use.
 */
export const EXECUTION_ACTIONS = Object.freeze([
    MONEY_ACTION.DEPOSIT_CREDIT,
    MONEY_ACTION.WITHDRAWAL_SUBMIT
]);

export function isExecutionAction(value) {
    return EXECUTION_ACTIONS.includes(value);
}

/**
 * Which independent facts each execution requires.
 *
 * Kept as separate booleans rather than one list, because
 * Phase 7's entire point is that they are separate facts:
 * compliance PASS does not imply destination ownership, and
 * ownership does not imply compliance.
 */
export const EXECUTION_REQUIREMENTS = Object.freeze({

    DEPOSIT_CREDIT: Object.freeze({
        compliance: true,
        monitoring: true,
        destinationOwnership: false,
        jurisdiction: true
    }),

    WITHDRAWAL_SUBMIT: Object.freeze({
        compliance: true,
        monitoring: true,
        // Money leaving to an address nobody has proven the
        // user controls is the unrecoverable case. CP248's
        // first RED finding.
        destinationOwnership: true,
        jurisdiction: true
    })

});

export function requirementsFor(action) {
    return own(EXECUTION_REQUIREMENTS, action) || null;
}


// ============================================================
// THE GATE
// ============================================================

/**
 * Decides whether an execution may proceed, now.
 *
 * @param {object} request
 * @param {string} request.action    an EXECUTION_ACTION
 * @param {string} request.subjectId
 * @param {string} request.subjectKind
 * @param {Array}  request.evidence  CP249 compliance records
 * @param {object} [request.monitoring]  a CP249 result record
 * @param {object} [request.ownership]   a CP248 ownership result
 * @param {object} [request.verdict]     optional cross-check
 * @param {object} [options]
 * @param {number} options.now       epoch ms. REQUIRED.
 * @param {Function} [options.ownershipPermits]  CP248's
 *        payoutPermitted, injected so this module stays free
 *        of a payments import. Defaults to a rejector.
 */
export function evaluateExecution(request, options = {}) {

    const refusals = [];
    const add = (reason, detail) =>
        refusals.push(Object.freeze({ reason, detail }));

    const refuse = () =>
        issue({
            outcome: EXECUTION.REFUSED,
            permitted: false,
            refusals: Object.freeze(refusals),
            complianceDecision: null,
            monitoringResult: null,

            // Stated in the output so a consumer reading only
            // the result still learns it. The gate answers a
            // question; it never enables anything.
            enablesExecution: false
        });

    if (request === null || typeof request !== "object" ||
        Array.isArray(request)) {
        add(REFUSAL.NOT_AN_OBJECT, "request must be an object");
        return refuse();
    }

    // Before anything else, so a hostile request never reaches
    // the evidence path at all.
    const conclusion =
        carriesForbiddenField(request, FORBIDDEN_EXECUTION_FIELDS);

    if (conclusion) {
        add(REFUSAL.FORBIDDEN_CONCLUSION,
            `caller supplied "${conclusion}"`);
        return refuse();
    }

    // No clock, no decision. Every freshness question in CP248
    // and CP249 is answered against `now`; without one, an
    // expiring PASS would be indistinguishable from a current
    // one, and the gate must not guess which.
    if (!Number.isFinite(options.now)) {
        add(REFUSAL.CLOCK_UNAVAILABLE,
            "an execution decision requires the current instant");
        return refuse();
    }

    const action = own(request, "action");
    const subjectId = own(request, "subjectId");
    const subjectKind = own(request, "subjectKind");

    if (!isMoneyAction(action) || !isExecutionAction(action)) {
        add(REFUSAL.UNKNOWN_ACTION, "not an execution action");
        return refuse();
    }

    if (typeof subjectId !== "string" || subjectId.trim() === "") {
        add(REFUSAL.MISSING_SUBJECT, "a subject is required");
        return refuse();
    }

    const required = requirementsFor(action);

    if (required === null) {
        add(REFUSAL.UNKNOWN_ACTION, "no requirements are declared");
        return refuse();
    }

    // ---- 1. COMPLIANCE, COMPUTED NOW ----
    //
    // Not read from a column, not taken from the caller, not
    // inherited from the moment the user asked. Computed here,
    // at `now`, from the evidence as it stands.

    let verdict;

    try {
        verdict = aggregateCompliance({
            subjectId,
            subjectKind,
            action,
            evidence: own(request, "evidence")
        }, { now: options.now });
    } catch (error) {
        // A throwing aggregator is an unknown compliance state.
        // Unknown is not PASS.
        add(REFUSAL.EVALUATION_FAILED, "compliance evaluation threw");
        return refuse();
    }

    const decision = own(verdict, "decision");

    // ---- 2. A SUPPLIED VERDICT IS A CROSS-CHECK, NOT A GRANT ----

    const supplied = own(request, "verdict");

    if (supplied !== undefined) {

        if (!isIssuedVerdict(supplied)) {
            add(REFUSAL.VERDICT_NOT_ISSUED,
                "a verdict must come from the compliance aggregator");
            return refuse();
        }

        if (own(supplied, "decision") !== decision) {
            // This is the time-of-check/time-of-use defence in
            // one branch: a verdict computed earlier that no
            // longer matches the present answer is refused,
            // whichever direction it moved.
            add(REFUSAL.VERDICT_STALE,
                "the supplied verdict disagrees with the current " +
                "compliance state");
            return refuse();
        }

    }

    if (required.compliance && !satisfies(decision)) {
        add(own(REFUSAL_FOR_DECISION, decision) ||
            REFUSAL.COMPLIANCE_NOT_SATISFIED,
        "compliance is not satisfied at this instant");
    }

    // ---- 3. MONITORING IS A SEPARATE FACT ----
    //
    // Phase 6. A subject may be KYC PASS and monitoring
    // REVIEW_REQUIRED at the same time. Collapsing those into
    // one answer is how a flagged account gets paid out.

    let monitoringState = MONITORING_RESULT.NOT_AVAILABLE;

    if (required.monitoring) {

        const record = own(request, "monitoring");

        try {
            monitoringState = record === undefined
                ? MONITORING_RESULT.NOT_AVAILABLE
                : effectiveResult(record, { now: options.now });
        } catch {
            monitoringState = MONITORING_RESULT.NOT_AVAILABLE;
        }

        if (monitoringState === MONITORING_RESULT.NOT_AVAILABLE) {
            add(REFUSAL.MONITORING_UNAVAILABLE,
                "no current monitoring result");
        } else if (monitoringState !== MONITORING_RESULT.CLEAR) {
            add(REFUSAL.MONITORING_NOT_CLEAR,
                "monitoring is applying a brake");
        }

    }

    // ---- 4. DESTINATION OWNERSHIP IS A SEPARATE FACT ----
    //
    // Phase 7. Compliance PASS does not imply ownership, and
    // the check is delegated to CP248 rather than re-derived:
    // a second opinion about ownership is a second thing to
    // disagree with the first.

    if (required.destinationOwnership) {

        const permits = typeof options.ownershipPermits === "function"
            ? options.ownershipPermits
            : () => false;

        let proven = false;

        try {
            proven = permits(own(request, "ownership")) === true;
        } catch {
            proven = false;
        }

        if (!proven) {
            add(REFUSAL.DESTINATION_OWNERSHIP_NOT_PROVEN,
                "the destination is not proven to be the " +
                "subject's");
        }

    }

    // ---- 5. JURISDICTION IS A SEPARATE FACT ----
    //
    // Phase 8. The allowlist is empty and CP250 does not
    // invent one. What it proves is narrower and sufficient:
    // ABSENT jurisdiction evidence is not a jurisdiction PASS.
    //
    // The check reads the aggregate's own per-dimension answer
    // rather than a country string from anywhere, so a caller
    // supplying "GB" changes nothing.

    if (required.jurisdiction) {

        const byDimension = own(verdict, "byDimension") || {};
        const jurisdiction = own(byDimension, "JURISDICTION");

        if (!satisfies(jurisdiction)) {
            add(REFUSAL.JURISDICTION_NOT_ESTABLISHED,
                "jurisdiction is not established for this subject");
        }

    }

    if (refusals.length > 0) {
        return refuse();
    }

    return issue({
        outcome: EXECUTION.PERMITTED,
        permitted: true,
        refusals: Object.freeze([]),
        complianceDecision: decision,
        monitoringResult: monitoringState,
        enablesExecution: false
    });

}

/**
 * May this execution proceed?
 *
 * Checks the brand, not a field. A structurally identical
 * literal, a frozen clone, a spread copy and a JSON
 * round-trip are all refused: none of them is a decision this
 * gate reached.
 */
export function executionPermitted(result) {

    if (result === null || typeof result !== "object") {
        return false;
    }

    if (!ISSUED.has(result)) {
        return false;
    }

    return own(result, "outcome") === EXECUTION.PERMITTED &&
        own(result, "permitted") === true;

}

/** True when this object came from evaluateExecution. */
export function isIssuedDecision(value) {
    return value !== null && typeof value === "object" &&
        ISSUED.has(value);
}


// ============================================================
// WIRING STATUS - STATED, NOT IMPLIED
// ============================================================

/**
 * What CP250 built, and what it did NOT wire.
 *
 * The brief was explicit: do not claim execution-time
 * compliance is "implemented" while the execution path is
 * unreachable. These two constants are that distinction, as
 * data rather than as prose.
 */
export const WIRING_STATUS = Object.freeze({
    CONTRACT_READY: "CONTRACT_READY",

    // CP252. A seam is wired into the real production credit
    // path, and the rail that would reach it is still closed.
    // This is deliberately a THIRD status rather than a reuse
    // of either neighbour: CONTRACT_READY would understate the
    // change (the production module now imports the gate), and
    // PRODUCTION_EXECUTION_GATED would overstate it (nothing
    // can reach the gate, so no production execution has been
    // gated).
    WIRED_RAIL_CLOSED: "WIRED_RAIL_CLOSED",

    // Still forbidden. ExecutionIntegrationContract.FORBIDDEN_
    // STATUS names it, and no code path may report it until a
    // real deposit has actually traversed the gate.
    PRODUCTION_EXECUTION_GATED: "PRODUCTION_EXECUTION_GATED"
});

export const EXECUTION_SEAMS = Object.freeze({

    DEPOSIT_CREDIT: Object.freeze({
        status: WIRING_STATUS.WIRED_RAIL_CLOSED,
        seamExists: true,
        seam: "creditPaymentEvent(event, client, deps)",
        module: "server/payments/PaymentCreditProcessor.js",
        injectionPoint:
            "the deps object, which already carries wallet, " +
            "hash and networks",

        // CP252. The production module imports this gate and
        // consults it at step 4.5 - after every payment control
        // and immediately before wallet.credit, the first
        // irreversible step. `wiredBy` and `gateStep` are here
        // so the claim is checkable against the source rather
        // than believed.
        wired: true,
        wiredBy: "CP252",
        gateStep: 4.5,

        // Unchanged, and the reason the status is not
        // PRODUCTION_EXECUTION_GATED: PAYMENT_WEBHOOK_SECRET is
        // unset (the webhook 404s, so no event can exist) and
        // SUPPORTED_DEPOSIT_NETWORKS is empty (a perfect
        // observation is refused NETWORK_UNSUPPORTED). Either
        // barrier alone keeps the path unreachable.
        reachable: false,
        note:
            "EXECUTION_GATE_WIRED_AT_DURABLE_BOUNDARY_" +
            "DEPOSIT_RAIL_NOT_ENABLED"
    }),

    WITHDRAWAL_SUBMIT: Object.freeze({
        status: WIRING_STATUS.CONTRACT_READY,

        // MEASURED, and the stronger of the two findings: no
        // production function anywhere writes a withdrawal to
        // SUBMITTED. PayoutRecoveryWorker looks up; it does not
        // submit. There is no function to wire a gate into.
        seamExists: false,
        seam: null,
        module: null,
        injectionPoint: null,
        wired: false,
        reachable: false,
        note: "PAYOUT_EXECUTION_PROVIDER_ABSENT"
    })

});

/**
 * Wired means a production module consults the gate.
 * Reachable means something can actually call that module.
 *
 * CP252 made one seam wired. Neither seam is reachable, and
 * the two predicates are kept separate precisely so that
 * "wired" can never be read as "live".
 */
export function anySeamWired() {
    return Object.values(EXECUTION_SEAMS).some(
        (s) => s.wired === true);
}

export function anySeamReachable() {
    return Object.values(EXECUTION_SEAMS).some(
        (s) => s.reachable === true);
}

/** What CP250 can say about execution-time compliance today. */
export function describeExecutionPosture() {

    return Object.freeze({
        executionActions: EXECUTION_ACTIONS.length,
        refusalReasons: Object.keys(REFUSAL).length,

        // DERIVED from the seam table, not asserted as a
        // constant. Before CP252 these were literal zeros, and
        // a literal zero is a claim that stops being true the
        // moment somebody wires something - exactly what CP252
        // then did.
        seamsWired: Object.values(EXECUTION_SEAMS)
            .filter((s) => s.wired === true).length,
        seamsReachable: Object.values(EXECUTION_SEAMS)
            .filter((s) => s.reachable === true).length,
        seamsExisting: Object.values(EXECUTION_SEAMS)
            .filter((s) => s.seamExists === true).length,

        // The honest headline. Not "implemented", and never
        // PRODUCTION_EXECUTION_GATED while nothing is
        // reachable.
        status: anySeamWired()
            ? WIRING_STATUS.WIRED_RAIL_CLOSED
            : WIRING_STATUS.CONTRACT_READY,

        executionsPermittedToday: 0,
        snapshotsStored: 0,
        complianceColumnsInSchema: 0,

        monitoringCanPermit: monitoringPermits(),
        gateEnablesExecution: false,
        gateContactsProvider: false,
        gateMovesMoney: false
    });

}

export default {
    EXECUTION,
    REFUSAL,
    REFUSAL_FOR_DECISION,
    FORBIDDEN_EXECUTION_FIELDS,
    EXECUTION_ACTIONS,
    EXECUTION_REQUIREMENTS,
    WIRING_STATUS,
    EXECUTION_SEAMS,
    isExecutionAction,
    requirementsFor,
    evaluateExecution,
    executionPermitted,
    isIssuedDecision,
    anySeamWired,
    anySeamReachable,
    describeExecutionPosture
};
