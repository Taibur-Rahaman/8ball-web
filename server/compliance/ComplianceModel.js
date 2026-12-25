// ============================================================
// COMPLIANCE ELIGIBILITY - CP222
// ============================================================
//
// The boundary that makes this application structurally incapable
// of treating an unverified or ineligible account as eligible for
// real-money activity.
//
// ---- IT CLAIMS NOTHING ABOUT THE LAW ----
//
// No jurisdiction is permitted here. No age is set. No KYC, AML,
// sanctions or geolocation vendor is selected, and none is
// contacted. Nothing in this file has been reviewed by a lawyer,
// and nothing in it should be read as saying the product may
// operate anywhere.
//
// What it does is narrower and checkable: every compliance fact
// starts UNKNOWN, UNKNOWN never means PASS, and the production
// policy is unconfigured - so real-money eligibility is false for
// every account, including one whose every check says VERIFIED.
//
// ---- WHAT CP222 FOUND ----
//
// Nothing. A repository-wide search for kyc, aml, sanctions,
// jurisdiction, geofence, self-exclusion, eligibility and
// compliance over executable production source returned four
// hits, and all four were name-alikes:
//
//   BackupRetentionPolicy.eligible_for_review   backups
//   PayoutProviderContract.COMPLIANCE_REJECTED  a rail's own
//                                               failure code
//   MatchmakingService.eligible                 matchmaking
//   migration 018                               a comment
//
// There was no compliance model, no eligibility check and no
// jurisdiction policy of any kind.
//
// ---- users.country IS NOT A JURISDICTION CONTROL ----
//
// It exists, it is CLIENT-SUPPLIED at registration, and nothing
// anywhere reads it for a decision. It is a profile field. CP222
// does not promote it: a value the account holder typed is not
// evidence of where they may legally play, and treating it as
// such would be worse than having no field at all.
//
// ---- VERIFICATION IS NOT ELIGIBILITY ----
//
// The distinction this file is built around. "KYC = VERIFIED" is
// one fact about one check. Eligibility is a conjunction of
// several independent conditions, and which conditions are
// required is POLICY - which nobody has approved. So the policy
// is a configurable object with a fail-closed default, not a
// hard-coded rule pretending to be law.

/**
 * The result of one compliance check.
 *
 * Five values, and the four that are not PASS are distinct on
 * purpose. "We asked and the answer was no", "we asked and are
 * waiting", "we have not asked" and "a person must look" are four
 * different facts, and collapsing them is how a missing result
 * becomes a clean one.
 */
export const CHECK_STATE = Object.freeze({
    PASS: "PASS",
    FAIL: "FAIL",
    PENDING: "PENDING",
    UNKNOWN: "UNKNOWN",
    REVIEW_REQUIRED: "REVIEW_REQUIRED"
});


/**
 * The ONLY state that may contribute to eligibility.
 *
 * Written as a set of one rather than as `=== "PASS"` so the rule
 * is a value this file states once, and so a future policy that
 * wanted to admit a second state would have to say so here where
 * it is reviewable.
 */
const PASSING = Object.freeze([CHECK_STATE.PASS]);


/**
 * The independent checks an eligibility decision is made from.
 *
 * Each is its own fact with its own state. AML and sanctions are
 * deliberately NOT folded into KYC: they answer different
 * questions, are run by different systems and fail for different
 * reasons, and a single "verified" flag covering all three would
 * make a sanctions hit invisible behind an identity check.
 */
export const CHECK = Object.freeze({
    IDENTITY: "IDENTITY",
    AGE: "AGE",
    AML: "AML",
    SANCTIONS: "SANCTIONS",
    JURISDICTION: "JURISDICTION",
    GEO: "GEO",
    SELF_EXCLUSION: "SELF_EXCLUSION",
    TERMS: "TERMS"
});

/** Every check, in the order a reader most usefully sees them. */
export const ALL_CHECKS = Object.freeze(Object.values(CHECK));


/**
 * The overall answer.
 *
 * INELIGIBLE and UNAVAILABLE are separate: "this account does not
 * qualify" and "this platform cannot decide" are different
 * statements, and today every answer is the second one.
 */
export const ELIGIBILITY = Object.freeze({
    ELIGIBLE: "ELIGIBLE",
    INELIGIBLE: "INELIGIBLE",
    REVIEW_REQUIRED: "REVIEW_REQUIRED",
    UNAVAILABLE: "UNAVAILABLE"
});


/**
 * Client-safe refusal codes.
 *
 * Short, stable, and naming a RULE rather than a finding. A user
 * is never told which screening produced a hit, what a provider
 * said, or that a person is reviewing their case - that is
 * information about an investigation, and it belongs to the
 * operator.
 */
export const ELIGIBILITY_REASON = Object.freeze({
    POLICY_NOT_CONFIGURED: "COMPLIANCE_POLICY_NOT_CONFIGURED",
    VERIFICATION_REQUIRED: "VERIFICATION_REQUIRED",
    NOT_AVAILABLE_IN_REGION: "NOT_AVAILABLE_IN_REGION",
    ACCOUNT_RESTRICTED: "ACCOUNT_RESTRICTED",
    TERMS_ACCEPTANCE_REQUIRED: "TERMS_ACCEPTANCE_REQUIRED",
    DECISION_UNAVAILABLE: "COMPLIANCE_DECISION_UNAVAILABLE"
});


/**
 * Which refusal a failing check is reported as.
 *
 * A Map for the CP167 reason, and deliberately MANY-TO-FEW: four
 * checks collapse into VERIFICATION_REQUIRED because a user does
 * not need to know - and must not be told - which of identity,
 * age, AML or sanctions is the reason they cannot proceed. That
 * would be an oracle for anyone probing which list they are on.
 */
const REASON_FOR = new Map([
    [CHECK.IDENTITY, ELIGIBILITY_REASON.VERIFICATION_REQUIRED],
    [CHECK.AGE, ELIGIBILITY_REASON.VERIFICATION_REQUIRED],
    [CHECK.AML, ELIGIBILITY_REASON.VERIFICATION_REQUIRED],
    [CHECK.SANCTIONS, ELIGIBILITY_REASON.VERIFICATION_REQUIRED],
    [CHECK.JURISDICTION,
        ELIGIBILITY_REASON.NOT_AVAILABLE_IN_REGION],
    [CHECK.GEO, ELIGIBILITY_REASON.NOT_AVAILABLE_IN_REGION],
    [CHECK.SELF_EXCLUSION,
        ELIGIBILITY_REASON.ACCOUNT_RESTRICTED],
    [CHECK.TERMS, ELIGIBILITY_REASON.TERMS_ACCEPTANCE_REQUIRED]
]);


/**
 * The real-money actions this boundary guards.
 *
 * Named so a policy can eventually require different conditions
 * for different actions - depositing and withdrawing are not
 * obviously the same question - without any of them being able to
 * skip the boundary entirely.
 */
export const MONEY_ACTION = Object.freeze({
    DEPOSIT_INTENT: "DEPOSIT_INTENT",
    WITHDRAWAL_CREATE: "WITHDRAWAL_CREATE",
    MATCH_ENTRY: "MATCH_ENTRY",
    TOURNAMENT_ENTRY: "TOURNAMENT_ENTRY",
    // Launch P0 (Lane 8 F1/F2, 2026-12-25): a paid challenge
    // escrows the same USDT as a paid match, and a shop purchase
    // debits the same wallet. Both were reachable with no gate
    // while every action above refused. Named here so neither
    // can skip the boundary; 0-fee challenges and promo/coins
    // purchases never call it.
    CHALLENGE_ENTRY: "CHALLENGE_ENTRY",
    SHOP_PURCHASE: "SHOP_PURCHASE"
});


// ============================================================
// THE PRODUCTION POSTURE
// ============================================================

/**
 * Has an APPROVED compliance policy been established?
 *
 * ---- false, AND NOT A FEATURE FLAG ----
 *
 * The exact counterpart of WITHDRAWAL_SEND_IMPLEMENTED and
 * DEPOSIT_RAIL_IMPLEMENTED. Turning it true is not a switch that
 * enables a route: it is an assertion that legal advice has been
 * taken, a licence obtained where one is required, jurisdictions
 * approved, an age policy set, and KYC, AML, sanctions and
 * geolocation vendors selected, contracted and integrated.
 *
 * It is the LAST step of that work, not the first, and it is a
 * constant in reviewed source rather than an environment variable
 * precisely so it cannot be flipped in a hurry by someone who has
 * done none of it.
 */
export const COMPLIANCE_POLICY_CONFIGURED = false;


/**
 * Jurisdictions approved for real-money activity.
 *
 * ---- EMPTY, AND EMPTY MEANS NOBODY ----
 *
 * Not "unrestricted". The same shape as CP220's network
 * allowlists, for the same reason: a boundary that exists and
 * answers "no" today is safer than one written on the day a
 * decision is made.
 *
 * No country is named here, in either direction. CP214 records
 * licensing and permitted jurisdictions as an unresolved P0, and
 * choosing even one would be a legal claim this repository is not
 * entitled to make.
 */
export const ALLOWED_JURISDICTIONS = Object.freeze([]);


/**
 * The checks the production policy requires.
 *
 * All eight. Not because a law says so - no law has been consulted
 * - but because requiring fewer would be choosing which protection
 * to omit, and that is a decision for whoever approves the policy.
 * A narrower approved policy replaces this; it does not sneak past
 * it.
 */
export const REQUIRED_CHECKS = Object.freeze([...ALL_CHECKS]);


/**
 * How long a compliance decision stays current.
 *
 * null, meaning NO FRESHNESS POLICY HAS BEEN SET. A period is a
 * regulatory question and inventing one would be pretending to an
 * answer. Until it is set, a decision cannot be shown to be
 * current, so evaluation is unavailable - which is the
 * fail-closed direction.
 */
export const DECISION_MAX_AGE_MS = null;


/** Own, enumerable properties only. Never inherited. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


/**
 * Reads one check's state from a compliance record.
 *
 * Anything that is not an own property holding a KNOWN state is
 * UNKNOWN. A prototype cannot supply one, an arbitrary string is
 * not a state, and a missing field is not a pass.
 */
export function readCheck(record, check) {

    const value = own(own(record, "checks"), check);

    if (typeof value === "string" &&
        Object.prototype.hasOwnProperty.call(CHECK_STATE, value)) {

        return value;

    }

    return CHECK_STATE.UNKNOWN;

}


/**
 * Is this jurisdiction approved?
 *
 * Three answers, not two: a jurisdiction nobody has determined is
 * a different fact from one that was determined and is not on the
 * list. Both refuse; only one of them is a decision about the
 * user.
 *
 * `allowlist` is injectable for the same reason CP220's network
 * allowlists are - the acceptance path has to be reachable by a
 * test, or the only observable behaviour is refusal. It cannot
 * alter configuration: no production caller passes one.
 */
export function isAllowedJurisdiction(value, {
    allowlist = ALLOWED_JURISDICTIONS
} = {}) {

    if (typeof value !== "string" || value.trim() === "") {
        return false;
    }

    if (!Array.isArray(allowlist)) {
        return false;
    }

    return allowlist.includes(value.trim().toUpperCase());

}
