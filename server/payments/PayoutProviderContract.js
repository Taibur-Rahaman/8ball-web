import {
    WITHDRAWAL_STATE
} from "./WithdrawalStateMachine.js";

// Step 406: PAYOUT_ERROR is defined HERE and re-exported by
// payoutProvider.js. It used to live there and be imported
// here; wiring the real provider into payoutProvider.js
// would then form an import cycle (payoutProvider ->
// provider -> contract -> payoutProvider) and the contract's
// top-level PAYOUT_FAILURE would read it before
// initialisation. Same frozen object, same identity for
// every importer, no cycle.
export const PAYOUT_ERROR = Object.freeze({
    NOT_IMPLEMENTED: "PAYOUT_PROVIDER_NOT_IMPLEMENTED"
});

// ============================================================
// THE PAYOUT PROVIDER CONTRACT - A SHAPE, NOT A RAIL
// ============================================================
//
// CP185. What a future adapter must satisfy, written down before
// one exists, so that building it cannot quietly redefine the
// withdrawal lifecycle it plugs into.
//
// ---- IT IS PURE ----
// No database, no network, no wallet, no ledger, no credential,
// no environment read. Every function here takes values and
// returns values. It cannot move money because it cannot reach
// anything that holds any.
//
// ---- IT DEFINES NO SECOND STATE MACHINE ----
// The outcomes below are named for, and map onto,
// WITHDRAWAL_STATE - which is imported rather than restated, so
// the two cannot drift. A provider answer is evidence ABOUT a
// withdrawal; it is never itself a withdrawal state, and nothing
// here performs a transition. WithdrawalStateMachine remains the
// only authority on what may move where, and
// WithdrawalSettlementService remains the only thing that moves
// it.
//
// ---- IT DEFINES NO SECOND ACCOUNTING MODEL ----
// There is no arithmetic in this file. The CP160 model is
// untouched and unreferenced except in prose.
//
// ---- IT SELECTS NOTHING ----
// No provider is named. No network is named. The one place a
// network would go carries NETWORK_UNRESOLVED, which is a
// refusal rather than a default: it is not a chain, it cannot
// become one by configuration, and a request carrying it is
// valid for a MOCK and invalid for a live rail.
//
// ---- WHY A CONTRACT FILE AT ALL ----
// payoutProvider.js declares the three METHODS. It does not
// declare the SHAPES that cross them, and every one of those
// shapes is a place where a real integration could quietly
// disagree with the recovery worker: whether an accepted request
// means paid, whether a timeout means failed, whether a rejection
// is retryable. Those are the decisions that are cheap now and
// expensive after a rail is live.

/**
 * The sentinel a payout network carries until one is chosen.
 *
 * CP183 and CP184 both record PRODUCTION_USDT_NETWORK =
 * UNSELECTED, and CP158 section 6 derived why: the network is not
 * an independent choice, it is a consequence of the provider.
 *
 * This is a refusal, not a default. It is not a chain name, no
 * adapter may treat it as one, and REQUEST_RULES below refuses a
 * live submission that still carries it. Tests use it precisely
 * because it can never be mistaken for a production value.
 */
export const NETWORK_UNRESOLVED = "NETWORK_UNRESOLVED";

/** The only asset this platform holds. GDD section 24. */
export const PAYOUT_ASSET = "USDT";

/**
 * The networks a payout may be SENT on.
 *
 * ---- CP219: EMPTY, AND DELIBERATELY SO ----
 *
 * The exact counterpart of SUPPORTED_DEPOSIT_NETWORKS in
 * config/deposits.js, which has been empty since CP217. The
 * receiving side has refused every chain for two checkpoints; the
 * sending side had no allowlist at all, and would have called a
 * request naming TRON - or any other string - live-submittable.
 *
 * CP214 records the USDT network as an unresolved P0. This is the
 * machine-readable form of that fact on the payout side, and it is
 * EMPTY rather than absent so the boundary exists and answers "no"
 * today instead of being written on the day a chain is picked.
 *
 * TRON, Ethereum, BSC and Polygon appear in this repository only
 * inside comments and inside tests asserting they are ABSENT.
 */
// ---- CLOSED 13 Dec 2026 ~22:28 +06 (Sir's decision: "Payout
// allowlist-ও খালি করুন — payout-ও বন্ধ থাকবে"): the manual rail is
// OFF. The list was ["USDT_TRON"]; it is empty again, so
// isLiveSubmittable() returns false for every input and no payout
// may be sent on any network until live NOWPayments is verified
// (endpoint / API key / IPN). Do NOT re-add a network here without
// Sir deciding so. (History: the manual rail below once named
// USDT_TRON; payouts were carried by operator review —
// WithdrawalReviewService — with the address checked by
// TronAddressValidator, registered at boot by
// registerPayoutValidators.js.)
export const SUPPORTED_PAYOUT_NETWORKS = Object.freeze([]);

/**
 * What a provider may tell us. Five answers, no others.
 *
 * ---- SUBMITTED IS NOT PAID, AND THE GAP IS THE POINT ----
 * SUBMITTED means a rail accepted a request. PAID means value
 * settled on a chain. Between them sit every reason a payout
 * fails after acceptance - insufficient network fee, a rejected
 * broadcast, a compliance hold. An adapter that reports PAID on
 * acceptance would make the platform write a negative WITHDRAW
 * ledger row for money that never left, and the reconciler would
 * agree with it, because the ledger would be internally
 * consistent and externally false.
 *
 * ---- UNKNOWN IS AN ANSWER, AND IT IS NOT FAILED ----
 * It means the rail did not tell us. 012:43-48 is the authority:
 * funds STAY LOCKED, because returning them to a user whose
 * payout may have landed pays twice.
 */
export const PAYOUT_OUTCOME = Object.freeze({
    SUBMITTED: "SUBMITTED",
    PAID: "PAID",
    FAILED: "FAILED",
    UNKNOWN: "UNKNOWN",
    REVIEW_REQUIRED: "REVIEW_REQUIRED"
});

/**
 * Which withdrawal state each outcome is EVIDENCE FOR.
 *
 * Evidence for, never a command to enter. The settlement service
 * still re-locks the row, re-reads its status and refuses
 * anything the state machine forbids. This map exists so an
 * adapter author can see that the vocabularies line up, and a
 * Map for the CP167 reason - a plain object's prototype answers
 * for "constructor".
 */
export const OUTCOME_EVIDENCE_FOR = new Map([
    [PAYOUT_OUTCOME.SUBMITTED, WITHDRAWAL_STATE.SUBMITTED],
    [PAYOUT_OUTCOME.PAID, WITHDRAWAL_STATE.PAID],
    [PAYOUT_OUTCOME.FAILED, WITHDRAWAL_STATE.FAILED],
    [PAYOUT_OUTCOME.UNKNOWN, WITHDRAWAL_STATE.REVIEW_REQUIRED],
    [PAYOUT_OUTCOME.REVIEW_REQUIRED,
        WITHDRAWAL_STATE.REVIEW_REQUIRED]
]);

/**
 * Provider-neutral failure codes.
 *
 * NOT_IMPLEMENTED is re-exported from payoutProvider.js rather
 * than restated, so the refusal the null rail throws and the code
 * this taxonomy names are provably the same string.
 */
export const PAYOUT_FAILURE = Object.freeze({
    NOT_IMPLEMENTED: PAYOUT_ERROR.NOT_IMPLEMENTED,
    UNAVAILABLE: "PAYOUT_PROVIDER_UNAVAILABLE",
    TIMEOUT: "PAYOUT_PROVIDER_TIMEOUT",
    AUTH_FAILED: "PAYOUT_PROVIDER_AUTH_FAILED",
    RATE_LIMITED: "PAYOUT_PROVIDER_RATE_LIMITED",
    INVALID_REQUEST: "PAYOUT_PROVIDER_INVALID_REQUEST",
    DESTINATION_REJECTED: "PAYOUT_PROVIDER_DESTINATION_REJECTED",
    COMPLIANCE_REJECTED: "PAYOUT_PROVIDER_COMPLIANCE_REJECTED",
    UNKNOWN: "PAYOUT_PROVIDER_UNKNOWN"
});

/**
 * The three kinds of failure, which are three different
 * questions about whether money moved.
 *
 *   DETERMINISTIC_REJECTION  the rail refused BEFORE taking the
 *                            request. Nothing was sent, and we
 *                            know it. Safe to treat as terminal.
 *
 *   RETRYABLE                the rail was not reached, or asked
 *                            us to come back. Nothing was sent
 *                            either - but the evidence is weaker,
 *                            so it buys another attempt rather
 *                            than a terminal state.
 *
 *   AMBIGUOUS                we do not know. This is the one that
 *                            matters. A timeout is the canonical
 *                            case: the request may have been
 *                            received, acted on, and the response
 *                            lost.
 */
export const FAILURE_DISPOSITION = Object.freeze({
    DETERMINISTIC_REJECTION: "DETERMINISTIC_REJECTION",
    RETRYABLE: "RETRYABLE",
    AMBIGUOUS: "AMBIGUOUS"
});

/**
 * Code to disposition. A Map, and total over PAYOUT_FAILURE.
 *
 * ---- WHY TIMEOUT IS AMBIGUOUS AND NOT RETRYABLE ----
 * "Retryable" would be an instruction to send again, and sending
 * again after a timeout is how one withdrawal becomes two
 * transfers. A timeout buys a LOOKUP, never a resubmission. That
 * is the whole reason migration 012 wrote SUBMITTING before any
 * rail existed.
 *
 * ---- WHY AUTH_FAILED AND RATE_LIMITED ARE RETRYABLE ----
 * Both are refusals at the door. A request rejected for a bad
 * credential or a quota was not acted on, so nothing is in
 * flight - unlike a timeout, where the door may have opened.
 */
const DISPOSITIONS = new Map([
    [PAYOUT_FAILURE.NOT_IMPLEMENTED,
        FAILURE_DISPOSITION.DETERMINISTIC_REJECTION],
    [PAYOUT_FAILURE.INVALID_REQUEST,
        FAILURE_DISPOSITION.DETERMINISTIC_REJECTION],
    [PAYOUT_FAILURE.DESTINATION_REJECTED,
        FAILURE_DISPOSITION.DETERMINISTIC_REJECTION],
    [PAYOUT_FAILURE.COMPLIANCE_REJECTED,
        FAILURE_DISPOSITION.DETERMINISTIC_REJECTION],

    [PAYOUT_FAILURE.UNAVAILABLE, FAILURE_DISPOSITION.RETRYABLE],
    [PAYOUT_FAILURE.AUTH_FAILED, FAILURE_DISPOSITION.RETRYABLE],
    [PAYOUT_FAILURE.RATE_LIMITED, FAILURE_DISPOSITION.RETRYABLE],

    [PAYOUT_FAILURE.TIMEOUT, FAILURE_DISPOSITION.AMBIGUOUS],
    [PAYOUT_FAILURE.UNKNOWN, FAILURE_DISPOSITION.AMBIGUOUS]
]);

/**
 * How is this failure classified?
 *
 * @param {string} code a PAYOUT_FAILURE value
 * @returns {string|null} a FAILURE_DISPOSITION, or null when the
 *   code is not one this taxonomy knows - which a caller must
 *   treat as AMBIGUOUS, never as a refusal it can act on.
 */
export function dispositionOf(code) {
    return DISPOSITIONS.get(code) || null;
}

/**
 * What outcome may a failure code produce?
 *
 * ---- AN AMBIGUOUS FAILURE MAY NEVER BECOME FAILED ----
 * This function is the rule, in code, rather than a sentence in
 * a comment that an adapter author may not read. There is no
 * branch that returns FAILED for an AMBIGUOUS disposition and no
 * parameter that could select one.
 *
 * An unrecognised code returns UNKNOWN for the same reason: a
 * failure this taxonomy has never seen is not evidence that
 * nothing was sent.
 *
 * @param {string} code a PAYOUT_FAILURE value
 * @returns {string} a PAYOUT_OUTCOME
 */
export function outcomeForFailure(code) {

    const disposition = dispositionOf(code);

    if (disposition === FAILURE_DISPOSITION.DETERMINISTIC_REJECTION) {
        return PAYOUT_OUTCOME.FAILED;
    }

    // RETRYABLE and AMBIGUOUS both mean "we do not have terminal
    // evidence". They differ in what the worker does next -
    // another attempt versus a lookup - and not in what may be
    // written to the row, which is nothing.
    return PAYOUT_OUTCOME.UNKNOWN;

}

// ============================================================
// THE NORMALIZED REQUEST
// ============================================================
//
// ---- AN ADAPTER NEVER SEES A WITHDRAWAL ROW ----
// It sees these seven fields and nothing else. A row carries
// idempotency keys, attempt counters, stamps and a user's whole
// payout history; an adapter needs none of it, and handing it
// over would make every future rail a place where that data can
// leak into someone else's logs.
//
// ---- destinationId, NEVER AN ADDRESS ----
// The request references the immutable destination record by id.
// Resolving that id into whatever a particular rail wants is the
// ADAPTER's job, at the adapter's boundary, from a row it reads
// itself. Migration 013 chose a table over columns precisely so
// the address lives in exactly one place, and CP182c kept the
// address out of `withdrawals` for the same reason.
//
// A client never supplies any of this. userId comes from a
// verified token, amount and destinationId from a validated
// reservation, network and asset from configuration.

/** The fields a payout request carries. Exactly these. */
export const PAYOUT_REQUEST_FIELDS = Object.freeze([
    "operationId",
    "userId",
    "amount",
    "currency",
    "destinationId",
    "network",
    "asset"
]);

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const nonEmpty = (value) =>
    typeof value === "string" && value.trim() !== "";

/**
 * ISO-8601, UTC, millisecond precision, Z suffix.
 *
 * Every timestamp crossing this boundary uses this format and no
 * other. Not epoch numbers, because a number cannot say whether
 * it is seconds or milliseconds and an adapter that guesses wrong
 * is off by a factor of a thousand. Not local time, because a
 * payout is reconciled against a rail in another jurisdiction.
 */
export const TIMESTAMP_FORMAT = "ISO-8601 UTC, e.g. " +
    "2026-01-31T12:00:00.000Z";

const ISO_UTC =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Is this a timestamp this contract accepts? */
export function isContractTimestamp(value) {
    return typeof value === "string" &&
        ISO_UTC.test(value) &&
        !Number.isNaN(Date.parse(value));
}

/**
 * Builds a normalized payout request, or refuses.
 *
 * Pure and total: it reads nothing, writes nothing, and every
 * refusal is a returned value rather than a throw, matching the
 * shape every other service in this repository uses.
 *
 * The returned request is FROZEN. An adapter that mutated its
 * request would be editing the operation identity between the
 * decision to send and the sending.
 *
 * @param {object} input
 * @returns {{valid: boolean, reason?: string, request?: object}}
 */
export function buildPayoutRequest(input) {

    if (!input || typeof input !== "object" ||
        Array.isArray(input)) {

        return {
            valid: false,
            reason: PAYOUT_FAILURE.INVALID_REQUEST
        };

    }

    // ---- operationId IS withdrawals.id ----
    //
    // Not derived from it, not a hash of it, not a second
    // identity that has to be kept in step with it. Migration 012
    // section 6 settled this: one withdrawal, one payout
    // operation, forever. A UUID shape is checked because that is
    // what the column is.
    if (typeof input.operationId !== "string" ||
        !UUID_SHAPE.test(input.operationId)) {

        return {
            valid: false,
            reason: PAYOUT_FAILURE.INVALID_REQUEST
        };

    }

    if (typeof input.userId !== "string" ||
        !UUID_SHAPE.test(input.userId)) {

        return {
            valid: false,
            reason: PAYOUT_FAILURE.INVALID_REQUEST
        };

    }

    // Integer minor units, matching wallets exactly. No float
    // arithmetic crosses this boundary: a rail that quoted an
    // amount as a decimal string is the adapter's problem to
    // convert, at the adapter, where the rail's own precision is
    // known. CP182b recorded that one researched network carries
    // 18 decimals where the others carry 6.
    if (typeof input.amount !== "number" ||
        !Number.isSafeInteger(input.amount) ||
        input.amount <= 0) {

        return {
            valid: false,
            reason: PAYOUT_FAILURE.INVALID_REQUEST
        };

    }

    if (input.currency !== PAYOUT_ASSET ||
        (input.asset !== undefined &&
            input.asset !== PAYOUT_ASSET)) {

        return {
            valid: false,
            reason: PAYOUT_FAILURE.INVALID_REQUEST
        };

    }

    // ---- A REFERENCE, NOT AN ADDRESS ----
    //
    // The only destination field this contract accepts. An input
    // carrying an address, or any other destination shape, is
    // refused rather than ignored - ignoring it would let a
    // caller believe it had been honoured.
    if (typeof input.destinationId !== "string" ||
        !UUID_SHAPE.test(input.destinationId)) {

        return {
            valid: false,
            reason: PAYOUT_FAILURE.DESTINATION_REJECTED
        };

    }

    if (!nonEmpty(input.network)) {

        return {
            valid: false,
            reason: PAYOUT_FAILURE.INVALID_REQUEST
        };

    }

    return {
        valid: true,
        request: Object.freeze({
            operationId: input.operationId,
            userId: input.userId,
            amount: input.amount,
            currency: PAYOUT_ASSET,
            destinationId: input.destinationId,
            network: input.network,
            asset: PAYOUT_ASSET
        })
    };

}

/**
 * May this request be given to a LIVE rail?
 *
 * Separate from validity on purpose. A request carrying
 * NETWORK_UNRESOLVED is perfectly well formed - the mock takes
 * it, and the contract tests depend on that - and it must never
 * reach a rail that can send. This is the function an adapter
 * calls before its first real call, and the reason a test
 * fixture cannot become a production payout by being passed
 * somewhere else.
 */
export function isLiveSubmittable(
    request,
    networks = SUPPORTED_PAYOUT_NETWORKS
) {

    // ---- CP219: THE ALLOWLIST, NOT JUST THE SENTINEL ----
    //
    // This checked only that the network was non-empty and was not
    // NETWORK_UNRESOLVED. So `network: "TRON"` - or "banana" -
    // produced a request this function called live-submittable,
    // while the RECEIVING side (config/deposits.js) refused every
    // network because its allowlist is empty.
    //
    // That asymmetry is the defect. The sentinel stops a request
    // that ADMITS it has no network; it does nothing about one
    // that names a chain nobody approved, which is the case that
    // moves money to somewhere nobody controls.
    //
    // No network is enabled by this change. SUPPORTED_PAYOUT_
    // NETWORKS is empty, so this now returns false for every
    // input - which is the correct posture while no chain has been
    // chosen, and the same answer the deposit side has always
    // given.
    //
    // Injectable for the same reason the deposit allowlist is: the
    // acceptance path has to be reachable by a test, or the only
    // thing a suite can observe is a refusal. Production callers
    // pass nothing; there are none today, and E1 pins that.
    if (!Boolean(request) ||
        !nonEmpty(request.network) ||
        request.network === NETWORK_UNRESOLVED ||
        request.asset !== PAYOUT_ASSET) {

        return false;

    }

    if (!Array.isArray(networks)) {
        return false;
    }

    return networks.includes(
        String(request.network).trim().toUpperCase());

}

// ============================================================
// THE NORMALIZED RESULTS
// ============================================================
//
// ---- RAW PROVIDER DATA IS NOT CARRIED ----
// None of the three shapes has a field for it, and the
// validators below REFUSE unknown keys rather than dropping
// them. A raw payload is a rail's whole response: balances,
// account identifiers, sometimes a beneficiary's name. Carrying
// it would put that in whatever the platform persists next, and
// the platform has no place to put it that is safe.
//
// An adapter may log its own raw response, at its own boundary,
// under its own retention rules. It may not hand it across this
// line.

const SUBMISSION_FIELDS = Object.freeze([
    "outcome", "operationId", "provider", "providerReference",
    // Step 406: optional provider batch identity (the 2FA
    // verify address). Null when the rail has no batch.
    "providerBatchId",
    "submittedAt"
]);

const LOOKUP_FIELDS = Object.freeze([
    "outcome", "operationId", "providerReference", "providerTxId",
    "observedAt", "failureCode"
]);

const STATUS_FIELDS = Object.freeze([
    "outcome", "providerReference", "providerTxId", "observedAt",
    "failureCode"
]);

const onlyKnownKeys = (value, allowed) =>
    Object.keys(value).every((key) => allowed.includes(key));

const validShape = (value, allowed) =>
    Boolean(value) && typeof value === "object" &&
    !Array.isArray(value) && onlyKnownKeys(value, allowed);

/**
 * The answer to submit().
 *
 * outcome is SUBMITTED, FAILED or UNKNOWN. It is NEVER PAID: a
 * rail accepting a request has not settled anything, and this
 * validator refuses the claim rather than trusting an adapter not
 * to make it.
 */
export function validateSubmissionResult(result) {

    if (!validShape(result, SUBMISSION_FIELDS)) {
        return false;
    }

    const allowed = [
        PAYOUT_OUTCOME.SUBMITTED,
        PAYOUT_OUTCOME.FAILED,
        PAYOUT_OUTCOME.UNKNOWN
    ];

    if (!allowed.includes(result.outcome)) {
        return false;
    }

    if (typeof result.operationId !== "string" ||
        !UUID_SHAPE.test(result.operationId)) {
        return false;
    }

    // A rail that accepted the work must say who it is and give
    // back something to reconcile against. A rail that refused or
    // could not be reached owes neither.
    if (result.outcome === PAYOUT_OUTCOME.SUBMITTED) {

        return nonEmpty(result.provider) &&
            nonEmpty(result.providerReference) &&
            isContractTimestamp(result.submittedAt);

    }

    return true;

}

/**
 * The answer to lookup(operationId) - the recovery primitive.
 *
 * ---- PAID REQUIRES BOTH HALVES OF THE RAIL IDENTITY ----
 * A PAID answer without a provider and a transaction id is not
 * something anyone could reconcile against a rail statement, so
 * it is refused here and treated as unknown by the caller. The
 * recovery worker already applies exactly this rule; stating it
 * in the contract means a future adapter cannot weaken it by
 * being asked nicely.
 */
export function validateLookupResult(result) {

    if (!validShape(result, LOOKUP_FIELDS)) {
        return false;
    }

    if (!Object.values(PAYOUT_OUTCOME).includes(result.outcome)) {
        return false;
    }

    if (typeof result.operationId !== "string" ||
        !UUID_SHAPE.test(result.operationId)) {
        return false;
    }

    if (!isContractTimestamp(result.observedAt)) {
        return false;
    }

    if (result.outcome === PAYOUT_OUTCOME.PAID) {

        return nonEmpty(result.providerReference) &&
            nonEmpty(result.providerTxId);

    }

    if (result.outcome === PAYOUT_OUTCOME.FAILED) {
        return nonEmpty(result.failureCode);
    }

    return true;

}

/**
 * The answer to status(providerReference).
 *
 * providerReference is the rail's own identity for a transfer it
 * accepted - the pair payoutProvider.js documents positionally as
 * (provider, providerTxId), carried here as one normalized value
 * so a caller cannot pass them in the wrong order.
 *
 * It has no operationId, deliberately. This is the reconciliation
 * primitive, asked from THEIR side, and a rail that needed our id
 * to answer it would not be reconciling anything.
 */
export function validateStatusResult(result) {

    if (!validShape(result, STATUS_FIELDS)) {
        return false;
    }

    if (!Object.values(PAYOUT_OUTCOME).includes(result.outcome)) {
        return false;
    }

    if (!nonEmpty(result.providerReference) ||
        !isContractTimestamp(result.observedAt)) {
        return false;
    }

    if (result.outcome === PAYOUT_OUTCOME.PAID) {
        return nonEmpty(result.providerTxId);
    }

    return true;

}

/**
 * The three methods an adapter must implement.
 *
 * Restated from payoutProvider.js as an assertable list rather
 * than prose, so a test can check an adapter against it. The
 * names and their meanings are that file's; this adds nothing and
 * changes nothing.
 */
export const PROVIDER_METHODS = Object.freeze([
    "submit",
    "lookup",
    "status"
]);

/** Does this object present the three methods and a posture? */
export function implementsContract(candidate) {

    return Boolean(candidate) &&
        typeof candidate === "object" &&
        typeof candidate.implemented === "boolean" &&
        nonEmpty(candidate.name) &&
        PROVIDER_METHODS.every(
            (method) => typeof candidate[method] === "function");

}

export default buildPayoutRequest;
