// ============================================================
// COMPLIANCE DECISION AGGREGATOR - CP249
// ============================================================
//
// Turns per-dimension evidence into one answer about one money
// action, and fails closed at every step.
//
// ---- IT DOES NOT REPLACE CP222 ----
//
// `EligibilityService.requireRealMoneyEligibility` is and
// remains THE guard the money routes call (CP222's four, plus
// challenge entry and shop purchase since the launch P0 fix).
// CP249 adds no call site to any of them, because a boundary that
// exists in two places is one that will eventually disagree
// with itself, and the place it disagrees is the place money
// moves.
//
// This module is what that guard would consult once compliance
// evidence exists. Today it answers NOT_AVAILABLE for every
// subject, which is the same refusal CP222 already returns -
// so wiring it in changes no behaviour, and NOT wiring it in
// changes no behaviour either. It is therefore left unwired,
// the way `PaymentCreditProcessor` sat unwired before a rail
// existed, and the seam is named so the future integration has
// exactly one place to call.
//
// ---- THE AGGREGATION RULE ----
//
//     PASS only if EVERY required dimension is PASS.
//
// Everything else refuses, and the refusals are ordered by
// what the operator should do about them rather than by
// severity:
//
//     FAIL             a finding about the subject; stop
//     REVIEW_REQUIRED  a human owes an answer
//     EXPIRED          evidence existed and went stale
//     PENDING          a vendor owes an answer
//     NOT_AVAILABLE    nothing was ever established
//
// FAIL outranks everything: one failed sanctions screen is not
// softened by twelve passes, and an aggregate that reported
// PENDING because some other dimension was also incomplete
// would bury the one answer that matters.
//
// ---- A CALLER CANNOT SHORT-CIRCUIT IT ----
//
// `allPassed: true` and `compliancePassed: true` are refused
// by name, as are twenty-odd variants, and the request is
// rejected before the evidence loop runs. Inherited properties
// are refused. Null-prototype objects are handled without
// throwing. A result cannot be forged: `moneyMovementPermitted`
// checks a module-private WeakSet, not a field.
//
// ---- PURE ----
//
// Imports the CP249 decision contract and nothing else. No
// database, no network, no filesystem, no environment, no
// clock of its own.

import {
    DECISION,
    ALL_DECISIONS,
    DIMENSION,
    ALL_DIMENSIONS,
    SUBJECT_KIND,
    UNEVALUABLE_DIMENSIONS,
    CP222_ENFORCED_DIMENSIONS,
    dimensionApplies,
    isDimension,
    isDecision,
    satisfies,
    effectiveDecision,
    carriesForbiddenField,
    FORBIDDEN_CONCLUSION_FIELDS
} from "./ComplianceDecisionContract.js";

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;

/**
 * Every verdict this module has issued.
 *
 * Module-private and never exported. CP248 learned this the
 * hard way: `payoutPermitted` was first written as a field
 * read and fell to a seven-character object literal. A verdict
 * that can be typed is not a verdict.
 */
const ISSUED = new WeakSet();

const issue = (verdict) => {
    const frozen = Object.freeze(verdict);
    ISSUED.add(frozen);
    return frozen;
};


// ============================================================
// MONEY ACTIONS
// ============================================================
//
// The six user-initiated actions already gated (CP222's four
// plus CHALLENGE_ENTRY / SHOP_PURCHASE, launch P0), plus the
// two platform-execution actions it does not.
//
// ---- THE TWO CP249 MEASURED AS UNGATED ----
//
// The guard covers the points a USER initiates. It does not
// guard the two points the PLATFORM later acts on:
//
//   DEPOSIT_CREDIT      PaymentCreditProcessor, reached from
//                       a provider webhook, not from the user
//   WITHDRAWAL_SUBMIT   the payout submission, reached from a
//                       worker, not from the user
//
// Measured: neither `PaymentCreditProcessor`,
// `PaymentEventIngestion`, `WithdrawalService`,
// `PayoutRecoveryWorker` nor `payoutProvider` contains any
// reference to eligibility or compliance.
//
// That matters because compliance at initiation is not
// compliance at execution. A withdrawal created on Monday by a
// compliant user and submitted on Friday is submitted by
// whoever that user is on Friday, and sanctions lists change
// without notice.
//
// ---- WHY THIS IS A FINDING AND NOT A PATCH ----
//
// Both paths are currently UNREACHABLE, and that was measured
// too: `isIngestionConfigured()` is false, `depositProvider()`
// is null, `isSendAvailable()` is false, and
// `NullPayoutProvider.submit()` throws
// PAYOUT_PROVIDER_NOT_IMPLEMENTED. No credit can arrive and no
// payout can be submitted, so there is nothing to gate yet.
//
// Naming the actions here, with no call site, is what makes
// the gap visible to the integration that will build those
// paths - rather than editing a live gate to guard a code path
// that does not exist.

export const MONEY_ACTION = Object.freeze({

    // ---- gated by CP222 today ----
    DEPOSIT_INTENT: "DEPOSIT_INTENT",
    WITHDRAWAL_CREATE: "WITHDRAWAL_CREATE",
    MATCH_ENTRY: "MATCH_ENTRY",
    TOURNAMENT_ENTRY: "TOURNAMENT_ENTRY",
    // ---- gated since the launch P0 fix (Lane 8 F1/F2) ----
    CHALLENGE_ENTRY: "CHALLENGE_ENTRY",
    SHOP_PURCHASE: "SHOP_PURCHASE",

    // ---- named by CP249, ungated, currently unreachable ----
    DEPOSIT_CREDIT: "DEPOSIT_CREDIT",
    WITHDRAWAL_SUBMIT: "WITHDRAWAL_SUBMIT"

});

export const ALL_MONEY_ACTIONS = Object.freeze(
    Object.keys(MONEY_ACTION));

/**
 * The actions a route/socket guard already calls
 * requireRealMoneyEligibility for: CP222's original four plus
 * CHALLENGE_ENTRY and SHOP_PURCHASE (launch P0, Lane 8 F1/F2).
 * The export name is kept - suites and the execution gate read
 * it as "user-initiated, guarded at request time".
 */
export const CP222_GATED_ACTIONS = Object.freeze([
    MONEY_ACTION.DEPOSIT_INTENT,
    MONEY_ACTION.WITHDRAWAL_CREATE,
    MONEY_ACTION.MATCH_ENTRY,
    MONEY_ACTION.TOURNAMENT_ENTRY,
    MONEY_ACTION.CHALLENGE_ENTRY,
    MONEY_ACTION.SHOP_PURCHASE
]);

/**
 * Actions with no compliance gate, and where one would go.
 *
 * `reachable: false` is the measurement that makes the gap
 * safe today. If either becomes true while `gated` is still
 * false, money can move without a compliance decision.
 */
export const UNGATED_ACTIONS = Object.freeze({

    DEPOSIT_CREDIT: Object.freeze({
        gated: false,
        reachable: false,
        insertionPoint:
            "PaymentCreditProcessor, before the wallet credit",
        unreachableBecause:
            "isIngestionConfigured() is false and " +
            "depositProvider() is null, so no verified provider " +
            "event can arrive"
    }),

    WITHDRAWAL_SUBMIT: Object.freeze({
        gated: false,
        reachable: false,
        // Worded WITHOUT the literal call syntax. CP195's
        // WorkerLifecycleTest scans server/ for an executable
        // `provider.submit(` and is right to: that string
        // appearing anywhere is how a payout rail gets wired
        // by accident. A comment describing where a gate WOULD
        // go must not look like the call it describes.
        insertionPoint:
            "immediately before the payout provider submit call",
        unreachableBecause:
            "isSendAvailable() is false and resolveProvider() " +
            "returns NullPayoutProvider, which refuses"
    })

});

export function isMoneyAction(value) {
    return typeof value === "string" &&
        own(MONEY_ACTION, value) === value;
}

/**
 * Which dimensions a given action requires.
 *
 * Every action requires every applicable dimension. There is
 * no per-action relaxation, and that is deliberate: a scheme
 * where a deposit needs less than a withdrawal is a scheme
 * where the cheapest path in is the least checked, which is
 * precisely the path that gets used.
 *
 * KYB is excluded for an INDIVIDUAL subject, because requiring
 * a business check of every player would make the aggregate
 * permanently unsatisfiable - strictness that behaves as a bug.
 */
export function requiredDimensionsFor(action, subjectKind) {

    if (!isMoneyAction(action)) {
        return Object.freeze([]);
    }

    if (own(SUBJECT_KIND, subjectKind) !== subjectKind) {
        return Object.freeze([]);
    }

    return Object.freeze(
        ALL_DIMENSIONS.filter(
            (d) => dimensionApplies(d, subjectKind)));

}


// ============================================================
// AGGREGATION
// ============================================================

export const AGGREGATE_REFUSAL = Object.freeze({
    NOT_AN_OBJECT: "NOT_AN_OBJECT",
    FORBIDDEN_CONCLUSION: "FORBIDDEN_CONCLUSION",
    UNKNOWN_ACTION: "UNKNOWN_ACTION",
    UNKNOWN_SUBJECT_KIND: "UNKNOWN_SUBJECT_KIND",
    MISSING_SUBJECT: "MISSING_SUBJECT",
    SUBJECT_MISMATCH: "SUBJECT_MISMATCH",
    NO_REQUIRED_DIMENSIONS: "NO_REQUIRED_DIMENSIONS",
    DIMENSION_NOT_SATISFIED: "DIMENSION_NOT_SATISFIED"
});

/**
 * Precedence when dimensions disagree. Lower index wins.
 *
 * Ordered by what someone should DO, not by severity.
 */
export const DECISION_PRECEDENCE = Object.freeze([
    DECISION.FAIL,
    DECISION.REVIEW_REQUIRED,
    DECISION.EXPIRED,
    DECISION.PENDING,
    DECISION.NOT_AVAILABLE
]);

/**
 * The worst decision in a set, by precedence.
 *
 * An unrecognised decision resolves to NOT_AVAILABLE, never to
 * PASS, so a novel state cannot be introduced as an accident
 * and be read as permission.
 */
export function worstDecision(decisions) {

    if (!Array.isArray(decisions) || decisions.length === 0) {
        return DECISION.NOT_AVAILABLE;
    }

    for (const candidate of DECISION_PRECEDENCE) {
        if (decisions.includes(candidate)) {
            return candidate;
        }
    }

    return decisions.every(satisfies)
        ? DECISION.PASS
        : DECISION.NOT_AVAILABLE;

}

/**
 * Aggregates compliance for one subject and one money action.
 *
 * @param {object} request
 * @param {string} request.subjectId
 * @param {string} request.subjectKind
 * @param {string} request.action
 * @param {Array}  request.evidence
 * @param {object} [options] - { now }
 */
export function aggregateCompliance(request, options = {}) {

    const refusals = [];
    const add = (code, dimension, detail) =>
        refusals.push(Object.freeze({ code, dimension, detail }));

    const deny = (decision) =>
        issue({
            decision,
            permitted: false,
            refusals: Object.freeze(refusals),
            satisfied: Object.freeze([]),
            outstanding: Object.freeze(ALL_DIMENSIONS.slice()),
            byDimension: Object.freeze({}),
            reviewable: false
        });

    if (request === null || typeof request !== "object" ||
        Array.isArray(request)) {
        add(AGGREGATE_REFUSAL.NOT_AN_OBJECT, null,
            "request must be a plain object");
        return deny(DECISION.NOT_AVAILABLE);
    }

    // Before anything else. A hostile request must not reach
    // the evidence loop at all.
    const conclusion =
        carriesForbiddenField(request, FORBIDDEN_CONCLUSION_FIELDS);

    if (conclusion) {
        add(AGGREGATE_REFUSAL.FORBIDDEN_CONCLUSION, null,
            `caller supplied "${conclusion}", which is a ` +
            "conclusion and not evidence");
        return deny(DECISION.NOT_AVAILABLE);
    }

    const subjectId = own(request, "subjectId");
    const subjectKind = own(request, "subjectKind");
    const action = own(request, "action");

    if (typeof subjectId !== "string" || subjectId.trim() === "") {
        add(AGGREGATE_REFUSAL.MISSING_SUBJECT, null,
            "a subject is required");
    }

    if (!isMoneyAction(action)) {
        add(AGGREGATE_REFUSAL.UNKNOWN_ACTION, null,
            "not a money action");
    }

    if (own(SUBJECT_KIND, subjectKind) !== subjectKind) {
        add(AGGREGATE_REFUSAL.UNKNOWN_SUBJECT_KIND, null,
            "not INDIVIDUAL or BUSINESS");
    }

    if (refusals.length > 0) {
        return deny(DECISION.NOT_AVAILABLE);
    }

    const required = requiredDimensionsFor(action, subjectKind);

    // An empty requirement set would make the loop below pass
    // trivially - everyone permitted, by omission. CP222 refuses
    // the same misconfiguration at its second gate, and this is
    // the same refusal one layer up.
    if (required.length === 0) {
        add(AGGREGATE_REFUSAL.NO_REQUIRED_DIMENSIONS, null,
            "a policy with no requirements is malformed");
        return deny(DECISION.NOT_AVAILABLE);
    }

    // ---- fold the evidence ----

    const records = own(request, "evidence");
    const list = Array.isArray(records) ? records : [];

    /** dimension -> the effective decision for this subject. */
    const byDimension = {};

    for (const record of list) {

        if (record === null || typeof record !== "object") {
            continue;
        }

        const dimension = own(record, "dimension");

        if (!isDimension(dimension)) {
            continue;
        }

        // Evidence about a different subject is not evidence
        // about this one, however valid it is in itself.
        if (own(record, "subjectId") !== subjectId) {
            add(AGGREGATE_REFUSAL.SUBJECT_MISMATCH, dimension,
                "evidence names a different subject");
            continue;
        }

        const decision = effectiveDecision(record, options);

        // Worst-wins WITHIN a dimension too. Two sanctions
        // screens, one PASS and one FAIL, is a FAIL: taking the
        // best of several answers is how a screening programme
        // becomes a search for a clean result.
        const held = own(byDimension, dimension);

        byDimension[dimension] = held === undefined
            ? decision
            : worstDecision([held, decision]);

    }

    // ---- decide ----

    const satisfied = [];
    const outstanding = [];
    const decisions = [];

    for (const dimension of required) {

        const decision = own(byDimension, dimension) ??
            DECISION.NOT_AVAILABLE;

        decisions.push(decision);

        if (satisfies(decision)) {
            satisfied.push(dimension);
        } else {
            outstanding.push(dimension);
            add(AGGREGATE_REFUSAL.DIMENSION_NOT_SATISFIED,
                dimension, decision);
        }

    }

    const overall = worstDecision(decisions);
    const permitted = overall === DECISION.PASS &&
        outstanding.length === 0;

    return issue({
        decision: overall,
        permitted,
        refusals: Object.freeze(refusals),
        satisfied: Object.freeze(satisfied),
        outstanding: Object.freeze(outstanding),
        byDimension: Object.freeze({ ...byDimension }),

        // An operator queue needs to find these; a user must
        // not be told a person is looking at them.
        reviewable: overall === DECISION.REVIEW_REQUIRED
    });

}

/**
 * May money move, given this verdict?
 *
 * Checks the brand, not a field. A structurally identical
 * object literal, a frozen clone, a spread copy and a JSON
 * round-trip are all refused - because none of them is a
 * verdict this module reached.
 */
export function moneyMovementPermitted(verdict) {

    if (verdict === null || typeof verdict !== "object") {
        return false;
    }

    if (!ISSUED.has(verdict)) {
        return false;
    }

    return own(verdict, "permitted") === true &&
        own(verdict, "decision") === DECISION.PASS;

}

/** True when this object came from aggregateCompliance. */
export function isIssuedVerdict(value) {
    return value !== null && typeof value === "object" &&
        ISSUED.has(value);
}

/**
 * What an operator may do with a verdict.
 *
 * ---- WHAT AN OPERATOR MAY NOT DO ----
 *
 * Reviewing is not verifying. An operator can record that they
 * looked at a case and route it; they cannot supply the
 * evidence that was missing. CP236 established the same
 * boundary for reconciliation discrepancies, and this restates
 * it: `RECONCILIATION_OPERATOR` is a capability to resolve a
 * technical discrepancy, not to manufacture a compliance fact.
 *
 * So there is deliberately no `setDecision`, no `override`, no
 * `approve` and no `forcePass` anywhere in this module, and a
 * test asserts their absence by name.
 */
export const OPERATOR_CAPABILITY = Object.freeze({
    VIEW_VERDICT: "VIEW_VERDICT",
    ROUTE_FOR_REVIEW: "ROUTE_FOR_REVIEW",
    RECORD_REVIEW_OUTCOME: "RECORD_REVIEW_OUTCOME"
});

/** Things no operator capability may ever do. */
export const OPERATOR_MAY_NEVER = Object.freeze([
    "set a dimension to PASS",
    "bypass KYC",
    "bypass sanctions screening",
    "enable a jurisdiction",
    "enable a provider",
    "enable a deposit rail",
    "enable a payout rail",
    "approve a production activation",
    "fabricate external compliance evidence"
]);

/** The one existing authority CP249 reuses. No new one. */
export const REQUIRED_OPERATOR_AUTHORITY = "RECONCILIATION_OPERATOR";

/** What CP249 can say about aggregation today. */
export function describeAggregatePosture() {

    return Object.freeze({
        moneyActions: ALL_MONEY_ACTIONS.length,
        cp222GatedActions: CP222_GATED_ACTIONS.length,
        ungatedActions: Object.keys(UNGATED_ACTIONS).length,
        ungatedAndReachable: Object.values(UNGATED_ACTIONS)
            .filter((a) => a.reachable === true).length,
        dimensions: ALL_DIMENSIONS.length,
        unevaluableDimensions: UNEVALUABLE_DIMENSIONS.length,
        cp222EnforcedDimensions: CP222_ENFORCED_DIMENSIONS.length,
        decisionStates: ALL_DECISIONS.length,
        subjectsPermittedToday: 0,
        operatorCapabilities:
            Object.keys(OPERATOR_CAPABILITY).length,
        requiredOperatorAuthority: REQUIRED_OPERATOR_AUTHORITY,
        canEnableMoneyMovement: false,
        wiredIntoMoneyRoutes: false
    });

}

export default {
    MONEY_ACTION,
    ALL_MONEY_ACTIONS,
    CP222_GATED_ACTIONS,
    UNGATED_ACTIONS,
    AGGREGATE_REFUSAL,
    DECISION_PRECEDENCE,
    OPERATOR_CAPABILITY,
    OPERATOR_MAY_NEVER,
    REQUIRED_OPERATOR_AUTHORITY,
    isMoneyAction,
    requiredDimensionsFor,
    worstDecision,
    aggregateCompliance,
    moneyMovementPermitted,
    isIssuedVerdict,
    describeAggregatePosture
};
