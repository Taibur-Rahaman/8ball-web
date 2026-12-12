// ============================================================
// NOWPAYMENTS PAYMENT STATUS MAP (CP390)
// ============================================================
//
// The nine documented payment_status values, each mapped to one
// disposition, with the crediting decision stated per status
// rather than inferred from the name.
//
// ---- THE RULE THE BUSINESS DECISIONS SET ----
//
// CP387: "only provider-confirmed final states credit" and
// "REFUNDED/FAILED/EXPIRED never credit". CP388 added that
// `confirmed` is deliberately NOT auto-creditable.
//
// So exactly ONE status is creditable: `finished`. Everything
// else either waits, is refused, or is held for a human.
//
// ---- WHY `confirmed` DOES NOT CREDIT ----
//
// This is the one that looks wrong and is not.
//
// `confirmed` means the CHAIN has confirmed the transfer to
// NOWPayments. It does not mean NOWPayments has finished settling
// the payment to this platform's account, and the provider's own
// lifecycle continues past it - through `sending` and only then
// to `finished`. Crediting at `confirmed` would credit on an
// intermediate state that can still move, and DepositProviderContract
// says what that costs: "An unfinalised deposit is a deposit that
// can still be reorganised away... the assumption that costs
// money is the optimistic one."
//
// The word "confirmed" is a provider's vocabulary, not a
// guarantee of finality in ours.
//
// ---- WHY AN UNKNOWN STATUS HOLDS RATHER THAN REFUSES ----
//
// A status this map has never seen means the provider changed
// something. Treating it as a refusal would be a decision about
// somebody's money made on the basis of a vocabulary gap, and
// treating it as success is obviously worse. It becomes REVIEW:
// nothing is credited, nothing is discarded, and an operator
// looks at it. That matches the repository's existing
// REVIEW_REQUIRED posture on the withdrawal side.

/**
 * What this platform does about a payment in a given state.
 *
 * CREDITABLE  the provider calls it final and it may, subject to
 *             every other check, become balance
 * PENDING     still moving; expect another IPN; record only
 * REVIEW      a human decides; never credited automatically
 * REFUSED     terminal and will never become balance
 */
export const DISPOSITION = Object.freeze({
    CREDITABLE: "CREDITABLE",
    PENDING: "PENDING",
    REVIEW: "REVIEW",
    REFUSED: "REFUSED"
});


/**
 * The nine documented statuses.
 *
 * UNVERIFIED as a set - see config.js's UNVERIFIED_PROVIDER_FACTS.
 * Listed in the provider's own lower-case spelling, which is the
 * form the IPN is claimed to carry.
 */
export const NOWPAYMENTS_STATUSES = Object.freeze([
    "waiting",
    "confirming",
    "confirmed",
    "sending",
    "partially_paid",
    "finished",
    "failed",
    "refunded",
    "expired"
]);


/**
 * status -> disposition.
 *
 * Every entry carries its reason in the comment beside it,
 * because the next person to read this table will be deciding
 * whether to move one of these into CREDITABLE and should have to
 * argue with a stated reason rather than a bare mapping.
 */
export const STATUS_DISPOSITION = Object.freeze({

    // Nothing has arrived. The address exists and is waiting.
    waiting: DISPOSITION.PENDING,

    // Seen on chain, not yet confirmed to the provider's depth.
    confirming: DISPOSITION.PENDING,

    // Chain-confirmed to the PROVIDER. Not settled to us, and the
    // provider lifecycle continues through `sending`. See header.
    confirmed: DISPOSITION.PENDING,

    // The provider is paying out to our account. Still in flight.
    sending: DISPOSITION.PENDING,

    // Less arrived than was asked for. CP387 says to credit the
    // actual received amount only - but that is a decision about
    // an amount, and this state is not a final one, so it holds.
    // An operator reconciles it against the intent; the platform
    // minimum also still applies, which is precisely the case a
    // part payment is likely to fail.
    partially_paid: DISPOSITION.REVIEW,

    // The only creditable state.
    finished: DISPOSITION.CREDITABLE,

    // Terminal, no funds. CP387: never credits.
    failed: DISPOSITION.REFUSED,

    // Terminal, funds returned to the sender. CP387: never
    // credits. Crediting a refunded payment would pay twice.
    refunded: DISPOSITION.REFUSED,

    // Terminal, the window closed unpaid. CP387: never credits.
    expired: DISPOSITION.REFUSED

});


/**
 * The single creditable status, named once.
 *
 * Exported so a test can assert the count is ONE without
 * re-deriving the rule, and so a future widening has to change a
 * constant that a test is watching.
 */
export const CREDITABLE_STATUSES = Object.freeze(
    NOWPAYMENTS_STATUSES.filter(
        (status) => STATUS_DISPOSITION[status] ===
            DISPOSITION.CREDITABLE)
);


/** Own, enumerable properties only. Never inherited. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


/**
 * The disposition for a provider status.
 *
 * Trimmed and lower-cased before lookup, because case is a
 * spelling detail and a rule nobody wrote down is a rule two call
 * sites implement differently - the reasoning NetworkRegistry
 * gives for normalising explicitly.
 *
 * Anything unrecognised, including a non-string, becomes REVIEW.
 */
export function dispositionFor(status) {

    if (typeof status !== "string") {
        return DISPOSITION.REVIEW;
    }

    const normalised = status.trim().toLowerCase();

    if (normalised === "") {
        return DISPOSITION.REVIEW;
    }

    const disposition = own(STATUS_DISPOSITION, normalised);

    return typeof disposition === "string"
        ? disposition
        : DISPOSITION.REVIEW;

}


/**
 * Is this status the provider's word for "final and paid"?
 *
 * This is the function that feeds `finalised` on the observation,
 * and DepositProviderContract refuses anything where `finalised`
 * is not exactly true. Returning a boolean rather than a
 * truthy value is deliberate: the contract compares with === true.
 */
export function isCreditable(status) {
    return dispositionFor(status) === DISPOSITION.CREDITABLE;
}


/** Is this status terminal - no further IPN should change it? */
export function isTerminal(status) {

    const disposition = dispositionFor(status);

    return disposition === DISPOSITION.CREDITABLE ||
        disposition === DISPOSITION.REFUSED;

}


export default dispositionFor;
