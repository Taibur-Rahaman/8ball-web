// ============================================================
// CP241 - THE PRODUCTION ACTIVATION HANDOFF CONTRACT
// ============================================================
//
// An approval decision is EVIDENCE FOR activation. It is not
// activation.
//
// ---- PURE ----
//
// No database handle, no connection, no statement, no
// environment variable. This module says what a handoff IS; the
// service writes one; migration 028 refuses a bad one; and
// nothing anywhere turns a rail on.
//
// ---- WHAT PHASE 0 FOUND, BY RUNNING THE CODE ----
//
// The platform contains exactly ONE function that mutates
// production posture: `registerProductionValidator`. There is no
// activateNetwork, no activateProvider, no enableDeposit, no
// enablePayout, no allowlist writer, no credential configurator.
// Those names exist only inside the denylists that refuse them.
//
// Everything else is frozen, and was attacked rather than read:
// pushing to either allowlist, assigning an index, calling
// defineProperty, and assigning to each of the three rail and
// compliance flags all raised TypeError.
//
// And the one mutator that exists asks whether the validator is
// WELL-FORMED AND ATTESTED. It has never asked WHO IS CALLING,
// because before CP241 there was no activation authority to ask
// about: `PRODUCTION_ACTIVATION_OPERATOR` appeared in zero
// files.
//
// That gap is what this contract closes - by making the only
// sanctioned route to production activation require an authority
// nobody holds, and by making the handoff an artifact rather
// than an act.

import crypto from "crypto";

import {
    APPROVAL_STATE,
    APPROVAL_DIRECTION,
    isCleanLabel
} from "./ProductionApprovalContract.js";

import {
    DECISION
} from "./ProductionApprovalDecisionContract.js";

import {
    AUDIT_ENVIRONMENT
} from "../audit/ApprovalAuditContract.js";

import {
    VERIFICATION_STATUS,
    DRIFT
} from "../audit/ApprovalVerificationContract.js";

import {
    APPROVAL_CAPABILITY,
    SCOPE_AXES
} from "../auth/ProductionApprovalAuthorityContract.js";

import {
    PROVISIONING_CAPABILITY
} from "../auth/ProductionApprovalProvisioningContract.js";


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
// PHASE 1 - ACTIVATION IS ITS OWN CAPABILITY
// ============================================================

/**
 * The capability that would permit a production activation
 * handoff. Nobody holds it, and no script can issue one.
 *
 * ---- WHY A FOURTH CAPABILITY AND NOT A ROLE ----
 *
 * Four narrow capabilities are harder to reason about than one
 * "production admin", and that is the point. Every collapse into
 * a role is an argument that somebody trusted with one act is
 * obviously trusted with the next - and the specific collapse
 * this name refuses is approver into activator, which is the
 * single step between an opinion about evidence and real money
 * moving on a real chain.
 */
export const ACTIVATION_CAPABILITY = "PRODUCTION_ACTIVATION_OPERATOR";


/**
 * Capabilities that are NOT this one, and may never satisfy it.
 *
 * The approval capability heads the list deliberately. It is the
 * plausible mistake: an approver has already been trusted with
 * this exact rail, has already read the evidence, and is already
 * scoped to it. None of that makes them the second person.
 */
export const NOT_ACTIVATION_CAPABILITIES = Object.freeze([
    APPROVAL_CAPABILITY,
    PROVISIONING_CAPABILITY,
    "RECONCILIATION_OPERATOR",
    "WITHDRAWAL_REVIEW_OPERATOR",
    "ADMIN",
    "ADMINISTRATOR",
    "SUPER_ADMIN",
    "SUPERUSER",
    "ROOT",
    "OPERATOR",
    "PRODUCTION_OPERATOR",
    "DEPLOYER",
    "RELEASE_MANAGER",
    "*"
]);


/** The standing production answer, and the only one. */
export const PRODUCTION_ACTIVATION_STATE = "NOT_PROVISIONED";


/** Lifecycle states an activation authority can be in. */
export const ACTIVATION_LIFECYCLE = Object.freeze({
    NOT_PROVISIONED: "NOT_PROVISIONED",
    ACTIVE: "ACTIVE",
    SUSPENDED: "SUSPENDED",
    REVOKED: "REVOKED",
    EXPIRED: "EXPIRED"
});


/** The only lifecycle that authorizes anything. */
export const AUTHORIZING_ACTIVATION_STATES =
    Object.freeze(["ACTIVE"]);


// ============================================================
// PHASE 9 - THE HANDOFF STATE, AND WHAT IT CANNOT SAY
// ============================================================

/**
 * Two outcomes. Neither is an activation.
 *
 * ---- WHY `ACTIVATED` IS NOT HERE ----
 *
 * A status field that can say ACTIVATED *is* an activation
 * switch. One UPDATE and a row describing paperwork becomes the
 * system's record that a money rail is live, with nothing else
 * in the platform having changed. Activation is a separate act
 * in a separate process and has no row here.
 *
 * ---- AND WHY `REQUESTED` IS NOT HERE ----
 *
 * The record is immutable. A row that cannot be updated cannot
 * leave the state it was born in, so a state it could never
 * leave is a state it must never enter. The evaluation happens
 * inside the same transaction as the insert; the row records its
 * outcome.
 */
export const HANDOFF_STATE = Object.freeze({
    /** Everything checkable was re-checked and still holds. */
    ELIGIBLE: "ELIGIBLE",

    /** Something changed, or never held. With a reason. */
    REFUSED: "REFUSED"
});


export const ALL_HANDOFF_STATES =
    Object.freeze(Object.values(HANDOFF_STATE));


/**
 * States a handoff must never be in. Asserted here and refused
 * by `pah_state_is_not_an_activation` in the database, so the
 * rule survives a future edit to this file.
 */
export const NOT_HANDOFF_STATES = Object.freeze([
    "ACTIVATED", "ACTIVE", "ENABLED", "LIVE", "ON",
    "DONE", "COMPLETE", "TRUE", "REQUESTED", "PENDING"
]);


// ============================================================
// PHASE 13 - HANDOFF AND ACTIVATION ARE DIFFERENT EVENTS
// ============================================================

export const HANDOFF_EVENT = Object.freeze({
    HANDOFF_ELIGIBLE: "HANDOFF_ELIGIBLE",
    HANDOFF_REFUSED: "HANDOFF_REFUSED"
});


export const ALL_HANDOFF_EVENTS =
    Object.freeze(Object.values(HANDOFF_EVENT));


/**
 * Events this audit chain must never carry.
 *
 * An auditor reading the handoff table learns that a boundary
 * was examined and what the examination concluded. They must not
 * be able to conclude that a rail came up, because this platform
 * does not bring rails up - and the day something does, it gets
 * its own record rather than an extra word in this one.
 */
export const NOT_HANDOFF_EVENTS = Object.freeze([
    "ACTIVATED", "ACTIVATION", "ACTIVATION_PERFORMED",
    "ENABLED", "RAIL_ENABLED", "LIVE"
]);


// ============================================================
// PHASE 8 - WHY A HANDOFF IS REFUSED
// ============================================================

/**
 * A closed vocabulary, borrowed in spirit from CP234's drift
 * codes: each names a RULE that was not satisfied, never a
 * finding. None says what a regulator decided, which vendor
 * reported what, or anything about a person.
 */
export const HANDOFF_REASON = Object.freeze({
    EVIDENCE_IDENTITY_CHANGED: "EVIDENCE_IDENTITY_CHANGED",
    EVIDENCE_STALE: "EVIDENCE_STALE",
    DECISION_SUPERSEDED: "DECISION_SUPERSEDED",
    DECISION_NO_LONGER_VERIFIABLE: "DECISION_NO_LONGER_VERIFIABLE",
    NOT_ACTIVATION_ELIGIBLE: "NOT_ACTIVATION_ELIGIBLE",
    COMPLIANCE_NOT_SATISFIED: "COMPLIANCE_NOT_SATISFIED",
    MONEY_RAIL_NOT_READY: "MONEY_RAIL_NOT_READY",
    BACKUP_OPERATIONS_NOT_READY: "BACKUP_OPERATIONS_NOT_READY",
    VALIDATOR_NOT_READY: "VALIDATOR_NOT_READY",
    PROVIDER_NOT_COMPATIBLE: "PROVIDER_NOT_COMPATIBLE",
    CREDENTIALS_NOT_CONFIGURED: "CREDENTIALS_NOT_CONFIGURED",
    NETWORK_NOT_SUPPORTED: "NETWORK_NOT_SUPPORTED"
});


export const ALL_HANDOFF_REASONS =
    Object.freeze(Object.values(HANDOFF_REASON));


/**
 * CP234's drift codes that map onto a handoff refusal.
 *
 * CP241 reuses CP234's VOCABULARY rather than its verifier: that
 * verifier checks a CP233 audit record against a hash chain, and
 * a CP240 decision is a different object with its own binding.
 * Duplicating `verifyApproval` to reach it would be a second,
 * divergent implementation of the same idea - the thing PHASE 7
 * explicitly forbids.
 */
export const DRIFT_TO_REASON = Object.freeze(new Map([
    [DRIFT.EVIDENCE_IDENTITY_CHANGED,
        HANDOFF_REASON.EVIDENCE_IDENTITY_CHANGED],
    [DRIFT.EVIDENCE_DIGEST_CHANGED,
        HANDOFF_REASON.EVIDENCE_IDENTITY_CHANGED],
    [DRIFT.EVIDENCE_STALE, HANDOFF_REASON.EVIDENCE_STALE],
    [DRIFT.COMPLIANCE_NO_LONGER_PASS,
        HANDOFF_REASON.COMPLIANCE_NOT_SATISFIED],
    [DRIFT.NETWORK_NO_LONGER_SUPPORTED,
        HANDOFF_REASON.NETWORK_NOT_SUPPORTED],
    [DRIFT.VALIDATOR_MISSING,
        HANDOFF_REASON.VALIDATOR_NOT_READY],
    [DRIFT.VALIDATOR_NO_LONGER_VERIFIED,
        HANDOFF_REASON.VALIDATOR_NOT_READY],
    [DRIFT.PROVIDER_NO_LONGER_COMPATIBLE,
        HANDOFF_REASON.PROVIDER_NOT_COMPATIBLE],
    [DRIFT.CREDENTIALS_NO_LONGER_VERIFIED,
        HANDOFF_REASON.CREDENTIALS_NOT_CONFIGURED],
    [DRIFT.BACKUP_OPERATIONS_NOT_READY,
        HANDOFF_REASON.BACKUP_OPERATIONS_NOT_READY],
    [DRIFT.APPROVAL_SUPERSEDED,
        HANDOFF_REASON.DECISION_SUPERSEDED],
    [DRIFT.APPROVAL_REVOKED,
        HANDOFF_REASON.DECISION_SUPERSEDED],
    [DRIFT.APPROVAL_EXPIRED,
        HANDOFF_REASON.DECISION_SUPERSEDED]
]));


// ============================================================
// REFUSALS
// ============================================================

export const ACTIVATION_REFUSAL = Object.freeze({

    MALFORMED_REQUEST: "MALFORMED_REQUEST",
    UNKNOWN_REQUEST_FIELD: "UNKNOWN_REQUEST_FIELD",

    // ---- PHASE 4: things a client may never assert ----
    CALLER_SUPPLIED_ACTIVATION: "CALLER_SUPPLIED_ACTIVATION",
    CALLER_SUPPLIED_DECISION: "CALLER_SUPPLIED_DECISION",
    CALLER_SUPPLIED_AUTHORITY: "CALLER_SUPPLIED_AUTHORITY",
    CALLER_SUPPLIED_APPROVER: "CALLER_SUPPLIED_APPROVER",
    CALLER_SUPPLIED_SCOPE: "CALLER_SUPPLIED_SCOPE",
    CALLER_SUPPLIED_ENVIRONMENT: "CALLER_SUPPLIED_ENVIRONMENT",
    CALLER_SUPPLIED_EVIDENCE: "CALLER_SUPPLIED_EVIDENCE",
    CALLER_SUPPLIED_ELIGIBILITY: "CALLER_SUPPLIED_ELIGIBILITY",
    CALLER_SUPPLIED_TIMESTAMP: "CALLER_SUPPLIED_TIMESTAMP",

    DECISION_ID_MISSING: "DECISION_ID_MISSING",
    DECISION_ID_MALFORMED: "DECISION_ID_MALFORMED",
    CORRELATION_ID_MISSING: "CORRELATION_ID_MISSING",
    CORRELATION_ID_MALFORMED: "CORRELATION_ID_MALFORMED",

    // ---- The decision, from the database ----
    DECISION_NOT_FOUND: "DECISION_NOT_FOUND",
    DECISION_NOT_APPROVED: "DECISION_NOT_APPROVED",

    // ---- The authority, from the database ----
    //
    // ONE code for every authority-side failure. "You hold
    // nothing", "yours is suspended" and "that rail is not
    // yours" are three sentences an attacker would pay to be
    // able to tell apart.
    ACTIVATION_AUTHORITY_NOT_PROVISIONED:
        "ACTIVATION_AUTHORITY_NOT_PROVISIONED",

    // ---- PHASE 6 ----
    TWO_PERSON_RULE_VIOLATED: "TWO_PERSON_RULE_VIOLATED",

    // ---- PHASE 14 / 17 ----
    HANDOFF_IS_IMMUTABLE: "HANDOFF_IS_IMMUTABLE",
    HANDOFF_ALREADY_RECORDED: "HANDOFF_ALREADY_RECORDED",

    // ---- PHASE 11 ----
    //
    // The terminal answer. There is no activation implementation
    // in this deployment and there is no activation authority to
    // reach one with.
    ACTIVATION_NOT_IMPLEMENTED: "ACTIVATION_NOT_IMPLEMENTED"

});


// ============================================================
// PHASE 2 - THE CONCEPTS, NAMED SO THEY CANNOT MERGE
// ============================================================

export const ACTIVATION_CONCEPT = Object.freeze({

    APPROVAL_REQUEST:
        "somebody asking for a rail to be considered",

    APPROVAL_AUTHORITY:
        "a scoped, expiring grant permitting one person to " +
        "decide about one exact rail",

    APPROVAL_DECISION:
        "what an authorized person decided, on a date, on " +
        "named evidence - immutable",

    ACTIVATION_AUTHORITY:
        "a scoped, expiring grant permitting one DIFFERENT " +
        "person to hand one exact rail off for activation",

    ACTIVATION_REQUEST:
        "somebody naming one exact approved decision and " +
        "asking whether it still holds",

    ACTIVATION_HANDOFF:
        "the immutable answer: still eligible, or refused with " +
        "a reason - an artifact a human reads",

    ACTIVATION:
        "a rail actually coming up - a separate act, in a " +
        "separate process, that this platform cannot perform"

});


export const NON_EQUIVALENT_ACTIVATION_CONCEPTS = Object.freeze([
    ["APPROVAL_DECISION", "ACTIVATION_HANDOFF"],
    ["ACTIVATION_HANDOFF", "ACTIVATION"],
    ["APPROVAL_DECISION", "ACTIVATION"],
    ["APPROVAL_AUTHORITY", "ACTIVATION_AUTHORITY"],
    ["ACTIVATION_REQUEST", "ACTIVATION_HANDOFF"],
    ["ACTIVATION_REQUEST", "ACTIVATION"],
    ["APPROVAL_REQUEST", "ACTIVATION_REQUEST"],
    ["ACTIVATION_AUTHORITY", "ACTIVATION"]
]);


// ============================================================
// PHASE 4 - NEVER TRUST THE ACTIVATION REQUEST
// ============================================================

export const CLIENT_HANDOFF_FIELDS = Object.freeze([

    // The verdict, in every spelling
    "approved", "approve", "decision", "verdict", "state",
    "eligible", "eligibility", "ready", "verified",
    "verification", "verificationStatus", "drift", "blockers",

    // Activation itself
    "activate", "activation", "activated", "perform",
    "performActivation", "enable", "enabled", "enableDeposit",
    "enablePayout", "allowlist", "supported", "register",
    "registerValidator", "credentials", "override", "force",
    "waive", "bypass", "signOff",

    // Identity
    "authority", "authorityId", "activationAuthorityId",
    "capability", "capabilities", "grantedAuthorities",
    "role", "roles", "permission", "permissions",
    "approver", "approverId", "approver_id",
    "operator", "operatorId", "activationOperatorId",
    "provisioner", "provisionerId",
    "userId", "user_id", "actorId", "actor_id", "requestedBy",

    // Scope and deployment
    "environment", "env", "deployment", "nodeEnv",
    "direction", "network", "provider", "scope", "scopes",

    // Evidence
    "evidence", "evidenceIdentity", "evidenceDigest",
    "decisionIdentity", "snapshot", "digest",

    // Time
    "requestedAt", "requested_at", "occurredAt", "now",
    "timestamp", "createdAt", "decidedAt"

]);


/**
 * The only two fields an activation request may carry.
 *
 * ---- IT IDENTIFIES A DECISION. IT DESCRIBES NOTHING ----
 *
 * PHASE 4. The request says WHICH decision and WHETHER THIS IS A
 * RETRY. Everything else - the approver, the scope, the
 * evidence, the environment, whether any of it still holds - is
 * loaded from the decision row and re-derived from the world.
 *
 * CP240's decision request could carry three scope axes because
 * they were a SELECTOR among the caller's own authorities. Here
 * there is nothing to select: the decision id names one row, and
 * that row already knows its rail. A `network` field would be
 * either redundant or a lie, and there is no version of this
 * system where it should be believed over the decision.
 */
export const HANDOFF_REQUEST_FIELDS = Object.freeze([
    "decisionId",
    "correlationId"
]);


/**
 * Screens an activation request before anything is done.
 *
 * Swept BY CATEGORY across every key, activation-shaped fields
 * first - CP237's fix, inherited through CP240. A screen that
 * reported whichever hostile field sorted first would be
 * describing how the attacker built their JSON rather than what
 * was wrong with it.
 *
 * @returns {object} frozen { ok, refusal, field }
 */
export function screenHandoffRequest(body) {

    const refuse = (refusal, field = null) =>
        Object.freeze({ ok: false, refusal, field });

    const request = (body === null || body === undefined) ? {} : body;

    if (typeof request !== "object" || Array.isArray(request)) {
        return refuse(ACTIVATION_REFUSAL.MALFORMED_REQUEST);
    }

    const keys = Object.keys(request).map((key) => [key, lower(key)]);

    const categories = [

        [ACTIVATION_REFUSAL.CALLER_SUPPLIED_ACTIVATION,
            ["activate", "activation", "activated", "perform",
                "performactivation", "enable", "enabled",
                "enabledeposit", "enablepayout", "allowlist",
                "supported", "register", "registervalidator",
                "credentials", "override", "force", "waive",
                "bypass", "signoff"]],

        [ACTIVATION_REFUSAL.CALLER_SUPPLIED_DECISION,
            ["approved", "approve", "decision", "verdict"]],

        [ACTIVATION_REFUSAL.CALLER_SUPPLIED_ELIGIBILITY,
            ["state", "eligible", "eligibility", "ready",
                "verified", "verification", "verificationstatus",
                "drift", "blockers"]],

        [ACTIVATION_REFUSAL.CALLER_SUPPLIED_AUTHORITY,
            ["authority", "authorityid",
                "activationauthorityid", "capability",
                "capabilities", "grantedauthorities", "role",
                "roles", "permission", "permissions"]],

        [ACTIVATION_REFUSAL.CALLER_SUPPLIED_APPROVER,
            ["approver", "approverid", "approver_id",
                "operator", "operatorid",
                "activationoperatorid", "provisioner",
                "provisionerid", "userid", "user_id", "actorid",
                "actor_id", "requestedby"]],

        [ACTIVATION_REFUSAL.CALLER_SUPPLIED_EVIDENCE,
            ["evidence", "evidenceidentity", "evidencedigest",
                "decisionidentity", "snapshot", "digest"]],

        [ACTIVATION_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT,
            ["environment", "env", "deployment", "nodeenv"]],

        [ACTIVATION_REFUSAL.CALLER_SUPPLIED_SCOPE,
            ["direction", "network", "provider", "scope",
                "scopes"]],

        [ACTIVATION_REFUSAL.CALLER_SUPPLIED_TIMESTAMP,
            ["requestedat", "requested_at", "occurredat", "now",
                "timestamp", "createdat", "decidedat"]]

    ];

    for (const [refusal, names] of categories) {
        const hit = keys.find(([, name]) => names.includes(name));
        if (hit !== undefined) {
            return refuse(refusal, hit[0]);
        }
    }

    const unknown = keys.find(([, name]) =>
        !HANDOFF_REQUEST_FIELDS
            .some((allowed) => lower(allowed) === name));

    if (unknown !== undefined) {
        return refuse(
            ACTIVATION_REFUSAL.UNKNOWN_REQUEST_FIELD, unknown[0]);
    }

    return Object.freeze({ ok: true, refusal: null, field: null });

}


const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


export function screenDecisionReference(value) {

    if (value === undefined || value === null || value === "") {
        return Object.freeze({
            ok: false,
            refusal: ACTIVATION_REFUSAL.DECISION_ID_MISSING
        });
    }

    if (typeof value !== "string" || !UUID_SHAPE.test(value)) {
        return Object.freeze({
            ok: false,
            refusal: ACTIVATION_REFUSAL.DECISION_ID_MALFORMED
        });
    }

    return Object.freeze({ ok: true, refusal: null });

}


export function screenCorrelationId(value) {

    if (value === undefined || value === null || value === "") {
        return Object.freeze({
            ok: false,
            refusal: ACTIVATION_REFUSAL.CORRELATION_ID_MISSING
        });
    }

    if (!isCleanLabel(value, 80)) {
        return Object.freeze({
            ok: false,
            refusal: ACTIVATION_REFUSAL.CORRELATION_ID_MALFORMED
        });
    }

    return Object.freeze({ ok: true, refusal: null });

}


// ============================================================
// PHASE 3 - THE DECISION IS THE SOURCE OF EVERY FACT
// ============================================================

/**
 * The scope to be STORED, taken from the decision row.
 *
 * Not from the request, which carries no scope at all. If the
 * two could ever disagree, 028's trigger would refuse the
 * insert - so the disagreement cannot be settled in the
 * request's favour by accident.
 */
export function scopeFromDecision(decisionRow) {

    if (decisionRow === null || typeof decisionRow !== "object" ||
        Array.isArray(decisionRow)) {
        return null;
    }

    const scope = {};

    for (const axis of SCOPE_AXES) {
        const value = own(decisionRow, axis);
        if (typeof value !== "string" || value.trim() === "") {
            return null;
        }
        scope[axis] = value;
    }

    return Object.freeze(scope);

}


/**
 * Is this decision one a handoff may rest on at all?
 *
 * PHASE 3. APPROVED and nothing else. A rejection activates
 * nothing, and neither does the absence of a decision.
 */
export function decisionIsApproved(decisionRow) {
    return own(decisionRow, "decision") === DECISION.APPROVED;
}


/**
 * The identity of the decision as it stood.
 *
 * ---- WHY NOT JUST THE ROW ID ----
 *
 * The id says WHICH row. This says WHAT THAT ROW SAID. A handoff
 * carrying both can be checked, years later, against a decision
 * table nobody has to trust: recompute the identity from the
 * stored decision and compare. If somebody found a way to edit
 * an immutable row, the identities diverge and the handoff says
 * so.
 *
 * JSON-quoted per field, so no value can impersonate a field
 * boundary by containing a separator.
 */
export function decisionIdentityOf(decisionRow) {

    const FIELDS = [
        "id", "authority_id", "approver_id", "decision",
        "environment", "direction", "network", "provider",
        "evidence_identity", "evidence_digest",
        "eligibility_state", "verification_status",
        "correlation_id"
    ];

    if (decisionRow === null || typeof decisionRow !== "object" ||
        Array.isArray(decisionRow)) {
        return null;
    }

    const parts = [];

    for (const field of FIELDS) {
        const value = own(decisionRow, field);
        if (value === undefined || value === null) {
            return null;
        }
        parts.push(`${field}=${JSON.stringify(String(value))}`);
    }

    return sha256Hex(parts.join(""));

}


// ============================================================
// PHASE 6 - THE SECOND TWO-PERSON RULE
// ============================================================

/**
 * The activation operator is not the approver.
 *
 * CP239 made the provisioner distinct from the approver. This
 * makes the operator distinct from the approver, so the full
 * production chain is three people:
 *
 *     provisioner != approver != activation operator
 *
 * This is the one that matters most. A person who could both
 * approve a rail and hand it off is a single point of failure
 * between an opinion and real money moving.
 *
 * Both identities are server-side: the operator comes from a
 * verified token, the approver from the decision row. A request
 * naming either is refused by the screen long before this.
 */
export function operatorIsNotApprover(operatorId, decisionRow) {

    const approver = own(decisionRow, "approver_id");

    return typeof operatorId === "string" &&
        typeof approver === "string" &&
        operatorId.trim() !== "" &&
        operatorId.trim().toLowerCase() !==
            approver.trim().toLowerCase();

}


/** Does this row hold the ACTIVATION capability, specifically? */
export function isActivationAuthorityRow(row) {
    return own(row, "capability") === ACTIVATION_CAPABILITY;
}


/** Does the operator hold the authority they are exercising? */
export function operatorHoldsAuthority(operatorId, row) {

    const holder = own(row, "user_id");

    return typeof operatorId === "string" &&
        typeof holder === "string" &&
        operatorId.trim() !== "" &&
        operatorId.trim().toLowerCase() ===
            holder.trim().toLowerCase();

}


// ============================================================
// PHASE 7 AND 8 - THE RE-EXAMINATION
// ============================================================

/**
 * Is the decision still good enough to hand off?
 *
 * ---- WHAT IS RE-RUN, AND WHAT IS NOT ----
 *
 * PHASE 7 says reuse CP232/CP234 rather than duplicating them,
 * and PHASE 8 says an old approval must not activate a changed
 * system. So:
 *
 *   * `eligibility` is what CP232's `evaluateApproval` returned
 *     when the SERVICE ran it against the world a moment ago.
 *   * `currentEvidenceIdentity` is the identity of the evidence
 *     that evaluation actually walked.
 *   * `verificationStatus` is CP234's judgement of the record.
 *
 * None of them is a flag anybody sent: the screen refuses every
 * field that could carry one.
 *
 * ---- THE ORDER MATTERS ----
 *
 * Evidence drift is reported BEFORE readiness. An integration
 * whose evidence changed and which is also not ready should be
 * told the first thing, because that is the thing that makes the
 * approval itself stale - and a reader told only "not ready"
 * might re-approve on evidence nobody re-checked.
 *
 * @returns {object} frozen { state, reason }
 */
export function evaluateHandoff({
    decisionRow = null,
    eligibility = null,
    verificationStatus = null,
    currentEvidenceIdentity = null,
    stale = false,
    complianceConfigured = false,
    moneyRailReady = false,
    backupOperationsReady = false,
    validatorReady = false,
    providerCompatible = false,
    credentialsConfigured = false,
    networkSupported = false
} = {}) {

    const refuse = (reason) => Object.freeze({
        state: HANDOFF_STATE.REFUSED, reason
    });

    // ---- 1. THE EVIDENCE THE APPROVAL RESTED ON ----
    const recorded = own(decisionRow, "evidence_identity");

    if (typeof recorded !== "string" ||
        !SHA256_SHAPE.test(recorded) ||
        typeof currentEvidenceIdentity !== "string" ||
        !SHA256_SHAPE.test(currentEvidenceIdentity)) {
        return refuse(
            HANDOFF_REASON.DECISION_NO_LONGER_VERIFIABLE);
    }

    if (recorded !== currentEvidenceIdentity) {
        return refuse(HANDOFF_REASON.EVIDENCE_IDENTITY_CHANGED);
    }

    if (stale === true) {
        return refuse(HANDOFF_REASON.EVIDENCE_STALE);
    }

    // ---- 2. CP234'S JUDGEMENT OF THE RECORD ----
    if (verificationStatus === VERIFICATION_STATUS.SUPERSEDED ||
        verificationStatus === VERIFICATION_STATUS.REVOKED ||
        verificationStatus === VERIFICATION_STATUS.EXPIRED) {
        return refuse(HANDOFF_REASON.DECISION_SUPERSEDED);
    }

    if (verificationStatus !== VERIFICATION_STATUS.VALID) {
        return refuse(
            HANDOFF_REASON.DECISION_NO_LONGER_VERIFIABLE);
    }

    // ---- 3. CP232'S RUNG, RE-CLIMBED ----
    //
    // The RUNG, not the `eligible` convenience boolean beside
    // it, so a future sixth rung above ACTIVATION_ELIGIBLE
    // cannot silently promote everything below it.
    if (own(eligibility, "state") !==
        APPROVAL_STATE.ACTIVATION_ELIGIBLE) {
        return refuse(HANDOFF_REASON.NOT_ACTIVATION_ELIGIBLE);
    }

    // ---- 4. THE WORLD, RIGHT NOW ----
    //
    // Each of these is a separate refusal because each is a
    // different thing for somebody to go and fix. Collapsing
    // them into NOT_READY would be shorter and would tell the
    // reader nothing.
    if (complianceConfigured !== true) {
        return refuse(HANDOFF_REASON.COMPLIANCE_NOT_SATISFIED);
    }

    if (networkSupported !== true) {
        return refuse(HANDOFF_REASON.NETWORK_NOT_SUPPORTED);
    }

    if (validatorReady !== true) {
        return refuse(HANDOFF_REASON.VALIDATOR_NOT_READY);
    }

    if (providerCompatible !== true) {
        return refuse(HANDOFF_REASON.PROVIDER_NOT_COMPATIBLE);
    }

    if (credentialsConfigured !== true) {
        return refuse(HANDOFF_REASON.CREDENTIALS_NOT_CONFIGURED);
    }

    if (moneyRailReady !== true) {
        return refuse(HANDOFF_REASON.MONEY_RAIL_NOT_READY);
    }

    if (backupOperationsReady !== true) {
        return refuse(
            HANDOFF_REASON.BACKUP_OPERATIONS_NOT_READY);
    }

    return Object.freeze({
        state: HANDOFF_STATE.ELIGIBLE, reason: null
    });

}


// ============================================================
// PHASE 10, 11 AND 12 - THE HANDOFF IS NOT THE MUTATION
// ============================================================

/**
 * Everything in this platform that mutates production posture.
 *
 * ---- IT IS A LIST OF ONE, AND THAT IS A FINDING ----
 *
 * Phase 0 exercised every candidate. `registerProductionValidator`
 * is the only function that can change what production does;
 * every other lever is a frozen constant that throws when
 * written. The other names below do not exist as functions
 * anywhere in the codebase - they are here so that the day
 * somebody adds one, the scan that reads this list fails.
 *
 * ---- THE SCANNER TRAP THIS LIST CREATES ----
 *
 * These words also appear in prose all over this file, and
 * `registerProductionValidator` legitimately appears in
 * NetworkRegistry. The scan therefore runs over EXECUTABLE code
 * with comments and strings stripped, scoped to the CP241
 * modules, and its twin plants a real call to prove it bites.
 */
export const ACTIVATION_SURFACE = Object.freeze([
    "registerProductionValidator",
    "activateNetwork",
    "activateProvider",
    "enableDepositRail",
    "enableWithdrawalSend",
    "addToAllowlist",
    "setSupportedNetworks",
    "configureCredentials",
    "configureCompliance"
]);


/**
 * PHASE 11. Why `performActivation` cannot succeed here.
 *
 * Two independent reasons, and the suite asserts both:
 *
 *   1. no activation authority exists, so nobody may ask;
 *   2. no activation implementation is configured, so there is
 *      nothing to ask.
 *
 * Fail-closed means the ABSENCE of an implementation is a
 * refusal, never a no-op that returns success. A null
 * implementation that reported `{ activated: true }` would be
 * the worst possible outcome: a system that believes a rail is
 * live when nothing happened.
 */
export const ACTIVATION_IMPLEMENTATION = null;


export const ACTIVATION_UNAVAILABLE_REASON =
    ACTIVATION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED;


/**
 * PHASE 10. The frozen description a HUMAN reads before doing
 * an activation by hand.
 *
 * Carries no function, no handle and no token, and names no
 * operation. `activationPermitted` is deliberately absent rather
 * than `false`: a boolean named that way is one edit from true,
 * and a handoff that carries no such field cannot be flipped.
 */
export function readOnlyHandoff(handoffRow) {

    if (handoffRow === null || typeof handoffRow !== "object" ||
        Array.isArray(handoffRow)) {
        return null;
    }

    return Object.freeze({
        handoffId: own(handoffRow, "id") ?? null,
        decisionId: own(handoffRow, "decision_id") ?? null,
        state: own(handoffRow, "state") ?? null,
        refusalReason: own(handoffRow, "refusal_reason") ?? null,
        environment: own(handoffRow, "environment") ?? null,
        direction: own(handoffRow, "direction") ?? null,
        network: own(handoffRow, "network") ?? null,
        provider: own(handoffRow, "provider") ?? null,
        requestedAt: own(handoffRow, "requested_at") ?? null,

        meaning:
            "a record that one authorized operator re-examined " +
            "one approved decision at one instant. It enables " +
            "nothing, permits nothing and activates nothing. " +
            "Bringing a rail up is a separate act, performed by " +
            "a human being, after reading this.",

        activated: false,
        activationPerformed: false
    });

}


// ============================================================
// POSTURE
// ============================================================

export function describeActivationPosture({
    activationAuthorities = null,
    productionActivationAuthorities = null,
    productionHandoffs = null,
    totalHandoffs = null,
    // ---- CP397: SPLIT BY DIRECTION ----
    //
    // This was one direction-less `supportedNetworks`. It had no
    // correct value once there were two allowlists, which is what
    // blocked CP396: the object already reported depositRail and
    // payoutRail SEPARATELY one line below, so a single network
    // count was the odd one out. No alias is kept - a field that
    // means either rail is the ambiguity this checkpoint removed.
    depositSupportedNetworks = null,
    payoutSupportedNetworks = null,
    registeredValidators = null,
    depositRail = null,
    payoutRail = null
} = {}) {

    return Object.freeze({
        capability: ACTIVATION_CAPABILITY,
        capabilityState: PRODUCTION_ACTIVATION_STATE,

        activationAuthorities,
        productionActivationAuthorities,
        productionHandoffs,
        totalHandoffs,

        depositSupportedNetworks,
        payoutSupportedNetworks,
        registeredValidators,
        depositRail,
        payoutRail,

        handoffStates: ALL_HANDOFF_STATES,
        canActivate: false,
        activationImplementation: ACTIVATION_IMPLEMENTATION,

        meaning:
            "a handoff records that a boundary was examined. It " +
            "is not an activation, and there is no activation " +
            "implementation in this deployment to become one."
    });

}


export const ACTIVATION_LIMITS = Object.freeze({
    MAX_CORRELATION_ID: 80
});


/** Re-exported so the suite can assert the chain in one place. */
export const AUTHORITY_CHAIN = Object.freeze([
    PROVISIONING_CAPABILITY,
    APPROVAL_CAPABILITY,
    ACTIVATION_CAPABILITY
]);


/** The environments a handoff may name. CP233's three. */
export const HANDOFF_ENVIRONMENTS =
    Object.freeze(Object.values(AUDIT_ENVIRONMENT));


/** The directions a handoff may name. CP232's two. */
export const HANDOFF_DIRECTIONS =
    Object.freeze(Object.values(APPROVAL_DIRECTION));
