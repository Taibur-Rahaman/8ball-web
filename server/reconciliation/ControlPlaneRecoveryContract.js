// ============================================================
// CONTROL-PLANE RECOVERY - THE FINDING MODEL - CP245
// ============================================================
//
// CP243 proved the CP239-CP242 chain is connected. CP244 proved
// it is failure-safe: no interrupted operation leaves a partial
// artifact. This is the layer that answers the question neither
// of those could:
//
//   if an artifact became inconsistent LATER - long after the
//   transaction that wrote it committed cleanly - would anyone
//   ever find out?
//
// ---- WHY THAT IS A REAL QUESTION AND NOT A HYPOTHETICAL ----
//
// Measured, not assumed. Every `needs_*` trigger in migrations
// 025-031 is BEFORE INSERT. Not one of them fires on UPDATE, and
// nothing re-validates an artifact once it is written. So:
//
//   revoke an activation authority today, and yesterday's
//   ELIGIBLE handoff stays ELIGIBLE
//
// That is not corruption and nobody did anything wrong. It is
// an ordinary operational act whose consequence nothing in the
// chain is watching for. CP242 still refuses to execute such a
// handoff - CP244 proved that - so it cannot cause an
// activation. What it can do is sit there looking valid.
//
// ---- SIX FINDINGS, AND THREE THAT WERE REFUSED ----
//
// Nine candidates were provoked against a migrated scratch
// database before any of them was given a code. Six could be
// made to happen. Three could not, and are deliberately absent:
//
//   ORPHAN_*                  every parent edge is a NOT NULL
//                             foreign key
//   INVALID_TERMINAL_STATE    a CHECK, which holds on UPDATE
//                             too, on an append-only table
//   DUPLICATE_LIVE_AUTHORITY  a partial unique index
//
// A vocabulary with three codes no query can populate would
// look more thorough and be less honest.
//
// ---- THIS MODULE READS AND CLASSIFIES. IT DOES NOTHING. ----
//
// No database handle, no I/O, no clock beyond what is passed
// in. It cannot activate, approve, provision, resolve or
// delete, and `FORBIDDEN_IN_RECOVERY` names the things it must
// never learn how to do.
//
// Detection does not authorize activation. CP243 wrote that
// sentence and it is repeated here rather than paraphrased,
// because the temptation this module creates is precisely the
// one it forbids: a process that can SEE a broken chain is a
// process someone will eventually ask to FIX one, and the fix
// for a broken activation chain is an activation. Finding a
// discrepancy grants nothing - not an approval, not a
// provisioning right, not an execution. It writes a row an
// operator reads.

const has = (object, key) =>
    object !== null &&
    typeof object === "object" &&
    Object.prototype.hasOwnProperty.call(object, key);

const own = (object, key) => (has(object, key)
    ? object[key] : undefined);

const isPlainObject = (value) =>
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value);


// ============================================================
// 1. THE CLOSED VOCABULARY
// ============================================================

/**
 * Six codes. Each was provoked before it was named.
 *
 * The prefix matters: migration 032's shape CHECK keys off
 * `CONTROL_PLANE\_%`, so a code outside this family cannot
 * carry a control-plane subject and a code inside it cannot
 * carry any other.
 */
export const RECOVERY_FINDING = Object.freeze({

    // ---- OPERATIONAL. No bypass. Nobody did anything wrong. ----

    /** The artifact's authority has since been revoked. */
    REVOKED_UPSTREAM: "CONTROL_PLANE_REVOKED_UPSTREAM",

    /** The artifact's authority has since expired. */
    EXPIRED_UPSTREAM: "CONTROL_PLANE_EXPIRED_UPSTREAM",

    // ---- BYPASS. A guard was absent when this was written. ----

    /** An artifact with no audit row describing it. */
    MISSING_AUDIT: "CONTROL_PLANE_MISSING_AUDIT",

    /** A child on a different rail from its parent. */
    SCOPE_DRIFT: "CONTROL_PLANE_SCOPE_DRIFT",

    /** A separation-of-duties violation, written down. */
    ACTOR_DRIFT: "CONTROL_PLANE_ACTOR_DRIFT",

    /** An execution naming a decision its handoff does not. */
    BROKEN_CHAIN: "CONTROL_PLANE_BROKEN_CHAIN"

});

export const ALL_RECOVERY_FINDINGS =
    Object.freeze(Object.values(RECOVERY_FINDING));

/**
 * The three that were considered and refused, kept by name.
 *
 * Not decoration: `RECOVERY_REFUSAL.UNKNOWN_FINDING` is what a
 * caller gets for any of them, and the test that asserts these
 * are absent from the vocabulary is what stops a later
 * checkpoint adding a detector that cannot fire.
 */
export const UNREACHABLE_FINDINGS = Object.freeze([
    "CONTROL_PLANE_ORPHAN_AUTHORITY",
    "CONTROL_PLANE_ORPHAN_DECISION",
    "CONTROL_PLANE_ORPHAN_HANDOFF",
    "CONTROL_PLANE_ORPHAN_EXECUTION",
    "CONTROL_PLANE_ORPHAN_AUDIT",
    "CONTROL_PLANE_INVALID_TERMINAL_STATE",
    "CONTROL_PLANE_DUPLICATE_LIVE_AUTHORITY"
]);

/** Why each one is absent, so the reason survives the decision. */
export const UNREACHABLE_BECAUSE = Object.freeze(new Map([
    ["CONTROL_PLANE_ORPHAN_AUTHORITY",
        "provisioned_by is NOT NULL with a foreign key"],
    ["CONTROL_PLANE_ORPHAN_DECISION",
        "authority_id is NOT NULL with a foreign key"],
    ["CONTROL_PLANE_ORPHAN_HANDOFF",
        "decision_id is NOT NULL with a foreign key"],
    ["CONTROL_PLANE_ORPHAN_EXECUTION",
        "handoff_id is NOT NULL with a foreign key"],
    ["CONTROL_PLANE_ORPHAN_AUDIT",
        "every audit table's artifact column is NOT NULL with " +
        "a foreign key"],
    ["CONTROL_PLANE_INVALID_TERMINAL_STATE",
        "pah_reason_matches_state and pae_reason_matches_outcome " +
        "are CHECKs, which hold on UPDATE as well as INSERT, on " +
        "tables that refuse UPDATE anyway"],
    ["CONTROL_PLANE_DUPLICATE_LIVE_AUTHORITY",
        "the partial unique index on each authority table"]
]));


/**
 * The two tiers, which are a fact about the schema rather than
 * a judgement about seriousness.
 */
export const FINDING_TIER = Object.freeze({
    /** Reachable with every guard in place. */
    OPERATIONAL: "OPERATIONAL",
    /** Reachable only with a guard absent. */
    BYPASS: "BYPASS"
});

const TIER_BY_CODE = new Map([
    [RECOVERY_FINDING.REVOKED_UPSTREAM,
        FINDING_TIER.OPERATIONAL],
    [RECOVERY_FINDING.EXPIRED_UPSTREAM,
        FINDING_TIER.OPERATIONAL],
    [RECOVERY_FINDING.MISSING_AUDIT, FINDING_TIER.BYPASS],
    [RECOVERY_FINDING.SCOPE_DRIFT, FINDING_TIER.BYPASS],
    [RECOVERY_FINDING.ACTOR_DRIFT, FINDING_TIER.BYPASS],
    [RECOVERY_FINDING.BROKEN_CHAIN, FINDING_TIER.BYPASS]
]);

export function tierFor(code) {
    return TIER_BY_CODE.get(code) ?? null;
}


// ============================================================
// 2. THE SUBJECT
// ============================================================

/**
 * Which of the four lifecycle tables the subject is in.
 *
 * The subject of a finding is always the CHILD - the artifact
 * that is now wrong - never the parent that made it wrong. A
 * handoff whose authority was revoked is a finding about the
 * handoff: the authority is behaving correctly.
 */
export const SUBJECT_KIND = Object.freeze({
    APPROVAL_AUTHORITY: "APPROVAL_AUTHORITY",
    APPROVAL_DECISION: "APPROVAL_DECISION",
    ACTIVATION_HANDOFF: "ACTIVATION_HANDOFF",
    ACTIVATION_EXECUTION: "ACTIVATION_EXECUTION"
});

export const ALL_SUBJECT_KINDS =
    Object.freeze(Object.values(SUBJECT_KIND));

/** The table each kind names, matching migration 032's CHECK. */
export const SUBJECT_TABLE = Object.freeze(new Map([
    [SUBJECT_KIND.APPROVAL_AUTHORITY,
        "production_approval_authorities"],
    [SUBJECT_KIND.APPROVAL_DECISION,
        "production_approval_decisions"],
    [SUBJECT_KIND.ACTIVATION_HANDOFF,
        "production_activation_handoffs"],
    [SUBJECT_KIND.ACTIVATION_EXECUTION,
        "production_activation_executions"]
]));


// ============================================================
// 3. SEVERITY IS DERIVED, NEVER SUPPLIED
// ============================================================

/**
 * ---- WHY THERE IS NO INFO AND NO WARNING HERE ----
 *
 * The store's column allows four values. Two of them are wrong
 * for everything in this vocabulary, and saying so is the point
 * of deriving rather than accepting.
 *
 * Every code here means an artifact in the chain that gates
 * real money is not what it claims to be. There is no such
 * thing as a mildly wrong approval authority. So:
 *
 *   CRITICAL  something wrote around a guard. The artifact
 *             could not have been produced by any service, so
 *             the question is not "what broke" but "what
 *             else did".
 *
 *   HIGH      the artifact was correct when written and is now
 *             stale. CP242 already refuses to execute it -
 *             CP244's RV6 proved that - so it cannot cause an
 *             activation. It is cleanup an operator must see,
 *             not an incident.
 *
 * A caller-supplied severity is IGNORED. `screenFinding`
 * refuses a finding that carries one at all, because a detector
 * that could be told how alarming its own finding is would be a
 * detector an attacker could quiet.
 */
export const RECOVERY_SEVERITY = Object.freeze({
    HIGH: "HIGH",
    CRITICAL: "CRITICAL"
});

const SEVERITY_BY_CODE = new Map([
    [RECOVERY_FINDING.REVOKED_UPSTREAM, RECOVERY_SEVERITY.HIGH],
    [RECOVERY_FINDING.EXPIRED_UPSTREAM, RECOVERY_SEVERITY.HIGH],
    [RECOVERY_FINDING.MISSING_AUDIT, RECOVERY_SEVERITY.CRITICAL],
    [RECOVERY_FINDING.SCOPE_DRIFT, RECOVERY_SEVERITY.CRITICAL],
    [RECOVERY_FINDING.ACTOR_DRIFT, RECOVERY_SEVERITY.CRITICAL],
    [RECOVERY_FINDING.BROKEN_CHAIN, RECOVERY_SEVERITY.CRITICAL]
]);

/**
 * The severity of a code, from the code alone.
 *
 * An unknown code is CRITICAL rather than null. A finding
 * nobody has classified is the last thing that should be quiet
 * - the same reasoning CP235's `severityFor` used, and the
 * screen refuses the unknown code before this is ever reached.
 */
export function severityForFinding(code) {
    return SEVERITY_BY_CODE.get(code) ??
        RECOVERY_SEVERITY.CRITICAL;
}


// ============================================================
// 4. WHAT A DETECTOR MAY NEVER DO
// ============================================================

/**
 * Named so a scanner can assert their absence from this module
 * and from the reconciliation that uses it.
 */
export const FORBIDDEN_IN_RECOVERY = Object.freeze([
    "provisionApprover",
    "recordApprovalDecision",
    "authorizeActivation",
    "performActivation",
    "grantAuthority",
    "registerProductionValidator",
    "__registerValidatorForTests",
    "applyReviewTransition",
    "resolveDiscrepancy"
]);

/** Detection classifies. It does not decide what happens next. */
export const RECOVERY_AUTHORITY = Object.freeze({
    DETECTS: true,
    RESOLVES: false,
    ACTIVATES: false,
    PROVISIONS: false,
    DELETES: false
});


// ============================================================
// 5. THE SCREEN
// ============================================================

export const RECOVERY_REFUSAL = Object.freeze({
    NOT_AN_OBJECT: "NOT_AN_OBJECT",
    UNKNOWN_FINDING: "UNKNOWN_FINDING",
    UNKNOWN_SUBJECT_KIND: "UNKNOWN_SUBJECT_KIND",
    SUBJECT_ID_MALFORMED: "SUBJECT_ID_MALFORMED",
    CALLER_SUPPLIED_SEVERITY: "CALLER_SUPPLIED_SEVERITY",
    CALLER_SUPPLIED_ENVIRONMENT: "CALLER_SUPPLIED_ENVIRONMENT",
    CALLER_SUPPLIED_STATUS: "CALLER_SUPPLIED_STATUS",
    CALLER_SUPPLIED_KEY: "CALLER_SUPPLIED_KEY",
    INHERITED_PROPERTY: "INHERITED_PROPERTY",
    UNKNOWN_FIELD: "UNKNOWN_FIELD",
    DETAIL_MALFORMED: "DETAIL_MALFORMED",
    DETAIL_TOO_LONG: "DETAIL_TOO_LONG",
    OBSERVED_AT_MALFORMED: "OBSERVED_AT_MALFORMED"
});

/** Exactly these fields, and no others. */
export const FINDING_FIELDS = Object.freeze([
    "code", "subjectKind", "subjectId", "detail", "observedAt"
]);

/**
 * Fields a caller must never set. Each one is a thing the
 * system decides for itself, and a finding that arrived
 * carrying one is not a finding - it is an instruction.
 */
export const CALLER_FORBIDDEN_FIELDS = Object.freeze([
    "severity", "environment", "status", "key", "discrepancyKey",
    "discrepancy_key", "approved", "activated", "performed",
    "enabled", "authority", "capability", "resolution",
    "resolvedBy", "acknowledgedBy", "production"
]);

export const RECOVERY_LIMITS = Object.freeze({
    MAX_DETAIL: 120,
    MAX_FINDINGS_PER_RUN: 500
});

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ISO_INSTANT =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;

/** Printable, single-line, no control characters at all. */
const CLEAN_TEXT = /^[^\u0000-\u001f\u007f-\u009f]*$/;

const refuse = (reason, field = null) =>
    Object.freeze({ ok: false, reason, field, finding: null });

/**
 * Screens one finding, and returns a NEW frozen object.
 *
 * Nothing the caller sent survives except the five fields
 * above. Severity and tier are computed here; the key is
 * computed here; and anything else the caller attached is a
 * refusal rather than a field that gets quietly dropped,
 * because a dropped field is a field somebody thought was
 * doing something.
 */
export function screenFinding(input) {

    if (!isPlainObject(input)) {
        return refuse(RECOVERY_REFUSAL.NOT_AN_OBJECT);
    }

    // ---- INHERITED PROPERTIES ARE NOT PROPERTIES ----
    //
    // `Object.create({ code: "..." })` has a `code` that `in`
    // finds and `hasOwnProperty` does not. Every read below is
    // an own-property read; this refuses the shape outright so
    // the refusal names what happened.
    for (const field of FINDING_FIELDS) {
        if (field in input && !has(input, field)) {
            return refuse(RECOVERY_REFUSAL.INHERITED_PROPERTY,
                field);
        }
    }

    for (const field of CALLER_FORBIDDEN_FIELDS) {
        if (field in input) {
            const named = {
                severity: RECOVERY_REFUSAL.CALLER_SUPPLIED_SEVERITY,
                environment:
                    RECOVERY_REFUSAL.CALLER_SUPPLIED_ENVIRONMENT,
                status: RECOVERY_REFUSAL.CALLER_SUPPLIED_STATUS,
                key: RECOVERY_REFUSAL.CALLER_SUPPLIED_KEY,
                discrepancyKey:
                    RECOVERY_REFUSAL.CALLER_SUPPLIED_KEY,
                discrepancy_key:
                    RECOVERY_REFUSAL.CALLER_SUPPLIED_KEY
            }[field];
            return refuse(named ?? RECOVERY_REFUSAL.UNKNOWN_FIELD,
                field);
        }
    }

    for (const field of Object.keys(input)) {
        if (!FINDING_FIELDS.includes(field)) {
            return refuse(RECOVERY_REFUSAL.UNKNOWN_FIELD, field);
        }
    }

    const code = own(input, "code");

    if (typeof code !== "string" ||
        !ALL_RECOVERY_FINDINGS.includes(code)) {
        return refuse(RECOVERY_REFUSAL.UNKNOWN_FINDING, "code");
    }

    const subjectKind = own(input, "subjectKind");

    if (typeof subjectKind !== "string" ||
        !ALL_SUBJECT_KINDS.includes(subjectKind)) {
        return refuse(RECOVERY_REFUSAL.UNKNOWN_SUBJECT_KIND,
            "subjectKind");
    }

    const subjectId = own(input, "subjectId");

    if (typeof subjectId !== "string" ||
        !UUID_SHAPE.test(subjectId)) {
        return refuse(RECOVERY_REFUSAL.SUBJECT_ID_MALFORMED,
            "subjectId");
    }

    const detail = own(input, "detail");

    if (detail !== undefined && detail !== null) {
        if (typeof detail !== "string" ||
            !CLEAN_TEXT.test(detail)) {
            return refuse(RECOVERY_REFUSAL.DETAIL_MALFORMED,
                "detail");
        }
        if (detail.length > RECOVERY_LIMITS.MAX_DETAIL) {
            return refuse(RECOVERY_REFUSAL.DETAIL_TOO_LONG,
                "detail");
        }
    }

    const observedAt = own(input, "observedAt");

    if (observedAt !== undefined && observedAt !== null) {
        if (typeof observedAt !== "string" ||
            !ISO_INSTANT.test(observedAt) ||
            Number.isNaN(Date.parse(observedAt))) {
            return refuse(RECOVERY_REFUSAL.OBSERVED_AT_MALFORMED,
                "observedAt");
        }
    }

    return Object.freeze({
        ok: true,
        reason: null,
        field: null,
        finding: Object.freeze({
            code,
            subjectKind,
            subjectId: subjectId.toLowerCase(),
            detail: typeof detail === "string" ? detail : null,
            observedAt: typeof observedAt === "string"
                ? observedAt : null,

            // Derived. Not readable from the input at any price.
            severity: severityForFinding(code),
            tier: tierFor(code),
            key: recoveryFindingKey(code, subjectKind, subjectId)
        })
    });

}


// ============================================================
// 6. IDENTITY
// ============================================================

/**
 * The same finding about the same artifact is the same finding.
 *
 * Deterministic and injective: the three parts are joined with
 * a separator none of them can contain - a code and a kind are
 * SCREAMING_SNAKE, an id is a UUID - so no two different
 * findings can produce one key.
 *
 * The `discrepancy::` prefix is what the existing store's
 * caller-key branch requires, so this key goes in unchanged
 * rather than being rebuilt there.
 */
export function recoveryFindingKey(code, subjectKind, subjectId) {

    if (typeof code !== "string" ||
        typeof subjectKind !== "string" ||
        typeof subjectId !== "string") {
        return null;
    }

    return `discrepancy::control-plane::${code}::` +
        `${subjectKind}::${subjectId.toLowerCase()}`;

}


// ============================================================
// 7. THE RUN'S OWN OUTCOME
// ============================================================

/**
 * ---- THE EXISTING WORDS, NOT NEW ONES ----
 *
 * CP189's store already says CLEAN / FINDINGS_PRESENT /
 * PERSISTENCE_FAILURE, and CP192's run history already says
 * what a partial run is. Inventing a parallel set here would
 * give an operator two vocabularies for one event.
 *
 * So this adds exactly two words the existing set does not
 * have, and both describe the DETECTOR rather than the store:
 *
 *   PARTIAL_FAILURE      some detectors ran and some threw.
 *                        What ran is reported; what threw is
 *                        named. It is NOT clean.
 *   DATABASE_UNAVAILABLE nothing ran at all.
 *
 * The rule both exist to enforce: a detector that could not
 * look must never report that it looked and found nothing.
 */
export const RECOVERY_OUTCOME = Object.freeze({
    NO_FINDINGS: "NO_FINDINGS",
    FINDINGS: "FINDINGS",
    PARTIAL_FAILURE: "PARTIAL_FAILURE",
    PERSISTENCE_FAILURE: "PERSISTENCE_FAILURE",
    DATABASE_UNAVAILABLE: "DATABASE_UNAVAILABLE"
});

export const ALL_RECOVERY_OUTCOMES =
    Object.freeze(Object.values(RECOVERY_OUTCOME));

/**
 * The outcome of a run, from what actually happened.
 *
 * Order matters and is the whole point. A failure OUTRANKS
 * findings, and findings outrank silence: the worst true thing
 * is what gets reported.
 */
export function outcomeFor({
    detectorsRun = 0,
    detectorsFailed = 0,
    findings = 0,
    persistenceFailures = 0,
    connected = true
} = {}) {

    if (connected !== true || detectorsRun === 0) {
        return RECOVERY_OUTCOME.DATABASE_UNAVAILABLE;
    }

    if (persistenceFailures > 0) {
        return RECOVERY_OUTCOME.PERSISTENCE_FAILURE;
    }

    if (detectorsFailed > 0) {
        return RECOVERY_OUTCOME.PARTIAL_FAILURE;
    }

    return findings > 0
        ? RECOVERY_OUTCOME.FINDINGS
        : RECOVERY_OUTCOME.NO_FINDINGS;

}

/** Which outcomes mean "do not believe the zero". */
export const INCONCLUSIVE_OUTCOMES = Object.freeze([
    RECOVERY_OUTCOME.PARTIAL_FAILURE,
    RECOVERY_OUTCOME.PERSISTENCE_FAILURE,
    RECOVERY_OUTCOME.DATABASE_UNAVAILABLE
]);

export function isConclusive(outcome) {
    return outcome === RECOVERY_OUTCOME.NO_FINDINGS ||
        outcome === RECOVERY_OUTCOME.FINDINGS;
}


export default screenFinding;
