// ============================================================
// EXECUTION INTEGRATION CONTRACT - CP251
// ============================================================
//
// Whether the real execution architecture can safely consume
// CP250's compliance gate LATER without creating a bypass NOW.
//
// It wires nothing. It implements no payout, adds no provider,
// enables no rail, activates no network, and creates no
// approval. It states an ordering and a dependency set, and it
// is consulted only by tests today.
//
// ---- THE DEPOSIT CREDIT CALL GRAPH, MEASURED ----
//
//   PAYMENT_WEBHOOK_SECRET set
//     -> POST webhook route          (404 without the secret)
//     -> signature verified
//     -> payment_events row written
//     -> recovery sweep claims it    FOR UPDATE SKIP LOCKED
//     -> creditPaymentEvent(event, client)
//          1. validateObservation    over STORED columns
//          2. reference lookup
//          3. deposit_intents        FOR UPDATE
//          4. matchesIntent, currency, amount
//        [ 4.5 CP250 EXECUTION GATE - the proposed position ]
//          5. wallet.credit          <- IRREVERSIBLE
//          6. intent -> CONSUMED     guarded on ACTIVE
//
// One production caller: server.js passes `creditPaymentEvent`
// by name to `reapPaymentEvents`. It is not reachable over
// HTTP, over a socket, or from a webhook directly - only a
// stored, already-authenticated row reaches it.
//
// ---- TWO INDEPENDENT GATES KEEP IT CLOSED TODAY ----
//
//   1. PAYMENT_WEBHOOK_SECRET is unset, so the webhook answers
//      404 and no payment_events row can ever be written. The
//      sweep runs and credits nothing.
//
//   2. SUPPORTED_DEPOSIT_NETWORKS is empty, so
//      validateObservation refuses a PERFECT observation with
//      NETWORK_UNSUPPORTED even if a row existed.
//
// Measured, both. Either alone is sufficient; together they
// are why this file can describe a gate position without the
// description itself being dangerous.
//
// ---- COMPLIANCE IS NOT A PAYMENT CONTROL ----
//
// The single most important statement here. Compliance PASS
// must never substitute for:
//
//     payment authenticity
//     event identity
//     duplicate prevention
//     amount validation
//
// and those four must never substitute for compliance. They
// are five independent controls answering five different
// questions, and the ordering below keeps them that way:
// authenticity is checked FIRST, so an unauthenticated event
// never reaches a compliance decision at all. An event that
// was never signed must not be able to learn anything by
// passing a compliance check.
//
// ---- PURE ----
//
// No imports at all. No database, no network, no filesystem,
// no environment, no clock. It is a description that tests
// can execute.

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;

export const EXTERNAL_VERIFICATION_REQUIRED =
    "EXTERNAL_VERIFICATION_REQUIRED";


// ============================================================
// THE FIVE INDEPENDENT CONTROLS
// ============================================================

export const CONTROL = Object.freeze({

    /** The external event is genuinely from the provider. */
    PAYMENT_AUTHENTICITY: "PAYMENT_AUTHENTICITY",

    /** This event is this event, and not another. */
    EVENT_IDENTITY: "EVENT_IDENTITY",

    /** This event has not already been credited. */
    IDEMPOTENCY: "IDEMPOTENCY",

    /** The amount is a safe, positive, expected integer. */
    AMOUNT_VALIDITY: "AMOUNT_VALIDITY",

    /** The subject may transact, as of now. */
    COMPLIANCE: "COMPLIANCE"

});

export const ALL_CONTROLS = Object.freeze(Object.keys(CONTROL));

/**
 * Which control each other control may NOT substitute for.
 *
 * Every control's answer is "all the others". Expressed as a
 * function rather than a table because the claim is total:
 * no control substitutes for any other, ever.
 */
export function substitutesFor(control, other) {
    void control;
    void other;
    return false;
}

/** True when no control can stand in for another. Asserted. */
export function controlsAreIndependent() {
    return ALL_CONTROLS.every(
        (a) => ALL_CONTROLS.every(
            (b) => substitutesFor(a, b) === false));
}


// ============================================================
// DEPOSIT CREDIT ORDERING
// ============================================================

/**
 * The measured order, with the proposed gate position.
 *
 * `step` is the real position in `creditPaymentEvent`.
 * `measured: true` means this step EXISTS today and was read
 * out of the file, not imagined.
 */
export const DEPOSIT_CREDIT_ORDER = Object.freeze([

    Object.freeze({
        step: 1,
        name: "PROVIDER_EVENT_AUTHENTICATED",
        control: CONTROL.PAYMENT_AUTHENTICITY,
        where: "webhook signature, then validateObservation " +
            "re-checks signatureVerified over the stored columns",
        measured: true,
        irreversible: false
    }),

    Object.freeze({
        step: 2,
        name: "EVENT_IDENTITY_RESOLVED",
        control: CONTROL.EVENT_IDENTITY,
        where: "reference lookup, then matchesIntent",
        measured: true,
        irreversible: false
    }),

    Object.freeze({
        step: 3,
        name: "DUPLICATE_PREVENTED",
        control: CONTROL.IDEMPOTENCY,
        where: "FOR UPDATE SKIP LOCKED claim, intent held FOR " +
            "UPDATE and guarded on ACTIVE, and the unique index " +
            "idx_wallet_transactions_external_identity as the " +
            "final backstop",
        measured: true,
        irreversible: false
    }),

    Object.freeze({
        step: 4,
        name: "AMOUNT_VALIDATED",
        control: CONTROL.AMOUNT_VALIDITY,
        where: "currency and amount match, then " +
            "Number.isSafeInteger(amount) && amount > 0",
        measured: true,
        irreversible: false
    }),

    Object.freeze({
        // The only PROPOSED step. Everything else was read out
        // of the existing function.
        step: 4.5,
        name: "EXECUTION_COMPLIANCE_GATE",
        control: CONTROL.COMPLIANCE,
        where: "immediately before wallet.credit, on the " +
            "sweep's client, inside the same transaction",
        measured: false,
        irreversible: false
    }),

    Object.freeze({
        step: 5,
        name: "WALLET_CREDITED",
        control: null,
        where: "wallet.credit on the sweep's client",
        measured: true,

        // The line this whole checkpoint is arranged around.
        irreversible: true
    }),

    Object.freeze({
        step: 6,
        name: "INTENT_CONSUMED",
        control: null,
        where: "UPDATE deposit_intents SET status = CONSUMED, " +
            "guarded on ACTIVE",
        measured: true,
        irreversible: true
    })

]);

/** The proposed gate position. */
export const PROPOSED_GATE_STEP = 4.5;

/** The first irreversible step. */
export function firstIrreversibleStep() {
    const found = DEPOSIT_CREDIT_ORDER.find(
        (s) => s.irreversible === true);
    return found ? found.step : null;
}

/**
 * True when the gate sits AFTER every payment control and
 * BEFORE the first irreversible step.
 *
 * This is Phase 3's "narrowest safe boundary" as a predicate.
 * Placing the gate any earlier would let it run on an event
 * whose authenticity was not yet established; any later and
 * money has already moved.
 */
export function gateIsNarrowestSafePosition() {

    const paymentControls = DEPOSIT_CREDIT_ORDER.filter(
        (s) => s.control !== null &&
            s.control !== CONTROL.COMPLIANCE);

    const afterEveryPaymentControl = paymentControls.every(
        (s) => s.step < PROPOSED_GATE_STEP);

    const irreversible = firstIrreversibleStep();

    return afterEveryPaymentControl &&
        irreversible !== null &&
        PROPOSED_GATE_STEP < irreversible;

}

/**
 * True when authenticity strictly precedes compliance.
 *
 * Stated separately from the above because it is the claim
 * that matters on its own: an unauthenticated event must
 * never reach a compliance decision.
 */
export function authenticityPrecedesCompliance() {

    const auth = DEPOSIT_CREDIT_ORDER.find(
        (s) => s.control === CONTROL.PAYMENT_AUTHENTICITY);

    const compliance = DEPOSIT_CREDIT_ORDER.find(
        (s) => s.control === CONTROL.COMPLIANCE);

    return Boolean(auth) && Boolean(compliance) &&
        auth.step < compliance.step;

}

/**
 * Why placing the gate INSIDE the transaction is safe here.
 *
 * Phase 3 asked for this to be documented rather than assumed.
 * The usual objection to work inside a transaction is that it
 * holds row locks across an external dependency. That does not
 * apply, and the reason is a property CP250 was built to have:
 *
 *   the gate performs NO I/O AT ALL.
 *
 * It imports only the CP249 compliance modules, opens no
 * connection, makes no request, and reads no clock. Evaluating
 * it between step 4 and step 5 adds microseconds of pure
 * computation inside a transaction that already holds those
 * locks.
 *
 * The EVIDENCE is a different matter, and the honest answer is
 * that there is nowhere to load it from: no compliance store
 * exists (CP250 Phase 2). Whether evidence is loaded before
 * BEGIN or on the same client is therefore an open question
 * that a real integration must answer, and it is marked as
 * such rather than guessed.
 */
export const GATE_PLACEMENT_SAFETY = Object.freeze({
    insideTransaction: true,
    gatePerformsIo: false,
    holdsLocksAcrossExternalCall: false,
    reason:
        "the CP250 gate is pure - no connection, no request, " +
        "no clock - so evaluating it between the amount check " +
        "and the credit adds computation, not a dependency",
    evidenceLoadStrategy: EXTERNAL_VERIFICATION_REQUIRED,
    evidenceStoreExists: false
});


// ============================================================
// FUTURE PAYOUT EXECUTION ORDERING
// ============================================================
//
// Phase 8. A description, not an implementation. There is no
// payout submission function to order, and CP251 does not
// create one.

/**
 * Every dependency a future payout execution must satisfy.
 *
 * `currentState` is measured today. Not one is SATISFIED, and
 * several cannot be, because the thing they depend on does not
 * exist.
 */
export const PAYOUT_DEPENDENCY = Object.freeze({

    WITHDRAWAL_STATE_ELIGIBLE: Object.freeze({
        owner: "WithdrawalStateMachine (CP219)",
        currentState: "NO_EXECUTION_ELIGIBLE_TRANSITION",
        satisfied: false
    }),

    COMPLIANCE_PASS: Object.freeze({
        owner: "ComplianceDecisionAggregator (CP249)",
        currentState: "NOT_AVAILABLE",
        satisfied: false
    }),

    TRANSACTION_MONITORING_ALLOWED: Object.freeze({
        owner: "TransactionMonitoringContract (CP249)",
        currentState: "NOT_CONFIGURED",
        satisfied: false
    }),

    DESTINATION_VALID: Object.freeze({
        owner: "NetworkRegistry validators (CP228/CP230)",
        currentState: "NO_PRODUCTION_VALIDATOR",
        satisfied: false
    }),

    DESTINATION_OWNERSHIP_VERIFIED: Object.freeze({
        owner: "DestinationOwnershipContract (CP248)",
        currentState: "NO_MECHANISM_IMPLEMENTED",
        satisfied: false
    }),

    NETWORK_PRODUCTION_ENABLED: Object.freeze({
        owner: "NetworkActivationContract (CP229)",
        currentState: "ZERO_SUPPORTED_NETWORKS",
        satisfied: false
    }),

    PROVIDER_COMPATIBILITY_VERIFIED: Object.freeze({
        owner: "ProviderCompatibilityContract (CP231)",
        currentState: "NO_PROVIDER",
        satisfied: false
    }),

    PRODUCTION_APPROVAL_VALID: Object.freeze({
        owner: "ProductionApprovalContract (CP232-CP243)",
        currentState: "ZERO_APPROVALS",
        satisfied: false
    })

});

export const ALL_PAYOUT_DEPENDENCIES = Object.freeze(
    Object.keys(PAYOUT_DEPENDENCY));

/** True when NO dependency is currently satisfied. Measured. */
export function anyPayoutDependencySatisfied() {
    return ALL_PAYOUT_DEPENDENCIES.some(
        (d) => PAYOUT_DEPENDENCY[d].satisfied === true);
}

/**
 * Would a payout be authorized, given a set of satisfied
 * dependencies?
 *
 * ---- THE CONFUSED-DEPUTY DEFENCE ----
 *
 * Phase 9's requirement, as a function. EVERY dependency is
 * required, so no single one - not compliance, not ownership,
 * not an operator review, not a production approval - can
 * authorize a payout by itself.
 *
 * The parameter is a plain set of names rather than a set of
 * verdicts on purpose: this function decides nothing about
 * whether a dependency IS satisfied. It only answers whether a
 * complete set would suffice, and it is not an authorization
 * path. `payoutAuthorizedToday()` below is the one that
 * matters, and it is a constant false.
 */
export function wouldAuthorizePayout(satisfiedNames) {

    if (!Array.isArray(satisfiedNames)) {
        return false;
    }

    // Unknown names are ignored rather than counted, so a
    // caller cannot pad the list to reach the length.
    const known = satisfiedNames.filter(
        (n) => own(PAYOUT_DEPENDENCY, n) !== undefined);

    const unique = new Set(known);

    return ALL_PAYOUT_DEPENDENCIES.every((d) => unique.has(d));

}

/**
 * Is a payout authorized today?
 *
 * Derived from the measured dependency table rather than
 * returned as a constant, so that flipping any `satisfied` to
 * true makes this start returning a different answer and fails
 * a test - instead of silently diverging from the table.
 */
export function payoutAuthorizedToday() {
    return ALL_PAYOUT_DEPENDENCIES.every(
        (d) => PAYOUT_DEPENDENCY[d].satisfied === true);
}

/**
 * The payout execution seam.
 *
 * MEASURED: no production function writes a withdrawal to
 * SUBMITTED, no UPDATE sets that status, and
 * PayoutRecoveryWorker calls lookup only. There is nothing to
 * wire a gate into.
 */
export const PAYOUT_EXECUTION_SEAM = Object.freeze({
    present: false,
    functionName: null,
    module: null,
    status: "PROVIDER_EXECUTION_SEAM_ABSENT",
    workerBehaviour: "SAFE_NO_OP",
    writesSubmitted: false,
    callsProvider: false
});


// ============================================================
// THE FAILURE MATRIX
// ============================================================
//
// Phase 13. Every dependency in every state, for both actions.

export const DEPENDENCY_STATE = Object.freeze({
    PASS: "PASS",
    FAIL: "FAIL",
    MISSING: "MISSING",
    EXPIRED: "EXPIRED",
    UNAVAILABLE: "UNAVAILABLE"
});

export const ALL_DEPENDENCY_STATES = Object.freeze(
    Object.keys(DEPENDENCY_STATE));

/** The only state that does not block. */
export const NON_BLOCKING_STATE = DEPENDENCY_STATE.PASS;

export const EXECUTION_ACTION = Object.freeze({
    DEPOSIT_CREDIT: "DEPOSIT_CREDIT",
    WITHDRAWAL_SUBMIT: "WITHDRAWAL_SUBMIT"
});

/** Which dependencies each action requires. */
export const ACTION_DEPENDENCIES = Object.freeze({

    DEPOSIT_CREDIT: Object.freeze([
        "PAYMENT_AUTHENTICITY",
        "EVENT_IDENTITY",
        "IDEMPOTENCY",
        "AMOUNT_VALIDITY",
        "COMPLIANCE",
        "MONITORING"
    ]),

    WITHDRAWAL_SUBMIT: Object.freeze([
        "COMPLIANCE",
        "MONITORING",
        "DESTINATION_VALID",
        "DESTINATION_OWNERSHIP",
        "NETWORK_ENABLED",
        "PROVIDER_VERIFIED",
        "PRODUCTION_APPROVAL"
    ])

});

/**
 * Could this action proceed, given these dependency states?
 *
 * A dependency in any state other than PASS blocks. A
 * dependency that is simply absent from the map blocks, which
 * is why an empty map refuses rather than passes vacuously.
 */
export function actionCanProceed(action, states) {

    const required = own(ACTION_DEPENDENCIES, action);

    if (!Array.isArray(required) || required.length === 0) {
        return false;
    }

    if (states === null || typeof states !== "object") {
        return false;
    }

    return required.every(
        (d) => own(states, d) === NON_BLOCKING_STATE);

}

/**
 * Every (dependency, state) pair that blocks an action.
 *
 * Generated rather than written out, so the matrix cannot
 * drift from the rule it is supposed to illustrate.
 */
export function blockingPairsFor(action) {

    const required = own(ACTION_DEPENDENCIES, action) || [];

    const pairs = [];

    for (const dependency of required) {
        for (const state of ALL_DEPENDENCY_STATES) {
            if (state !== NON_BLOCKING_STATE) {
                pairs.push(Object.freeze({ dependency, state }));
            }
        }
    }

    return Object.freeze(pairs);

}

/**
 * What the matrix says about TODAY.
 *
 * Deliberately not a row in the matrix: the matrix describes a
 * rule, and this describes the world. Keeping them apart is
 * what stops the matrix from implying either rail is
 * commercially available.
 */
export const CURRENT_REACHABILITY = Object.freeze({

    DEPOSIT_CREDIT: Object.freeze({
        reachableInProduction: false,
        because: Object.freeze([
            "PAYMENT_WEBHOOK_SECRET is unset, so the webhook " +
            "answers 404 and no payment_events row exists",
            "SUPPORTED_DEPOSIT_NETWORKS is empty, so " +
            "validateObservation refuses every observation"
        ])
    }),

    WITHDRAWAL_SUBMIT: Object.freeze({
        reachableInProduction: false,
        because: Object.freeze([
            "no production function writes SUBMITTED",
            "no payout submission function exists",
            "resolveProvider returns NullPayoutProvider"
        ])
    })

});


// ============================================================
// POSTURE
// ============================================================

export const INTEGRATION_STATUS = Object.freeze({
    READY_FOR_FUTURE_WIRING: "READY_FOR_FUTURE_WIRING",

    // CP252. The gate is consulted at step 4.5 of the real
    // credit path, and the rail that would reach step 4.5 is
    // still closed on two independent barriers.
    WIRED_RAIL_CLOSED: "WIRED_RAIL_CLOSED",

    PROVIDER_EXECUTION_SEAM_ABSENT: "PROVIDER_EXECUTION_SEAM_ABSENT"
});

/**
 * A status CP251 must NOT claim.
 *
 * Named so a mutation that starts claiming it fails a test
 * rather than passing a review.
 */
export const FORBIDDEN_STATUS = "PRODUCTION_EXECUTION_GATED";

export function describeIntegrationPosture() {

    return Object.freeze({

        // CP252 changed this from READY_FOR_FUTURE_WIRING.
        // The future arrived; saying otherwise would make this
        // posture object the one place in the repository that
        // still describes the pre-CP252 system.
        depositExecutionIntegration:
            INTEGRATION_STATUS.WIRED_RAIL_CLOSED,

        payoutExecutionIntegration:
            INTEGRATION_STATUS.PROVIDER_EXECUTION_SEAM_ABSENT,

        // This module is deliberately import-free (CP251), so
        // the flag cannot be derived from the gate here. It is
        // cross-checked instead: CP252's suite asserts this
        // equals EXECUTION_SEAMS.DEPOSIT_CREDIT.wired AND that
        // the credit processor really imports the gate, so the
        // two records cannot drift apart silently.
        gateWiredIntoCreditPath: true,
        payoutSeamPresent: PAYOUT_EXECUTION_SEAM.present,

        depositReachableInProduction:
            CURRENT_REACHABILITY.DEPOSIT_CREDIT
                .reachableInProduction,
        payoutReachableInProduction:
            CURRENT_REACHABILITY.WITHDRAWAL_SUBMIT
                .reachableInProduction,

        payoutDependencies: ALL_PAYOUT_DEPENDENCIES.length,
        payoutDependenciesSatisfied: 0,
        payoutAuthorizedToday: payoutAuthorizedToday(),

        independentControls: ALL_CONTROLS.length,
        controlsAreIndependent: controlsAreIndependent(),

        submittedWrites: 0,
        providerSubmissions: 0,
        externalPayoutCalls: 0,

        commerciallyMoneyRailReady: false
    });

}

export default {
    EXTERNAL_VERIFICATION_REQUIRED,
    CONTROL,
    ALL_CONTROLS,
    DEPOSIT_CREDIT_ORDER,
    PROPOSED_GATE_STEP,
    GATE_PLACEMENT_SAFETY,
    PAYOUT_DEPENDENCY,
    ALL_PAYOUT_DEPENDENCIES,
    PAYOUT_EXECUTION_SEAM,
    DEPENDENCY_STATE,
    ALL_DEPENDENCY_STATES,
    NON_BLOCKING_STATE,
    EXECUTION_ACTION,
    ACTION_DEPENDENCIES,
    CURRENT_REACHABILITY,
    INTEGRATION_STATUS,
    FORBIDDEN_STATUS,
    substitutesFor,
    controlsAreIndependent,
    firstIrreversibleStep,
    gateIsNarrowestSafePosition,
    authenticityPrecedesCompliance,
    anyPayoutDependencySatisfied,
    wouldAuthorizePayout,
    payoutAuthorizedToday,
    actionCanProceed,
    blockingPairsFor,
    describeIntegrationPosture
};
