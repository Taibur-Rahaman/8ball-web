// ============================================================
// CP254 — PERMANENT REJECTION vs TEMPORARY REFUSAL
// ============================================================
//
// CP253 found the defect this module exists to fix.
//
// The credit processor had ten refusal paths and every one
// returned OUTCOME.REJECT, which the sweep writes as REJECTED —
// a terminal status, never selected again.
//
// For nine of them that is correct. An unsigned event, a wrong
// network, an unknown reference, an amount mismatch: these are
// permanent properties of the STORED ROW. Retrying cannot
// change them, so terminality is the right answer and keeping
// it is a security property, not an oversight.
//
// The tenth is categorically different. CP250's whole thesis is
// that a compliance decision is about an INSTANT: evidence
// expires, monitoring goes unavailable, a review completes. A
// refusal computed at one instant says nothing about the next
// one. Giving it permanent consequences means a deposit refused
// during a compliance outage is dead forever — money received,
// nothing consumed, no path back.
//
// ---- WHAT THIS MODULE DOES NOT DO ----
//
// It does not decide whether to credit. It decides whether a
// refusal is FINAL or RETRYABLE, and nothing else. A temporary
// disposition means "ask again later", never "allow". Every
// later attempt runs the full gate again from current evidence.
//
// It stores nothing, authorizes nothing, and has no opinion
// about any subject.
//
// ---- WHY IT IMPORTS NOTHING ----
//
// CP252 asserts that exactly ONE production module imports the
// execution compliance gate, and that module is the credit
// processor. That scan reads raw source, so even naming the
// module in a comment would register this file as an importer.
//
// So the vocabularies below are literal strings, and CP254's
// suite asserts TOTALITY in both directions against the real
// enums: every refusal code the gate can produce has a
// disposition here, and every disposition here names a code
// that really exists. A drift in either direction fails a test
// rather than silently defaulting.


/**
 * The only two answers.
 *
 * Deliberately not three. "PERMANENT, TEMPORARY, UNKNOWN" would
 * put the interesting cases in a bucket nobody has to think
 * about, and the whole finding was that an unconsidered case
 * had been given the more destructive of the two meanings.
 */
export const DISPOSITION = Object.freeze({
    PERMANENT: "PERMANENT",
    TEMPORARY: "TEMPORARY"
});

/**
 * Recorded where a disposition would need a policy that does
 * not exist, rather than guessing one.
 *
 * CP249 is explicit that this platform may not invent AML
 * thresholds, sanctions dispositions or jurisdiction rules, and
 * CP253 measured that no legal determination is available. So
 * "this subject is permanently ineligible" is not a conclusion
 * any code here is entitled to reach.
 */
export const EXTERNAL_POLICY_REQUIRED = "EXTERNAL_POLICY_REQUIRED";


// ============================================================
// THE EVENT-LEVEL REFUSALS
// ============================================================

/**
 * Every refusal the credit processor can return, and whether it
 * is a permanent property of the stored row.
 *
 * The test for PERMANENT is precise and worth stating, because
 * it is the thing that keeps this table honest: could a later
 * sweep, reading the SAME row, reach a different answer?
 *
 * For all of these except compliance, no. The row's signature,
 * network, asset, amount, reference and intent are fixed at
 * ingestion and never updated, so re-evaluating them is
 * arithmetic on unchanging inputs.
 */
export const EVENT_REFUSAL_DISPOSITION = Object.freeze({

    // ---- AUTHENTICATION AND OBSERVATION ----
    //
    // Computed over STORED columns (CP218). signature_verified,
    // finalised, network, currency and amount are written once
    // at ingestion. A second look reads the same bytes.
    OBSERVATION_REJECTED: DISPOSITION.PERMANENT,
    OBSERVATION_INTENT_MISMATCH: DISPOSITION.PERMANENT,

    // ---- IDENTITY ----
    //
    // The reference is a 32-byte secret the platform generated
    // for one intent. An event quoting one that resolves to
    // nothing will never resolve to something: references are
    // not reissued.
    MISSING_REFERENCE: DISPOSITION.PERMANENT,
    UNKNOWN_REFERENCE: DISPOSITION.PERMANENT,

    // ---- INTENT LIFECYCLE ----
    //
    // CONSUMED is the duplicate case and must stay terminal —
    // making it retryable would be an invitation to double
    // credit. EXPIRED and CANCELLED are terminal states of the
    // intent itself, and intents do not un-expire.
    INTENT_EXPIRED: DISPOSITION.PERMANENT,
    INTENT_CONSUMED: DISPOSITION.PERMANENT,
    INTENT_CANCELLED: DISPOSITION.PERMANENT,
    INTENT_NOT_ACTIVE: DISPOSITION.PERMANENT,

    // ---- VALUE ----
    //
    // The event's amount and currency are immutable columns and
    // the intent's are too. A mismatch is arithmetic.
    CURRENCY_MISMATCH: DISPOSITION.PERMANENT,
    AMOUNT_MISMATCH: DISPOSITION.PERMANENT,
    AMOUNT_UNSAFE: DISPOSITION.PERMANENT,

    // ---- COMPLIANCE ----
    //
    // The one that changes. Not because compliance is less
    // serious than the others — because it is a question about
    // NOW, and this row will still be here later.
    COMPLIANCE_NOT_PERMITTED: DISPOSITION.TEMPORARY

});


// ============================================================
// THE COMPLIANCE REFUSALS, INDIVIDUALLY
// ============================================================

/**
 * Every reason CP250's gate can refuse for.
 *
 * All seventeen are TEMPORARY today, and that is a measured
 * result rather than a shrug. Four groups, four different
 * reasons for the same answer:
 *
 *   1. Genuinely time-varying — evidence expires, monitoring
 *      becomes available, a pending check completes, a review
 *      concludes. Asking again later is exactly right.
 *
 *   2. Caller-shape refusals — NOT_AN_OBJECT, UNKNOWN_ACTION,
 *      MISSING_SUBJECT, FORBIDDEN_CONCLUSION. These indicate a
 *      BUG in the calling code, not a fact about the deposit.
 *      A bug gets fixed and deployed, after which the same row
 *      evaluates differently — so the event must survive it.
 *      Marking them permanent would let a deploy-able defect
 *      destroy real deposits.
 *
 *   3. Internal faults — EVALUATION_FAILED, CLOCK_UNAVAILABLE.
 *      Transient by definition.
 *
 *   4. COMPLIANCE_NOT_SATISFIED, the one a reader expects to be
 *      permanent. It is not marked so, and the reason is
 *      recorded rather than assumed: a FAIL means a check ran
 *      and the subject did not pass AT THAT MOMENT. Deciding
 *      that this is forever is a legal determination about a
 *      person, and CP253 measured that no such determination is
 *      available to this platform. `blockedBy` names what would
 *      be needed instead of guessing.
 *
 * None of this makes a refused deposit any more likely to be
 * credited. Every later attempt re-runs the entire gate.
 */
export const COMPLIANCE_REFUSAL_DISPOSITION = Object.freeze({

    // 1. time-varying by construction
    COMPLIANCE_UNAVAILABLE: DISPOSITION.TEMPORARY,
    COMPLIANCE_PENDING: DISPOSITION.TEMPORARY,
    COMPLIANCE_REVIEW_REQUIRED: DISPOSITION.TEMPORARY,
    COMPLIANCE_EXPIRED: DISPOSITION.TEMPORARY,
    MONITORING_UNAVAILABLE: DISPOSITION.TEMPORARY,
    MONITORING_NOT_CLEAR: DISPOSITION.TEMPORARY,
    VERDICT_STALE: DISPOSITION.TEMPORARY,
    JURISDICTION_NOT_ESTABLISHED: DISPOSITION.TEMPORARY,
    DESTINATION_OWNERSHIP_NOT_PROVEN: DISPOSITION.TEMPORARY,

    // 2. caller-shape defects — a bug, not a fact about the row
    NOT_AN_OBJECT: DISPOSITION.TEMPORARY,
    FORBIDDEN_CONCLUSION: DISPOSITION.TEMPORARY,
    UNKNOWN_ACTION: DISPOSITION.TEMPORARY,
    MISSING_SUBJECT: DISPOSITION.TEMPORARY,
    VERDICT_NOT_ISSUED: DISPOSITION.TEMPORARY,

    // 3. internal faults
    EVALUATION_FAILED: DISPOSITION.TEMPORARY,
    CLOCK_UNAVAILABLE: DISPOSITION.TEMPORARY,

    // 4. the one that would need a policy to be permanent
    COMPLIANCE_NOT_SATISFIED: DISPOSITION.TEMPORARY

});

/**
 * Which compliance refusals would become PERMANENT if a policy
 * existed, and what that policy would have to be.
 *
 * Kept as data so the gap is checkable rather than a paragraph
 * somebody remembers. Nothing reads this to make a decision.
 */
export const COMPLIANCE_POLICY_GAPS = Object.freeze({
    COMPLIANCE_NOT_SATISFIED: EXTERNAL_POLICY_REQUIRED,
    MONITORING_NOT_CLEAR: EXTERNAL_POLICY_REQUIRED
});


// ============================================================
// THE DECISION RULE
// ============================================================

const own = (object, key) =>
    (object !== null && typeof object === "object" &&
        Object.prototype.hasOwnProperty.call(object, key))
        ? object[key]
        : undefined;

/**
 * The disposition of one event-level refusal code.
 *
 * Unknown codes are TEMPORARY. That is the fail-safe direction
 * and it is deliberate: an unrecognised refusal means this
 * table has fallen behind the code, and the cost of the two
 * mistakes is not symmetric. Treating a permanent problem as
 * temporary costs at most twelve retries, all of which refuse.
 * Treating a temporary problem as permanent destroys a real
 * deposit, which is the bug CP253 found.
 *
 * It can never cause a credit: only a PASS from the gate does
 * that, and this function is not consulted on the PASS path.
 */
export function dispositionForRefusal(code) {

    if (typeof code !== "string" || code.trim() === "") {
        return DISPOSITION.TEMPORARY;
    }

    // Some refusals carry a colon-suffixed detail —
    // OBSERVATION_REJECTED:NETWORK_UNSUPPORTED. The disposition
    // belongs to the family, not the detail.
    const family = code.split(":")[0].trim();

    const known = own(EVENT_REFUSAL_DISPOSITION, family);

    return known === undefined ? DISPOSITION.TEMPORARY : known;

}

/**
 * The disposition of a whole gate decision.
 *
 * PERMANENT requires EVERY reason to be permanent and at least
 * one reason to exist. A decision refused for one permanent and
 * one temporary reason is TEMPORARY, because the temporary half
 * may resolve and the row deserves the second look.
 *
 * No reasons at all is TEMPORARY: a refusal that cannot say why
 * is not a refusal anybody should act on permanently.
 */
export function dispositionForDecision(decision) {

    const refusals = own(decision, "refusals");

    if (!Array.isArray(refusals) || refusals.length === 0) {
        return DISPOSITION.TEMPORARY;
    }

    const dispositions = refusals.map((entry) => {
        const reason = own(entry, "reason");
        if (typeof reason !== "string") {
            return DISPOSITION.TEMPORARY;
        }
        const known = own(COMPLIANCE_REFUSAL_DISPOSITION, reason);
        return known === undefined ? DISPOSITION.TEMPORARY : known;
    });

    return dispositions.every((d) => d === DISPOSITION.PERMANENT)
        ? DISPOSITION.PERMANENT
        : DISPOSITION.TEMPORARY;

}

/** True when a refusal must leave the event re-evaluable. */
export function isRetryableRefusal(code) {
    return dispositionForRefusal(code) === DISPOSITION.TEMPORARY;
}


// ============================================================
// POSTURE
// ============================================================

/** Derived from the tables, never asserted as a literal. */
export function describeDispositionPosture() {

    const eventValues = Object.values(EVENT_REFUSAL_DISPOSITION);
    const complianceValues =
        Object.values(COMPLIANCE_REFUSAL_DISPOSITION);

    return Object.freeze({

        eventRefusals: eventValues.length,
        eventPermanent: eventValues
            .filter((d) => d === DISPOSITION.PERMANENT).length,
        eventTemporary: eventValues
            .filter((d) => d === DISPOSITION.TEMPORARY).length,

        complianceRefusals: complianceValues.length,
        compliancePermanent: complianceValues
            .filter((d) => d === DISPOSITION.PERMANENT).length,
        complianceTemporary: complianceValues
            .filter((d) => d === DISPOSITION.TEMPORARY).length,

        policyGaps: Object.keys(COMPLIANCE_POLICY_GAPS).length,

        // Restated where a dashboard would read it: a temporary
        // disposition is permission to ask again, and nothing
        // else.
        temporaryMeansRetry: true,
        temporaryMeansCredit: false,
        dispositionCanAuthorize: false
    });

}

export default dispositionForRefusal;
