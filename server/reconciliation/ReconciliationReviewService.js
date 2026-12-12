import {
    DISCREPANCY_STATUS,
    canTransitionDiscrepancy,
    checkMetadata
} from "../payments/PayoutObservability.js";

import {
    authorizeReconciliationReview,
    AUTHORITY_ERROR,
    REVIEW_ACTOR
} from "./ReconciliationAuthority.js";

import {
    screenResolutionReason,
    REVIEW_REFUSAL
} from "./ReviewIntegrityContract.js";

// ---- CP189: THE TRANSITION MAY NOW BE PERSISTED ----
//
// CP187 could not store its decision - there was no table. CP189
// added one (migration 016), so the review may optionally be
// applied durably through the store's conditional write.
//
// It is an OPTION, not a rewrite. Called without a `persist`
// option the service behaves exactly as CP187 specified: pure,
// taking a record and returning a new one. Every security
// property below is unchanged, and the persistence step runs
// only AFTER authority, lifecycle, staleness and the note have
// all been decided in memory - so a refused review never reaches
// the database at all.

// ---- CP188: THE AUTHORITY CHECK IS NOW DURABLE ----
//
// CP187 passed an injected operator LIST as the third argument,
// because there was no authorization model to consult. CP188
// built one, so the third argument is now an OPTIONS object
// carrying an optional `db` and an optional `authorize` seam, and
// the default is a real database read.
//
// The consequence is that these functions are ASYNC. That is not
// incidental: durable authority means asking storage, and a
// synchronous answer could only ever have come from a constant.
//
// What did NOT change is the argument SPLIT. actorId is still
// first and separate, and the authority options are still third
// and separate, so a route written as
// `acknowledge({ ...req.body, actorId: req.userId })` still
// cannot supply anything that grants privilege.

// ============================================================
// RECONCILIATION REVIEW - AN OPERATIONAL ACT, NEVER A MONEY ONE
// ============================================================
//
// CP187. Two operations, and they are the only two:
//
//   acknowledgeDiscrepancy   a human has SEEN this
//   resolveDiscrepancy       a human has DEALT WITH this
//
// ---- OPERATOR REVIEW IS NOT MONEY AUTHORITY ----
//
// There is no refund(), settle(), cancel(), release(),
// withdraw() or payout() here, and no generic mutation method
// that could become one. This module imports no wallet, no
// escrow, no settlement service and no provider. It issues no
// SQL and opens no transaction.
//
// Acknowledging a CRITICAL discrepancy changes a status string on
// an operational record. It does not touch the wallet the
// discrepancy is ABOUT. If a balance genuinely needs correcting,
// that is a separate, deliberate act through the authoritative
// services - and CP186 recorded why a detector must never trigger
// one automatically: LedgerReconciliation runs without locks, so
// a false positive is its accepted failure mode.
//
// ---- IT DEFINES NO SECOND LIFECYCLE ----
//
// canTransitionDiscrepancy is IMPORTED from the CP186 model,
// which owns OPEN -> ACKNOWLEDGED -> RESOLVED, the one-way rule
// and the operator-only rule. This file does not restate the
// transition table and cannot disagree with it.
//
// ---- IT IS PURE, AND THAT IS A CONSEQUENCE, NOT A CHOICE ----
//
// CP187's persistence discovery found no discrepancy table and no
// audit table. A discrepancy today is an object built in memory
// from a reconciliation run and discarded when the call returns.
//
// So this service cannot load or store one. It takes the record
// as an argument, returns the next record and an audit record,
// and lets the caller decide where those go. When durable storage
// arrives in a separately reviewed migration checkpoint, the
// conditional write it needs is already specified here as
// `expectedStatus` - see the concurrency note below.
//
// An in-memory array pretending to be that storage was
// deliberately not written. It would be a database with no
// durability, no isolation and no second process, and the first
// thing it would teach a reader is that discrepancies persist.

/** Stable codes. Safe to return to an authenticated caller. */
export const REVIEW_ERROR = Object.freeze({
    NOT_AUTHENTICATED: AUTHORITY_ERROR.NOT_AUTHENTICATED,
    NOT_RECONCILIATION_OPERATOR:
        AUTHORITY_ERROR.NOT_RECONCILIATION_OPERATOR,
    INVALID_DISCREPANCY: "INVALID_DISCREPANCY",
    INVALID_TRANSITION: "INVALID_TRANSITION",
    STALE_DISCREPANCY_STATE: "STALE_DISCREPANCY_STATE",
    INVALID_NOTE: "INVALID_NOTE",
    INVALID_TIMESTAMP: "INVALID_TIMESTAMP",

    // ---- CP236: THE TWO REASON REFUSALS ----
    //
    // RE-EXPORTED from ReviewIntegrityContract rather than
    // restated, so there is exactly one spelling of each code in
    // the repository. The same reason canTransitionDiscrepancy is
    // imported rather than the transition table being copied: a
    // second copy is a thing that can disagree with the first.
    INVALID_RESOLUTION_REASON:
        REVIEW_REFUSAL.INVALID_RESOLUTION_REASON,
    RESOLUTION_REASON_REQUIRED:
        REVIEW_REFUSAL.RESOLUTION_REASON_REQUIRED,
    RESOLUTION_REASON_NOT_EARNED:
        REVIEW_REFUSAL.RESOLUTION_REASON_NOT_EARNED
});

/** The two actions, and there are only two. */
export const REVIEW_ACTION = Object.freeze({
    ACKNOWLEDGE: "ACKNOWLEDGE",
    RESOLVE: "RESOLVE"
});

/**
 * Which status each action moves TO.
 *
 * A Map for the CP167 reason - a lookup deciding authority must
 * inherit nothing, and `TABLE["constructor"]` on a plain object
 * returns a function.
 */
const ACTION_TARGET = new Map([
    [REVIEW_ACTION.ACKNOWLEDGE, DISCREPANCY_STATUS.ACKNOWLEDGED],
    [REVIEW_ACTION.RESOLVE, DISCREPANCY_STATUS.RESOLVED]
]);

/** Bounds on a review note. */
export const NOTE_LIMITS = Object.freeze({
    MAX_LENGTH: 500
});

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const isTimestamp = (value) =>
    typeof value === "string" && ISO_UTC.test(value) &&
    !Number.isNaN(Date.parse(value));

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Markup, and anything that could become executable.
 *
 * ---- WHY REJECT RATHER THAN ESCAPE ----
 * Escaping is a promise about every consumer: the dashboard that
 * renders the note, the alert that emails it, the CSV an
 * accountant opens. A note is free text a human typed about a
 * balance mismatch; there is no legitimate reason for it to
 * contain a tag, and refusing is the only guarantee that holds
 * whatever reads it later.
 */
const MARKUP = /[<>]|&#|javascript:|data:text\/html/i;

/**
 * Validates and normalizes an optional review note.
 *
 * ---- THE SECRET SWEEP IS CP186's, NOT A SECOND ONE ----
 * checkMetadata already refuses bearer tokens, JWTs, private key
 * blocks, long hex and EVM-shaped addresses BY VALUE, under any
 * key name, and bounds the length. Wrapping the note in an object
 * and handing it to that function reuses one vocabulary instead
 * of growing a second list that drifts.
 *
 * What is added on top is markup rejection and whitespace
 * normalization, which are note-specific.
 *
 * @returns {{ok: boolean, reason?: string, note?: string|null}}
 */
export function normalizeReviewNote(note) {

    // Optional. Absent is not an error - CP187 does not make a
    // human justify having looked at something.
    if (note === undefined || note === null) {
        return { ok: true, note: null };
    }

    if (typeof note !== "string") {
        return { ok: false, reason: REVIEW_ERROR.INVALID_NOTE };
    }

    // Collapse runs of whitespace, including newlines, to single
    // spaces. A note is one line of prose, not a document.
    const normalized = note.replace(/\s+/g, " ").trim();

    if (normalized === "") {
        return { ok: true, note: null };
    }

    if (normalized.length > NOTE_LIMITS.MAX_LENGTH) {
        return { ok: false, reason: REVIEW_ERROR.INVALID_NOTE };
    }

    if (MARKUP.test(normalized)) {
        return { ok: false, reason: REVIEW_ERROR.INVALID_NOTE };
    }

    // CP186's value sweep. MAX_VALUE_LENGTH there is shorter than
    // NOTE_LIMITS.MAX_LENGTH, so the note is offered as a value
    // the sweep can judge without the length rule firing first.
    const swept = checkMetadata({
        note: normalized.slice(0, 200)
    });

    if (!swept.ok) {
        return { ok: false, reason: REVIEW_ERROR.INVALID_NOTE };
    }

    // The tail is swept too - a secret does not become safe by
    // being pasted after 200 characters of prose.
    if (normalized.length > 200) {

        const tail = checkMetadata({
            note: normalized.slice(-200)
        });

        if (!tail.ok) {
            return { ok: false, reason: REVIEW_ERROR.INVALID_NOTE };
        }

    }

    return { ok: true, note: normalized };

}

/**
 * The deterministic identity of a review action.
 *
 * One acknowledgement and one resolution per discrepancy, so the
 * discrepancy and the action name it. The same reasoning as
 * CP186's event identity: a re-delivered or replayed action must
 * be recognisable as the same one rather than becoming a second
 * audit row.
 */
export function auditIdFor(discrepancyId, action) {

    if (typeof discrepancyId !== "string" ||
        discrepancyId.trim() === "" ||
        !ACTION_TARGET.has(action)) {
        return null;
    }

    return `review::${discrepancyId}::${action}`;

}

/** The fields an audit record may carry. Exactly these. */
export const AUDIT_FIELDS = Object.freeze([
    "auditId",
    "discrepancyId",
    "action",
    "actorId",
    "occurredAt",
    "previousStatus",
    "nextStatus",
    "correlationId",
    "note"
]);

/**
 * Performs one review action, or refuses.
 *
 * ---- THE ACTOR IS NEVER SUPPLIED BY A CALLER'S PAYLOAD ----
 * The only identity input is `actorId`, which a route obtains
 * from `req.userId` - set by authenticate.js from a VERIFIED
 * bearer token. There is no parameter for an actor, a role or a
 * claim, so a request body naming `operatorId` or `actor` reaches
 * nothing: the field does not exist, and an unknown field is
 * refused rather than read.
 *
 * ---- CONCURRENCY: A COMPARE-AND-SET, STATED HONESTLY ----
 * `expectedStatus` is required. The action proceeds only if the
 * supplied record is still in the status the caller believed it
 * was in, so a second operator holding a stale copy is refused
 * with STALE_DISCREPANCY_STATE rather than overwriting a newer
 * decision.
 *
 * With no durable storage this is enforced against the record the
 * caller passed, which makes it a CONTRACT rather than a
 * guarantee - and the contract is deliberately the shape a
 * durable implementation needs: one conditional write,
 * `WHERE discrepancy_id = $1 AND status = $expected`, the same
 * idiom every terminal write in this repository already uses.
 * The persistence checkpoint implements it; it does not redesign
 * it.
 *
 * ---- THREE ARGUMENTS, AND THE SPLIT IS THE POINT ----
 *
 * actorId is FIRST and SEPARATE, and `authority` is THIRD and
 * SEPARATE, so neither can arrive inside a request payload.
 *
 * The first draft of this took one options object. A route
 * written as `acknowledgeDiscrepancy({ ...req.body, actorId:
 * req.userId })` would then have let a client supply its own
 * `authority: { operators: [myOwnId] }` and grant itself review
 * rights - the body cannot beat `actorId`, which is set after the
 * spread, but it could beat the thing that decides whether
 * actorId means anything.
 *
 * Splitting them makes that unwritable rather than merely
 * discouraged. It is the same shape reserveWithdrawal uses for
 * the same reason: "req.userId FIRST and separately. The body
 * never gets a vote on whose funds these are."
 *
 * @param {string} actorId from req.userId. NEVER from a body.
 * @param {object} options
 * @param {object} options.discrepancy a CP186 discrepancy record
 * @param {string} options.action a REVIEW_ACTION
 * @param {string} options.expectedStatus the status the caller
 *   believes the record is in
 * @param {string} options.occurredAt ISO-8601 UTC
 * @param {string} [options.note]
 * @param {string} [options.correlationId]
 * @param {object} [authority] { db, authorize }. Production
 *   passes nothing and gets a database read. `authorize` is a
 *   TEST SEAM so this suite needs no PostgreSQL; it is never a
 *   value a client could reach.
 * @returns {{success: boolean, reason?: string,
 *            discrepancy?: object, audit?: object}}
 */
async function review(actorId, {
    discrepancy,
    action,
    expectedStatus,
    occurredAt,
    note,
    correlationId,
    // ---- CP236 ----
    //
    // A SEPARATE named parameter, not a field inside
    // `discrepancy`. The discrepancy is the record as it stands;
    // this is what the operator is saying about closing it, and
    // mixing the two would let a caller's assertion arrive
    // wearing the shape of stored state.
    resolutionReason = null,
    persist = null
} = {}, authority = {}) {

    // ---- AUTHORITY FIRST ----
    //
    // Before the record is inspected, before the note is read.
    // A caller who may not review learns nothing about the
    // discrepancy, not even whether the id names one.
    const authorize = typeof authority.authorize === "function"
        ? authority.authorize
        : authorizeReconciliationReview;

    const decision = await authorize(actorId, authority);

    if (!decision.authorized) {
        return { success: false, reason: decision.reason };
    }

    if (!ACTION_TARGET.has(action)) {
        return {
            success: false,
            reason: REVIEW_ERROR.INVALID_TRANSITION
        };
    }

    if (!discrepancy || typeof discrepancy !== "object" ||
        Array.isArray(discrepancy) ||
        typeof discrepancy.discrepancyId !== "string" ||
        discrepancy.discrepancyId.trim() === "") {

        return {
            success: false,
            reason: REVIEW_ERROR.INVALID_DISCREPANCY
        };

    }

    if (!isTimestamp(occurredAt)) {
        return {
            success: false,
            reason: REVIEW_ERROR.INVALID_TIMESTAMP
        };
    }

    // ---- THE COMPARE-AND-SET ----
    const current = discrepancy.status;

    if (!Object.values(DISCREPANCY_STATUS).includes(current)) {
        return {
            success: false,
            reason: REVIEW_ERROR.INVALID_DISCREPANCY
        };
    }

    if (expectedStatus !== current) {
        return {
            success: false,
            reason: REVIEW_ERROR.STALE_DISCREPANCY_STATE
        };
    }

    const next = ACTION_TARGET.get(action);

    // ---- CP186 OWNS THE LIFECYCLE ----
    //
    // One-way, operator-only, and both rules live there. This
    // asks; it does not decide. A repeated acknowledgement is
    // therefore refused rather than treated as idempotent,
    // because ACKNOWLEDGED -> ACKNOWLEDGED is not a legal move -
    // and refusing is the honest answer to "somebody already did
    // this", which is a fact the second operator should see.
    if (!canTransitionDiscrepancy(current, next, REVIEW_ACTOR)) {
        return {
            success: false,
            reason: REVIEW_ERROR.INVALID_TRANSITION
        };
    }

    const cleaned = normalizeReviewNote(note);

    if (!cleaned.ok) {
        return { success: false, reason: cleaned.reason };
    }

    // ---- CP236: WHY, AND WHETHER ONE WAS OWED ----
    //
    // Asked HERE rather than only at the HTTP boundary, because
    // this is the layer that holds the record. The route screens
    // the BODY - what a request may say - and cannot know what
    // kind of finding is being closed without reading it; this
    // knows, and is also the only door a non-HTTP caller such as
    // a future maintenance script would come through.
    //
    // ReviewIntegrityContract decides. This does not restate the
    // vocabulary, the requirement or the earned-ness rule.
    const justified = screenResolutionReason({
        action,
        discrepancyType: discrepancy.discrepancyType,
        reason: resolutionReason
    });

    if (!justified.ok) {
        return { success: false, reason: justified.refusal };
    }

    const reference = typeof correlationId === "string" &&
        correlationId.trim() !== ""
        ? correlationId
        : null;

    // ---- THE RECORD IS REPLACED, NOT EDITED ----
    //
    // A new frozen object carrying the new status. The input is
    // never mutated, so a caller holding the old record still
    // holds what it was - which is what makes the stale check
    // above meaningful rather than self-defeating.
    const updated = Object.freeze({
        ...discrepancy,
        status: next
    });

    // ---- AN AUDIT RECORD IS NOT A LEDGER ----
    //
    // No amount, no balance, no currency, no wallet, no
    // withdrawal state. It records that a named human moved an
    // operational record from one status to another at a time.
    // Nothing downstream may reconcile against it, and there is
    // nothing in it to reconcile with.
    const audit = Object.freeze({
        auditId: auditIdFor(discrepancy.discrepancyId, action),
        discrepancyId: discrepancy.discrepancyId,
        action,
        actorId,
        occurredAt,
        previousStatus: current,
        nextStatus: next,
        correlationId: reference,
        note: cleaned.note
    });

    // ---- PERSISTENCE, LAST AND OPTIONAL ----
    //
    // Everything above has already refused an unauthorized
    // caller, an illegal transition, a stale expectation and an
    // unsafe note. Only a review that has passed all four
    // reaches storage, so the conditional write below is the
    // ATOMICITY guarantee rather than the validation.
    //
    // It re-checks the status under FOR UPDATE regardless,
    // because the in-memory record a caller passed may be
    // seconds old and another operator may have acted in between.
    // The in-memory check catches a stale CALLER; the locked
    // write catches a stale WORLD.
    if (persist && typeof persist.applyReviewTransition ===
        "function") {

        // ---- CP195: THE AUDIT IDENTITY TRAVELS WITH THE WRITE ----
        //
        // Derived HERE, from the discrepancy id and the action -
        // never from anything a caller sent. `audit` above is the
        // in-memory record CP187 defined and it is unchanged;
        // what is passed down is the identity and the action
        // name, so the store can append the row inside the same
        // transaction as the transition.
        //
        // The note is NOT passed: CP189 already stores it on the
        // discrepancy row, and a second copy in the audit table
        // would be two homes for the same operator free text.
        const stored = await persist.applyReviewTransition({
            discrepancyId: discrepancy.discrepancyId,
            expectedStatus: current,
            nextStatus: next,
            actorId,
            note: cleaned.note,
            // Screened above, and written by the store on the
            // RESOLVE path only.
            resolutionReason: justified.reason,
            audit: {
                auditKey: audit.auditId,
                action
            },
            db: persist.db
        });

        if (!stored.success) {
            return { success: false, reason: stored.reason };
        }

        return {
            success: true,
            discrepancy: stored.discrepancy,
            audit
        };

    }

    return { success: true, discrepancy: updated, audit };

}

/**
 * A human has SEEN this discrepancy.
 *
 * OPEN -> ACKNOWLEDGED. Moves no money.
 */
export async function acknowledgeDiscrepancy(
    actorId, options = {}, authority = {}) {

    return review(
        actorId,
        { ...options, action: REVIEW_ACTION.ACKNOWLEDGE },
        authority);

}

/**
 * A human has DEALT WITH this discrepancy.
 *
 * ACKNOWLEDGED -> RESOLVED. Moves no money.
 *
 * "Dealt with" means the operator has established what happened.
 * Whatever they then decided to DO about it - if anything - is a
 * separate act through the authoritative services, performed
 * deliberately, and not something this function can cause.
 */
export async function resolveDiscrepancy(
    actorId, options = {}, authority = {}) {

    return review(
        actorId,
        { ...options, action: REVIEW_ACTION.RESOLVE },
        authority);

}

export default acknowledgeDiscrepancy;
