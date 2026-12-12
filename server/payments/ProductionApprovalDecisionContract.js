// ============================================================
// CP240 - THE PRODUCTION APPROVAL DECISION CONTRACT
// ============================================================
//
// What an authorized approver may decide, what must be true when
// they decide it, and why a decision cannot turn anything on.
//
// ---- PURE ----
//
// This module imports no database handle, opens no connection,
// issues no statement and reads no environment variable. It
// decides nothing about the world; it says what a decision IS.
// The service is what writes one, and migration 027 is what
// refuses a bad one.
//
// ---- THE FOUR THINGS THAT ARE NOT EACH OTHER ----
//
//   APPROVAL REQUEST      somebody asking
//   APPROVAL AUTHORITY    somebody being permitted to answer
//   APPROVAL ELIGIBILITY  the integration's own readiness
//   APPROVAL DECISION     the answer they actually gave
//   ACTIVATION            the rail being turned on
//
// Five, in fact, and the fifth is the point. A decision is a
// HISTORICAL FACT about what a person said on a date. It is not
// a switch, not a state, and not a permission. CP232's
// ACTIVATION_ELIGIBLE is a rung on a readiness ladder that an
// integration climbs by itself; APPROVED is a sentence a human
// being is accountable for. Collapsing the two is how an
// automated system talks itself into moving money.
//
// ---- PHASE 0 ----
//
// None of this existed. CP232 computed eligibility and persisted
// nothing; CP233's audit could record APPROVED, SUPERSEDED,
// REVOKED and EXPIRED and so COULD NOT RECORD A REJECTION; CP234
// could verify an approval and had no caller that made one. No
// production path reached any of them.

import crypto from "crypto";

import {
    APPROVAL_STATE,
    APPROVAL_DIRECTION,
    APPROVAL_LIMITS,
    isCleanLabel
} from "./ProductionApprovalContract.js";

import {
    AUDIT_ENVIRONMENT
} from "../audit/ApprovalAuditContract.js";

import {
    VERIFICATION_STATUS
} from "../audit/ApprovalVerificationContract.js";

import {
    APPROVAL_CAPABILITY,
    SCOPE_AXES
} from "../auth/ProductionApprovalAuthorityContract.js";


/** Own-property read. Nothing inherited is ever trusted. */
const own = (object, key) =>
    (object !== null && typeof object === "object" &&
        Object.prototype.hasOwnProperty.call(object, key))
        ? object[key]
        : undefined;


const lower = (value) => String(value).toLowerCase();


const SHA256_SHAPE = /^[0-9a-f]{64}$/;


const sha256Hex = (value) =>
    crypto.createHash("sha256").update(value, "utf8").digest("hex");


// ============================================================
// PHASE 2 - THE CLOSED DECISION VOCABULARY
// ============================================================

/**
 * Two words. Deliberately not a boolean.
 *
 * ---- WHY NOT `approved: true` ----
 *
 * A boolean is shorter and is exactly the mistake this
 * checkpoint exists to avoid. `approved` invites
 * `WHERE approved = true`, and that query reads a DECISION as a
 * STATE: it answers "is this rail approved" when the only
 * question the data can answer is "did somebody approve it, and
 * when, on what evidence". One rename - `approved` to `enabled`
 * - and the column would be an activation flag, with no
 * migration and nobody noticing.
 *
 * Two named verdicts cannot drift that way. There is no true
 * here to be read as on.
 */
export const DECISION = Object.freeze({
    /** An accountable person said yes. Nothing turned on. */
    APPROVED: "APPROVED",

    /** An accountable person said no, and why. */
    REJECTED: "REJECTED"
});


export const ALL_DECISIONS = Object.freeze(Object.values(DECISION));


/**
 * Words that are NOT decisions, and must never become the value
 * of the decision column.
 *
 * Every one of these describes the WORLD rather than a person's
 * answer. `ACTIVATED` and `ENABLED` are activation states;
 * `ELIGIBLE` and `ACTIVATION_ELIGIBLE` are CP232 rungs; `TRUE`,
 * `YES` and `1` are the boolean this vocabulary refuses to be;
 * `PENDING` is the absence of a decision, and an absent decision
 * is an absent ROW rather than a row saying so.
 *
 * The suite asserts every one of them is refused by the database
 * as well as by this list, so the constraint is not merely a
 * comment about a comment.
 */
export const NOT_DECISIONS = Object.freeze([
    "ACTIVATED", "ACTIVE", "ENABLED", "LIVE", "ON",
    "ELIGIBLE", "ACTIVATION_ELIGIBLE", "OPERATIONALLY_APPROVED",
    "READY", "PROVISIONED", "AUTHORIZED", "PERMITTED",
    "TRUE", "FALSE", "YES", "NO", "1", "0",
    "PENDING", "IN_REVIEW", "DEFERRED", "UNKNOWN",
    "SUPERSEDED", "REVOKED", "EXPIRED"
]);


// ============================================================
// PHASE 10 - A CLOSED REJECTION VOCABULARY
// ============================================================

/**
 * Why somebody said no, as a word rather than as prose.
 *
 * ---- WHY NOT FREE TEXT ----
 *
 * A rejection reason is read by the person deciding what to fix,
 * so it has to be actionable. It is also the single most
 * inviting place in this schema for somebody to paste a provider
 * error, a credential fragment, a support-ticket excerpt or a
 * customer's details, because "explain why" reads like an
 * invitation to explain.
 *
 * Each of these names a RULE that was not satisfied. None of
 * them says what a regulator decided, which vendor reported
 * what, or anything about a person. Safe to log, safe on a
 * status page - CP234's standard for its drift codes, and the
 * same reasoning applies to a refusal.
 *
 * Detail belongs in the drift findings CP235 already stores, to
 * which this decision is joined by its evidence identity.
 */
export const REJECTION_REASON = Object.freeze({
    NOT_ELIGIBLE: "NOT_ELIGIBLE",
    EVIDENCE_INCOMPLETE: "EVIDENCE_INCOMPLETE",
    EVIDENCE_STALE: "EVIDENCE_STALE",
    VERIFICATION_FAILED: "VERIFICATION_FAILED",
    COMPLIANCE_NOT_SATISFIED: "COMPLIANCE_NOT_SATISFIED",
    OPERATIONAL_READINESS_NOT_SATISFIED:
        "OPERATIONAL_READINESS_NOT_SATISFIED",
    COMMERCIAL_TERMS_NOT_SATISFIED:
        "COMMERCIAL_TERMS_NOT_SATISFIED",
    SUPERSEDED_BY_LATER_PROPOSAL: "SUPERSEDED_BY_LATER_PROPOSAL",
    WITHDRAWN_BY_PROPOSER: "WITHDRAWN_BY_PROPOSER"
});


export const ALL_REJECTION_REASONS = Object.freeze(
    Object.values(REJECTION_REASON));


// ============================================================
// PHASE 13 - THE EVIDENCE A REJECTION RESTED ON
// ============================================================

/**
 * The identity of NO EVIDENCE AT ALL.
 *
 * ---- WHY A SENTINEL RATHER THAN A NULL ----
 *
 * PHASE 9 says a rejection may be recorded about an integration
 * in any state, and the most common such state is the one where
 * nothing has been gathered yet. PHASE 13 says every decision
 * names the evidence it rested on. Both are right, and a
 * nullable column would have been the easy way to hold them at
 * once - at the cost of the NOT NULL that makes "which evidence"
 * an always-answerable question.
 *
 * So the empty set gets an identity like any other set. A
 * rejection on nothing records THIS value, which says precisely
 * "there was nothing", and the column stays NOT NULL.
 *
 * CP233's `evidenceSetIdentityFor` refuses an empty array rather
 * than hashing it, deliberately - an audit record resting on no
 * evidence is a bug there. This is a different question asked in
 * a different place, so it gets its own constant instead of a
 * loosening of that one.
 *
 * ---- IT MAY NEVER APPEAR ON AN APPROVAL ----
 *
 * Asserted here, enforced by the trigger in migration 027, and
 * the literal is written out in both places so that changing one
 * without the other fails the suite rather than passing quietly.
 *
 *   sha256("CP240:NO_EVIDENCE")
 */
export const NO_EVIDENCE_IDENTITY =
    "c5ef846df2f823d94d0fa88b08cf31c6694337f53acf529633203e3202f1b576";


/** The digest of a decision that rested on nothing. */
export const NO_EVIDENCE_DIGEST = NO_EVIDENCE_IDENTITY;


/** Proof the literal above is the hash it claims to be. */
export function noEvidenceIdentityIsWellFormed() {
    return NO_EVIDENCE_IDENTITY ===
        sha256Hex("CP240:NO_EVIDENCE");
}


// ============================================================
// REFUSALS
// ============================================================

/**
 * Every way a decision can fail to be recorded.
 *
 * Stable and machine-readable. None reveals which scopes the
 * caller does hold, which authorities exist, or whether a named
 * user is real - CP239's rule, kept, because a refusal that
 * distinguishes "no such authority" from "not yours" is an
 * enumeration oracle.
 */
export const DECISION_REFUSAL = Object.freeze({

    // ---- The request itself ----
    MALFORMED_REQUEST: "MALFORMED_REQUEST",
    UNKNOWN_REQUEST_FIELD: "UNKNOWN_REQUEST_FIELD",

    // ---- PHASE 4: things a client may never assert ----
    CALLER_SUPPLIED_AUTHORITY: "CALLER_SUPPLIED_AUTHORITY",
    CALLER_SUPPLIED_APPROVER: "CALLER_SUPPLIED_APPROVER",
    CALLER_SUPPLIED_ENVIRONMENT: "CALLER_SUPPLIED_ENVIRONMENT",
    CALLER_SUPPLIED_ELIGIBILITY: "CALLER_SUPPLIED_ELIGIBILITY",
    CALLER_SUPPLIED_EVIDENCE: "CALLER_SUPPLIED_EVIDENCE",
    CALLER_SUPPLIED_TIMESTAMP: "CALLER_SUPPLIED_TIMESTAMP",
    CALLER_SUPPLIED_ACTIVATION: "CALLER_SUPPLIED_ACTIVATION",

    // ---- The verdict ----
    VERDICT_MISSING: "VERDICT_MISSING",
    VERDICT_NOT_IN_VOCABULARY: "VERDICT_NOT_IN_VOCABULARY",
    REASON_REQUIRED_FOR_REJECTION: "REASON_REQUIRED_FOR_REJECTION",
    REASON_FORBIDDEN_FOR_APPROVAL: "REASON_FORBIDDEN_FOR_APPROVAL",
    REASON_NOT_IN_VOCABULARY: "REASON_NOT_IN_VOCABULARY",

    // ---- The selector ----
    SCOPE_INCOMPLETE: "SCOPE_INCOMPLETE",
    SCOPE_MALFORMED: "SCOPE_MALFORMED",
    CORRELATION_ID_MISSING: "CORRELATION_ID_MISSING",
    CORRELATION_ID_MALFORMED: "CORRELATION_ID_MALFORMED",

    // ---- The authority, from the database ----
    //
    // One code for every authority-side failure, on purpose.
    // "You hold nothing here" and "what you hold is suspended"
    // and "that rail is not yours" are three sentences an
    // attacker would happily pay to be able to tell apart.
    APPROVAL_AUTHORITY_NOT_PROVISIONED:
        "APPROVAL_AUTHORITY_NOT_PROVISIONED",

    // ---- PHASE 9: approved is stricter ----
    NOT_ACTIVATION_ELIGIBLE: "NOT_ACTIVATION_ELIGIBLE",
    VERIFICATION_NOT_VALID: "VERIFICATION_NOT_VALID",
    EVIDENCE_NOT_ESTABLISHED: "EVIDENCE_NOT_ESTABLISHED",
    EVIDENCE_NOT_FRESH: "EVIDENCE_NOT_FRESH",

    // ---- PHASE 11 ----
    DECISION_IS_IMMUTABLE: "DECISION_IS_IMMUTABLE",

    // ---- PHASE 12 ----
    //
    // Two submissions of one act, racing. The loser learns the
    // decision is already recorded and can read it - which is a
    // different sentence from "your decision was rejected", and
    // deliberately not the immutability code: nobody tried to
    // change anything.
    DECISION_ALREADY_RECORDED: "DECISION_ALREADY_RECORDED",

    // ---- PHASE 15 ----
    DECISION_CANNOT_ACTIVATE: "DECISION_CANNOT_ACTIVATE"

});


// ============================================================
// PHASE 1 - THE CONCEPTS, NAMED SO THEY CANNOT MERGE
// ============================================================

export const DECISION_CONCEPT = Object.freeze({

    APPROVAL_REQUEST:
        "somebody asking for a rail to be considered",

    APPROVAL_AUTHORITY:
        "a scoped, expiring grant permitting one person to " +
        "decide about one exact rail",

    APPROVAL_ELIGIBILITY:
        "CP232's readiness ladder - a property of the " +
        "integration, computed, climbed without anybody deciding",

    APPROVAL_DECISION:
        "what an authorized person actually decided, on a date, " +
        "on named evidence - a historical fact, immutable",

    APPROVAL_VERIFICATION:
        "CP234 re-checking whether a past decision's " +
        "prerequisites still hold",

    ACTIVATION:
        "a rail being turned on - a thing no code in this " +
        "checkpoint can do"

});


/**
 * Pairs that must never be treated as the same thing.
 *
 * The suite asserts each pair is distinct in the vocabulary, and
 * the schema makes the last one unconstructible: there is no
 * column in `production_approval_decisions` that could carry an
 * activation state.
 */
export const NON_EQUIVALENT_DECISION_CONCEPTS = Object.freeze([
    ["APPROVAL_REQUEST", "APPROVAL_DECISION"],
    ["APPROVAL_AUTHORITY", "APPROVAL_DECISION"],
    ["APPROVAL_ELIGIBILITY", "APPROVAL_DECISION"],
    ["APPROVAL_DECISION", "ACTIVATION"],
    ["APPROVAL_ELIGIBILITY", "ACTIVATION"],
    ["APPROVAL_VERIFICATION", "APPROVAL_DECISION"],
    ["APPROVAL_AUTHORITY", "APPROVAL_ELIGIBILITY"]
]);


// ============================================================
// PHASE 4 - WHAT A DECISION REQUEST MAY NEVER CARRY
// ============================================================

/**
 * The forbidden surface.
 *
 * ---- THE SHAPE OF THE ATTACK ----
 *
 * Every field here is one an attacker would supply in order to
 * be believed about something the server is supposed to
 * establish for itself: which authority they hold, who they are,
 * which deployment this is, whether the integration was ready,
 * what the evidence was, when it happened, and whether the rail
 * should come up.
 *
 * `eligible`, `eligibility` and `state` are here for PHASE 8:
 * the service computes eligibility by running CP232 and CP234
 * over what is actually stored, and a caller-supplied flag would
 * make the entire readiness ladder decorative.
 */
export const CLIENT_DECISION_FIELDS = Object.freeze([

    // Authority and identity
    "authority", "authorityId", "authority_id",
    "capability", "capabilities", "grantedAuthorities",
    "role", "roles", "permission", "permissions",
    "approver", "approverId", "approver_id",
    "userId", "user_id", "actorId", "actor_id",
    "provisioner", "provisionerId", "provisioner_id",
    "grantedBy", "granted_by",

    // Deployment
    "environment", "env", "deployment", "nodeEnv",

    // Eligibility, which is computed and never asserted
    "eligible", "eligibility", "eligibilityState",
    "eligibility_state", "state", "approvalState",
    "verified", "verification", "verificationStatus",
    "verification_status", "drift", "blockers",

    // Evidence, which is derived from what is stored
    "evidence", "evidenceIdentity", "evidence_identity",
    "evidenceDigest", "evidence_digest", "evidenceSetIdentity",
    "snapshot", "digest",

    // Time, which is the database's
    "decidedAt", "decided_at", "occurredAt", "occurred_at",
    "now", "timestamp", "createdAt", "created_at",

    // Activation, which nothing here can do
    "activate", "activation", "enable", "enabled",
    "enableDeposit", "enablePayout", "allowlist",
    "supported", "register", "provision",
    "override", "force", "waive", "bypass", "signOff"

]);


/**
 * The only fields a decision request may carry.
 *
 * ---- WHY THE SCOPE AXES ARE HERE AT ALL ----
 *
 * They are a SELECTOR, not an assertion, and the distinction is
 * the architectural heart of PHASE 4.
 *
 * An approver may legitimately hold several authorities - the
 * same rail in both directions, say - and something has to say
 * which one they are exercising. What that something must NOT do
 * is become the source of the scope that gets stored.
 *
 * So these three values are used in exactly one place: the
 * `WHERE` clause of the lookup that reads the caller's own
 * authority row. The scope written into the decision is copied
 * from THAT ROW. A caller naming a rail they hold no authority
 * for selects nothing and is refused; a caller naming a rail
 * they do hold gets a decision whose scope came from the
 * database either way.
 *
 * CP239's rule, one level on: scope is owned by the query.
 *
 * `environment` is absent, and forbidden: it is derived from the
 * database name and NODE_ENV, so a caller supplying it supplies
 * something never read - and a caller who believed otherwise
 * would believe they had chosen PRODUCTION.
 */
export const DECISION_REQUEST_FIELDS = Object.freeze([
    "direction",
    "network",
    "provider",
    "verdict",
    "rejectionReason",
    "correlationId"
]);


/**
 * Screens a decision request before anything is done.
 *
 * Swept BY CATEGORY across every key, verdict-shaped fields
 * first - CP237's fix, inherited. A first version of CP237's
 * screen reported whichever hostile field happened to sort
 * first, which describes how the attacker built their JSON
 * rather than what was wrong with it.
 *
 * @returns {object} frozen { ok, refusal, field }
 */
export function screenDecisionRequest(body) {

    const refuse = (refusal, field = null) =>
        Object.freeze({ ok: false, refusal, field });

    const request = (body === null || body === undefined)
        ? {}
        : body;

    if (typeof request !== "object" || Array.isArray(request)) {
        return refuse(DECISION_REFUSAL.MALFORMED_REQUEST);
    }

    const keys = Object.keys(request).map((key) => [key, lower(key)]);

    const categories = [

        [DECISION_REFUSAL.CALLER_SUPPLIED_ACTIVATION,
            ["activate", "activation", "enable", "enabled",
                "enabledeposit", "enablepayout", "allowlist",
                "supported", "register", "provision",
                "override", "force", "waive", "bypass",
                "signoff"]],

        [DECISION_REFUSAL.CALLER_SUPPLIED_ELIGIBILITY,
            ["eligible", "eligibility", "eligibilitystate",
                "eligibility_state", "state", "approvalstate",
                "verified", "verification", "verificationstatus",
                "verification_status", "drift", "blockers"]],

        [DECISION_REFUSAL.CALLER_SUPPLIED_EVIDENCE,
            ["evidence", "evidenceidentity", "evidence_identity",
                "evidencedigest", "evidence_digest",
                "evidencesetidentity", "snapshot", "digest"]],

        [DECISION_REFUSAL.CALLER_SUPPLIED_AUTHORITY,
            ["authority", "authorityid", "authority_id",
                "capability", "capabilities",
                "grantedauthorities", "role", "roles",
                "permission", "permissions"]],

        [DECISION_REFUSAL.CALLER_SUPPLIED_APPROVER,
            ["approver", "approverid", "approver_id",
                "userid", "user_id", "actorid", "actor_id",
                "provisioner", "provisionerid", "provisioner_id",
                "grantedby", "granted_by"]],

        [DECISION_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT,
            ["environment", "env", "deployment", "nodeenv"]],

        [DECISION_REFUSAL.CALLER_SUPPLIED_TIMESTAMP,
            ["decidedat", "decided_at", "occurredat",
                "occurred_at", "now", "timestamp", "createdat",
                "created_at"]]

    ];

    for (const [refusal, names] of categories) {
        const hit = keys.find(([, name]) => names.includes(name));
        if (hit !== undefined) {
            return refuse(refusal, hit[0]);
        }
    }

    const unknown = keys.find(([, name]) =>
        !DECISION_REQUEST_FIELDS
            .some((allowed) => lower(allowed) === name));

    if (unknown !== undefined) {
        return refuse(
            DECISION_REFUSAL.UNKNOWN_REQUEST_FIELD, unknown[0]);
    }

    return Object.freeze({ ok: true, refusal: null, field: null });

}


// ============================================================
// THE VERDICT
// ============================================================

/**
 * Is the verdict a verdict, and does its reason match it?
 *
 * Both directions of the reason rule, matching the database
 * CHECK exactly: an APPROVED carrying a rejection reason is a
 * contradiction somebody would have to interpret, and a REJECTED
 * without one is a refusal nobody can act on.
 *
 * @returns {object} frozen { ok, refusal, decision, reason }
 */
export function screenVerdict(verdict, rejectionReason) {

    const refuse = (refusal) => Object.freeze({
        ok: false, refusal, decision: null, reason: null
    });

    if (verdict === undefined || verdict === null ||
        verdict === "") {
        return refuse(DECISION_REFUSAL.VERDICT_MISSING);
    }

    if (typeof verdict !== "string" ||
        !ALL_DECISIONS.includes(verdict)) {
        return refuse(DECISION_REFUSAL.VERDICT_NOT_IN_VOCABULARY);
    }

    const supplied = (rejectionReason === undefined ||
        rejectionReason === null || rejectionReason === "")
        ? null
        : rejectionReason;

    if (verdict === DECISION.APPROVED) {

        if (supplied !== null) {
            return refuse(
                DECISION_REFUSAL.REASON_FORBIDDEN_FOR_APPROVAL);
        }

        return Object.freeze({
            ok: true, refusal: null,
            decision: DECISION.APPROVED, reason: null
        });

    }

    if (supplied === null) {
        return refuse(
            DECISION_REFUSAL.REASON_REQUIRED_FOR_REJECTION);
    }

    if (typeof supplied !== "string" ||
        !ALL_REJECTION_REASONS.includes(supplied)) {
        return refuse(DECISION_REFUSAL.REASON_NOT_IN_VOCABULARY);
    }

    return Object.freeze({
        ok: true, refusal: null,
        decision: DECISION.REJECTED, reason: supplied
    });

}


// ============================================================
// PHASE 9 - APPROVED IS STRICTER THAN REJECTED
// ============================================================

/**
 * The asymmetry the whole checkpoint turns on.
 *
 * ---- WHY THE TWO VERDICTS ARE NOT MIRROR IMAGES ----
 *
 * A REJECTED decision may be recorded about an integration in
 * ANY state. That is what a rejection is for: the interesting
 * case is precisely the one where something is wrong, and a
 * system that required an integration to be ready before
 * somebody could say no to it would be unable to record the only
 * refusals that matter.
 *
 * An APPROVED decision may not. It asserts that everything
 * checkable was checked and held, so it requires the integration
 * to have been standing on CP232's top rung with a CP234 record
 * that verified VALID, on evidence that actually exists and is
 * not stale.
 *
 * ---- WHY THE INPUTS ARE NOT THE CALLER'S ----
 *
 * PHASE 8. `eligibility` here is the object CP232's
 * `evaluateApproval` RETURNED when the service ran it against
 * what is stored; `verification` is what CP234's `verifyApproval`
 * returned. Neither is a flag anybody sent. A caller who could
 * assert `eligible: true` would make the entire ladder
 * decorative, which is why the screen above refuses the field
 * outright before this function is ever reached.
 *
 * @returns {object} frozen { ok, refusal }
 */
export function approvalPreconditionsHold({
    eligibility = null,
    verification = null,
    evidenceIdentity = null,
    evidenceDigest = null,
    stale = false
} = {}) {

    const refuse = (refusal) =>
        Object.freeze({ ok: false, refusal });

    if (eligibility === null || typeof eligibility !== "object" ||
        Array.isArray(eligibility)) {
        return refuse(DECISION_REFUSAL.NOT_ACTIVATION_ELIGIBLE);
    }

    // The RUNG, not the `eligible` convenience boolean beside it.
    //
    // Both are on CP232's returned object and they agree today.
    // Reading the rung means a future change that adds a sixth
    // rung above ACTIVATION_ELIGIBLE cannot silently promote
    // everything below it.
    if (own(eligibility, "state") !==
        APPROVAL_STATE.ACTIVATION_ELIGIBLE) {
        return refuse(DECISION_REFUSAL.NOT_ACTIVATION_ELIGIBLE);
    }

    if (verification === null || typeof verification !== "object" ||
        Array.isArray(verification)) {
        return refuse(DECISION_REFUSAL.VERIFICATION_NOT_VALID);
    }

    if (own(verification, "status") !== VERIFICATION_STATUS.VALID) {
        return refuse(DECISION_REFUSAL.VERIFICATION_NOT_VALID);
    }

    if (typeof evidenceIdentity !== "string" ||
        !SHA256_SHAPE.test(evidenceIdentity) ||
        typeof evidenceDigest !== "string" ||
        !SHA256_SHAPE.test(evidenceDigest)) {
        return refuse(DECISION_REFUSAL.EVIDENCE_NOT_ESTABLISHED);
    }

    // The empty set has an identity, and an approval may not
    // rest on it. A rejection may - see NO_EVIDENCE_IDENTITY.
    if (evidenceIdentity === NO_EVIDENCE_IDENTITY ||
        evidenceDigest === NO_EVIDENCE_DIGEST) {
        return refuse(DECISION_REFUSAL.EVIDENCE_NOT_ESTABLISHED);
    }

    // ---- PHASE 14 ----
    //
    // Freshness is computed by CP232's `classifyFreshness`
    // against DATABASE time, in the same transaction that reads
    // the evidence. An approval resting on evidence that has
    // aged out is an approval of something nobody has looked at
    // recently.
    if (stale === true) {
        return refuse(DECISION_REFUSAL.EVIDENCE_NOT_FRESH);
    }

    return Object.freeze({ ok: true, refusal: null });

}


// ============================================================
// PHASE 3 - THE SCOPE SELECTOR
// ============================================================

/**
 * Is this a usable selector for an authority lookup?
 *
 * Three axes, because the fourth is derived. No wildcard, no
 * empty string, no ALL, no `*`, and nothing NULL meaning any -
 * the same shape constraint 025, 026 and 027 all carry, because
 * a selector that could match several authorities is a selector
 * that could pick the wrong one.
 *
 * @returns {object} frozen { ok, refusal, selector }
 */
export function screenScopeSelector(request) {

    const refuse = (refusal) => Object.freeze({
        ok: false, refusal, selector: null
    });

    const direction = own(request, "direction");
    const network = own(request, "network");
    const provider = own(request, "provider");

    for (const value of [direction, network, provider]) {
        if (value === undefined || value === null || value === "") {
            return refuse(DECISION_REFUSAL.SCOPE_INCOMPLETE);
        }
        if (typeof value !== "string") {
            return refuse(DECISION_REFUSAL.SCOPE_MALFORMED);
        }
    }

    if (!Object.values(APPROVAL_DIRECTION).includes(direction)) {
        return refuse(DECISION_REFUSAL.SCOPE_MALFORMED);
    }

    const cleanProvider = provider.trim();

    if (cleanProvider !== provider ||
        cleanProvider === "" ||
        /[*%?]/.test(cleanProvider) ||
        ["ALL", "ANY", "EVERY", "-"]
            .includes(cleanProvider.toUpperCase())) {
        return refuse(DECISION_REFUSAL.SCOPE_MALFORMED);
    }

    const cleanNetwork = network.trim().toUpperCase();

    if (cleanNetwork === "" || /[*%?]/.test(cleanNetwork)) {
        return refuse(DECISION_REFUSAL.SCOPE_MALFORMED);
    }

    return Object.freeze({
        ok: true,
        refusal: null,
        selector: Object.freeze({
            direction,
            network: cleanNetwork,
            provider: cleanProvider
        })
    });

}


/**
 * PHASE 12. Is this a usable correlation id?
 *
 * NOT NULL in the schema and required here, because it is the
 * caller's statement of "this is the same act" versus "this is
 * another act". A caller who could omit it would be declining to
 * say which, and the system would have to guess - and guessing
 * wrong in one direction loses a decision while guessing wrong
 * in the other records a duplicate.
 */
export function screenCorrelationId(value) {

    if (value === undefined || value === null || value === "") {
        return Object.freeze({
            ok: false,
            refusal: DECISION_REFUSAL.CORRELATION_ID_MISSING
        });
    }

    if (!isCleanLabel(value, 80)) {
        return Object.freeze({
            ok: false,
            refusal: DECISION_REFUSAL.CORRELATION_ID_MALFORMED
        });
    }

    return Object.freeze({ ok: true, refusal: null });

}


// ============================================================
// PHASE 6 - THE DECISION'S SCOPE COMES FROM THE AUTHORITY
// ============================================================

/**
 * Builds the scope to be STORED, from the authority row.
 *
 * Not from the request. The request selected this row; this row
 * says what it covers. If the two ever disagree - because
 * somebody changed the lookup, or because a future caller
 * reaches this with a row it did not select - the trigger in 027
 * section 8 refuses the insert, so the disagreement cannot be
 * resolved in the request's favour by accident.
 *
 * Returns null rather than a partial scope: a scope missing an
 * axis is the thing NULL-as-any is made of.
 */
export function storedScopeFrom(authorityRow) {

    if (authorityRow === null || typeof authorityRow !== "object" ||
        Array.isArray(authorityRow)) {
        return null;
    }

    const scope = {};

    for (const axis of SCOPE_AXES) {

        const value = own(authorityRow, axis);

        if (typeof value !== "string" || value.trim() === "") {
            return null;
        }

        scope[axis] = value;

    }

    return Object.freeze(scope);

}


/**
 * PHASE 18. Does the authority row actually belong to the person
 * deciding?
 *
 * The approver comes from a verified token and the holder comes
 * from the row. This compares two server-side identities and
 * nothing a caller sent - which is the only reason the answer
 * means anything.
 *
 * Case-insensitive and trimmed, matching CP239's two-person
 * comparison, so a UUID rendered in a different case cannot make
 * one person look like two.
 */
export function approverHoldsAuthority(approverId, authorityRow) {

    const holder = own(authorityRow, "user_id");

    return typeof approverId === "string" &&
        typeof holder === "string" &&
        approverId.trim() !== "" &&
        approverId.trim().toLowerCase() ===
        holder.trim().toLowerCase();

}


/**
 * Is this row an APPROVAL authority, rather than some other kind?
 *
 * 025's CHECK already names exactly one capability, so a row
 * from that table cannot be anything else. This is checked
 * anyway because the row could arrive from a stub, a join, a
 * future view, or a table somebody widened - and the cost of
 * asking is one string comparison against the cost of a
 * PROVISIONER row being mistaken for an approver.
 */
export function isApprovalAuthorityRow(authorityRow) {
    return own(authorityRow, "capability") === APPROVAL_CAPABILITY;
}


// ============================================================
// PHASE 12 - IDEMPOTENCY
// ============================================================

/**
 * The identity of one DECIDING ACT.
 *
 * ---- WHAT IS IN IT, AND WHY ----
 *
 * The authority, the four scope axes, and the correlation id.
 *
 * Not the timestamp: two submissions of one decision a second
 * apart would be two decisions, which is the opposite of
 * idempotent. Not a random value: that makes every submission
 * new by construction, so a duplicate can never be detected.
 * CP233 reached both conclusions about its own operation
 * identity and they have not changed.
 *
 * Not the VERDICT either, and that one is worth saying out loud.
 * If the verdict were in the key, the same approver could submit
 * APPROVED and then REJECTED under one correlation id and get
 * two rows - two contradictory decisions about one act, with
 * nothing to say which was meant. Leaving it out means the
 * second submission collides with the first and is refused,
 * which is the correct answer: changing one's mind is a NEW ACT
 * with a new correlation id, recorded beside the old one.
 *
 * The AUTHORITY is in the key rather than the approver, because
 * the authority is what was exercised. Two approvers legitimately
 * holding separate authorities over one rail may each decide, and
 * the audit shows both.
 */
export function decisionIdentityFor({
    authorityId = null,
    environment = null,
    direction = null,
    network = null,
    provider = null,
    correlationId = null
} = {}) {

    const parts = [
        authorityId, environment, direction, network, provider,
        correlationId
    ];

    if (parts.some((value) =>
        typeof value !== "string" || value.trim() === "")) {
        return null;
    }

    if (!Object.values(AUDIT_ENVIRONMENT).includes(environment)) {
        return null;
    }

    // JSON-quoted per field, so no value can impersonate a field
    // boundary by containing a separator - CP193 found a
    // collision of exactly that shape in the alert contract.
    return sha256Hex(parts
        .map((value) => JSON.stringify(value))
        .join("|"));

}


// ============================================================
// PHASE 15 AND 16 - A DECISION CANNOT ACTIVATE ANYTHING
// ============================================================

/**
 * The names a decision module must never reference.
 *
 * ---- WHY A LIST RATHER THAN A PROMISE ----
 *
 * PHASE 16 asks for architectural separation rather than
 * "remembering not to call" activation. The architecture is
 * threefold, and this list is only the third part:
 *
 *   1. There is no activation function in this codebase to call.
 *      The allowlists are frozen application constants and the
 *      supported-network set is empty; nothing takes a write.
 *
 *   2. The decision table has no column that could hold an
 *      activation state. Even a service that wanted to enable a
 *      rail by writing a decision would have nowhere to put the
 *      claim.
 *
 *   3. The suite scans the decision modules for these names and
 *      fails if one appears in executable code - so the day
 *      somebody adds an activation call, a test goes red rather
 *      than a rail coming up.
 *
 * ---- THE SCANNER TRAP THIS LIST CREATES ----
 *
 * These words also appear in prose all over this file, which is
 * the point: the scan runs over EXECUTABLE code with comments
 * and strings stripped, and its non-vacuity twin plants a real
 * call to prove it still bites.
 */
export const ACTIVATION_SURFACE = Object.freeze([
    "activateNetwork",
    "activateProvider",
    "enableDepositRail",
    "enableWithdrawalSend",
    "registerValidator",
    "addToAllowlist",
    "setSupportedNetworks",
    "configureCredentials"
]);


/**
 * PHASE 16. What a decision hands on, and it is a DESCRIPTION.
 *
 * ---- READ-ONLY, AND SAYING SO ----
 *
 * Deeply frozen, carries no function, no handle and no token,
 * and names no operation. A caller cannot act on it by accident
 * because there is nothing on it to call: the only thing it can
 * do is be read by a person who then does something by hand.
 *
 * `activationPermitted` is deliberately absent rather than
 * `false`. A boolean named that way is one edit from `true`, and
 * a handoff that carries no such field cannot be flipped.
 */
export function readOnlyHandoff(decisionRow) {

    if (decisionRow === null || typeof decisionRow !== "object" ||
        Array.isArray(decisionRow)) {
        return null;
    }

    return Object.freeze({
        decisionId: own(decisionRow, "id") ?? null,
        decision: own(decisionRow, "decision") ?? null,
        environment: own(decisionRow, "environment") ?? null,
        direction: own(decisionRow, "direction") ?? null,
        network: own(decisionRow, "network") ?? null,
        provider: own(decisionRow, "provider") ?? null,
        evidenceIdentity:
            own(decisionRow, "evidence_identity") ?? null,
        decidedAt: own(decisionRow, "decided_at") ?? null,

        // Said out loud, so this object cannot be mistaken for
        // an activation, a permission, or a legal opinion.
        meaning:
            "a record of what one authorized person decided on " +
            "one date. It enables nothing, permits nothing and " +
            "activates nothing. Turning a rail on is a separate " +
            "act, performed by a human being, after reading this.",

        activated: false,
        activationPerformed: false
    });

}


// ============================================================
// POSTURE
// ============================================================

/**
 * The standing answer, for a status page and for the suite.
 *
 * Every field is a fact somebody measured, not a constant: the
 * counts come from the database and the capability from 025's
 * CHECK. A posture that asserted its own emptiness would be
 * worth nothing.
 */
export function describeDecisionPosture({
    productionDecisions = null,
    totalDecisions = null,
    productionAuthorities = null
} = {}) {

    return Object.freeze({
        capability: APPROVAL_CAPABILITY,
        vocabulary: ALL_DECISIONS,
        rejectionReasons: ALL_REJECTION_REASONS,

        productionDecisions,
        totalDecisions,
        productionAuthorities,

        productionDecisionState:
            productionDecisions === 0 ? "NONE" : "PRESENT",

        immutable: true,
        canActivate: false,

        meaning:
            "APPROVED records that a person said yes. It is not " +
            "an activation state and there is no column here " +
            "that could become one."
    });

}


export const DECISION_LIMITS = Object.freeze({
    MAX_CORRELATION_ID: 80,
    MAX_LABEL: APPROVAL_LIMITS.MAX_LABEL
});
