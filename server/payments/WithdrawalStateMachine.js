// ============================================================
// WITHDRAWAL STATE MACHINE - THE TRANSITION TABLE, ALONE
// ============================================================
//
// CP180.1. One authoritative statement of which withdrawal
// states exist and which moves between them are legal.
//
// ---- IT MOVES NO MONEY AND READS NO DATABASE ----
// There is no import of a pool, a service or a model anywhere in
// this file, and nothing here writes a row. It answers one
// question - "is this transition allowed, by this actor, on this
// evidence" - and the caller does the work. CP180.2 will add the
// service that takes the row lock, applies the balance move and
// writes the ledger; it will ask this module first.
//
// Keeping the answer separate from the act is what lets every
// illegal transition be tested without a database, and what stops
// the rules being restated in a route, a sweep and a service
// until three copies disagree.
//
// ---- WHY A Map AND NOT AN OBJECT ----
// CP167 found five lookups in this repository of the shape
// `TABLE[key] || FALLBACK`, every one of which returned a
// function for `toString`, `constructor` and `valueOf` because
// Object.freeze does not detach Object.prototype. A state machine
// asked whether "constructor" may become "PAID" must answer no,
// not inherit something truthy. A Map has no prototype chain for
// string keys, so the hazard cannot arise - see B7 in the suite.

/** Every state a withdrawal row may hold. */
export const WITHDRAWAL_STATE = Object.freeze({
    RESERVED: "RESERVED",
    SUBMITTING: "SUBMITTING",
    SUBMITTED: "SUBMITTED",
    PAID: "PAID",
    FAILED: "FAILED",
    REVIEW_REQUIRED: "REVIEW_REQUIRED",
    CANCELLED: "CANCELLED"
});

export const WITHDRAWAL_STATES = Object.freeze(
    Object.values(WITHDRAWAL_STATE));

/**
 * States from which nothing may follow.
 *
 * ---- WHY FAILED IS HERE ----
 * CP180 asked whether FAILED could later become PAID. It cannot,
 * and the reason is arithmetic rather than policy: migration 012
 * section 11 returns the locked funds to available on FAILED, and
 * withdrawals_release_matches_outcome permits released_at only
 * for CANCELLED and FAILED. Paying a row whose funds already went
 * back would credit the user and pay them - money created out of
 * a state transition.
 *
 * The state for "we do not know yet" is REVIEW_REQUIRED, where
 * the funds deliberately stay locked (012:43-48). That is the
 * only honest place for an unresolved payout to sit, and it is
 * why 012 created it.
 */
export const TERMINAL_WITHDRAWAL_STATES = Object.freeze([
    WITHDRAWAL_STATE.PAID,
    WITHDRAWAL_STATE.FAILED,
    WITHDRAWAL_STATE.CANCELLED
]);

/**
 * States in which the amount is still held against the wallet.
 *
 * Must agree with WITHDRAWAL_HOLDING_STATES in WithdrawalService,
 * which LedgerReconciliation:359 already uses as the locked-side
 * term. The suite asserts the two are identical rather than
 * importing one from the other: WithdrawalService reaches
 * config/database.js and would drag a Pool into a pure module.
 */
export const HOLDING_WITHDRAWAL_STATES = Object.freeze([
    WITHDRAWAL_STATE.RESERVED,
    WITHDRAWAL_STATE.SUBMITTING,
    WITHDRAWAL_STATE.SUBMITTED,
    WITHDRAWAL_STATE.REVIEW_REQUIRED
]);

/** Who is asking. Never a value read from a request body. */
export const TRANSITION_ACTOR = Object.freeze({

    // The authenticated owner of the withdrawal. Entitled to
    // exactly one move, and it is the one that gives their own
    // money back.
    OWNER: "OWNER",

    // The payout worker or recovery sweep. Server-side, scheduled,
    // never reachable over HTTP.
    WORKER: "WORKER",

    // A human resolving REVIEW_REQUIRED. There is no admin role in
    // this codebase - tournament.routes.js:15-33 refuses to invent
    // one - so nothing exposes this actor yet. It is named here so
    // the transition table can say which moves would need it,
    // rather than leaving them apparently open.
    OPERATOR: "OPERATOR"
});

/** Stable codes. Safe to log; never returned raw to a client. */
export const TRANSITION_ERROR = Object.freeze({
    UNKNOWN_STATE: "UNKNOWN_WITHDRAWAL_STATE",
    TERMINAL_STATE: "WITHDRAWAL_ALREADY_TERMINAL",
    ILLEGAL_TRANSITION: "ILLEGAL_WITHDRAWAL_TRANSITION",
    WRONG_ACTOR: "TRANSITION_ACTOR_NOT_PERMITTED",
    PROVIDER_EVIDENCE_REQUIRED: "PROVIDER_EVIDENCE_REQUIRED",
    REVIEW_AUTHORITY_REQUIRED: "REVIEW_AUTHORITY_REQUIRED"
});

/**
 * The table. One entry per legal move, and nothing else is legal.
 *
 *   RESERVED ─▶ SUBMITTING ─▶ SUBMITTED ─▶ PAID
 *       │           │             │
 *       │           ├─▶ FAILED    ├─▶ FAILED
 *       │           └─▶ REVIEW_REQUIRED ◀┘
 *       │                   │
 *       │                   ├─▶ PAID
 *       │                   └─▶ FAILED
 *       └─▶ CANCELLED
 *
 * Deliberately absent, and each for its own reason:
 *
 *   RESERVED -> SUBMITTED   would skip the pre-call commit that
 *                           makes a crash mid-send detectable.
 *   RESERVED -> PAID        would pay without ever submitting.
 *   SUBMITTING -> CANCELLED cancellation is only reachable from
 *                           RESERVED; 012 section 10 states in SQL
 *                           that a CANCELLED row can never have
 *                           reached a provider.
 *   anything -> RESERVED    a reservation is created, not
 *                           returned to.
 */
const TRANSITIONS = new Map([

    [WITHDRAWAL_STATE.RESERVED, Object.freeze([
        WITHDRAWAL_STATE.SUBMITTING,
        WITHDRAWAL_STATE.CANCELLED
    ])],

    [WITHDRAWAL_STATE.SUBMITTING, Object.freeze([
        WITHDRAWAL_STATE.SUBMITTED,
        WITHDRAWAL_STATE.FAILED,
        WITHDRAWAL_STATE.REVIEW_REQUIRED
    ])],

    [WITHDRAWAL_STATE.SUBMITTED, Object.freeze([
        WITHDRAWAL_STATE.PAID,
        WITHDRAWAL_STATE.FAILED,
        WITHDRAWAL_STATE.REVIEW_REQUIRED
    ])],

    [WITHDRAWAL_STATE.REVIEW_REQUIRED, Object.freeze([
        WITHDRAWAL_STATE.PAID,
        WITHDRAWAL_STATE.FAILED
    ])],

    [WITHDRAWAL_STATE.PAID, Object.freeze([])],
    [WITHDRAWAL_STATE.FAILED, Object.freeze([])],
    [WITHDRAWAL_STATE.CANCELLED, Object.freeze([])]

]);

/**
 * Which actor may perform each move.
 *
 * Keyed "FROM->TO". A move absent from this map is permitted to
 * WORKER only, which is the safe default: WORKER is the one actor
 * with no HTTP surface at all.
 */
const ACTORS = new Map([
    ["RESERVED->CANCELLED", TRANSITION_ACTOR.OWNER],
    ["REVIEW_REQUIRED->PAID", TRANSITION_ACTOR.OPERATOR],
    ["REVIEW_REQUIRED->FAILED", TRANSITION_ACTOR.OPERATOR]
]);

/**
 * Moves that may be named by an authenticated end user.
 *
 * Exactly one. A client asking for any other target is refused
 * before the row is read, so no request body can ever select
 * SUBMITTING, SUBMITTED, PAID, FAILED or REVIEW_REQUIRED - the
 * five that decide whether money left.
 */
const CLIENT_SELECTABLE = Object.freeze([
    WITHDRAWAL_STATE.CANCELLED
]);

const isState = (value) =>
    typeof value === "string" && TRANSITIONS.has(value);

const nonEmpty = (value) =>
    typeof value === "string" && value.trim() !== "";

/** May an authenticated end user name this target at all? */
export function isClientSelectable(to) {
    return CLIENT_SELECTABLE.includes(to);
}

/** Is this state terminal? */
export function isTerminal(state) {
    return TERMINAL_WITHDRAWAL_STATES.includes(state);
}

/** The legal targets from a state. Empty for unknown states. */
export function nextStates(from) {
    return TRANSITIONS.get(from) || [];
}

/**
 * The whole policy, as data rather than as thrown control flow.
 *
 * ---- WHAT EVIDENCE MEANS ----
 *
 * -> PAID always requires provider identity, from any source
 *    state. PAID is the only transition that asserts money left
 *    the platform, and the only thing that can honestly assert it
 *    is the provider's own identifier for the transfer. A row that
 *    reached PAID without one could never be reconciled against a
 *    provider statement, which is the whole purpose of
 *    idx_withdrawals_provider_tx.
 *
 * -> FAILED from REVIEW_REQUIRED requires an operator. Every
 *    other route to FAILED is the worker acting on a provider
 *    answer; this one is a human deciding that an unknown outcome
 *    was in fact no payout, and releasing the funds on that
 *    decision. 012:44-48 makes REVIEW_REQUIRED terminal only by
 *    operator action, and this is that sentence in code.
 *
 * @param {object} move
 * @param {string} move.from - the CURRENT state, read from the
 *   locked row. Never from a request.
 * @param {string} move.to
 * @param {string} [move.actor=WORKER]
 * @param {object} [move.evidence] - { provider, providerTxId,
 *   operatorId }
 * @returns {{allowed: boolean, reason: (string|null)}}
 */
export function checkTransition({
    from,
    to,
    actor = TRANSITION_ACTOR.WORKER,
    evidence = {}
} = {}) {

    const refuse = (reason) => ({ allowed: false, reason });

    if (!isState(from) || !isState(to)) {
        return refuse(TRANSITION_ERROR.UNKNOWN_STATE);
    }

    // Checked before the table so a move out of a terminal state
    // reports WHY rather than the generic refusal. PAID, FAILED
    // and CANCELLED have empty target lists, so the table would
    // also refuse - this only makes the answer legible.
    if (isTerminal(from)) {
        return refuse(TRANSITION_ERROR.TERMINAL_STATE);
    }

    if (!nextStates(from).includes(to)) {
        return refuse(TRANSITION_ERROR.ILLEGAL_TRANSITION);
    }

    const required =
        ACTORS.get(`${from}->${to}`) || TRANSITION_ACTOR.WORKER;

    if (actor !== required) {
        return refuse(TRANSITION_ERROR.WRONG_ACTOR);
    }

    if (to === WITHDRAWAL_STATE.PAID &&
        !(nonEmpty(evidence.provider) &&
            nonEmpty(evidence.providerTxId))) {

        return refuse(TRANSITION_ERROR.PROVIDER_EVIDENCE_REQUIRED);

    }

    if (from === WITHDRAWAL_STATE.REVIEW_REQUIRED &&
        !nonEmpty(evidence.operatorId)) {

        return refuse(TRANSITION_ERROR.REVIEW_AUTHORITY_REQUIRED);

    }

    return { allowed: true, reason: null };

}

/** True only when checkTransition would allow it. */
export function canTransition(move) {
    return checkTransition(move).allowed === true;
}

/**
 * The same policy, as a throw, for call sites inside a
 * transaction that must abort rather than branch.
 *
 * The thrown Error carries `.code`, one of TRANSITION_ERROR, so a
 * caller logs a stable string rather than a sentence.
 */
export function assertTransition(move) {

    const verdict = checkTransition(move);

    if (verdict.allowed) {
        return verdict;
    }

    const error = new Error(
        `Refused withdrawal transition: ${verdict.reason}`);

    error.code = verdict.reason;

    throw error;

}

export default checkTransition;
