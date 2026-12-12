// ============================================================
// CP242 - THE PRODUCTION ACTIVATION EXECUTION CONTRACT
// ============================================================
//
// The boundary that would SOMEDAY perform a production
// activation, built so that this repository stays permanently
// fail-closed.
//
// ---- PURE ----
//
// No database handle, no connection, no statement, no
// environment variable. This module says what an EXECUTION is;
// the service records an attempt; migration 029 refuses a bad
// one; and nothing anywhere turns a rail on.
//
// ---- WHAT PHASE 0 FOUND, BY RUNNING EVERY CANDIDATE ----
//
// Each candidate was CALLED and the world snapshotted before
// and after. Three functions in the whole platform can change
// production posture, all writing one private Map inside
// NetworkRegistry:
//
//   registerProductionValidator   NO-CHANGE (refused by CP230's
//                                 attestation gate)
//   __registerValidatorForTests   MUTATED
//   __clearValidatorsForTests     MUTATED
//
// The two that mutated are the TEST hooks, and they are in that
// list on purpose: they prove the detector is not blind. A
// classification run in which nothing ever changes proves
// nothing.
//
// Everything else is an immutable constant: ten write attempts,
// ten TypeErrors, state unchanged every time.
//
// And there is no provider registry and no credential registry
// at all. Asked for every exported function whose name matches
// register/set/add/enable/configure/activate,
// NetworkActivationContract returns [], ProviderCompatibility-
// Contract returns [], ComplianceModel returns []. The
// NetworkRegistry hits are the three validator functions plus
// `registeredValidatorCount`, `validateAddress` and
// `checkAddressShape` - read-only classifiers whose NAMES merely
// contain the substring, which is a trap the suite pins.

import crypto from "crypto";

import {
    APPROVAL_STATE,
    APPROVAL_DIRECTION,
    isCleanLabel
} from "./ProductionApprovalContract.js";

import {
    HANDOFF_STATE,
    ACTIVATION_CAPABILITY,
    ACTIVATION_IMPLEMENTATION,
    ACTIVATION_REFUSAL
} from "./ProductionActivationContract.js";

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
// PHASE 1 - THREE CONCEPTS, AND NONE OF THEM IS A BOOLEAN
// ============================================================

/**
 * The execution boundary has exactly three concepts.
 *
 * ---- WHY THEY ARE SEPARATE ----
 *
 * A REQUEST is somebody asking. An EXECUTION is the bounded act
 * of trying. A RESULT is what came of it. Collapsing any two
 * produces the thing this whole line of checkpoints refuses: a
 * value that is simultaneously a question and its answer.
 *
 * The most dangerous collapse is RESULT into a boolean.
 * `activated: true` is a question ("did it work?") and a state
 * ("this rail is live") wearing the same clothes, and one rename
 * turns the record of an attempt into the system's belief about
 * the world.
 */
export const EXECUTION_CONCEPT = Object.freeze({

    ACTIVATION_REQUEST:
        "somebody naming one exact ELIGIBLE handoff and asking " +
        "for it to be executed - it describes nothing and " +
        "asserts nothing",

    ACTIVATION_EXECUTION:
        "the bounded act of trying: load the handoff, re-verify " +
        "the world, record an immutable attempt - and stop",

    ACTIVATION_RESULT:
        "what came of the attempt, as a word from a closed list " +
        "that contains no success value"

});


export const ALL_EXECUTION_CONCEPTS =
    Object.freeze(Object.keys(EXECUTION_CONCEPT));


/**
 * Pairs that must never be treated as the same thing.
 *
 * `ACTIVATION_RESULT` against `ACTIVATION` is the one that
 * matters: a result describes an attempt, and an activation is a
 * change to the world. The platform can produce the first and
 * cannot produce the second.
 */
export const NON_EQUIVALENT_EXECUTION_CONCEPTS = Object.freeze([
    ["ACTIVATION_REQUEST", "ACTIVATION_EXECUTION"],
    ["ACTIVATION_EXECUTION", "ACTIVATION_RESULT"],
    ["ACTIVATION_REQUEST", "ACTIVATION_RESULT"]
]);


// ============================================================
// PHASE 1 - THE RESULT VOCABULARY
// ============================================================

/**
 * Two values. Neither is a success.
 *
 *   REFUSED          a precondition did not hold
 *   NOT_IMPLEMENTED  everything held, and there is still
 *                    nothing in this deployment to run
 *
 * ---- WHY THERE IS NO `PERFORMED` ----
 *
 * Because a value somebody can write is a value somebody will
 * write. The day an implementation exists it needs a new value
 * here AND a new value in migration 029's CHECK, added
 * deliberately, in a diff a reviewer reads.
 */
export const EXECUTION_RESULT = Object.freeze({
    REFUSED: "REFUSED",
    NOT_IMPLEMENTED: "NOT_IMPLEMENTED"
});


export const ALL_EXECUTION_RESULTS =
    Object.freeze(Object.values(EXECUTION_RESULT));


/**
 * Results this vocabulary must never carry. Asserted here and
 * refused by `pae_outcome_is_not_a_success` in the database, so
 * the rule survives a future edit to this file.
 */
export const NOT_EXECUTION_RESULTS = Object.freeze([
    "PERFORMED", "SUCCEEDED", "COMPLETED", "ACTIVATED",
    "ACTIVE", "ENABLED", "LIVE", "DONE", "OK", "TRUE"
]);


/** PHASE 7. What the audit chain may say, and what it may not. */
export const EXECUTION_EVENT = Object.freeze({
    EXECUTION_ATTEMPTED: "EXECUTION_ATTEMPTED",
    EXECUTION_REFUSED: "EXECUTION_REFUSED"
});


export const ALL_EXECUTION_EVENTS =
    Object.freeze(Object.values(EXECUTION_EVENT));


export const NOT_EXECUTION_EVENTS = Object.freeze([
    "ACTIVATED", "ACTIVATION", "ACTIVATION_PERFORMED",
    "EXECUTION_PERFORMED", "EXECUTION_SUCCEEDED",
    "ENABLED", "RAIL_ENABLED", "LIVE"
]);


// ============================================================
// PHASE 2 - THE FIFTH CAPABILITY
// ============================================================

/**
 * The capability that would permit an execution attempt.
 * Nobody holds it, and no script can issue one.
 *
 * ---- WHY A FIFTH ----
 *
 * CP241's operator examines a handoff and says "as of this
 * instant nothing has drifted". That is a judgement about
 * paperwork. EXECUTING is reaching out and changing the world.
 * The person who declared the paperwork clean should not also be
 * the person who acts on it.
 *
 * Each link in this chain was added because the previous
 * checkpoint's strongest argument was "whoever is trusted with X
 * is obviously trusted with X+1". Each is refused.
 */
export const EXECUTION_CAPABILITY =
    "PRODUCTION_ACTIVATION_EXECUTOR";


/**
 * Capabilities that are NOT this one, and may never satisfy it.
 *
 * The ACTIVATION capability heads the list deliberately. It is
 * the plausible mistake: the operator has already been trusted
 * with this exact rail, has already re-read the evidence, and is
 * already scoped to it. None of that makes them the fourth
 * person.
 */
export const NOT_EXECUTION_CAPABILITIES = Object.freeze([
    ACTIVATION_CAPABILITY,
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
export const PRODUCTION_EXECUTION_STATE = "NOT_PROVISIONED";


/** The four-person chain, in order. */
export const EXECUTION_AUTHORITY_CHAIN = Object.freeze([
    PROVISIONING_CAPABILITY,
    APPROVAL_CAPABILITY,
    ACTIVATION_CAPABILITY,
    EXECUTION_CAPABILITY
]);


/** The only lifecycle that authorizes anything. */
export const AUTHORIZING_EXECUTION_STATES =
    Object.freeze(["ACTIVE"]);


// ============================================================
// REFUSALS
// ============================================================

export const EXECUTION_REFUSAL = Object.freeze({

    MALFORMED_REQUEST: "MALFORMED_REQUEST",
    UNKNOWN_REQUEST_FIELD: "UNKNOWN_REQUEST_FIELD",

    // ---- PHASE 3: things a client may never assert ----
    CALLER_SUPPLIED_EXECUTION: "CALLER_SUPPLIED_EXECUTION",
    CALLER_SUPPLIED_RESULT: "CALLER_SUPPLIED_RESULT",
    CALLER_SUPPLIED_AUTHORITY: "CALLER_SUPPLIED_AUTHORITY",
    CALLER_SUPPLIED_ACTOR: "CALLER_SUPPLIED_ACTOR",
    CALLER_SUPPLIED_SCOPE: "CALLER_SUPPLIED_SCOPE",
    CALLER_SUPPLIED_ENVIRONMENT: "CALLER_SUPPLIED_ENVIRONMENT",
    CALLER_SUPPLIED_EVIDENCE: "CALLER_SUPPLIED_EVIDENCE",
    CALLER_SUPPLIED_ELIGIBILITY: "CALLER_SUPPLIED_ELIGIBILITY",
    CALLER_SUPPLIED_TIMESTAMP: "CALLER_SUPPLIED_TIMESTAMP",

    HANDOFF_ID_MISSING: "HANDOFF_ID_MISSING",
    HANDOFF_ID_MALFORMED: "HANDOFF_ID_MALFORMED",
    CORRELATION_ID_MISSING: "CORRELATION_ID_MISSING",
    CORRELATION_ID_MALFORMED: "CORRELATION_ID_MALFORMED",

    // ---- The handoff, from the database ----
    HANDOFF_NOT_FOUND: "HANDOFF_NOT_FOUND",
    HANDOFF_NOT_ELIGIBLE: "HANDOFF_NOT_ELIGIBLE",

    // ---- The authority, from the database ----
    //
    // ONE code for every authority-side failure. "You hold
    // nothing", "yours is suspended" and "that rail is not
    // yours" are three sentences an attacker would pay to tell
    // apart.
    EXECUTOR_AUTHORITY_NOT_PROVISIONED:
        "EXECUTOR_AUTHORITY_NOT_PROVISIONED",

    // ---- PHASE 2 ----
    SEPARATION_RULE_VIOLATED: "SEPARATION_RULE_VIOLATED",

    // ---- PHASE 8 ----
    EXECUTION_IS_IMMUTABLE: "EXECUTION_IS_IMMUTABLE",
    EXECUTION_ALREADY_RECORDED: "EXECUTION_ALREADY_RECORDED",

    // ---- PHASE 5: the terminal answer ----
    //
    // Deliberately the SAME string CP241 already uses, because
    // there must be exactly one name for "there is nothing here
    // to run".
    ACTIVATION_NOT_IMPLEMENTED:
        ACTIVATION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED

});


/**
 * PHASE 4. Why an attempt was refused, as a word rather than
 * prose. Mirrors migration 029's CHECK exactly.
 */
export const EXECUTION_REASON = Object.freeze({
    HANDOFF_NOT_ELIGIBLE: "HANDOFF_NOT_ELIGIBLE",
    HANDOFF_NOT_FOUND: "HANDOFF_NOT_FOUND",
    EVIDENCE_IDENTITY_CHANGED: "EVIDENCE_IDENTITY_CHANGED",
    EVIDENCE_STALE: "EVIDENCE_STALE",
    DECISION_IDENTITY_CHANGED: "DECISION_IDENTITY_CHANGED",
    DECISION_SUPERSEDED: "DECISION_SUPERSEDED",
    DECISION_NO_LONGER_VERIFIABLE: "DECISION_NO_LONGER_VERIFIABLE",
    NOT_ACTIVATION_ELIGIBLE: "NOT_ACTIVATION_ELIGIBLE",
    COMPLIANCE_NOT_SATISFIED: "COMPLIANCE_NOT_SATISFIED",
    MONEY_RAIL_NOT_READY: "MONEY_RAIL_NOT_READY",
    BACKUP_OPERATIONS_NOT_READY: "BACKUP_OPERATIONS_NOT_READY",
    VALIDATOR_NOT_READY: "VALIDATOR_NOT_READY",
    PROVIDER_NOT_COMPATIBLE: "PROVIDER_NOT_COMPATIBLE",
    CREDENTIALS_NOT_CONFIGURED: "CREDENTIALS_NOT_CONFIGURED",
    NETWORK_NOT_SUPPORTED: "NETWORK_NOT_SUPPORTED",
    DRIFT_DETECTED: "DRIFT_DETECTED"
});


export const ALL_EXECUTION_REASONS =
    Object.freeze(Object.values(EXECUTION_REASON));


/**
 * PHASE 4. CP235's drift semantics, reused rather than rebuilt.
 *
 * CP241 mapped CP234's drift codes onto handoff refusals; this
 * maps the same vocabulary onto execution refusals, so one drift
 * code means one thing at every layer of the boundary.
 */
export const DRIFT_TO_EXECUTION_REASON = Object.freeze(new Map([
    [DRIFT.EVIDENCE_IDENTITY_CHANGED,
        EXECUTION_REASON.EVIDENCE_IDENTITY_CHANGED],
    [DRIFT.EVIDENCE_DIGEST_CHANGED,
        EXECUTION_REASON.EVIDENCE_IDENTITY_CHANGED],
    [DRIFT.EVIDENCE_STALE, EXECUTION_REASON.EVIDENCE_STALE],
    [DRIFT.COMPLIANCE_NO_LONGER_PASS,
        EXECUTION_REASON.COMPLIANCE_NOT_SATISFIED],
    [DRIFT.NETWORK_NO_LONGER_SUPPORTED,
        EXECUTION_REASON.NETWORK_NOT_SUPPORTED],
    [DRIFT.VALIDATOR_MISSING,
        EXECUTION_REASON.VALIDATOR_NOT_READY],
    [DRIFT.VALIDATOR_NO_LONGER_VERIFIED,
        EXECUTION_REASON.VALIDATOR_NOT_READY],
    [DRIFT.PROVIDER_NO_LONGER_COMPATIBLE,
        EXECUTION_REASON.PROVIDER_NOT_COMPATIBLE],
    [DRIFT.CREDENTIALS_NO_LONGER_VERIFIED,
        EXECUTION_REASON.CREDENTIALS_NOT_CONFIGURED],
    [DRIFT.BACKUP_OPERATIONS_NOT_READY,
        EXECUTION_REASON.BACKUP_OPERATIONS_NOT_READY],
    [DRIFT.APPROVAL_SUPERSEDED,
        EXECUTION_REASON.DECISION_SUPERSEDED],
    [DRIFT.APPROVAL_REVOKED,
        EXECUTION_REASON.DECISION_SUPERSEDED],
    [DRIFT.APPROVAL_EXPIRED,
        EXECUTION_REASON.DECISION_SUPERSEDED]
]));


// ============================================================
// PHASE 3 - NEVER TRUST THE REQUEST
// ============================================================

export const CLIENT_EXECUTION_FIELDS = Object.freeze([

    // The act, and its result
    "execute", "execution", "executed", "perform",
    "performActivation", "activate", "activation", "activated",
    "outcome", "result", "success", "succeeded", "performed",
    "enable", "enabled", "enableDeposit", "enablePayout",
    "allowlist", "supported", "register", "registerValidator",
    "credentials", "override", "force", "waive", "bypass",

    // Eligibility, which is recomputed
    "state", "eligible", "eligibility", "ready", "verified",
    "verification", "verificationStatus", "drift", "blockers",

    // Identity
    "authority", "authorityId", "executorAuthorityId",
    "capability", "capabilities", "grantedAuthorities",
    "role", "roles", "permission", "permissions",
    "executor", "executorId", "operator", "operatorId",
    "approver", "approverId", "provisioner", "provisionerId",
    "userId", "user_id", "actorId", "actor_id", "executedBy",

    // Scope and deployment
    "environment", "env", "deployment", "nodeEnv",
    "direction", "network", "provider", "scope", "scopes",

    // Paperwork
    "decision", "decisionId", "decisionIdentity",
    "evidence", "evidenceIdentity", "evidenceDigest",
    "snapshot", "digest",

    // Time
    "attemptedAt", "attempted_at", "occurredAt", "now",
    "timestamp", "createdAt", "requestedAt"

]);


/**
 * The only two fields an execution request may carry.
 *
 * ---- IT IDENTIFIES A HANDOFF. IT DESCRIBES NOTHING ----
 *
 * PHASE 3. The request says WHICH handoff and WHETHER THIS IS A
 * RETRY. Everything else - the decision, the approver, the
 * operator, the scope, the evidence, the environment, whether
 * any of it still holds - is loaded from the handoff row and
 * re-derived from the world.
 *
 * Note what is NOT here: `decisionId`. CP241's request could not
 * carry scope; CP242's cannot carry the decision either, because
 * the handoff already names exactly one and a second opinion
 * about which decision is being executed is a second opinion too
 * many.
 */
export const EXECUTION_REQUEST_FIELDS = Object.freeze([
    "handoffId",
    "correlationId"
]);


/**
 * Screens an execution request before anything is done.
 *
 * Swept BY CATEGORY across every key, execution-shaped fields
 * first - CP237's fix, inherited through CP240 and CP241. A
 * screen that reported whichever hostile field sorted first
 * would describe how the attacker built their JSON rather than
 * what was wrong with it.
 *
 * @returns {object} frozen { ok, refusal, field }
 */
export function screenExecutionRequest(body) {

    const refuse = (refusal, field = null) =>
        Object.freeze({ ok: false, refusal, field });

    const request = (body === null || body === undefined) ? {} : body;

    if (typeof request !== "object" || Array.isArray(request)) {
        return refuse(EXECUTION_REFUSAL.MALFORMED_REQUEST);
    }

    const keys = Object.keys(request).map((key) => [key, lower(key)]);

    const categories = [

        [EXECUTION_REFUSAL.CALLER_SUPPLIED_EXECUTION,
            ["execute", "execution", "executed", "perform",
                "performactivation", "activate", "activation",
                "activated", "enable", "enabled",
                "enabledeposit", "enablepayout", "allowlist",
                "supported", "register", "registervalidator",
                "credentials", "override", "force", "waive",
                "bypass"]],

        [EXECUTION_REFUSAL.CALLER_SUPPLIED_RESULT,
            ["outcome", "result", "success", "succeeded",
                "performed"]],

        [EXECUTION_REFUSAL.CALLER_SUPPLIED_ELIGIBILITY,
            ["state", "eligible", "eligibility", "ready",
                "verified", "verification", "verificationstatus",
                "drift", "blockers"]],

        [EXECUTION_REFUSAL.CALLER_SUPPLIED_AUTHORITY,
            ["authority", "authorityid", "executorauthorityid",
                "capability", "capabilities",
                "grantedauthorities", "role", "roles",
                "permission", "permissions"]],

        [EXECUTION_REFUSAL.CALLER_SUPPLIED_ACTOR,
            ["executor", "executorid", "operator", "operatorid",
                "approver", "approverid", "provisioner",
                "provisionerid", "userid", "user_id", "actorid",
                "actor_id", "executedby"]],

        [EXECUTION_REFUSAL.CALLER_SUPPLIED_EVIDENCE,
            ["decision", "decisionid", "decisionidentity",
                "evidence", "evidenceidentity", "evidencedigest",
                "snapshot", "digest"]],

        [EXECUTION_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT,
            ["environment", "env", "deployment", "nodeenv"]],

        [EXECUTION_REFUSAL.CALLER_SUPPLIED_SCOPE,
            ["direction", "network", "provider", "scope",
                "scopes"]],

        [EXECUTION_REFUSAL.CALLER_SUPPLIED_TIMESTAMP,
            ["attemptedat", "attempted_at", "occurredat", "now",
                "timestamp", "createdat", "requestedat"]]

    ];

    for (const [refusal, names] of categories) {
        const hit = keys.find(([, name]) => names.includes(name));
        if (hit !== undefined) {
            return refuse(refusal, hit[0]);
        }
    }

    const unknown = keys.find(([, name]) =>
        !EXECUTION_REQUEST_FIELDS
            .some((allowed) => lower(allowed) === name));

    if (unknown !== undefined) {
        return refuse(
            EXECUTION_REFUSAL.UNKNOWN_REQUEST_FIELD, unknown[0]);
    }

    return Object.freeze({ ok: true, refusal: null, field: null });

}


const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


export function screenHandoffReference(value) {

    if (value === undefined || value === null || value === "") {
        return Object.freeze({
            ok: false,
            refusal: EXECUTION_REFUSAL.HANDOFF_ID_MISSING
        });
    }

    if (typeof value !== "string" || !UUID_SHAPE.test(value)) {
        return Object.freeze({
            ok: false,
            refusal: EXECUTION_REFUSAL.HANDOFF_ID_MALFORMED
        });
    }

    return Object.freeze({ ok: true, refusal: null });

}


export function screenCorrelationId(value) {

    if (value === undefined || value === null || value === "") {
        return Object.freeze({
            ok: false,
            refusal: EXECUTION_REFUSAL.CORRELATION_ID_MISSING
        });
    }

    if (!isCleanLabel(value, 80)) {
        return Object.freeze({
            ok: false,
            refusal: EXECUTION_REFUSAL.CORRELATION_ID_MALFORMED
        });
    }

    return Object.freeze({ ok: true, refusal: null });

}


// ============================================================
// PHASE 3 - THE HANDOFF IS THE SOURCE OF EVERY FACT
// ============================================================

/**
 * Is this handoff one an execution may rest on at all?
 *
 * ELIGIBLE and nothing else. A REFUSED handoff executes nothing,
 * and neither does the absence of one.
 */
export function handoffIsEligible(handoffRow) {
    return own(handoffRow, "state") === HANDOFF_STATE.ELIGIBLE;
}


/**
 * The scope to be STORED, taken from the handoff row.
 *
 * Not from the request, which carries no scope at all. If the
 * two could ever disagree, 029's trigger would refuse the
 * insert - so the disagreement cannot be settled in the
 * request's favour by accident.
 */
export function scopeFromHandoff(handoffRow) {

    if (handoffRow === null || typeof handoffRow !== "object" ||
        Array.isArray(handoffRow)) {
        return null;
    }

    const scope = {};

    for (const axis of SCOPE_AXES) {
        const value = own(handoffRow, axis);
        if (typeof value !== "string" || value.trim() === "") {
            return null;
        }
        scope[axis] = value;
    }

    return Object.freeze(scope);

}


/**
 * The paperwork to be STORED, taken from the handoff row.
 *
 * Three identities travel together because an execution that
 * could name one of them independently could name paperwork
 * nobody examined.
 */
export function paperworkFromHandoff(handoffRow) {

    const decisionId = own(handoffRow, "decision_id");
    const decisionIdentity = own(handoffRow, "decision_identity");
    const evidenceIdentity = own(handoffRow, "evidence_identity");

    if (typeof decisionId !== "string" ||
        !UUID_SHAPE.test(decisionId) ||
        typeof decisionIdentity !== "string" ||
        !SHA256_SHAPE.test(decisionIdentity) ||
        typeof evidenceIdentity !== "string" ||
        !SHA256_SHAPE.test(evidenceIdentity)) {
        return null;
    }

    return Object.freeze({
        decisionId, decisionIdentity, evidenceIdentity
    });

}


// ============================================================
// PHASE 2 - THE SEPARATIONS
// ============================================================

/**
 * The executor is neither the operator who cleared the handoff
 * nor the approver who made the decision.
 *
 * All three identities are server-side: the executor from a
 * verified token, the operator from the handoff row, the
 * approver from the decision row. A request naming any of them
 * is refused by the screen long before this.
 */
export function executorIsSeparate(executorId, {
    operatorId = null, approverId = null, provisionerId = null
} = {}) {

    if (typeof executorId !== "string" ||
        executorId.trim() === "") {
        return false;
    }

    const me = executorId.trim().toLowerCase();

    return [operatorId, approverId, provisionerId].every((other) =>
        other === null ||
        (typeof other === "string" &&
            other.trim().toLowerCase() !== me));

}


/** Does this row hold the EXECUTOR capability, specifically? */
export function isExecutorAuthorityRow(row) {
    return own(row, "capability") === EXECUTION_CAPABILITY;
}


/** Does the executor hold the authority they are exercising? */
export function executorHoldsAuthority(executorId, row) {

    const holder = own(row, "user_id");

    return typeof executorId === "string" &&
        typeof holder === "string" &&
        executorId.trim() !== "" &&
        executorId.trim().toLowerCase() ===
            holder.trim().toLowerCase();

}


// ============================================================
// PHASE 4 - THE RE-VERIFICATION
// ============================================================

/**
 * Has anything drifted since the handoff was cleared?
 *
 * ---- WHY A PREVIOUSLY ELIGIBLE HANDOFF CAN STILL FAIL ----
 *
 * CP241's operator said "as of this instant, nothing has
 * drifted". That instant has passed. Between the handoff and the
 * execution attempt the evidence may have changed, the decision
 * may have been superseded, a validator may have been
 * deregistered, compliance may have lapsed. An execution that
 * trusted the handoff's verdict would be acting on a photograph.
 *
 * ---- WHAT IS RE-RUN ----
 *
 * CP232's evaluator, CP234's status and CP235's drift semantics,
 * through the same readers CP241 uses. None of them is a flag
 * anybody sent: the screen refuses every field that could carry
 * one.
 *
 * ---- THE ORDER ----
 *
 * Paperwork identity first, then evidence, then readiness. A
 * handoff whose DECISION IDENTITY has changed is describing
 * something that no longer exists, and that has to be the first
 * thing a reader is told.
 *
 * @returns {object} frozen { result, reason }
 */
export function evaluateExecution({
    handoffRow = null,
    currentDecisionIdentity = null,
    currentEvidenceIdentity = null,
    eligibility = null,
    verificationStatus = null,
    driftCodes = null,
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
        result: EXECUTION_RESULT.REFUSED, reason
    });

    // ---- 0. THE HANDOFF ITSELF ----
    if (!handoffIsEligible(handoffRow)) {
        return refuse(EXECUTION_REASON.HANDOFF_NOT_ELIGIBLE);
    }

    const paperwork = paperworkFromHandoff(handoffRow);

    if (paperwork === null) {
        return refuse(EXECUTION_REASON.HANDOFF_NOT_FOUND);
    }

    // ---- 1. THE DECISION STILL SAYS WHAT IT SAID ----
    if (typeof currentDecisionIdentity !== "string" ||
        !SHA256_SHAPE.test(currentDecisionIdentity)) {
        return refuse(
            EXECUTION_REASON.DECISION_NO_LONGER_VERIFIABLE);
    }

    if (currentDecisionIdentity !== paperwork.decisionIdentity) {
        return refuse(EXECUTION_REASON.DECISION_IDENTITY_CHANGED);
    }

    // ---- 2. THE EVIDENCE IS THE SAME EVIDENCE ----
    if (typeof currentEvidenceIdentity !== "string" ||
        !SHA256_SHAPE.test(currentEvidenceIdentity)) {
        return refuse(
            EXECUTION_REASON.DECISION_NO_LONGER_VERIFIABLE);
    }

    if (currentEvidenceIdentity !== paperwork.evidenceIdentity) {
        return refuse(EXECUTION_REASON.EVIDENCE_IDENTITY_CHANGED);
    }

    if (stale === true) {
        return refuse(EXECUTION_REASON.EVIDENCE_STALE);
    }

    // ---- 3. CP235 DRIFT ----
    //
    // Any drift code at all refuses. The code is translated
    // where CP241's map knows it and reported as DRIFT_DETECTED
    // where it does not - an unmapped code must never be
    // silently ignored, which is why the fallback is a refusal
    // rather than a pass.
    if (Array.isArray(driftCodes) && driftCodes.length > 0) {
        const mapped = driftCodes
            .map((code) => DRIFT_TO_EXECUTION_REASON.get(code))
            .find((reason) => reason !== undefined);
        return refuse(mapped ?? EXECUTION_REASON.DRIFT_DETECTED);
    }

    // ---- 4. CP234'S JUDGEMENT ----
    if (verificationStatus === VERIFICATION_STATUS.SUPERSEDED ||
        verificationStatus === VERIFICATION_STATUS.REVOKED ||
        verificationStatus === VERIFICATION_STATUS.EXPIRED) {
        return refuse(EXECUTION_REASON.DECISION_SUPERSEDED);
    }

    if (verificationStatus !== VERIFICATION_STATUS.VALID) {
        return refuse(
            EXECUTION_REASON.DECISION_NO_LONGER_VERIFIABLE);
    }

    // ---- 5. CP232'S RUNG, RE-CLIMBED ----
    if (own(eligibility, "state") !==
        APPROVAL_STATE.ACTIVATION_ELIGIBLE) {
        return refuse(EXECUTION_REASON.NOT_ACTIVATION_ELIGIBLE);
    }

    // ---- 6. THE WORLD, RIGHT NOW ----
    if (complianceConfigured !== true) {
        return refuse(EXECUTION_REASON.COMPLIANCE_NOT_SATISFIED);
    }
    if (networkSupported !== true) {
        return refuse(EXECUTION_REASON.NETWORK_NOT_SUPPORTED);
    }
    if (validatorReady !== true) {
        return refuse(EXECUTION_REASON.VALIDATOR_NOT_READY);
    }
    if (providerCompatible !== true) {
        return refuse(EXECUTION_REASON.PROVIDER_NOT_COMPATIBLE);
    }
    if (credentialsConfigured !== true) {
        return refuse(EXECUTION_REASON.CREDENTIALS_NOT_CONFIGURED);
    }
    if (moneyRailReady !== true) {
        return refuse(EXECUTION_REASON.MONEY_RAIL_NOT_READY);
    }
    if (backupOperationsReady !== true) {
        return refuse(
            EXECUTION_REASON.BACKUP_OPERATIONS_NOT_READY);
    }

    // ---- 7. EVERYTHING HELD ----
    //
    // PHASE 5. And the answer is still not a success.
    //
    // This is the branch that would, in some future deployment,
    // reach an implementation. There is none, so it reports
    // that - with a reason of null, because nothing was refused.
    // Nothing was performed either.
    return Object.freeze({
        result: EXECUTION_RESULT.NOT_IMPLEMENTED, reason: null
    });

}


// ============================================================
// PHASE 5 - EXECUTION REMAINS IMPOSSIBLE
// ============================================================

/**
 * Everything in this platform that mutates production posture.
 *
 * ---- MEASURED, NOT LISTED ----
 *
 * Phase 0 called every candidate and snapshotted the world
 * around it. These three are the ones that wrote; the rest threw
 * TypeError. The other names below do not exist as functions
 * anywhere - they are here so that the day somebody adds one,
 * the scan that reads this list fails.
 */
export const PRODUCTION_MUTATORS = Object.freeze([
    "registerProductionValidator",
    "__registerValidatorForTests",
    "__clearValidatorsForTests"
]);


/**
 * Names that are NOT mutators, however they read.
 *
 * ---- THE SUBSTRING TRAP THIS CLOSES ----
 *
 * Asked for every export matching
 * register/set/add/enable/configure/activate, NetworkRegistry
 * returns the three real mutators PLUS these three, which only
 * COUNT, VALIDATE and CHECK. A scanner that trusted the name
 * would report three false positives, and a reviewer who trusted
 * the scanner would go looking for a bug that is not there.
 */
export const NOT_MUTATORS = Object.freeze([
    "registeredValidatorCount",
    "validateAddress",
    "checkAddressShape",
    "isSupportedAsset",
    "isIngestionConfigured",
    "evaluateNetworkActivation",
    "validateAllowlist",
    "classifyCredential",
    "classifyProviderForNetwork"
]);


/**
 * The activation surface an execution module must never call.
 *
 * Inherited from CP241 and extended with the test hooks, because
 * an execution service that called `__registerValidatorForTests`
 * would mutate production posture just as surely as one that
 * called the real thing.
 */
export const FORBIDDEN_IN_EXECUTION = Object.freeze([
    "registerProductionValidator",
    "__registerValidatorForTests",
    "__clearValidatorsForTests",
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
 * PHASE 5. There is no implementation, and no way to supply one.
 *
 * Re-exported from CP241 rather than redeclared, so there is
 * exactly ONE definition of "nothing to run" in the codebase. A
 * second `null` in a second file is a second thing somebody can
 * change without noticing the first.
 */
export { ACTIVATION_IMPLEMENTATION };


export const EXECUTION_UNAVAILABLE_REASON =
    EXECUTION_REFUSAL.ACTIVATION_NOT_IMPLEMENTED;


/**
 * PHASE 6. The frozen description a HUMAN reads.
 *
 * Carries no function, no handle and no token. `activated` and
 * `performed` are present and false rather than absent, because
 * a reader of this object should be told the answer rather than
 * left to infer it from a missing field - but there is no
 * `activationPermitted`, because a boolean named that way is one
 * edit from true.
 */
export function readOnlyExecution(executionRow) {

    if (executionRow === null ||
        typeof executionRow !== "object" ||
        Array.isArray(executionRow)) {
        return null;
    }

    return Object.freeze({
        executionId: own(executionRow, "id") ?? null,
        handoffId: own(executionRow, "handoff_id") ?? null,
        decisionId: own(executionRow, "decision_id") ?? null,
        outcome: own(executionRow, "outcome") ?? null,
        refusalReason:
            own(executionRow, "refusal_reason") ?? null,
        environment: own(executionRow, "environment") ?? null,
        direction: own(executionRow, "direction") ?? null,
        network: own(executionRow, "network") ?? null,
        provider: own(executionRow, "provider") ?? null,
        attemptedAt: own(executionRow, "attempted_at") ?? null,

        meaning:
            "a record that one authorized executor reached the " +
            "end of the activation boundary. It enabled " +
            "nothing, registered nothing and configured " +
            "nothing. This deployment has no activation " +
            "implementation; bringing a rail up is a separate " +
            "manual act performed outside this system.",

        activated: false,
        performed: false
    });

}


// ============================================================
// POSTURE
// ============================================================

export function describeExecutionPosture({
    executorAuthorities = null,
    productionExecutorAuthorities = null,
    productionExecutions = null,
    totalExecutions = null,
    successfulExecutions = null,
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
        capability: EXECUTION_CAPABILITY,
        capabilityState: PRODUCTION_EXECUTION_STATE,
        chain: EXECUTION_AUTHORITY_CHAIN,

        executorAuthorities,
        productionExecutorAuthorities,
        productionExecutions,
        totalExecutions,

        // Counted, and structurally zero: the outcome
        // vocabulary has no success value for this query to
        // find.
        successfulExecutions,

        depositSupportedNetworks,
        payoutSupportedNetworks,
        registeredValidators,
        depositRail,
        payoutRail,

        results: ALL_EXECUTION_RESULTS,
        canExecute: false,
        implementation: ACTIVATION_IMPLEMENTATION,

        meaning:
            "an execution record says an attempt reached the " +
            "end of the boundary. It is not an activation, and " +
            "the outcome vocabulary has no value that could " +
            "become one."
    });

}


export const EXECUTION_LIMITS = Object.freeze({
    MAX_CORRELATION_ID: 80
});


/** The environments an execution may name. CP233's three. */
export const EXECUTION_ENVIRONMENTS =
    Object.freeze(Object.values(AUDIT_ENVIRONMENT));


/** The directions an execution may name. CP232's two. */
export const EXECUTION_DIRECTIONS =
    Object.freeze(Object.values(APPROVAL_DIRECTION));
