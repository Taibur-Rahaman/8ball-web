// ============================================================
// PRODUCTION APPROVAL AUTHORITY - CP237
// ============================================================
//
// What `PRODUCTION_ACTIVATION_APPROVER` would mean, written down
// before anybody holds it.
//
// ---- IT IS NOT PROVISIONED, AND THIS DOES NOT PROVISION IT ----
//
// The capability is absent from the authority vocabulary, absent
// from the grantable list, and - the part worth knowing - absent
// from migration 015's CHECK constraint, so a row naming it
// cannot be written even by somebody with a psql prompt. CP237
// verified all three by running them, and changes none of them.
//
// This module defines the SEMANTICS the capability would have.
// Writing them now, while nobody holds it, is the only time they
// can be written without somebody's live access depending on the
// answer.
//
// ---- THE GAP CP237 FOUND, BY EXERCISING CP232 ----
//
// CP232 asks one question: is `PRODUCTION_ACTIVATION_APPROVER`
// in the caller's durable grant list? That was the right question
// for CP232 and it is not sufficient, because it is UNSCOPED.
// Driven with a synthetic grant, CP232's `authorizeApproval`
// answered `authorized: true` for every one of these:
//
//     USDT_TRON      + DEPOSIT
//     USDT_ETHEREUM  + PAYOUT
//     no network at all
//     environment: "PRODUCTION" merely claimed in the record
//
// So one grant of the capability, the day it is issued, would
// authorize approving EVERY network, EVERY provider, BOTH
// directions, in EVERY environment. An approval authority that
// broad is not an approval authority; it is an administrator.
//
// CP237 makes the capability meaningless on its own. It
// authorizes nothing until it is bound to a specific
// (environment, direction, network, provider), and that binding
// comes from the durable grant - never from the request.
//
// ---- FOUR WORDS THAT ARE NOT ALIASES ----
//
//   APPROVAL REQUEST    asking whether an integration should be
//                       approved. Anyone may ask.
//   APPROVAL ELIGIBILITY  CP232's verdict that the evidence would
//                       support approval. A property of the
//                       WORLD, not of a person.
//   APPROVAL AUTHORITY  permission to make the decision. A
//                       property of a PRINCIPAL.
//   ACTIVATION          the technical state change afterwards.
//                       CP229's, and it has no caller.
//
// request != authority. eligibility != authority.
// authority != activation. The suite asserts each pair is
// distinct rather than trusting this comment.

import {
    REQUIRED_APPROVAL_AUTHORITY,
    APPROVAL_DIRECTION,
    authorizeApproval,
    isCleanLabel,
    APPROVAL_LIMITS
} from "../payments/ProductionApprovalContract.js";

import {
    AUDIT_ENVIRONMENT
} from "../audit/ApprovalAuditContract.js";


/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


// ============================================================
// PHASE 1 - THE CAPABILITY, AND WHAT IS NOT IT
// ============================================================

/**
 * The capability name.
 *
 * ---- RE-EXPORTED, NEVER RESTATED ----
 *
 * CP232 already spells it. A second string literal is a thing
 * that can drift from the first, and the drift would be silent -
 * a capability check comparing against a typo refuses everybody,
 * which looks exactly like working correctly.
 */
export const APPROVAL_CAPABILITY = REQUIRED_APPROVAL_AUTHORITY;


/**
 * Names that must never satisfy the approval capability.
 *
 * ---- WHY A WILDCARD IS ON THIS LIST ----
 *
 * There is no wildcard capability in this repository and CP237
 * does not add one. It is listed because the absence has to be
 * CHECKABLE: a future authorization layer that grows a `"*"`
 * shortcut would make every entry above it meaningless, and a
 * test that looks for the shortcut catches it the day it lands.
 *
 * ---- AND WHY THE OPERATOR CAPABILITY IS ON IT ----
 *
 * `RECONCILIATION_OPERATOR` is the only capability this platform
 * grants anybody. If any code path ever accepts it here, the
 * separation this whole checkpoint exists to hold is gone - and
 * it would be gone quietly, because every operator would simply
 * find that approval worked.
 */
export const NOT_APPROVAL_CAPABILITIES = Object.freeze([
    "RECONCILIATION_OPERATOR",
    "WITHDRAWAL_REVIEW_OPERATOR",
    "ADMIN",
    "ADMINISTRATOR",
    "SUPER_ADMIN",
    "SUPERADMIN",
    "SUPERUSER",
    "ROOT",
    "OWNER",
    "OPERATOR",
    "APPROVER",
    "*",
    "ALL",
    "ANY"
]);


// ============================================================
// PHASE 2 - CAPABILITY STATE
// ============================================================

/**
 * The four states an approval authority can be in.
 *
 * ---- THREE OF THEM DO NOT AUTHORIZE ----
 *
 * Fail-closed is the whole design: the default is
 * NOT_PROVISIONED, and every way of leaving PROVISIONED lands
 * somewhere that refuses. There is no state meaning "probably
 * fine" and no way to reach authorization by omission.
 */
export const AUTHORITY_STATE = Object.freeze({
    /** Nobody holds it. The production state, today. */
    NOT_PROVISIONED: "NOT_PROVISIONED",

    /** Held, live, and within its scope and term. */
    PROVISIONED: "PROVISIONED",

    /** Deliberately withdrawn. Permanent; the record survives. */
    REVOKED: "REVOKED",

    /**
     * Temporarily inactive - an investigation, a leave of
     * absence, a suspected compromise. Distinct from REVOKED
     * because it is reversible, and identical to REVOKED in
     * everything this module does with it.
     */
    SUSPENDED: "SUSPENDED"
});


export const ALL_AUTHORITY_STATES = Object.freeze(
    Object.values(AUTHORITY_STATE));


/**
 * The states that authorize. There is exactly one.
 *
 * A list rather than an equality check, so the assertion
 * "exactly one state authorizes" is something a test can read
 * rather than something a reader has to infer from an `if`.
 */
export const AUTHORIZING_STATES = Object.freeze([
    AUTHORITY_STATE.PROVISIONED
]);


/**
 * The standing production fact.
 *
 * Asserted against the real database by the suite - the grant
 * path refuses `INVALID_AUTHORITY`, and a raw INSERT is refused
 * `23514` by migration 015's CHECK - rather than being taken on
 * this constant's word.
 */
export const PRODUCTION_AUTHORITY_STATE =
    AUTHORITY_STATE.NOT_PROVISIONED;


// ============================================================
// PHASE 3 - SCOPE
// ============================================================

/**
 * The four axes an approval authority is bound to.
 *
 * ---- WHY FOUR, AND WHY NOT FEWER ----
 *
 * Each one is a separate decision somebody could get wrong, and
 * each one has a different blast radius:
 *
 *   environment  TEST authority approving PRODUCTION is the
 *                worst case in the list, and the easiest mistake
 *                to make, because the same person legitimately
 *                works in both.
 *   direction    DEPOSIT and PAYOUT fail differently. A bad
 *                deposit rail accepts money that should not
 *                arrive; a bad payout rail SENDS money. Approving
 *                one is not approving the other.
 *   network      Each chain has its own finality, its own
 *                reorg behaviour and its own address format.
 *   provider     The evidence is about a named counterparty.
 *
 * Order matters here: it is the order the refusals are reported
 * in, environment first, because "you approved the wrong
 * environment" is the finding somebody most needs to hear first.
 */
export const SCOPE_AXES = Object.freeze([
    "environment",
    "direction",
    "network",
    "provider"
]);


/** Values that would turn an axis into "everything". */
const WILDCARD_VALUES = Object.freeze([
    "*", "ALL", "ANY", "EVERY", "-", ""
]);


export const AUTHORITY_REFUSAL = Object.freeze({

    // ---- THE TERMINAL ONE ----
    //
    // Deliberately the SAME string CP236's review screen returns.
    // One spelling across the repository: an operator who probes a
    // review endpoint with `approved: true` and a principal who
    // reaches a future approval endpoint with no grant are being
    // told the same fact, and should read the same word. The
    // suite asserts the two agree.
    APPROVAL_AUTHORITY_NOT_PROVISIONED:
        "APPROVAL_AUTHORITY_NOT_PROVISIONED",

    // ---- CLAIMS, REFUSED ON SIGHT ----
    CALLER_SUPPLIED_CAPABILITY: "CALLER_SUPPLIED_CAPABILITY",
    CALLER_SUPPLIED_SCOPE: "CALLER_SUPPLIED_SCOPE",
    CALLER_SUPPLIED_ENVIRONMENT: "CALLER_SUPPLIED_ENVIRONMENT",
    CALLER_SUPPLIED_VERDICT: "CALLER_SUPPLIED_VERDICT",
    CALLER_SUPPLIED_IDENTITY: "CALLER_SUPPLIED_IDENTITY",

    // ---- THE AUTHORITY RECORD ITSELF ----
    NOT_AN_AUTHORITY_RECORD: "NOT_AN_AUTHORITY_RECORD",
    WRONG_CAPABILITY: "WRONG_CAPABILITY",
    WILDCARD_SCOPE_REFUSED: "WILDCARD_SCOPE_REFUSED",
    AUTHORITY_REVOKED: "AUTHORITY_REVOKED",
    AUTHORITY_SUSPENDED: "AUTHORITY_SUSPENDED",

    /**
     * The term ran out.
     *
     * ---- WHY THIS IS A CODE AND NOT A FIFTH STATE ----
     *
     * The state vocabulary is deliberately four words, and
     * expiry is not one of them: an expired grant IS
     * NOT_PROVISIONED, which is what `lifecycleState` reports,
     * because a fifth state would be a fifth thing every future
     * caller has to remember to refuse.
     *
     * But the REFUSAL is worth distinguishing. "Your authority
     * expired on Tuesday" and "you never held this" are the same
     * decision and very different facts, and the principal being
     * refused is authenticated and asking about their own grant,
     * so telling them costs nothing.
     */
    AUTHORITY_EXPIRED: "AUTHORITY_EXPIRED",

    // ---- SCOPE ----
    SCOPE_INCOMPLETE: "SCOPE_INCOMPLETE",
    SCOPE_NOT_GRANTED: "SCOPE_NOT_GRANTED",

    // ---- ENVIRONMENT ----
    ENVIRONMENT_NOT_DERIVED: "ENVIRONMENT_NOT_DERIVED",
    ENVIRONMENT_MISMATCH: "ENVIRONMENT_MISMATCH",

    // ---- EVIDENCE ----
    EVIDENCE_SCOPE_MISMATCH: "EVIDENCE_SCOPE_MISMATCH",

    /**
     * The body tried to set a term or a lifecycle status.
     *
     * CP238. Its own code rather than folding into
     * CALLER_SUPPLIED_CAPABILITY, because it is a different
     * attempt: not "I am an approver" but "the approval
     * authority I have lasts longer / is still active than the
     * record says".
     */
    CALLER_SUPPLIED_LIFECYCLE: "CALLER_SUPPLIED_LIFECYCLE",

    /**
     * A field this endpoint does not accept.
     *
     * Its own code, separate from the four claim codes above,
     * for the reason CP236 learned: an unrecognised field is
     * usually a typo, and answering "you tried to supply a
     * capability" to somebody who misspelled `provider` is
     * both wrong and alarming.
     */
    UNKNOWN_REQUEST_FIELD: "UNKNOWN_REQUEST_FIELD"

});


/**
 * Fields a REQUEST may never carry, because carrying them would
 * be claiming authority rather than asking for a decision.
 *
 * A request legitimately identifies the OBJECT being acted upon -
 * which approval record, which finding. It never identifies the
 * SUBJECT's permissions.
 */
export const CLIENT_AUTHORITY_FIELDS = Object.freeze([
    "capability", "authority", "authorityId", "authorityState",
    "grantedAuthorities", "role", "roles", "permission",
    "permissions", "scope", "approvalScope", "scopes",
    "environment", "env", "deployment",
    "approverId", "operatorId", "actorId", "userId",
    "approved", "authorized", "activate", "enable",
    "enableDeposit", "enablePayout", "signOff", "waive",
    "override", "force",

    // ---- CP238: THE LIFECYCLE IS NOT A REQUEST FIELD EITHER ----
    //
    // Added when the capability became durably storable. A term
    // and a status are now real columns, which makes them worth
    // forging: `expiresAt` far enough in the future is a
    // perpetual authority, and `status: "ACTIVE"` is a revoked
    // one brought back to life.
    //
    // Neither is reachable - the store writes `expires_at` from
    // its own argument and `status` from a hardcoded literal
    // per lifecycle act, and migration 025's trigger refuses an
    // UPDATE that touches the term at all. These are here so a
    // body carrying one is REFUSED rather than ignored, which is
    // the distinction CP236 spent a checkpoint drawing.
    "expiresAt", "expires_at", "expiry", "ttl",
    "status", "state", "lifecycle",
    "grantedAt", "granted_at", "grantedBy", "granted_by",
    "revokedAt", "revoked_at", "suspendedAt", "suspended_at"
]);


/**
 * Axis values a request MAY carry, because they name the thing
 * being acted upon rather than the permission to act.
 *
 * ---- THE DISTINCTION THIS ENCODES ----
 *
 * "Approve the TRON payout rail for provider X" names an object.
 * It is not a claim, because it is checked AGAINST the grant: if
 * the grant does not cover that tuple, the answer is
 * SCOPE_NOT_GRANTED, and naming a different tuple just produces a
 * different refusal. A caller can change WHICH approval they are
 * refused for; they cannot change whether they are refused.
 *
 * `environment` is deliberately NOT here. Every other axis is
 * checked against the grant, but the environment is checked
 * against the DERIVED one - CP233's rule - so a caller supplying
 * it is supplying something that is never read, which is the
 * silent-ignore fault CP236 spent a checkpoint removing.
 */
export const REQUEST_SUBJECT_FIELDS = Object.freeze([
    "direction", "network", "provider", "approvalId"
]);


const isNonEmptyString = (value) =>
    typeof value === "string" && value.trim() !== "";


const isWildcard = (value) =>
    typeof value !== "string" ||
    WILDCARD_VALUES.includes(value.trim().toUpperCase());


/**
 * The deterministic identity of a scope.
 *
 * ---- NO TIMESTAMP, NO RANDOMNESS ----
 *
 * The same four values always produce the same identity, so two
 * grants of the same scope are recognisably the same scope and a
 * log line is comparable with the one from last month. CP233 and
 * CP235 derive identity the same way and for the same reason.
 */
export function scopeIdentityFor(scope) {

    if (!isCompleteScope(scope)) {
        return null;
    }

    return SCOPE_AXES
        .map((axis) => String(own(scope, axis)).trim())
        .join("::");

}


/** Does this scope name all four axes, with no wildcard? */
export function isCompleteScope(scope) {

    if (scope === null || typeof scope !== "object" ||
        Array.isArray(scope)) {
        return false;
    }

    return SCOPE_AXES.every((axis) => {
        const value = own(scope, axis);
        return isNonEmptyString(value) && !isWildcard(value);
    });

}


/**
 * Do two scopes name exactly the same thing?
 *
 * ---- EXACT, ON EVERY AXIS, WITH NO SUBSUMPTION ----
 *
 * There is no "USDT_TRON is part of TRON" rule and no
 * "PRODUCTION includes TEST" rule, because every such rule is a
 * place where a narrow grant quietly becomes a broad one. If a
 * principal needs two scopes they get two grants, and the second
 * one is a decision somebody made.
 */
export function scopesMatch(granted, requested) {

    if (!isCompleteScope(granted) || !isCompleteScope(requested)) {
        return false;
    }

    return SCOPE_AXES.every((axis) =>
        String(own(granted, axis)).trim() ===
        String(own(requested, axis)).trim());

}


/**
 * PHASE 10. Does the evidence cover what is being approved?
 *
 * ---- AUTHORITY IS NECESSARY AND NOT SUFFICIENT ----
 *
 * A correctly scoped approver can still be wrong about what the
 * evidence says. Evidence gathered for `USDT_TRON + DEPOSIT`
 * supports approving `USDT_TRON + DEPOSIT` and nothing else -
 * not the same rail in the other direction, not the same provider
 * on another chain.
 *
 * The environment axis is included: evidence collected in TEST
 * does not describe the production world, which is the same
 * reasoning CP234 applies to a verification result.
 */
export function evidenceCoversScope(evidenceScope, requested) {
    return scopesMatch(evidenceScope, requested);
}


// ============================================================
// PHASE 4 / 15 - A REQUEST MAY NOT CARRY AUTHORITY
// ============================================================

/**
 * Screens a request body before anything is done with it.
 *
 * ---- IT REFUSES; IT DOES NOT STRIP ----
 *
 * CP236 established why: a silently ignored field leaves the
 * sender believing it worked and leaves the next reader of the
 * code believing it is honoured. The fields here are more
 * dangerous than CP236's, not less - every one of them is an
 * attempt to describe the sender's own permissions.
 *
 * @param {object} body as received
 * @returns {object} frozen { ok, refusal, field }
 */
export function screenAuthorityClaim(body) {

    const refuse = (refusal, field = null) =>
        Object.freeze({ ok: false, refusal, field });

    const request = (body === null || body === undefined)
        ? {}
        : body;

    if (typeof request !== "object" || Array.isArray(request)) {
        return refuse(
            AUTHORITY_REFUSAL.NOT_AN_AUTHORITY_RECORD);
    }

    const lower = (value) => String(value).toLowerCase();

    const keys = Object.keys(request).map(
        (key) => [key, lower(key)]);

    // ---- SWEPT BY CATEGORY, NOT KEY BY KEY ----
    //
    // A first version walked the keys once and ran the five
    // checks on each. That reported whichever hostile field
    // happened to come FIRST in the object, which is a property
    // of how the attacker built their JSON - so
    // `{ environment, direction, network, provider, approved }`
    // was answered "you supplied an environment" when the
    // interesting thing about it is `approved: true`.
    //
    // Sweeping category by category makes the priority a
    // property of THIS CODE: a verdict is always reported first,
    // then a capability claim, then a scope claim, then an
    // environment, then an identity, and only then an unknown
    // field. The refusal a caller sees is the most serious thing
    // they attempted, whatever order they sent it in.
    const categories = [
        [AUTHORITY_REFUSAL.CALLER_SUPPLIED_VERDICT,
            ["approved", "authorized", "activate", "enable",
                "enabledeposit", "enablepayout", "signoff",
                "waive", "override", "force"]],
        [AUTHORITY_REFUSAL.CALLER_SUPPLIED_CAPABILITY,
            ["capability", "authority", "authorityid",
                "authoritystate", "grantedauthorities", "role",
                "roles", "permission", "permissions"]],
        [AUTHORITY_REFUSAL.CALLER_SUPPLIED_SCOPE,
            ["scope", "approvalscope", "scopes"]],
        [AUTHORITY_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT,
            ["environment", "env", "deployment"]],
        [AUTHORITY_REFUSAL.CALLER_SUPPLIED_IDENTITY,
            ["approverid", "operatorid", "actorid", "userid",
                "approver_id", "operator_id", "actor_id",
                "user_id"]],

        // CP238. Last of the five, because a term or a status is
        // only worth forging once one of the four above has
        // already failed to work.
        [AUTHORITY_REFUSAL.CALLER_SUPPLIED_LIFECYCLE,
            ["expiresat", "expires_at", "expiry", "ttl",
                "status", "state", "lifecycle",
                "grantedat", "granted_at", "grantedby",
                "granted_by", "revokedat", "revoked_at",
                "suspendedat", "suspended_at"]]
    ];

    for (const [refusal, names] of categories) {

        const hit = keys.find(([, name]) => names.includes(name));

        if (hit !== undefined) {
            return refuse(refusal, hit[0]);
        }

    }

    // Anything left must name the OBJECT, not the subject.
    const unknown = keys.find(([, name]) =>
        !REQUEST_SUBJECT_FIELDS
            .some((allowed) => lower(allowed) === name));

    if (unknown !== undefined) {
        return refuse(
            AUTHORITY_REFUSAL.UNKNOWN_REQUEST_FIELD, unknown[0]);
    }

    return Object.freeze({ ok: true, refusal: null, field: null });

}


// ============================================================
// PHASE 12 - LIFECYCLE
// ============================================================

const ISO_INSTANT =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

const instant = (value) =>
    typeof value === "string" && ISO_INSTANT.test(value) &&
    !Number.isNaN(Date.parse(value))
        ? Date.parse(value)
        : null;


/**
 * Has this grant's term run out?
 *
 * Separated from `lifecycleState` so the state vocabulary stays
 * the mandated four words while the REFUSAL can still say
 * "expired" - see AUTHORITY_EXPIRED above for why both are
 * wanted.
 *
 * ---- UNREADABLE IS EXPIRED ----
 *
 * An `expiresAt` that will not parse, or a clock that will not
 * parse, answers true. A term nobody can evaluate is not a term
 * anybody should be trusted under, and the alternative - treating
 * an unparseable date as "no limit" - turns a typo into a
 * permanent grant.
 *
 * A record with NO `expiresAt` at all is not expired. That is the
 * open-ended grant, which is a legitimate thing to issue and a
 * separate decision from issuing a bad one.
 */
export function isExpired(record, now) {

    if (record === null || typeof record !== "object" ||
        Array.isArray(record)) {
        return false;
    }

    const expires = own(record, "expiresAt");

    if (expires === undefined || expires === null) {
        return false;
    }

    const at = instant(expires);
    const asked = instant(now);

    return at === null || asked === null || asked >= at;

}


/**
 * What state is this authority record actually in, right now?
 *
 * ---- THE RECORD'S OWN `state` IS NOT TRUSTED ALONE ----
 *
 * A record may say PROVISIONED and carry a `revokedAt`, or an
 * `expiresAt` in the past. The stamps win. Anything else would
 * mean a revocation that failed to update one field left a live
 * authority behind, which is the exact failure a revocation
 * exists to prevent.
 *
 * ---- AND AN UNREADABLE RECORD IS NOT_PROVISIONED ----
 *
 * Not an error, not a throw: the fail-closed answer. A malformed
 * record is indistinguishable from no record, and treating it as
 * anything else is how an exception handler becomes an
 * authorization bypass.
 *
 * @param {object} record
 * @param {string} now ISO-8601 instant, supplied - never read
 *   from the clock, so the decision is reproducible.
 */
export function lifecycleState(record, now) {

    if (record === null || typeof record !== "object" ||
        Array.isArray(record)) {
        return AUTHORITY_STATE.NOT_PROVISIONED;
    }

    if (instant(own(record, "revokedAt")) !== null) {
        return AUTHORITY_STATE.REVOKED;
    }

    if (instant(own(record, "suspendedAt")) !== null) {
        return AUTHORITY_STATE.SUSPENDED;
    }

    const declared = own(record, "state");

    if (!ALL_AUTHORITY_STATES.includes(declared)) {
        return AUTHORITY_STATE.NOT_PROVISIONED;
    }

    if (declared !== AUTHORITY_STATE.PROVISIONED) {
        return declared;
    }

    // ---- EXPIRY IS CHECKED LAST, AND ONLY FOR A LIVE GRANT ----
    //
    // An expired grant reports NOT_PROVISIONED rather than a
    // fifth state, for the reason recorded on AUTHORITY_EXPIRED:
    // the STATE vocabulary is four words, and a fifth would be a
    // fifth thing every future caller has to remember to refuse.
    // The refusal still distinguishes it.
    if (isExpired(record, now)) {
        return AUTHORITY_STATE.NOT_PROVISIONED;
    }

    return AUTHORITY_STATE.PROVISIONED;

}


/** The refusal each non-authorizing state deserves. */
const STATE_REFUSAL = new Map([
    [AUTHORITY_STATE.REVOKED, AUTHORITY_REFUSAL.AUTHORITY_REVOKED],
    [AUTHORITY_STATE.SUSPENDED,
        AUTHORITY_REFUSAL.AUTHORITY_SUSPENDED],
    [AUTHORITY_STATE.NOT_PROVISIONED,
        AUTHORITY_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED]
]);


// ============================================================
// PHASE 7 / 8 - THE GATE
// ============================================================

/**
 * May this principal approve this specific thing, right now?
 *
 * ---- WHAT IT DERIVES FROM ----
 *
 *   1. the authenticated principal        (caller's token)
 *   2. a durable authority record         (looked up)
 *   3. the DERIVED environment            (CP233)
 *   4. an explicit four-axis scope        (on the grant)
 *   5. the capability identity            (CP232's constant)
 *
 * ---- WHAT IT DERIVES FROM: NOTHING ELSE ----
 *
 * Not the request body, not a query string, not a client header,
 * not a provider callback, not an environment variable, not an
 * `approved` boolean, not a CP235 discrepancy state, not a CP236
 * resolution reason. None of those is a parameter of this
 * function, which is stronger than refusing them: there is no
 * argument to pass them in.
 *
 * ---- CP232 IS THE COARSE GATE AND IS UNCHANGED ----
 *
 * `authorizeApproval` still answers "is the capability in the
 * durable grant list, and is the record free of a self-supplied
 * verdict". CP237 composes ON it rather than replacing it: both
 * must pass. That keeps one owner for the capability question and
 * adds a second, narrower owner for the scope question.
 *
 * @param {object} options
 * @param {object} options.request      what is being approved
 * @param {object} options.authority    the durable grant
 * @param {string[]} options.grantedAuthorities  looked up
 * @param {object} options.derivedEnvironment  a CP233 result
 * @param {object} [options.evidenceScope]     CP232/CP233 scope
 * @param {string} options.now          ISO-8601, supplied
 * @param {string} [options.actorIdentity]
 * @param {string} [options.reviewerIdentity]
 * @returns {object} frozen { authorized, refusal, scopeIdentity }
 */
export function authorizeScopedApproval({
    request = null,
    authority = null,
    grantedAuthorities = [],
    derivedEnvironment = null,
    evidenceScope = null,
    now = null,
    actorIdentity = null,
    reviewerIdentity = null
} = {}) {

    const refuse = (refusal, axis = null) => Object.freeze({
        authorized: false, refusal, axis, scopeIdentity: null
    });

    // ---- 1. THE REQUEST MAY NOT CLAIM ANYTHING ----
    const screened = screenAuthorityClaim(request);

    if (!screened.ok) {
        return refuse(screened.refusal, screened.field);
    }

    // ---- 2. THE ENVIRONMENT IS DERIVED, NOT NAMED ----
    //
    // A CP233 derivation RESULT is required, not a string. A
    // string parameter would be a place to write "PRODUCTION",
    // and the whole point is that no caller can.
    if (derivedEnvironment === null ||
        typeof derivedEnvironment !== "object" ||
        Array.isArray(derivedEnvironment)) {
        return refuse(AUTHORITY_REFUSAL.ENVIRONMENT_NOT_DERIVED);
    }

    const environment = own(derivedEnvironment, "derived");

    if (!Object.values(AUDIT_ENVIRONMENT).includes(environment)) {
        return refuse(AUTHORITY_REFUSAL.ENVIRONMENT_NOT_DERIVED);
    }

    // ---- 3. THE AUTHORITY RECORD ----
    if (authority === null || typeof authority !== "object" ||
        Array.isArray(authority)) {
        return refuse(AUTHORITY_REFUSAL.NOT_AN_AUTHORITY_RECORD);
    }

    // ---- 4. THE CAPABILITY, EXACTLY ----
    //
    // Equality against one constant. No prefix match, no
    // case-insensitive compare, no membership in a list of
    // things that "count as" approval - each of which is a way
    // for ADMIN or "*" to arrive here and be accepted.
    if (own(authority, "capability") !== APPROVAL_CAPABILITY) {
        return refuse(AUTHORITY_REFUSAL.WRONG_CAPABILITY);
    }

    // ---- 5. LIFECYCLE ----
    const state = lifecycleState(authority, now);

    if (!AUTHORIZING_STATES.includes(state)) {

        // Expiry is reported as itself. A revocation or a
        // suspension is checked FIRST by lifecycleState and wins,
        // which is the right order: a revoked grant that also
        // happened to expire is revoked, and telling its holder
        // "expired" would understate what happened.
        if (state === AUTHORITY_STATE.NOT_PROVISIONED &&
            isExpired(authority, now)) {
            return refuse(AUTHORITY_REFUSAL.AUTHORITY_EXPIRED);
        }

        return refuse(STATE_REFUSAL.get(state) ||
            AUTHORITY_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED);
    }

    // ---- 6. THE GRANT'S SCOPE MUST BE A REAL SCOPE ----
    const grantedScope = own(authority, "scope");

    if (grantedScope !== null && typeof grantedScope === "object" &&
        !Array.isArray(grantedScope) &&
        SCOPE_AXES.some((axis) =>
            isWildcard(own(grantedScope, axis)) &&
            own(grantedScope, axis) !== undefined)) {
        return refuse(AUTHORITY_REFUSAL.WILDCARD_SCOPE_REFUSED);
    }

    if (!isCompleteScope(grantedScope)) {
        return refuse(AUTHORITY_REFUSAL.SCOPE_INCOMPLETE);
    }

    // ---- 7. THE GRANT MUST BE FOR THIS ENVIRONMENT ----
    //
    // Compared against the DERIVED value. A TEST grant cannot
    // approve in production, and a PRODUCTION grant cannot be
    // exercised from a scratch database - both directions, both
    // asserted.
    if (String(own(grantedScope, "environment")).trim() !==
        environment) {
        return refuse(AUTHORITY_REFUSAL.ENVIRONMENT_MISMATCH,
            "environment");
    }

    // ---- 8. WHAT IS BEING APPROVED ----
    const requestedScope = Object.freeze({
        environment,
        direction: own(request, "direction"),
        network: own(request, "network"),
        provider: own(request, "provider")
    });

    if (!isCompleteScope(requestedScope)) {
        return refuse(AUTHORITY_REFUSAL.SCOPE_INCOMPLETE);
    }

    if (!Object.values(APPROVAL_DIRECTION)
        .includes(requestedScope.direction)) {
        return refuse(AUTHORITY_REFUSAL.SCOPE_NOT_GRANTED,
            "direction");
    }

    // ---- 9. THE GRANT MUST COVER IT, AXIS BY AXIS ----
    //
    // Reported per-axis, in SCOPE_AXES order, so a refusal says
    // WHICH axis failed. A principal scoped to the deposit rail
    // who tries the payout rail should be told "direction",
    // not a bare no.
    for (const axis of SCOPE_AXES) {

        if (String(own(grantedScope, axis)).trim() !==
            String(own(requestedScope, axis)).trim()) {
            return refuse(AUTHORITY_REFUSAL.SCOPE_NOT_GRANTED,
                axis);
        }

    }

    // ---- 10. CP232's COARSE GATE, UNCHANGED ----
    //
    // Asked LAST among the authority checks, not first, because
    // CP237's refusals are more specific and a caller learns more
    // from them. It still has to pass: the capability must be in
    // the durable list this platform issued.
    const actor = actorIdentity === null
        ? own(authority, "principal")
        : actorIdentity;

    if (!isCleanLabel(actor, APPROVAL_LIMITS.MAX_SUBJECT)) {
        return refuse(
            AUTHORITY_REFUSAL.NOT_AN_AUTHORITY_RECORD, "principal");
    }

    const coarse = authorizeApproval(
        { actorIdentity: actor, authority: APPROVAL_CAPABILITY },
        { grantedAuthorities, reviewerIdentity });

    if (!coarse.authorized) {
        return refuse(
            AUTHORITY_REFUSAL.APPROVAL_AUTHORITY_NOT_PROVISIONED);
    }

    // ---- 11. THE EVIDENCE MUST DESCRIBE THIS RAIL ----
    if (evidenceScope !== null &&
        !evidenceCoversScope(evidenceScope, requestedScope)) {
        return refuse(AUTHORITY_REFUSAL.EVIDENCE_SCOPE_MISMATCH);
    }

    return Object.freeze({
        authorized: true,
        refusal: null,
        axis: null,
        scopeIdentity: scopeIdentityFor(requestedScope)
    });

}


// ============================================================
// PHASE 9 - FOUR THINGS THAT ARE NOT EACH OTHER
// ============================================================

/**
 * The distinct concepts, named so the separation is checkable.
 *
 * A vocabulary, not a state machine. What it prevents is the
 * reading where "the evidence is eligible" gets treated as "you
 * may approve", which is the substitution a tired person makes at
 * the end of a long incident.
 */
export const APPROVAL_CONCEPT = Object.freeze({
    REQUEST: "APPROVAL_REQUEST",
    ELIGIBILITY: "APPROVAL_ELIGIBILITY",
    AUTHORITY: "APPROVAL_AUTHORITY",
    DECISION: "APPROVAL_DECISION",
    ACTIVATION: "ACTIVATION"
});


/**
 * Pairs that must never be treated as the same thing.
 *
 * Written as data so the suite iterates it, rather than as three
 * hand-written assertions that could fall out of step with the
 * vocabulary above.
 */
export const NON_EQUIVALENT_CONCEPTS = Object.freeze([
    [APPROVAL_CONCEPT.REQUEST, APPROVAL_CONCEPT.AUTHORITY],
    [APPROVAL_CONCEPT.ELIGIBILITY, APPROVAL_CONCEPT.AUTHORITY],
    [APPROVAL_CONCEPT.AUTHORITY, APPROVAL_CONCEPT.ACTIVATION],
    [APPROVAL_CONCEPT.DECISION, APPROVAL_CONCEPT.ACTIVATION],
    [APPROVAL_CONCEPT.REQUEST, APPROVAL_CONCEPT.DECISION]
]);


// ============================================================
// PHASE 13 - WHAT A FUTURE APPROVAL MUST BIND
// ============================================================

/**
 * The fields an authorized approval record would have to carry.
 *
 * CP237 creates no such record. This is the shape the future
 * endpoint has to satisfy, written down while it is still cheap
 * to insist on all of it.
 *
 * Authority identity and authority scope are here because an
 * approval that records only WHAT was decided cannot answer "was
 * the person who decided it entitled to", which is the question
 * an auditor asks first.
 */
export const APPROVAL_BINDING_FIELDS = Object.freeze([
    "authorityIdentity",
    "authorityScopeIdentity",
    "evidenceSetIdentity",
    "evidenceDigest",
    "network",
    "provider",
    "direction",
    "environment"
]);


/** Is this record bound to everything an approval must be? */
export function bindingIsComplete(record) {

    if (record === null || typeof record !== "object" ||
        Array.isArray(record)) {
        return false;
    }

    return APPROVAL_BINDING_FIELDS.every((field) =>
        isNonEmptyString(own(record, field)));

}


// ============================================================
// POSTURE
// ============================================================

/**
 * What this platform can say about approval authority today.
 *
 * Takes the live grant count as an argument rather than reading
 * the database, so this module stays pure and the caller is the
 * one that had to look.
 */
export function describeApprovalAuthorityPosture({
    liveGrantCount = 0,
    grantable = []
} = {}) {

    return Object.freeze({
        capability: APPROVAL_CAPABILITY,
        state: liveGrantCount === 0
            ? AUTHORITY_STATE.NOT_PROVISIONED
            : AUTHORITY_STATE.PROVISIONED,
        grantable: Array.isArray(grantable) &&
            grantable.includes(APPROVAL_CAPABILITY),
        liveGrantCount,
        scopeAxes: SCOPE_AXES,
        authorizingStates: AUTHORIZING_STATES,
        wildcardAccepted: false,
        genericAdministrator: false
    });

}


export default authorizeScopedApproval;
