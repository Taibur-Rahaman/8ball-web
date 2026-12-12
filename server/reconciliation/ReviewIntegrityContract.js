// ============================================================
// OPERATOR REVIEW INTEGRITY - CP236
// ============================================================
//
// What an operator may say when they close an approval-drift
// finding, and what a request may never be allowed to say at all.
//
// ---- RESOLVED IS NOT APPROVED ----
//
// The distinction this checkpoint exists to hold. Five separate
// things, none of them an alias for another:
//
//   FINDING     a machine detected a discrepancy
//   REVIEW      a human looked at it
//   RESOLUTION  a human recorded that it was handled
//   APPROVAL    a separately authorized production decision
//   ACTIVATION  a separate configuration action
//
// An operator closing a finding is saying "I have dealt with
// this report". They are not saying the integration is approved,
// the network is active, or anything may now move money. CP232
// owns approval, CP229 owns activation, and neither capability
// exists in this system - PRODUCTION_ACTIVATION_APPROVER is
// still absent from the operator vocabulary and CP236 does not
// add it.
//
// ---- THE THREE GAPS CP236 FOUND, BY RUNNING THE CODE ----
//
// The existing workflow was audited by driving the real HTTP
// routes against a real database. Most of it already held: an
// unauthenticated caller got 401, a non-operator got 403, the
// actor came from the verified token and not the body, the state
// machine was one-way and operator-only, and a hostile request
// changed nothing in production.
//
// Three things did not:
//
// 1. HOSTILE AUTHORITY FIELDS WERE SILENTLY IGNORED. A request
//    carrying `approved: true`, `activate: true`,
//    `enableDeposit: true` and `operatorId: <somebody else>`
//    returned 200 OK. Nothing was granted - the actor still came
//    from the token and production was untouched - but the
//    sender had no way to learn their attempt was refused rather
//    than honoured.
//
//    CP232 and CP233 both already refuse a caller-supplied
//    verdict ON SIGHT for exactly this reason: a silent ignore
//    leaves the sender believing it worked, and leaves the next
//    reader of the code believing the field is honoured.
//
// 2. THERE WAS NO CLOSED RESOLUTION REASON. The only record of
//    WHY a finding was closed was a free-text note. A note is
//    prose for a human; it cannot be counted, filtered, or
//    audited for a pattern like "every licensing finding this
//    quarter was closed as a false positive".
//
// 3. THERE WAS NO APPROVAL-SPECIFIC REFUSAL CODE. Nothing in the
//    vocabulary said "you are trying to use a resolution
//    endpoint to approve something".
//
// ---- IT CREATES NO AUTHORITY AND NO SECOND FRAMEWORK ----
//
// No new role, no new capability, no second review service, no
// second audit trail. This module screens a request and names a
// reason; CP187 still performs the review, CP195 still records
// it, and CP188's narrow operator authority is still the only
// authority involved.

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


// ============================================================
// PHASE 1 - THE FIVE THINGS, NAMED
// ============================================================

/**
 * The distinct acts, written down so they cannot drift into
 * being synonyms.
 *
 * This is a vocabulary, not a state machine - CP186 owns the
 * state machine and CP236 does not add to it. What this names is
 * the CATEGORY of act, which is what a reader confuses when they
 * see "resolve" and think "approve".
 */
export const OPERATOR_ACT = Object.freeze({
    /** Looking at a finding. Changes nothing. */
    REVIEW: "REVIEW",

    /** Recording that a human has seen it. CP186 ACKNOWLEDGED. */
    ACKNOWLEDGEMENT: "ACKNOWLEDGEMENT",

    /** Recording that it was handled. CP186 RESOLVED. */
    RESOLUTION: "RESOLUTION"
});


/**
 * Acts this system deliberately does NOT offer an operator.
 *
 * Named so the absence is checkable. A test asserts none of
 * these appears in OPERATOR_ACT, so the day somebody adds one
 * the binding fails and has to be narrowed deliberately - the
 * CP217-A31 pattern.
 */
export const NOT_OPERATOR_ACTS = Object.freeze([
    "APPROVAL",
    "ACTIVATION",
    "ENABLEMENT",
    "REVOCATION",
    "PROVIDER_CONFIGURATION",
    "VALIDATOR_REGISTRATION",
    "CREDENTIAL_CONFIGURATION",
    "COMPLIANCE_CONFIGURATION",

    // ---- CP257: THE FINANCIAL ACTS ----
    //
    // Added when CP257 gave a DEPOSIT finding a review
    // lifecycle. Until then every finding an operator could
    // reach was about a record disagreeing with another record,
    // and the acts worth naming as absent were all about
    // production configuration.
    //
    // A deposit finding is different in one way that matters:
    // its subject is an event that may represent money someone
    // actually sent. The obvious next thought on reading such a
    // finding is "so credit them" - which is precisely why the
    // absence of that act has to be checkable rather than
    // merely true.
    //
    // None of these exists anywhere an operator can reach.
    // CREDIT and REFUND have no authorized mechanism at all;
    // PAYOUT is WITHDRAWAL_REVIEW_OPERATOR, which is in the
    // authority vocabulary and deliberately not in GRANTABLE;
    // COMPLIANCE_PASS is decided by the CP250 gate at execution
    // time and cannot be stored, let alone asserted by a human.
    "CREDIT",
    "REFUND",
    "SETTLE",
    "PAYOUT",
    "COMPLIANCE_PASS"
]);


// ============================================================
// PHASE 4 - WHY A FINDING WAS CLOSED
// ============================================================

/**
 * The closed vocabulary of resolution reasons.
 *
 * ---- WHY A NOTE IS NOT ENOUGH ----
 *
 * CP187 records a free-text note and that stays: prose is how a
 * human explains a particular case. What prose cannot do is
 * answer "how many licensing findings were closed as false
 * positives last quarter", and that question is the one that
 * catches a workflow quietly going wrong.
 *
 * ---- NONE OF THESE MEANS "APPROVED" ----
 *
 * Every entry describes what happened to the FINDING. Not one
 * describes a decision about the integration, and there is
 * deliberately no `APPROVED`, `ACCEPTED`, `AUTHORIZED`,
 * `WAIVED` or `SIGNED_OFF` - each of those would read, to the
 * next person, as a production decision an operator is not
 * entitled to make.
 *
 * `ACKNOWLEDGED_PENDING_EXTERNAL_ACTION` carries the weight the
 * missing ones would want: the drift is real, somebody else has
 * to act, and closing the report does not close the problem.
 */
export const RESOLUTION_REASON = Object.freeze({
    /** The detection was wrong. The rail never drifted. */
    FALSE_POSITIVE: "FALSE_POSITIVE",

    /** The drift was genuine and has been fixed elsewhere. */
    REMEDIATED_EXTERNALLY: "REMEDIATED_EXTERNALLY",

    /** A later finding covers the same thing. */
    SUPERSEDED: "SUPERSEDED",

    /** Another open finding already describes it. */
    DUPLICATE: "DUPLICATE",

    /** The subject is gone - the rail was never live. */
    NO_LONGER_APPLICABLE: "NO_LONGER_APPLICABLE",

    /**
     * Real, understood, and waiting on somebody outside this
     * system. The report is closed; the drift is not.
     */
    ACKNOWLEDGED_PENDING_EXTERNAL_ACTION:
        "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION"
});


export const ALL_RESOLUTION_REASONS = Object.freeze(
    Object.values(RESOLUTION_REASON));


/**
 * Words that must never become a resolution reason.
 *
 * Asserted rather than merely absent, because the pressure to
 * add one of these is real: an operator who has satisfied
 * themselves that a rail is fine will reach for "APPROVED", and
 * a reason column containing that word is a production decision
 * recorded by somebody without the authority to make one.
 */
export const FORBIDDEN_REASON_WORDS = Object.freeze([
    "APPROVED", "APPROVE", "APPROVAL",
    "ACCEPTED", "AUTHORIZED", "AUTHORISED",
    "SIGNED_OFF", "SIGNOFF", "WAIVED", "OVERRIDE",
    "ACTIVATED", "ENABLED", "GRANTED"
]);


/** Is this a reason this system recognises? */
export function isResolutionReason(value) {
    return typeof value === "string" &&
        ALL_RESOLUTION_REASONS.includes(value);
}


// ============================================================
// PHASE 2 / 13 - WHAT A REQUEST MAY NEVER CARRY
// ============================================================

export const REVIEW_REFUSAL = Object.freeze({
    /** The body tried to name who is acting. */
    CALLER_SUPPLIED_IDENTITY: "CALLER_SUPPLIED_IDENTITY",

    /** The body tried to approve, activate or enable something. */
    APPROVAL_AUTHORITY_NOT_PROVISIONED:
        "APPROVAL_AUTHORITY_NOT_PROVISIONED",

    /** The body tried to reconfigure a rail. */
    CONFIGURATION_NOT_AN_OPERATOR_ACT:
        "CONFIGURATION_NOT_AN_OPERATOR_ACT",

    /** The body tried to declare where it is. */
    CALLER_SUPPLIED_ENVIRONMENT: "CALLER_SUPPLIED_ENVIRONMENT",

    /**
     * A field this endpoint does not accept.
     *
     * Its own code, separate from the three above, because it is
     * usually a typo rather than a probe and the sender deserves
     * to be told which of the two the server thinks it is.
     */
    UNKNOWN_REVIEW_FIELD: "UNKNOWN_REVIEW_FIELD",

    /** The body was not an object at all. */
    MALFORMED_REVIEW_REQUEST: "MALFORMED_REVIEW_REQUEST",

    /** A reason outside the closed vocabulary. */
    INVALID_RESOLUTION_REASON: "INVALID_RESOLUTION_REASON",

    /** An approval-drift finding closed with no reason at all. */
    RESOLUTION_REASON_REQUIRED: "RESOLUTION_REASON_REQUIRED",

    /**
     * A recognised reason attached to an act that closes nothing.
     *
     * Its own code rather than reusing INVALID_RESOLUTION_REASON,
     * which would be a lie: the word was in the vocabulary. What
     * was wrong is that an ACKNOWLEDGEMENT does not resolve
     * anything, so a reason on one records a decision nobody
     * took - migration 024's `reason_is_earned` CHECK, said in
     * words the sender can act on.
     */
    RESOLUTION_REASON_NOT_EARNED: "RESOLUTION_REASON_NOT_EARNED"
});


/**
 * Fields that name WHO is acting.
 *
 * The actor comes from the verified bearer token - `req.userId`,
 * set from the JWT subject - and from nowhere else. A body
 * carrying one of these is either confused or probing, and both
 * deserve an answer rather than a 200.
 */
export const IDENTITY_FIELDS = Object.freeze([
    "userId", "user_id", "operatorId", "operator_id",
    "reviewerId", "reviewer_id", "actorId", "actor_id",
    "resolvedBy", "resolved_by", "acknowledgedBy",
    "acknowledged_by", "authority", "role", "capability",
    "grantedAuthorities"
]);


/**
 * Fields that would make a resolution into an approval.
 *
 * PHASE 14's invariant, as a list: a resolution endpoint cannot
 * become an approval endpoint, and the way one usually does is
 * by growing a boolean.
 */
export const APPROVAL_FIELDS = Object.freeze([
    "approved", "approve", "approval", "authorize", "authorise",
    "activate", "activated", "enable", "enabled",
    "enableDeposit", "enablePayout", "enableRail",
    "signOff", "waive", "override", "force"
]);


/**
 * Fields that would reconfigure a rail.
 *
 * Distinct from the approval list because the refusal is
 * different: approving is a decision nobody here may take, and
 * reconfiguring is not an operator act at all.
 */
export const CONFIGURATION_FIELDS = Object.freeze([
    "provider", "network", "validator", "credential",
    "credentials", "compliance", "allowlist", "railImplemented",
    "depositRail", "payoutRail", "approvalState"
]);


/** Fields that would declare an environment. CP233's rule. */
export const ENVIRONMENT_FIELDS = Object.freeze([
    "environment", "env", "deployment"
]);


/**
 * The only fields a review request may carry.
 *
 * An allowlist rather than only a denylist, because a denylist
 * of dangerous names is a list somebody has to keep ahead of an
 * attacker's imagination. The four denylists above exist to give
 * a SPECIFIC refusal for four specific mistakes; this catches
 * everything else.
 *
 * ---- THREE, AND EVERY ONE OF THEM REACHES SOMETHING ----
 *
 * `expectedStatus` is CP187's compare-and-set, `note` is the
 * operator's prose, `reason` is CP236's closed vocabulary.
 *
 * `correlationId` was a candidate and was deliberately left out:
 * the review service accepts one but only ever puts it in an
 * in-memory audit object that the durable path discards, so
 * accepting it here would recreate on a smaller scale the exact
 * fault Phase 0 found - a field taken, answered 200, and reaching
 * nothing. An allowlist entry is a promise that the field is
 * used.
 */
export const ACCEPTED_REVIEW_FIELDS = Object.freeze([
    "expectedStatus", "note", "reason"
]);


const matches = (key, list) =>
    list.some((name) => name.toLowerCase() === key.toLowerCase());


/**
 * Screens a review request body BEFORE anything is done with it.
 *
 * ---- IT REFUSES, IT DOES NOT SANITISE ----
 *
 * The tempting alternative is to strip the offending keys and
 * carry on, which is what the route effectively did by ignoring
 * them. Stripping is worse than refusing for the same reason a
 * silent ignore is: the caller is told their request succeeded,
 * and the next person to read the handler cannot tell whether
 * the field is honoured.
 *
 * ---- IT GRANTS NOTHING EITHER WAY ----
 *
 * Passing this screen is not authorization. CP188's middleware
 * still has to say the caller is an operator, CP186's state
 * machine still has to allow the move, and the actor still comes
 * from the token. This only removes a class of request from
 * reaching any of them.
 *
 * ---- IT DOES NOT KNOW WHAT THE FINDING IS ----
 *
 * Deliberately. This runs at the HTTP boundary BEFORE the record
 * is read, so a hostile body is refused without the server
 * touching the database on its behalf - and so the refusal cannot
 * double as an oracle for whether an id names a real finding.
 *
 * Whether a reason was REQUIRED depends on the record, so that
 * question belongs to screenResolutionReason() below, which the
 * review service asks once it holds the row.
 *
 * @param {object} body the request body, as received
 * @returns {object} frozen { ok, refusal, field, reason }
 */
export function screenReviewRequest(body) {

    const refuse = (refusal, field = null) => Object.freeze({
        ok: false, refusal, field, reason: null
    });

    // An absent body is a valid acknowledge - CP187 does not make
    // a human justify having looked at something.
    const request = (body === null || body === undefined)
        ? {}
        : body;

    if (typeof request !== "object" || Array.isArray(request)) {
        return refuse(REVIEW_REFUSAL.MALFORMED_REVIEW_REQUEST);
    }

    for (const key of Object.keys(request)) {

        // ---- ORDER MATTERS, AND IS DELIBERATE ----
        //
        // Identity first: "you tried to act as somebody else" is
        // the most serious thing a request can attempt, and an
        // operator who sent it should be told that rather than
        // whichever other field happened to sort first.
        if (matches(key, IDENTITY_FIELDS)) {
            return refuse(
                REVIEW_REFUSAL.CALLER_SUPPLIED_IDENTITY, key);
        }

        if (matches(key, APPROVAL_FIELDS)) {
            return refuse(
                REVIEW_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED,
                key);
        }

        if (matches(key, CONFIGURATION_FIELDS)) {
            return refuse(
                REVIEW_REFUSAL.CONFIGURATION_NOT_AN_OPERATOR_ACT,
                key);
        }

        if (matches(key, ENVIRONMENT_FIELDS)) {
            return refuse(
                REVIEW_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT, key);
        }

        // Anything else outside the allowlist. An unknown field
        // is refused rather than ignored: it is either a typo
        // the sender wants to know about, or a probe.
        if (!matches(key, ACCEPTED_REVIEW_FIELDS)) {
            return refuse(
                REVIEW_REFUSAL.UNKNOWN_REVIEW_FIELD, key);
        }

    }

    // ---- PHASE 4: THE REASON, IF ONE WAS OFFERED ----
    const reason = own(request, "reason");

    if (reason === undefined || reason === null) {
        return Object.freeze({
            ok: true, refusal: null, field: null, reason: null
        });
    }

    if (!isResolutionReason(reason)) {
        return refuse(
            REVIEW_REFUSAL.INVALID_RESOLUTION_REASON, "reason");
    }

    return Object.freeze({
        ok: true, refusal: null, field: null, reason
    });

}


/**
 * Whether this review may proceed with the reason it was given.
 *
 * Asked by the review service, which - unlike the HTTP boundary -
 * holds the record and therefore knows what kind of finding is
 * being closed.
 *
 * ---- WHY THE REQUIREMENT IS NARROW ----
 *
 * A reason is demanded ONLY when an approval-drift finding is
 * being RESOLVED.
 *
 * Acknowledgement is "I have seen this" and needs no
 * justification - CP187 deliberately does not make a human
 * justify having looked at something, and demanding a reason to
 * acknowledge would push operators to skip the step entirely.
 *
 * A LEDGER finding keeps CP189's shape exactly as it is. CP236
 * hardens the approval-drift workflow and has no mandate to
 * change how balance mismatches are closed; a requirement
 * retrofitted onto those would also make every historical row
 * unreproducible.
 *
 * ---- AND A REASON WITHOUT A RESOLUTION IS REFUSED ----
 *
 * The mirror of migration 024's `reason_is_earned` CHECK. A
 * reason attached to an acknowledgement would record a decision
 * nobody took, against an act that did not close anything.
 *
 * @param {object} options
 * @param {string} options.action  a REVIEW_ACTION
 * @param {string} [options.discrepancyType]
 * @param {string} [options.reason] from screenReviewRequest
 * @returns {object} frozen { ok, refusal, reason }
 */
export function screenResolutionReason({
    action,
    discrepancyType = null,
    reason = null
} = {}) {

    const refuse = (refusal) => Object.freeze({
        ok: false, refusal, reason: null
    });

    const closing = action === "RESOLVE";

    if (reason === undefined || reason === null) {

        // CP257 joins CP236 here: a DEPOSIT finding owes a
        // reason on close for the same reason an approval
        // finding does, and for a subject where the cost of the
        // missing answer is somebody's money. See
        // isDispositionFinding below.
        if (closing && (isApprovalFinding(discrepancyType) ||
            isDispositionFinding(discrepancyType))) {
            return refuse(
                REVIEW_REFUSAL.RESOLUTION_REASON_REQUIRED);
        }

        return Object.freeze({
            ok: true, refusal: null, reason: null
        });

    }

    if (!isResolutionReason(reason)) {
        return refuse(REVIEW_REFUSAL.INVALID_RESOLUTION_REASON);
    }

    // Earned, or refused. Migration 024 enforces the same rule in
    // the database; this is the half that can say WHY.
    if (!closing) {
        return refuse(REVIEW_REFUSAL.RESOLUTION_REASON_NOT_EARNED);
    }

    return Object.freeze({ ok: true, refusal: null, reason });

}


/**
 * Does this discrepancy type belong to CP235's approval drift?
 *
 * Read from the type rather than from a list of ten strings, so
 * an eleventh approval category added to migration 023 is
 * covered without an edit here. The prefix is the same one
 * migration 023's own CHECK uses to keep the two shapes
 * exclusive.
 */
export function isApprovalFinding(discrepancyType) {
    return typeof discrepancyType === "string" &&
        discrepancyType.startsWith("APPROVAL_");
}


/**
 * Does this discrepancy type belong to CP257's deposit
 * disposition?
 *
 * Read from the prefix for the same reason as above, and
 * matching the prefix migration 033's shape CHECK uses.
 *
 * ---- WHY A DEPOSIT FINDING ALSO OWES A REASON ----
 *
 * CP236 demanded one for approval drift and deliberately left
 * ledger findings alone, because a balance mismatch is either
 * there or it is not and CP189's shape was already adequate.
 *
 * A deposit finding is the other kind. Closing one says nothing
 * by itself - "the detection was wrong" and "this is real and
 * somebody else has to act" are opposite facts about somebody's
 * money, and a free-text note cannot answer "how many exhausted
 * deposits were closed as false positives last quarter".
 *
 * That question is the one that catches a disposition workflow
 * quietly going wrong: a run of FALSE_POSITIVE closures on
 * findings that were real is precisely what an unresolved
 * financial policy looks like from the outside.
 *
 * So the requirement is extended, not the vocabulary. CP257
 * adds no resolution reason - ACKNOWLEDGED_PENDING_EXTERNAL_ACTION
 * already means what an exhausted deposit needs it to mean, and
 * none of the six means "approved".
 */
export function isDispositionFinding(discrepancyType) {
    return typeof discrepancyType === "string" &&
        discrepancyType.startsWith("DEPOSIT_");
}


// ============================================================
// PHASE 15 - WHAT AN OPERATOR MAY SEE
// ============================================================

/**
 * Fields a finding may expose to an authorized operator.
 *
 * Enough to investigate: what drifted, how badly, since when,
 * how often, which approval, which run, and what the review
 * history is.
 *
 * ---- AUTHORIZED IS NOT UNLIMITED ----
 *
 * An operator needs to know WHICH approval a finding is about.
 * They do not need the evidence itself, and CP233 made sure
 * there is none to give: the audit table holds identities and
 * postures, never contents. This list is the second barrier -
 * if a future column did carry something sensitive, it would
 * have to be added here deliberately to reach a reader.
 */
export const OPERATOR_VISIBLE_FIELDS = Object.freeze([
    "id", "discrepancyKey", "discrepancyType", "severity",
    "status", "subjectApprovalId", "driftCode", "driftDirection",
    "expectedValue", "observedValue", "source", "correlationId",
    "openedAt", "lastObservedAt", "observationCount",
    "acknowledgedAt", "acknowledgedBy", "acknowledgementNote",
    "resolvedAt", "resolvedBy", "resolutionNote",
    "resolutionReason", "createdAt", "updatedAt",
    "subjectUserId", "subjectWithdrawalId"
]);


/**
 * Field names that must never appear in anything shown to an
 * operator.
 *
 * The same list CP233 and CP235 use, for the same reason: the
 * failure mode is a future column carrying evidence CONTENTS
 * rather than an evidence identity.
 */
export const NEVER_VISIBLE_FIELDS = Object.freeze([
    "apiKey", "api_key", "secret", "secretKey", "privateKey",
    "private_key", "webhookSecret", "accessToken", "password",
    "passphrase", "mnemonic", "seed", "credential", "credentials",
    "authorization", "custodyKey", "walletKey", "keystore",
    "kycDocument", "passportNumber", "nationalId", "dateOfBirth",
    "fullName", "email", "providerResponse", "rawResponse",
    "amount", "balance", "walletAddress", "destinationAddress"
]);


/** The forbidden field this record exposes, or null. */
export function exposesForbiddenField(record) {

    if (record === null || typeof record !== "object") {
        return null;
    }

    const lowered = new Set(
        NEVER_VISIBLE_FIELDS.map((f) => f.toLowerCase()));

    for (const key of Object.keys(record)) {
        if (lowered.has(key.toLowerCase())) {
            return key;
        }
    }

    return null;

}


export default screenReviewRequest;
