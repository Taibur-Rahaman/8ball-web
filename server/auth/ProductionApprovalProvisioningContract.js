// ============================================================
// PRODUCTION APPROVAL PROVISIONING - CP239
// ============================================================
//
// Who may create a production approval authority.
//
// ---- THREE CAPABILITIES, AND NONE IMPLIES ANOTHER ----
//
//   RECONCILIATION_OPERATOR                     the only one
//                                               anybody holds
//   PRODUCTION_ACTIVATION_APPROVER              not provisioned
//   PRODUCTION_ACTIVATION_APPROVER_PROVISIONER  not provisioned
//
// No inheritance, no hierarchy, no implication. An operator is
// not an approver. An approver is NOT A PROVISIONER - that is
// PHASE 12 and the single most valuable assertion in the file,
// because "the person trusted to approve a rail is obviously
// trusted to appoint someone else who can" is exactly the
// reasoning that turns two capabilities into one.
//
// ---- WHAT CP239 FOUND, BY EXERCISING CP238 ----
//
// CP238's gate sat inside `if (environment === PRODUCTION)`, so
// non-production grants had no authority boundary at all. With
// that door open, a synthetic run demonstrated:
//
//   * one capability provisioning three unrelated rails
//   * a would-be approver routing a grant through a second
//     person's id and becoming the approver themselves
//   * a grantor whose identity was never checked for anything
//   * the approval capability accepted as provisioning authority
//   * five authority rows and zero audit rows
//
// CP239 closes all five, and puts the two that matter most - the
// two-person rule and the scope match - in the DATABASE, where
// no code path can miss them.

import {
    APPROVAL_CAPABILITY,
    SCOPE_AXES,
    isCompleteScope,
    scopeIdentityFor
} from "./ProductionApprovalAuthorityContract.js";

import {
    AUDIT_ENVIRONMENT
} from "../audit/ApprovalAuditContract.js";


/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


// ============================================================
// PHASE 1 - THE CAPABILITY, DEFINED AND NOT CREATED
// ============================================================

export const PROVISIONING_CAPABILITY =
    "PRODUCTION_ACTIVATION_APPROVER_PROVISIONER";


/**
 * Names that must never satisfy the provisioning capability.
 *
 * ---- THE APPROVAL CAPABILITY HEADS THE LIST ----
 *
 * Not the operator capability, which is the obvious one. The
 * approval capability, because it is the plausible one: a person
 * who may approve a rail looks like a person who may appoint
 * another approver, and the distinction has to be written down
 * before somebody reasons their way past it at 2am.
 */
export const NOT_PROVISIONING_CAPABILITIES = Object.freeze([
    APPROVAL_CAPABILITY,
    "RECONCILIATION_OPERATOR",
    "WITHDRAWAL_REVIEW_OPERATOR",
    "ADMIN", "ADMINISTRATOR", "SUPER_ADMIN", "SUPERADMIN",
    "SUPERUSER", "ROOT", "OWNER", "PROVISIONER",
    "*", "ALL", "ANY"
]);


/** The standing production fact. Asserted against the database. */
export const PRODUCTION_PROVISIONING_STATE = "NOT_PROVISIONED";


export const PROVISIONING_LIFECYCLE = Object.freeze({
    NOT_PROVISIONED: "NOT_PROVISIONED",
    ACTIVE: "ACTIVE",
    SUSPENDED: "SUSPENDED",
    REVOKED: "REVOKED",
    EXPIRED: "EXPIRED"
});


/** Exactly one state may provision. */
export const PROVISIONING_STATES = Object.freeze(["ACTIVE"]);


export const PROVISIONING_REFUSAL = Object.freeze({

    /**
     * The terminal. Every production attempt ends here, before
     * any authority mutation.
     *
     * Its own code, distinct from CP237's
     * APPROVAL_AUTHORITY_NOT_PROVISIONED and CP238's
     * PROVISIONING_AUTHORITY_NOT_PROVISIONED, because it answers
     * a third question: not "do you hold approval authority" and
     * not "does anybody hold the capability that would grant
     * one", but "may YOU, right now, in this scope, create one".
     */
    APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED:
        "APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED",

    // ---- CLAIMS, REFUSED ON SIGHT ----
    CALLER_SUPPLIED_CAPABILITY: "CALLER_SUPPLIED_CAPABILITY",
    CALLER_SUPPLIED_PROVISIONER: "CALLER_SUPPLIED_PROVISIONER",
    CALLER_SUPPLIED_APPROVER: "CALLER_SUPPLIED_APPROVER",
    CALLER_SUPPLIED_SCOPE: "CALLER_SUPPLIED_SCOPE",
    CALLER_SUPPLIED_ENVIRONMENT: "CALLER_SUPPLIED_ENVIRONMENT",
    CALLER_SUPPLIED_LIFECYCLE: "CALLER_SUPPLIED_LIFECYCLE",
    CALLER_SUPPLIED_VERDICT: "CALLER_SUPPLIED_VERDICT",
    UNKNOWN_REQUEST_FIELD: "UNKNOWN_REQUEST_FIELD",
    MALFORMED_REQUEST: "MALFORMED_REQUEST",

    // ---- THE PROVISIONER ----
    PROVISIONER_NOT_FOUND: "PROVISIONER_NOT_FOUND",
    PROVISIONER_SUSPENDED: "PROVISIONER_SUSPENDED",
    PROVISIONER_REVOKED: "PROVISIONER_REVOKED",
    PROVISIONER_EXPIRED: "PROVISIONER_EXPIRED",
    WRONG_CAPABILITY: "WRONG_CAPABILITY",

    // ---- THE TARGET ----
    TARGET_NOT_FOUND: "TARGET_NOT_FOUND",
    TARGET_MALFORMED: "TARGET_MALFORMED",

    /**
     * PHASE 3 and 6. The one that gap 2 walked straight through.
     */
    TWO_PERSON_RULE_VIOLATED: "TWO_PERSON_RULE_VIOLATED",

    // ---- SCOPE ----
    SCOPE_INCOMPLETE: "SCOPE_INCOMPLETE",
    SCOPE_NOT_GRANTED: "SCOPE_NOT_GRANTED",
    ENVIRONMENT_NOT_DERIVED: "ENVIRONMENT_NOT_DERIVED",

    // ---- LIFECYCLE ----
    INVALID_ACTION: "INVALID_ACTION",
    AUTHORITY_NOT_FOUND: "AUTHORITY_NOT_FOUND",
    INVALID_TRANSITION: "INVALID_TRANSITION",
    INVALID_TERM: "INVALID_TERM"

});


// ============================================================
// PHASE 4 - SEVEN THINGS THAT ARE NOT EACH OTHER
// ============================================================

/**
 * The chain, named so no link can be mistaken for another.
 *
 * A request is an ASK. Authority is PERMISSION. A decision is
 * the RESULT. An authority record is the STORED CONSEQUENCE. And
 * none of them is activation.
 */
export const PROVISIONING_CONCEPT = Object.freeze({
    PROVISIONING_REQUEST: "PROVISIONING_REQUEST",
    PROVISIONING_AUTHORITY: "PROVISIONING_AUTHORITY",
    PROVISIONING_DECISION: "PROVISIONING_DECISION",
    AUTHORITY_RECORD: "AUTHORITY_RECORD",
    APPROVAL_AUTHORITY: "APPROVAL_AUTHORITY",
    APPROVAL_DECISION: "APPROVAL_DECISION",
    ACTIVATION: "ACTIVATION"
});


export const NON_EQUIVALENT_PROVISIONING_CONCEPTS = Object.freeze([
    ["PROVISIONING_REQUEST", "PROVISIONING_AUTHORITY"],
    ["PROVISIONING_AUTHORITY", "APPROVAL_AUTHORITY"],
    ["APPROVAL_AUTHORITY", "APPROVAL_DECISION"],
    ["APPROVAL_DECISION", "ACTIVATION"],
    ["PROVISIONING_DECISION", "AUTHORITY_RECORD"],
    ["PROVISIONING_AUTHORITY", "APPROVAL_DECISION"]
]);


// ============================================================
// PHASE 5 - WHAT A REQUEST MAY NEVER CARRY
// ============================================================

export const CLIENT_PROVISIONING_FIELDS = Object.freeze([
    "authority", "capability", "capabilities",
    "provisioner", "provisionerId", "provisioner_id",
    "approver", "approverId", "approver_id",
    "userId", "user_id", "actorId", "actor_id",
    "grantedBy", "granted_by", "grantedAuthorities",
    "role", "roles", "permission", "permissions",
    "environment", "env", "deployment",
    "scope", "approvalScope", "scopes",
    "status", "state", "lifecycle",
    "expiresAt", "expires_at", "expiry", "ttl",
    "approved", "authorized", "provision", "activate",
    "enable", "enableDeposit", "enablePayout",
    "signOff", "waive", "override", "force"
]);


/**
 * The only fields a provisioning request may carry.
 *
 * ---- WHY `targetUserId` IS HERE AND `userId` IS NOT ----
 *
 * PHASE 6. A provisioning request must necessarily name somebody
 * - that is what it is for. What it may not do is name the
 * ACTOR: the actor comes from the verified token, and a request
 * that could name both could name the same person twice and
 * defeat the two-person rule by arithmetic.
 *
 * So the target is an explicit, differently-named field, it is
 * validated against the users table rather than trusted, and it
 * is checked against the authenticated actor. `userId` stays on
 * the forbidden list precisely because it is ambiguous about
 * which of the two people it means.
 *
 * `environment` is absent for CP237's reason: it is derived, so
 * a caller supplying it supplies something never read.
 *
 * `expiresAt` is absent too, and on the forbidden list. A term
 * is a property of the DECISION to provision, not of the
 * request asking for it - and a request that could set its own
 * term could ask for a century. The service computes it.
 */
export const PROVISIONING_REQUEST_FIELDS = Object.freeze([
    "targetUserId",
    "direction",
    "network",
    "provider"
]);


const lower = (value) => String(value).toLowerCase();


/**
 * Screens a provisioning request before anything is done.
 *
 * Swept by category rather than key by key - CP239 inherits the
 * fix CP237 made after a first version reported whichever
 * hostile field happened to sort first, which is a property of
 * how the attacker built their JSON rather than of this code.
 *
 * @returns {object} frozen { ok, refusal, field }
 */
export function screenProvisioningRequest(body) {

    const refuse = (refusal, field = null) =>
        Object.freeze({ ok: false, refusal, field });

    const request = (body === null || body === undefined)
        ? {}
        : body;

    if (typeof request !== "object" || Array.isArray(request)) {
        return refuse(PROVISIONING_REFUSAL.MALFORMED_REQUEST);
    }

    const keys = Object.keys(request).map((key) => [key, lower(key)]);

    const categories = [
        [PROVISIONING_REFUSAL.CALLER_SUPPLIED_VERDICT,
            ["approved", "authorized", "provision", "activate",
                "enable", "enabledeposit", "enablepayout",
                "signoff", "waive", "override", "force"]],
        [PROVISIONING_REFUSAL.CALLER_SUPPLIED_CAPABILITY,
            ["authority", "capability", "capabilities",
                "grantedauthorities", "role", "roles",
                "permission", "permissions"]],
        [PROVISIONING_REFUSAL.CALLER_SUPPLIED_PROVISIONER,
            ["provisioner", "provisionerid", "provisioner_id",
                "grantedby", "granted_by", "actorid", "actor_id"]],
        [PROVISIONING_REFUSAL.CALLER_SUPPLIED_APPROVER,
            ["approver", "approverid", "approver_id",
                "userid", "user_id"]],
        [PROVISIONING_REFUSAL.CALLER_SUPPLIED_SCOPE,
            ["scope", "approvalscope", "scopes"]],
        [PROVISIONING_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT,
            ["environment", "env", "deployment"]],
        [PROVISIONING_REFUSAL.CALLER_SUPPLIED_LIFECYCLE,
            ["status", "state", "lifecycle", "expiresat",
                "expires_at", "expiry", "ttl"]]
    ];

    for (const [refusal, names] of categories) {
        const hit = keys.find(([, name]) => names.includes(name));
        if (hit !== undefined) {
            return refuse(refusal, hit[0]);
        }
    }

    const unknown = keys.find(([, name]) =>
        !PROVISIONING_REQUEST_FIELDS
            .some((allowed) => lower(allowed) === name));

    if (unknown !== undefined) {
        return refuse(
            PROVISIONING_REFUSAL.UNKNOWN_REQUEST_FIELD, unknown[0]);
    }

    return Object.freeze({ ok: true, refusal: null, field: null });

}


// ============================================================
// PHASE 7 - SCOPE CONTAINMENT
// ============================================================

/**
 * May a provisioner with THIS scope create an approver with THAT
 * scope?
 *
 * ---- EXACT EQUALITY, NOT CONTAINMENT ----
 *
 * The brief permits `requested ⊆ provisioner`, and exact
 * equality is what this implements, deliberately.
 *
 * A containment rule needs an ordering on each axis, and every
 * ordering is a place where a narrow grant quietly becomes a
 * broad one: is TEST ⊆ PRODUCTION, or the reverse? Is DEPOSIT a
 * subset of anything? CP237 refused subsumption for approvers on
 * exactly these grounds, and a provisioner is strictly more
 * dangerous than an approver, so it gets the stricter rule and
 * not the looser one.
 *
 * A provisioner who needs two scopes gets two grants, and the
 * second is a decision somebody made.
 */
export function provisionerCoversScope(provisionerScope, requested) {

    if (!isCompleteScope(provisionerScope) ||
        !isCompleteScope(requested)) {
        return false;
    }

    return SCOPE_AXES.every((axis) =>
        String(own(provisionerScope, axis)).trim() ===
        String(own(requested, axis)).trim());

}


/**
 * PHASE 3 and 6. Two different people, on identities the caller
 * does not supply.
 *
 * Both arguments come from the server: the actor from a verified
 * token, the target from a row this platform looked up. A
 * request naming either is refused by the screen above before
 * this is ever reached.
 */
export function twoPersonRuleHolds(actorId, targetId) {
    return typeof actorId === "string" &&
        typeof targetId === "string" &&
        actorId.trim() !== "" &&
        actorId.trim().toLowerCase() !== targetId.trim().toLowerCase();
}


/**
 * The lifecycle a stored provisioning row is actually in.
 *
 * `now` comes from the database, in the same statement that read
 * the row - CP238's rule, and for the same reason: two
 * application servers with drifting clocks must not disagree
 * about whether the same authority has lapsed.
 */
export function provisioningLifecycleFor(row, now) {

    if (row === null || typeof row !== "object" ||
        Array.isArray(row)) {
        return PROVISIONING_LIFECYCLE.NOT_PROVISIONED;
    }

    const status = own(row, "status");

    if (status === "SUSPENDED") {
        return PROVISIONING_LIFECYCLE.SUSPENDED;
    }

    // Fail-closed default. Everything not ACTIVE and not
    // SUSPENDED - including a status nobody recognises - is
    // REVOKED, the one no caller treats as temporary.
    if (status !== "ACTIVE") {
        return PROVISIONING_LIFECYCLE.REVOKED;
    }

    const expires = own(row, "expires_at");

    const at = expires instanceof Date
        ? expires.getTime()
        : Date.parse(expires);

    const asked = now instanceof Date
        ? now.getTime()
        : Date.parse(now);

    if (!Number.isFinite(at) || !Number.isFinite(asked) ||
        asked >= at) {
        return PROVISIONING_LIFECYCLE.EXPIRED;
    }

    return PROVISIONING_LIFECYCLE.ACTIVE;

}


/** The refusal each non-provisioning lifecycle deserves. */
export const LIFECYCLE_REFUSAL = new Map([
    [PROVISIONING_LIFECYCLE.SUSPENDED,
        PROVISIONING_REFUSAL.PROVISIONER_SUSPENDED],
    [PROVISIONING_LIFECYCLE.REVOKED,
        PROVISIONING_REFUSAL.PROVISIONER_REVOKED],
    [PROVISIONING_LIFECYCLE.EXPIRED,
        PROVISIONING_REFUSAL.PROVISIONER_EXPIRED],
    [PROVISIONING_LIFECYCLE.NOT_PROVISIONED,
        PROVISIONING_REFUSAL
            .APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED]
]);


// ============================================================
// PHASE 14 - WHAT AN AUDIT ROW MUST CARRY
// ============================================================

export const PROVISIONING_AUDIT_FIELDS = Object.freeze([
    "action", "actor_id", "target_id", "authority_id",
    "environment", "direction", "network", "provider",
    "previous_state", "new_state", "correlation_id",
    "occurred_at"
]);


export const PROVISIONING_ACTION = Object.freeze({
    PROVISION: "PROVISION",
    SUSPEND: "SUSPEND",
    RESUME: "RESUME",
    REVOKE: "REVOKE"
});


export const ALL_PROVISIONING_ACTIONS = Object.freeze(
    Object.values(PROVISIONING_ACTION));


/**
 * The posture, computed from counts the caller had to look up.
 *
 * Pure: it does not read the database, so this module stays
 * importable by anything without dragging a connection with it.
 */
export function describeProvisioningPosture({
    provisioningRows = 0,
    activeProvisioningRows = 0,
    productionProvisioningRows = 0,
    approverRows = 0,
    grantable = []
} = {}) {

    return Object.freeze({
        capability: PROVISIONING_CAPABILITY,
        approvalCapability: APPROVAL_CAPABILITY,

        provisioningRows,
        activeProvisioningRows,
        productionProvisioningRows,
        approverRows,

        // PRODUCTION-provisioned, not "some row exists" - the
        // distinction CP238 had to make after a field named
        // `provisioned` read true off a synthetic scratch grant.
        provisioned: productionProvisioningRows > 0,

        grantable: Array.isArray(grantable) &&
            grantable.includes(PROVISIONING_CAPABILITY),

        scopeAxes: SCOPE_AXES,
        provisioningStates: PROVISIONING_STATES,
        twoPersonRuleEnforced: true,
        genericAdministrator: false,
        wildcardAccepted: false
    });

}


export { scopeIdentityFor, AUDIT_ENVIRONMENT };

export default screenProvisioningRequest;
