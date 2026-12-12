// ============================================================
// CP257 - THE EXHAUSTED DEPOSIT DISPOSITION BOUNDARY
// ============================================================
//
// CP256 ended with an exhausted deposit that is counted, aged
// and alerted on, and financially unresolved. The question it
// left open is the one this file answers:
//
//   What durable operational state represents an exhausted
//   legitimate deposit that requires human or external
//   disposition, WITHOUT granting an operator the ability to
//   move money?
//
// ---- THIS FILE INVENTS NO STATE MACHINE ----
//
// The measurement in CP257 phase 1 found that one already
// exists and is generic. `reconciliation_discrepancies` carries
// OPEN -> ACKNOWLEDGED -> RESOLVED (CP186), a scoped durable
// revocable authority (CP188 RECONCILIATION_OPERATOR), an
// audit row per transition written inside the same transaction
// (CP195), a closed act vocabulary (CP236 OPERATOR_ACT) and a
// closed resolution-reason vocabulary in which no entry means
// "approved".
//
// What did NOT exist was the ability to STORE a deposit
// finding. CP257 phase 1 proved that by calling it:
//
//   openDiscrepancy({ code: "DEPOSIT_RETRY_EXHAUSTED", ... })
//     -> { success: false, reason: "INVALID_DISCREPANCY" }
//
// for two independent reasons - `discrepancyIdFor` can key a
// wallet or a withdrawal and a payment event is neither, and
// the type CHECK admitted no DEPOSIT_ value at all. So the
// findings CP255 and CP256 produce were real, in-memory, and
// unable to reach the table that gives a finding a lifecycle.
//
// That is the same wall CP235 hit for approvals and CP244 hit
// for control-plane artifacts, and it is answered the same way
// both times answered it: a fifth SUBJECT on the existing
// table, not a second table and not a second state machine.
//
// ---- WHAT THIS FILE IS ----
//
// Pure. It imports nothing, reads no environment, opens no
// connection, issues no SQL, holds no state between calls and
// cannot move money. It is a vocabulary and a set of
// separations, written down so they cannot quietly become
// synonyms.

/**
 * ============================================================
 * PHASE 2 - THREE CONCEPTS THAT ARE NOT INTERCHANGEABLE
 * ============================================================
 *
 * The entire risk of this checkpoint is one substitution: an
 * operator does something legitimate, and somebody downstream
 * reads it as authorization for something else.
 *
 * Each of these axes answers a different question, is decided
 * by a different party, and is recorded in a different place.
 * They are named here so a reader who confuses two of them is
 * contradicted by the source rather than by a comment.
 */
export const DISPOSITION_AXIS = Object.freeze({

    /**
     * Has a human looked, and is the operational report closed?
     *
     * Decided by: a RECONCILIATION_OPERATOR.
     * Recorded in: reconciliation_discrepancies.status.
     * Means about money: NOTHING.
     */
    OPERATIONAL: "OPERATIONAL",

    /**
     * Is the depositor owed a credit, a refund, or nothing?
     *
     * Decided by: policy that does not exist in this repository.
     * Recorded in: nowhere - see FINANCIAL_DISPOSITION below.
     * Means about money: everything, which is why no operator
     * capability in this system can set it.
     */
    FINANCIAL: "FINANCIAL",

    /**
     * May this specific execution proceed, right now?
     *
     * Decided by: the CP250 execution gate, at execution time.
     * Recorded in: nothing durable, deliberately - CP254
     * established that a compliance decision is time-varying
     * and that storing a PASS would be storing a stale
     * authorization.
     * Means about money: it is a precondition, never a licence.
     */
    COMPLIANCE: "COMPLIANCE"

});


/**
 * The substitutions this checkpoint exists to make impossible.
 *
 * Each pair is a thing a reasonable person might assume follows
 * from the other, and does not. The suite asserts each one
 * behaviourally - not by reading this table, which would prove
 * only that the table can be read.
 */
export const NOT_EQUIVALENT = Object.freeze([
    Object.freeze({
        left: "OPERATOR_REVIEWED",
        right: "COMPLIANCE_PASSED",
        because: "a review records that a human looked; the "
            + "CP250 gate decides whether execution may proceed, "
            + "and it is asked at execution time"
    }),
    Object.freeze({
        left: "DEPOSIT_INVESTIGATED",
        right: "WALLET_CREDITED",
        because: "investigation produces an understanding; a "
            + "credit is a ledger row, and no operator "
            + "capability in this system writes one"
    }),
    Object.freeze({
        left: "PROVIDER_CONTACTED",
        right: "PAYMENT_AUTHENTICATED",
        because: "authenticity is decided by the signature over "
            + "the payload, not by who was spoken to about it"
    }),
    Object.freeze({
        left: "DISCREPANCY_RESOLVED",
        right: "FINANCIALLY_SETTLED",
        because: "closing the report closes the report; "
            + "ACKNOWLEDGED_PENDING_EXTERNAL_ACTION exists "
            + "precisely to say so out loud"
    }),
    Object.freeze({
        left: "OPERATOR_ACKNOWLEDGED",
        right: "RETRY_PERMITTED",
        because: "the 12-attempt ceiling is a property of the "
            + "row, and acknowledgement does not change the row"
    })
]);


/**
 * ============================================================
 * PHASE 3 - THE MINIMUM OPERATIONAL DISPOSITION
 * ============================================================
 *
 * The brief asks for a durable operational outcome equivalent
 * to REQUIRES_MANUAL_DISPOSITION, and says to use repository
 * terminology if a compatible state already exists.
 *
 * Two do, and between them they say the whole thing:
 *
 *   status = ACKNOWLEDGED
 *     A human has seen it. Automatic processing has stopped.
 *     Nothing has been decided. This IS the "requires manual
 *     disposition" state, and CP186 built it.
 *
 *   status = RESOLVED
 *   resolution_reason = ACKNOWLEDGED_PENDING_EXTERNAL_ACTION
 *     The operational report is closed and the underlying
 *     problem is not. CP236 wrote this reason for exactly this
 *     situation and its own comment says so: "the drift is
 *     real, somebody else has to act, and closing the report
 *     does not close the problem."
 *
 * So CP257 adds NO state. Inventing REQUIRES_MANUAL_DISPOSITION
 * as a sixth status would have produced a second vocabulary
 * that means what the first one already means, and two
 * vocabularies for one fact is how they drift apart.
 */
export const DISPOSITION_MEANING = Object.freeze({
    OPEN: "DETECTED_NOBODY_HAS_LOOKED",
    ACKNOWLEDGED: "AUTOMATIC_PROCESSING_STOPPED_"
        + "AWAITING_AUTHORIZED_DETERMINATION",
    RESOLVED: "OPERATIONAL_REPORT_CLOSED"
});


/**
 * What the disposition state does NOT mean.
 *
 * Listed as strings rather than described in prose so a test
 * can assert none of them appears in any status, reason or act
 * vocabulary this system offers. The CP217-A31 pattern: an
 * absence nobody can check is not an absence.
 */
export const DISPOSITION_DOES_NOT_MEAN = Object.freeze([
    "REFUND_APPROVED",
    "CREDIT_APPROVED",
    "COMPLIANCE_APPROVED",
    "PAYOUT_APPROVED",
    "SETTLEMENT_APPROVED",
    "PAYMENT_AUTHENTICATED"
]);


/**
 * ============================================================
 * PHASE 5 - ACTS AN OPERATOR MAY AND MAY NOT PERFORM
 * ============================================================
 *
 * The permitted list is not new. It restates what the existing
 * architecture already supports, and the suite asserts the
 * restatement equals the real vocabulary rather than trusting
 * it - a restatement that can drift from its source is worse
 * than no restatement.
 *
 *   VIEW                     -> OPERATOR_ACT.REVIEW
 *   ACKNOWLEDGE              -> OPERATOR_ACT.ACKNOWLEDGEMENT
 *   REQUEST_EXTERNAL_REVIEW  -> RESOLUTION with reason
 *                               ACKNOWLEDGED_PENDING_EXTERNAL_ACTION
 *   RESOLVE_OPERATIONAL_FINDING -> OPERATOR_ACT.RESOLUTION
 *
 * Note that REQUEST_EXTERNAL_REVIEW is not a fifth mechanism.
 * It is the existing resolution path taken with the existing
 * reason that means "somebody else has to act". CP257 adds no
 * new verb to the database.
 */
export const PERMITTED_DISPOSITION_ACT = Object.freeze({
    VIEW: "VIEW",
    ACKNOWLEDGE: "ACKNOWLEDGE",
    REQUEST_EXTERNAL_REVIEW: "REQUEST_EXTERNAL_REVIEW",
    RESOLVE_OPERATIONAL_FINDING: "RESOLVE_OPERATIONAL_FINDING"
});


/**
 * The financial acts, named so their absence is checkable.
 *
 * None of these is offered, and none may be added without an
 * independently authorized production mechanism existing
 * first. Today no such mechanism exists for any of them, which
 * is why the deposit rail is NOT_ENABLED and the payout
 * capability WITHDRAWAL_REVIEW_OPERATOR is in the authority
 * vocabulary and not in GRANTABLE.
 *
 * The suite asserts every one of these is absent from
 * PERMITTED_DISPOSITION_ACT, from OPERATOR_ACT, from the
 * database's own action CHECK and from the resolution-reason
 * vocabulary. Four places, because a capability that leaks
 * into any one of them is a capability.
 */
export const REFUSED_DISPOSITION_ACT = Object.freeze([
    "CREDIT",
    "REFUND",
    "SETTLE",
    "PAYOUT",
    "COMPLIANCE_PASS"
]);


/**
 * Why each refused act is refused, by name.
 *
 * Prose in a comment explains it to a reader. This explains it
 * to a test, so an act quietly moving from REFUSED to PERMITTED
 * has to delete a justification rather than edit a list.
 */
export const REFUSAL_GROUND = Object.freeze({
    CREDIT: "NO_AUTHORIZED_CREDIT_MECHANISM_EXISTS",
    REFUND: "NO_AUTHORIZED_REFUND_MECHANISM_EXISTS",
    SETTLE: "NO_AUTHORIZED_SETTLEMENT_MECHANISM_EXISTS",
    PAYOUT: "PAYOUT_CAPABILITY_IS_NOT_GRANTABLE",
    COMPLIANCE_PASS: "COMPLIANCE_IS_DECIDED_AT_EXECUTION_TIME"
});


/**
 * ============================================================
 * PHASE 7 - REQUEUE
 * ============================================================
 *
 * An exhausted event could in principle be returned to the
 * sweep. CP257 measured what that would take and concluded it
 * is NOT safe to offer today, so it is not offered.
 *
 * The reasoning, recorded rather than summarised:
 *
 * Resetting attempt_count is out immediately - CP255 proved the
 * ceiling is the only thing bounding the retry loop, and phase
 * 8 below requires the historical count to stay true. So a
 * requeue would need a generation, epoch or token that
 * distinguishes a second round of processing from the first
 * twelve attempts.
 *
 * No such mechanism exists in payment_events. Adding one means
 * adding a column whose only consumer would be a requeue path
 * that nothing is authorized to trigger, for a rail that is
 * NOT_ENABLED, to re-run a compliance decision that would be
 * asked fresh anyway. That is a mechanism built for a caller
 * that does not exist.
 *
 * And the honest part: requeue is only USEFUL if the reason the
 * event failed has since changed. If a compliance dimension has
 * been configured or a sanctions list refreshed, the right
 * answer is a deliberate, authorized reprocessing path designed
 * alongside whatever made that change - not a button an
 * operator can press today with no policy behind it.
 *
 * So: unavailable, named, and left for a checkpoint that has a
 * reason to build it.
 */
export const REQUEUE_POSTURE = Object.freeze({
    available: false,
    marker: "DEPOSIT_REQUEUE_NOT_AVAILABLE",
    wouldRequire: Object.freeze([
        "RETRY_GENERATION_OR_EPOCH_COLUMN",
        "AUTHORIZED_REPROCESSING_TRIGGER",
        "POLICY_DEFINING_WHEN_REPROCESSING_IS_CORRECT"
    ]),
    forbiddenShortcut: "ATTEMPT_COUNT_RESET"
});


/**
 * ============================================================
 * PHASE 4 - THE AUTHORITY, AND WHAT IT IS NOT
 * ============================================================
 *
 * RECONCILIATION_OPERATOR is the authority. It was measured
 * against the brief's five requirements rather than assumed:
 *
 *   durable     user_authorities, a row per grant
 *   scoped      one capability; the money capability
 *               WITHDRAWAL_REVIEW_OPERATOR is a DIFFERENT
 *               value and is not in GRANTABLE
 *   auditable   reconciliation_review_audit, one row per
 *               transition, in the transition's transaction
 *   revocable   revoked_at, with a partial unique index that
 *               makes a revoked grant stop counting
 *   environment NOT scoped - see the gap below
 *
 * ---- NO GENERIC ADMINISTRATOR WAS INTRODUCED ----
 *
 * Widening the SUBJECT a finding may name does not widen the
 * CAPABILITY that reviews it. An operator who could already
 * acknowledge a ledger finding can now acknowledge a deposit
 * finding, and still cannot credit a wallet, because the
 * capability never included that and nothing in CP257 adds a
 * path to it.
 */
export const DISPOSITION_AUTHORITY = "RECONCILIATION_OPERATOR";

/**
 * The money capability, named so the separation is a fact.
 *
 * Mirrors OperatorAuthorityService.AUTHORITY - and the suite
 * asserts the mirror is exact, because a restatement that has
 * drifted is a false assurance.
 */
export const NOT_THE_DISPOSITION_AUTHORITY =
    "WITHDRAWAL_REVIEW_OPERATOR";


/**
 * A measured gap, recorded rather than closed.
 *
 * `user_authorities` has no environment column. CP238's
 * production authorities do; this one predates them and was
 * never given one, because a reconciliation finding is about
 * the database the operator is already connected to.
 *
 * That reasoning holds for ledger findings and it holds for
 * deposit findings, so CP257 does not treat it as a defect to
 * fix here. It is recorded because "environment-specific where
 * applicable" is a requirement, and the honest answer is that
 * it is not applicable to this authority and the reason should
 * be written down rather than inferred from silence.
 */
export const AUTHORITY_ENVIRONMENT_POSTURE = Object.freeze({
    environmentScoped: false,
    marker: "DISPOSITION_AUTHORITY_NOT_ENVIRONMENT_SCOPED",
    because: "a reconciliation finding is a fact about the "
        + "database the operator is connected to, so the "
        + "connection already selects the environment"
});


/**
 * ============================================================
 * PHASE 11 - THE FINANCIAL DISPOSITION
 * ============================================================
 *
 * Searched for, not inferred. The repository contains no
 * authoritative policy for crediting, refunding, rejecting or
 * escalating to a provider an exhausted legitimate deposit.
 *
 * There is no policy document, no configuration, no approved
 * decision record and no code path. The suite asserts each of
 * those absences separately, because four absences proved once
 * is not the same as one absence proved four times.
 *
 * This is not a test failure. It is an external policy,
 * business and compliance dependency, and turning it into an
 * implementation decision here is exactly the failure mode
 * every checkpoint since CP249 has existed to prevent.
 */
export const FINANCIAL_DISPOSITION = Object.freeze({
    configured: false,
    marker: "FINANCIAL_DISPOSITION_NOT_CONFIGURED",
    unanswered: Object.freeze([
        "IS_THE_DEPOSITOR_OWED_A_CREDIT",
        "IS_THE_DEPOSITOR_OWED_A_REFUND",
        "WHO_BEARS_THE_NETWORK_FEE",
        "WHAT_EVIDENCE_CLEARS_A_COMPLIANCE_REFUSAL",
        "WHEN_DOES_AN_UNRESOLVED_DEPOSIT_EXPIRE"
    ]),
    decidedBy: "EXTERNAL_POLICY_NOT_PRESENT_IN_THIS_REPOSITORY"
});


/**
 * ============================================================
 * PHASE 12 - OBSERVED PAYMENT vs UNAUTHENTICATED CLAIM
 * ============================================================
 *
 * The distinction that stops reconciliation from lying about
 * money. An exhausted event is only evidence that money arrived
 * if the event was authenticated in the first place.
 *
 * A webhook that failed signature verification never became a
 * payment_events row at all - CP186's ingestion refuses it
 * before the INSERT - so an unauthenticated claim cannot reach
 * exhaustion by any path. That is a structural guarantee and
 * the suite proves it rather than restating it.
 *
 * The vocabulary exists anyway, because the day somebody adds a
 * "record the rejected ones too" feature, this is the
 * distinction they must not collapse.
 */
export const OBSERVATION_CLASS = Object.freeze({
    /** Signature verified. A durable row exists. Money moved. */
    OBSERVED_PAYMENT: "OBSERVED_PAYMENT",

    /** Someone asserted a payment. Nothing verified it. */
    UNAUTHENTICATED_CLAIM: "UNAUTHENTICATED_CLAIM"
});

export const UNRESOLVED_DEPOSIT_MEANING =
    "MONEY_RECEIVED_EXTERNALLY_INTERNAL_CREDIT_UNRESOLVED";


/**
 * Classifies what an exhausted event is evidence OF.
 *
 * Deliberately conservative in the direction that matters: an
 * event whose authenticity cannot be established is an
 * UNAUTHENTICATED_CLAIM, never an OBSERVED_PAYMENT. The cost of
 * the two errors is asymmetric - calling a real payment a claim
 * means somebody looks harder, and calling a claim a payment
 * means reconciliation reports money that may not exist.
 *
 * @param {object} event a payment_events row
 * @returns {string} an OBSERVATION_CLASS value
 */
export function classifyObservation(event) {

    if (!event || typeof event !== "object") {
        return OBSERVATION_CLASS.UNAUTHENTICATED_CLAIM;
    }

    // A row in payment_events exists only because ingestion
    // verified the signature over the payload. The id is what
    // proves the row is real rather than a shape a caller
    // assembled.
    const persisted = typeof event.id === "string" &&
        event.id.length > 0;

    // Provider identity and external reference are what make
    // the payment nameable at all. Ingestion requires both;
    // this re-checks rather than assuming, because this
    // function is also handed synthetic objects by callers who
    // have not been through ingestion.
    const nameable = typeof event.provider === "string" &&
        event.provider.length > 0 &&
        typeof event.external_id === "string" &&
        event.external_id.length > 0;

    return persisted && nameable
        ? OBSERVATION_CLASS.OBSERVED_PAYMENT
        : OBSERVATION_CLASS.UNAUTHENTICATED_CLAIM;

}


/**
 * ============================================================
 * PHASE 14 - WHAT A DISPOSITION ACTION MUST RECORD
 * ============================================================
 *
 * Every field here is already written by the existing audit
 * path; this names them so the requirement is checkable
 * against the real table rather than against a description of
 * it.
 */
export const REQUIRED_AUDIT_FIELDS = Object.freeze([
    "actor_id",         // who
    "action",           // what
    "occurred_at",      // when
    "discrepancy_id",   // which finding
    "previous_status",  // from
    "next_status"       // to
]);

/**
 * The authority and the reason are recorded, and where.
 *
 * The audit row names the ACTOR; the authority that actor held
 * is a row in user_authorities, and the reason is a column on
 * the discrepancy. Split across three places because each is
 * owned by a different lifecycle - an authority outlives a
 * finding, and a finding outlives one transition.
 */
export const AUDIT_COMPANION_FIELDS = Object.freeze({
    authority: "user_authorities.authority",
    reason: "reconciliation_discrepancies.resolution_reason",
    note: "reconciliation_discrepancies.resolution_note"
});

/**
 * What an audit record must never carry.
 *
 * The same principle as CP256's alert allowlist, applied to a
 * durable row: an audit trail that accumulates payment payloads
 * becomes the largest unencrypted store of them in the system.
 */
export const AUDIT_FORBIDDEN_FIELDS = Object.freeze([
    "payload", "raw_payload", "provider_payload", "body",
    "signature", "signature_header", "webhook_secret", "secret",
    "api_key", "apiKey", "token", "private_key", "privateKey",
    "wallet_address", "walletAddress", "address",
    "destination_address", "tx_hash", "txHash",
    "transaction_hash", "kyc", "kyc_data", "sanctions",
    "sanctions_match", "passport", "national_id", "ssn",
    "date_of_birth", "dob", "balance", "wallet_balance"
]);

/**
 * An audit record is EVIDENCE, never AUTHORIZATION.
 *
 * The distinction CP254 established for compliance, restated
 * for disposition because the same mistake is available: a row
 * saying an operator acknowledged something is a record that
 * they did, and nothing downstream may read it as permission.
 */
export const AUDIT_IS_NOT_AUTHORIZATION =
    "AUDIT_RECORD_IS_EVIDENCE_NOT_AUTHORIZATION";


/**
 * ============================================================
 * PHASE 13 - THE FINDING LIFECYCLE, AND RECURRENCE
 * ============================================================
 *
 * A resolved finding must not silence a new one. The existing
 * store gets this right already - the live-finding unique index
 * is partial on unresolved rows, so a RESOLVED row does not
 * occupy the slot - and CP257's job is to prove it still holds
 * once a deposit subject is in play, which is a different key
 * shape from the two it was built for.
 */
export const FINDING_LIFECYCLE = Object.freeze([
    "OPEN", "ACKNOWLEDGED", "RESOLVED"
]);

export const RECURRENCE_RULE =
    "A_RESOLVED_FINDING_NEVER_SUPPRESSES_A_NEW_EVENT";


/**
 * ============================================================
 * THE DEPOSIT FINDING, AND ITS KEY
 * ============================================================
 *
 * CP235 and CP245 both supply their own key rather than
 * teaching `discrepancyIdFor` a third and fourth subject. CP257
 * joins them for the same reason: a payment event is neither a
 * wallet nor a withdrawal, and widening one function to know
 * about four unrelated subject shapes makes it answer four
 * questions.
 *
 * The key is deterministic, so the same event re-detected next
 * sweep produces the same key and hits the live-finding index
 * instead of a duplicate row.
 */
export const DEPOSIT_SUBJECT_KIND = "PAYMENT_EVENT";

export const DISPOSITION_DISCREPANCY_TYPE =
    "DEPOSIT_RETRY_EXHAUSTED";

/**
 * @param {string} eventId a payment_events id
 * @returns {string|null} the deterministic key, or null
 */
export function depositDiscrepancyKeyFor(eventId) {

    if (typeof eventId !== "string" || eventId.length === 0) {
        return null;
    }

    return "discrepancy::payment_event::" + eventId +
        "::" + DISPOSITION_DISCREPANCY_TYPE;

}


/**
 * Everything CP257 measured, in one shape.
 *
 * Pure: a function of frozen constants and nothing else. Two
 * calls return equal values and neither touches the database.
 */
export function describeDispositionBoundary() {
    return Object.freeze({
        authority: DISPOSITION_AUTHORITY,
        authorityEnvironmentScoped:
            AUTHORITY_ENVIRONMENT_POSTURE.environmentScoped,
        operationalStatesUsed: FINDING_LIFECYCLE.length,
        newStatesInvented: 0,
        newStateMachines: 0,
        permittedActs:
            Object.keys(PERMITTED_DISPOSITION_ACT).length,
        refusedActs: REFUSED_DISPOSITION_ACT.length,
        requeueAvailable: REQUEUE_POSTURE.available,
        financialDispositionConfigured:
            FINANCIAL_DISPOSITION.configured,
        markers: Object.freeze([
            FINANCIAL_DISPOSITION.marker,
            REQUEUE_POSTURE.marker,
            AUTHORITY_ENVIRONMENT_POSTURE.marker
        ]),
        movesMoney: false,
        createsProductionApproval: false,
        activatesAnything: false
    });
}


export default describeDispositionBoundary;
