// ============================================================
// CP256 — OPERATIONAL STATE, SEPARATE FROM FINANCIAL STATE
// ============================================================
//
// CP255 proved the recovery worker stops at twelve attempts and
// leaves the event FAILED. That is financially right: an event
// nobody can evaluate must not be credited, and an unbounded
// retry loop is worse than a bounded one.
//
// It leaves an operational problem. A legitimate deposit can
// sit in FAILED forever with nobody retrying it, and — until
// this module — nothing named that condition. "FAILED with
// attempts at the ceiling" was a fact about two columns rather
// than a thing an operator could ask about.
//
// ---- TWO AXES, NOT ONE ----
//
// The central distinction, and the reason this is a separate
// module rather than a new status:
//
//     financial state    did money move?
//     operational state  is anybody going to look at it?
//
// They are independent. An event can be NOT_CREDITED and
// EXHAUSTED at the same time, and conflating them is how an
// operator's review turns into a credit. Reviewing a deposit
// tells you something about the second axis and nothing
// whatsoever about the first.
//
// ---- IT IS DERIVED, NOT STORED ----
//
// No migration, no new status, no new column. Exhaustion is a
// predicate over durable state the system already keeps, and
// the predicate is the exact complement of the sweep's claim.
// Storing it would create a second source of truth that could
// disagree with the first, and the disagreement would be
// invisible until it mattered.
//
// ---- IT MOVES NO MONEY ----
//
// This module reads. It has no database access, no wallet, no
// credit path, and no ability to authorize anything. A
// classification is an observation.
//
// ---- WHY IT IMPORTS NOTHING ----
//
// The ceiling is INJECTED rather than imported, for the same
// reason CP251's and CP253's contracts import nothing: a pure
// module can be reasoned about and mutation-tested without
// dragging the payments layer in behind it. CP256's suite
// asserts the injected default equals the sweep's real
// PAYMENT_EVENT_MAX_ATTEMPTS, so the two cannot drift.


/**
 * What the recovery worker will do with this event next.
 *
 * Four states, derived from two durable columns. Deliberately
 * not five: there is no "UNDER_REVIEW", because a review is
 * something a person does and not something the row knows.
 */
export const OPERATIONAL_STATE = Object.freeze({

    /** The sweep will select this again. Nothing to do. */
    ACTIVE_RETRYABLE: "ACTIVE_RETRYABLE",

    /**
     * Retryable by status, at or past the ceiling by attempts.
     * The sweep will never select it again, and no automatic
     * process will. This is the state CP255 discovered and
     * CP256 exists to name.
     */
    EXHAUSTED: "EXHAUSTED",

    /** Money moved. Terminal and final. */
    CREDITED: "CREDITED",

    /**
     * Refused on its merits by a control that will answer the
     * same way forever — a permanent property of the stored row
     * (CP254's disposition table). Terminal and correct.
     */
    PERMANENTLY_REJECTED: "PERMANENTLY_REJECTED"

});

/**
 * Did money move? One question, two answers.
 *
 * Separate from OPERATIONAL_STATE on purpose. The whole point
 * of this module is that these two axes do not collapse.
 */
export const FINANCIAL_STATE = Object.freeze({
    NOT_CREDITED: "NOT_CREDITED",
    CREDITED: "CREDITED"
});

/**
 * What the platform is entitled to DO about an exhausted
 * deposit, which today is: nothing automatic.
 *
 * There is no policy that says whether a legitimate deposit the
 * platform could not evaluate should eventually be credited,
 * refunded, returned to the provider, or written off. Each of
 * those is a commercial and legal decision, and CP253 measured
 * that no such determination is available here.
 *
 * So the disposition is recorded as absent rather than
 * invented. An operator credit path built on a guess would be
 * a worse outcome than a visible backlog.
 */
export const FINANCIAL_DISPOSITION_NOT_CONFIGURED =
    "FINANCIAL_DISPOSITION_NOT_CONFIGURED";

export const MANUAL_FINANCIAL_DISPOSITION_NOT_CONFIGURED =
    "MANUAL_FINANCIAL_DISPOSITION_NOT_CONFIGURED";

/**
 * There is no OPEN / ACKNOWLEDGED / RESOLVED workflow for a
 * deposit finding, and CP256 did not build one.
 *
 * ---- WHY NOT, AND WHY NO MIGRATION ----
 *
 * `reconciliation_discrepancies.discrepancy_type` is
 * CHECK-constrained to the five codes LedgerReconciliation
 * emits, deliberately, so a direct INSERT cannot invent a
 * category nobody triages. A deposit finding handed to that
 * store is SKIPPED — measured, not assumed — which is the
 * store refusing work it does not own rather than failing or
 * fabricating a row.
 *
 * Widening that CHECK would be a migration, and the bar for one
 * is that the architecture genuinely cannot represent the
 * state. It can: exhaustion is DERIVED from two durable columns
 * on the event itself, so it survives restarts, cannot drift
 * from the row it describes, and is recomputed identically on
 * every reconciliation run. Nothing is lost by not storing it.
 *
 * What a second table would add is the review LIFECYCLE — a
 * place to record that a human looked. That is an operator
 * workflow, and there is no policy for what an operator is
 * entitled to DO about an exhausted deposit (see the two
 * dispositions above). Building the bookkeeping for a decision
 * nobody is authorised to take would be building the shape of
 * an answer without the answer.
 */
export const DEPOSIT_FINDING_REVIEW_LIFECYCLE_NOT_CONFIGURED =
    "DEPOSIT_FINDING_REVIEW_LIFECYCLE_NOT_CONFIGURED";

/**
 * The default ceiling, which MUST equal the sweep's.
 *
 * Injected rather than imported so this module stays pure. The
 * suite asserts the equality, so a change to one without the
 * other fails a test rather than silently producing a
 * classifier that disagrees with the worker it describes.
 */
export const DEFAULT_MAX_ATTEMPTS = 12;

/** Statuses the sweep is willing to select. */
export const RETRYABLE_STATUSES =
    Object.freeze(["RECEIVED", "FAILED"]);

/** Statuses nothing will select again. */
export const TERMINAL_STATUSES =
    Object.freeze(["CREDITED", "REJECTED"]);


const own = (object, key) =>
    (object !== null && typeof object === "object" &&
        Object.prototype.hasOwnProperty.call(object, key))
        ? object[key]
        : undefined;

const readAttempts = (value) => {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
};


// ============================================================
// THE CLASSIFIER
// ============================================================

/**
 * The operational state of one event, from its durable columns.
 *
 * Deterministic: the same row always produces the same answer,
 * with no clock, no configuration and no I/O. That matters
 * because this feeds a metric and an alert, and a classifier
 * that could answer differently on two consecutive reads would
 * make both of those meaningless.
 *
 * An unrecognised status is EXHAUSTED rather than anything
 * else. It is the conservative direction: an event in a state
 * nobody recognises is certainly not being processed, and
 * saying so gets a human to look. The alternative — calling it
 * ACTIVE_RETRYABLE — would claim a worker is handling something
 * no worker understands.
 */
export function classifyEvent(event, options = {}) {

    const maxAttempts = Number.isFinite(options.maxAttempts)
        ? options.maxAttempts
        : DEFAULT_MAX_ATTEMPTS;

    const status = String(own(event, "status") ?? "");
    const attempts = readAttempts(own(event, "attempt_count"));

    if (status === "CREDITED") {
        return OPERATIONAL_STATE.CREDITED;
    }

    if (status === "REJECTED") {
        return OPERATIONAL_STATE.PERMANENTLY_REJECTED;
    }

    if (RETRYABLE_STATUSES.includes(status)) {
        return attempts >= maxAttempts
            ? OPERATIONAL_STATE.EXHAUSTED
            : OPERATIONAL_STATE.ACTIVE_RETRYABLE;
    }

    return OPERATIONAL_STATE.EXHAUSTED;

}

/**
 * Did money move, per the EVENT.
 *
 * The event's own answer, which reconciliation exists to check
 * against the ledger's. This function is not the authority on
 * whether a wallet moved — `wallet_transactions` is — and
 * saying so here keeps anybody from treating it as one.
 */
export function financialStateOf(event) {
    return String(own(event, "status") ?? "") === "CREDITED"
        ? FINANCIAL_STATE.CREDITED
        : FINANCIAL_STATE.NOT_CREDITED;
}

/** True only for the state CP256 exists to surface. */
export function isExhausted(event, options = {}) {
    return classifyEvent(event, options) ===
        OPERATIONAL_STATE.EXHAUSTED;
}

/**
 * Whether an operational state means anybody is coming.
 *
 * CREDITED and PERMANENTLY_REJECTED need nobody: one is done
 * and the other is correctly refused. EXHAUSTED needs a person,
 * and ACTIVE_RETRYABLE needs only time.
 */
export function needsOperatorAttention(state) {
    return state === OPERATIONAL_STATE.EXHAUSTED;
}

/**
 * The SQL predicate that selects exhausted events.
 *
 * Exported as text so the reconciler, the metric and this
 * module cannot drift into three different definitions of the
 * same word. Parameterised on the ceiling; never interpolated.
 */
export const EXHAUSTED_PREDICATE_SQL =
    "status = ANY(ARRAY['RECEIVED', 'FAILED']) " +
    "AND attempt_count >= $1::int";


// ============================================================
// WHAT AN ALERT MAY SAY
// ============================================================

/**
 * Fields an exhaustion alert is allowed to carry.
 *
 * An alert travels further than any other artifact in this
 * system — into a chat channel, a pager, somebody's phone — so
 * it carries an operational CONDITION and a count, and nothing
 * about a person or a payment.
 *
 * `eventId` is deliberately absent even though it is not
 * secret: an alert naming one event invites a per-event alert,
 * and per-event alerting on a backlog is how a channel gets
 * muted. The count is the operational fact; the ids live in the
 * discrepancy store where somebody has to be authorised to look.
 */
export const ALERT_PERMITTED_FIELDS = Object.freeze([
    "signal",
    "exhaustedCount",
    "ceiling"
]);

/**
 * Anything resembling these must never reach an alert.
 *
 * Restated locally rather than imported so the rule is visible
 * at the point it is enforced. CP256's suite checks the real
 * alert payload against both this list and the metrics layer's
 * own forbidden labels.
 */
export const ALERT_FORBIDDEN_FIELDS = Object.freeze([
    "userId", "user_id", "walletId", "wallet_id",
    "address", "destination", "memo", "tag",
    "reference", "referenceHash", "reference_hash",
    "signature", "secret", "apiKey", "token",
    "amount", "balance", "currency", "value",
    "externalId", "external_id", "providerEventId",
    "txHash", "transactionHash", "payload",
    "kyc", "aml", "sanctions", "dateOfBirth", "email"
]);


// ============================================================
// POSTURE
// ============================================================

/**
 * Summarise a population of events. Counts only.
 *
 * Takes rows rather than a database handle, because a module
 * that cannot reach the database cannot mutate it — which is
 * the property Phase 14 asks to be proven, made structural
 * rather than asserted.
 */
export function summariseOperationalStates(events, options = {}) {

    const rows = Array.isArray(events) ? events : [];

    const counts = {};
    for (const state of Object.values(OPERATIONAL_STATE)) {
        counts[state] = 0;
    }

    let maxAttemptsSeen = 0;

    for (const row of rows) {
        counts[classifyEvent(row, options)] += 1;
        maxAttemptsSeen = Math.max(
            maxAttemptsSeen, readAttempts(own(row, "attempt_count")));
    }

    return Object.freeze({
        total: rows.length,
        byState: Object.freeze(counts),
        exhausted: counts[OPERATIONAL_STATE.EXHAUSTED],
        needingAttention: counts[OPERATIONAL_STATE.EXHAUSTED],
        maxAttemptsSeen,

        // Restated where a dashboard would read it.
        financialDisposition: FINANCIAL_DISPOSITION_NOT_CONFIGURED,
        manualDisposition:
            MANUAL_FINANCIAL_DISPOSITION_NOT_CONFIGURED,
        reviewLifecycle:
            DEPOSIT_FINDING_REVIEW_LIFECYCLE_NOT_CONFIGURED,
        classificationMovesMoney: false,
        classificationCanAuthorize: false
    });

}

export default classifyEvent;
