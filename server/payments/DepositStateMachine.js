// ============================================================
// DEPOSIT STATE MACHINE - CP217
// ============================================================
//
// The deposit lifecycle, written down.
//
// ---- IT DESCRIBES THE SCHEMA, IT DOES NOT INVENT ONE ----
//
// Every state here already exists as a CHECK constraint in
// migration 008 (payment_events.status) or 010
// (deposit_intents.status). CP217 added no state and no column.
// This file makes the transitions between them EXPLICIT and
// testable, which they were not: the rules were correct but they
// were distributed across PaymentEventIngestion,
// PaymentCreditProcessor and PaymentEventRecovery, expressed as
// SQL predicates, and nothing could assert the shape of the whole.
//
// A guard that exists only as `AND status = ANY($3)` in four
// places is a guard nobody can review.
//
// ---- TWO MACHINES, NOT ONE ----
//
// A deposit is two records with two lifecycles that meet exactly
// once:
//
//   the INTENT   is the internal promise. The user asked to pay,
//                the server minted a reference and bound it to
//                that one user.
//
//   the EVENT    is the external claim. A provider says a payment
//                happened.
//
// They meet inside PaymentCreditProcessor: the event quotes a
// reference, the server resolves it to an intent under a row
// lock, and if everything matches the intent becomes CONSUMED and
// the event becomes CREDITED in one transaction.
//
// Modelling them as one machine would have to pretend an event
// without a resolvable reference has an intent, which is precisely
// the case the schema was built to keep visible.

// ============================================================
// THE EVENT MACHINE  (payment_events.status)
// ============================================================

export const EVENT_STATE = Object.freeze({
    // Verified and durable, not yet credited. The state a crash
    // mid-credit leaves behind. RETRYABLE.
    RECEIVED: "RECEIVED",

    // Wallet credited, ledger row written. TERMINAL.
    CREDITED: "CREDITED",

    // Deliberately not creditable - unknown reference, expired
    // intent, amount mismatch. A DECISION. TERMINAL.
    REJECTED: "REJECTED",

    // Processing was attempted and errored. An ACCIDENT.
    // RETRYABLE.
    FAILED: "FAILED"
});

export const EVENT_STATES = Object.freeze(
    Object.values(EVENT_STATE));

/**
 * States a sweep may pick up again.
 *
 * The distinction migration 008 records: REJECTED is a decision
 * and must never be retried; FAILED is an accident and should be.
 * Collapsing them would make a transient database error
 * indistinguishable from a refusal.
 */
export const RETRYABLE_EVENT_STATES = Object.freeze([
    EVENT_STATE.RECEIVED,
    EVENT_STATE.FAILED
]);

export const TERMINAL_EVENT_STATES = Object.freeze([
    EVENT_STATE.CREDITED,
    EVENT_STATE.REJECTED
]);

/**
 * The only state in which money may move.
 *
 * Named as a list of one rather than a comparison, so the claim
 * "a credit happens on exactly one transition" is something a test
 * can read rather than infer.
 */
export const CREDITING_TRANSITION =
    Object.freeze(["RECEIVED->CREDITED", "FAILED->CREDITED"]);

const EVENT_TRANSITIONS = new Map([

    // A fresh event may be credited, refused, or fail trying.
    [EVENT_STATE.RECEIVED, Object.freeze([
        EVENT_STATE.CREDITED,
        EVENT_STATE.REJECTED,
        EVENT_STATE.FAILED
    ])],

    // A failed attempt may succeed later, be refused on a second
    // look, or fail again. FAILED->FAILED is allowed on purpose:
    // that is what a second unsuccessful sweep IS, and forbidding
    // it would make the honest recording of a retry illegal.
    [EVENT_STATE.FAILED, Object.freeze([
        EVENT_STATE.CREDITED,
        EVENT_STATE.REJECTED,
        EVENT_STATE.FAILED
    ])],

    // ---- TERMINAL MEANS TERMINAL ----
    //
    // Empty, both of them. A CREDITED event that could move to
    // FAILED could be swept again, and a second sweep of a
    // credited event is the double-credit this whole subsystem
    // exists to prevent. A REJECTED event that could move to
    // RECEIVED would let a refusal be un-refused by a retry.
    [EVENT_STATE.CREDITED, Object.freeze([])],
    [EVENT_STATE.REJECTED, Object.freeze([])]

]);

// ============================================================
// THE INTENT MACHINE  (deposit_intents.status)
// ============================================================

export const INTENT_STATE = Object.freeze({
    ACTIVE: "ACTIVE",
    CONSUMED: "CONSUMED",
    EXPIRED: "EXPIRED",
    CANCELLED: "CANCELLED"
});

export const INTENT_STATES = Object.freeze(
    Object.values(INTENT_STATE));

export const TERMINAL_INTENT_STATES = Object.freeze([
    INTENT_STATE.CONSUMED,
    INTENT_STATE.EXPIRED,
    INTENT_STATE.CANCELLED
]);

const INTENT_TRANSITIONS = new Map([

    [INTENT_STATE.ACTIVE, Object.freeze([
        INTENT_STATE.CONSUMED,
        INTENT_STATE.EXPIRED,
        INTENT_STATE.CANCELLED
    ])],

    // ---- ALL THREE TERMINAL, ALL THREE EMPTY ----
    //
    // CONSUMED especially. An intent that could return to ACTIVE
    // is an intent that can be spent twice, and single-use
    // consumption is the property that makes a reference safe to
    // hand to a payment rail at all.
    //
    // EXPIRED does not reopen either. An intent past its TTL is
    // dead whether or not a sweep has relabelled it - migration
    // 010 makes the clock authoritative, not the label - so a
    // transition back would contradict a decision PostgreSQL
    // already made inside the credit transaction.
    [INTENT_STATE.CONSUMED, Object.freeze([])],
    [INTENT_STATE.EXPIRED, Object.freeze([])],
    [INTENT_STATE.CANCELLED, Object.freeze([])]

]);

// ============================================================
// Checking
// ============================================================

export const TRANSITION_ERROR = Object.freeze({
    UNKNOWN_FROM: "UNKNOWN_FROM_STATE",
    UNKNOWN_TO: "UNKNOWN_TO_STATE",
    TERMINAL: "TERMINAL_STATE",
    NOT_ALLOWED: "TRANSITION_NOT_ALLOWED"
});

function check(table, states, from, to) {

    if (!states.includes(from)) {
        return { allowed: false, reason: TRANSITION_ERROR.UNKNOWN_FROM };
    }

    if (!states.includes(to)) {
        return { allowed: false, reason: TRANSITION_ERROR.UNKNOWN_TO };
    }

    const next = table.get(from);

    // A terminal state is reported AS terminal rather than as a
    // generic refusal. "You cannot do that" and "that record is
    // finished" are different facts, and an operator reading a
    // failure_reason should not have to guess which.
    if (next.length === 0) {
        return { allowed: false, reason: TRANSITION_ERROR.TERMINAL };
    }

    if (!next.includes(to)) {
        return { allowed: false, reason: TRANSITION_ERROR.NOT_ALLOWED };
    }

    return { allowed: true, reason: null };

}

export function checkEventTransition(from, to) {
    return check(EVENT_TRANSITIONS, EVENT_STATES, from, to);
}

export function checkIntentTransition(from, to) {
    return check(INTENT_TRANSITIONS, INTENT_STATES, from, to);
}

export const canEventTransition = (from, to) =>
    checkEventTransition(from, to).allowed === true;

export const canIntentTransition = (from, to) =>
    checkIntentTransition(from, to).allowed === true;

export const isEventTerminal = (state) =>
    TERMINAL_EVENT_STATES.includes(state);

export const isIntentTerminal = (state) =>
    TERMINAL_INTENT_STATES.includes(state);

/** Successors of `from`, or an empty list for a terminal state. */
export function nextEventStates(from) {
    return EVENT_TRANSITIONS.get(from) || Object.freeze([]);
}

export function nextIntentStates(from) {
    return INTENT_TRANSITIONS.get(from) || Object.freeze([]);
}

export default checkEventTransition;
