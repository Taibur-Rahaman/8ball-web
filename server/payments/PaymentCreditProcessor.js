import WalletService from "../services/WalletService.js";

import DepositWindowRewardService
    from "../services/DepositWindowRewardService.js";

import AffiliateService
    from "../services/AffiliateService.js";

import { hashReference } from "./DepositIntentService.js";

import { OUTCOME } from "./PaymentEventRecovery.js";

import {
    validateObservation,
    matchesIntent
} from "./DepositProviderContract.js";

import {
    evaluateExecution,
    executionPermitted
} from "../compliance/ExecutionComplianceGate.js";

import {
    DISPOSITION,
    dispositionForDecision
} from "./RefusalDisposition.js";

import { SUPPORTED_DEPOSIT_NETWORKS }
    from "../config/deposits.js";
import {
    effectiveDepositNetworks,
    sandboxComplianceBypass
} from "../config/moneyRails.js";

// ============================================================
// PAYMENT CREDIT PROCESSOR - RESOLVE, THEN MOVE THE MONEY
// ============================================================
//
//   payment_events -> deposit_intents -> user -> wallet -> ledger
//
// Runs INSIDE the transaction PaymentEventRecovery already
// opened and inside the claim it already holds. It opens no
// transaction, connects to no pool, and issues no BEGIN, COMMIT
// or ROLLBACK: the sweep owns the transaction and decides its
// fate.
//
// ---- THE BENEFICIARY COMES FROM THE INTENT, NOWHERE ELSE ----
// The only input taken from the event is `reference`, and it is
// used solely to look up a row this server wrote when an
// AUTHENTICATED user asked for it. The user id is read from that
// row. Nothing in the webhook payload can select a payee -
// PaymentEventIngestion never stored one, and this file never
// asks for one.
//
// The reference is hashed before the lookup, so the plaintext is
// compared against nothing and stored nowhere. deposit_intents
// holds only reference_hash.
//
// ---- WHY EVERY REFUSAL IS A RETURN, NOT A THROW ----
// A throw is caught by the sweep and becomes FAILED, which is
// retryable - correct for a database blip, wrong for an expired
// intent. An expired intent will still be expired in five
// minutes, and retrying it forever would fill the sweep with
// events that can never succeed. So a deliberate refusal returns
// REJECT, which the sweep makes terminal, and only genuine
// infrastructure faults are allowed to throw.
//
// ---- WHAT THIS FILE DOES NOT DECIDE ----
// No policy is invented here. The lifetime, the exact-amount
// rule, single-use consumption and the USDT restriction were all
// decided in Stages 1-2 and are encoded in deposit_intents; this
// file reads them and enforces them under a row lock.

// ---- CP252: THE EXECUTION COMPLIANCE GATE, AT STEP 4.5 ----
//
// CP249 measured that nothing in this chain consulted
// compliance. CP251 located the exact position for a gate and
// proved, against a real database, that putting it anywhere
// else breaks something: earlier and an UNAUTHENTICATED event
// reaches a compliance decision; later and the money has
// already moved.
//
// So the gate runs after validateObservation, after the
// reference lookup, after matchesIntent, after the currency and
// amount checks - and immediately before wallet.credit.
//
// ---- IT FAILS CLOSED, AND THAT IS NOT A CHANGE IN PRACTICE ----
//
// The default gate below supplies an EMPTY evidence set,
// because there is nowhere to load evidence from: no compliance
// store exists, and `loadComplianceRecord` returns null for
// every user. CP250's gate therefore answers NOT_AVAILABLE and
// this function refuses.
//
// In production that changes nothing observable, because no
// payment event can exist: PAYMENT_WEBHOOK_SECRET is unset so
// the webhook answers 404, and SUPPORTED_DEPOSIT_NETWORKS is
// empty so a perfect observation is refused anyway. The gate
// sits BEHIND those barriers rather than replacing them.
//
// ---- WHY A DEP AND NOT A SINGLETON ----
//
// `deps` already carries `wallet`, `hash` and `networks`. One
// more entry is the smallest compatible change, and it keeps
// the dependency explicit in the signature rather than hidden
// in module state. No global, no environment flag, no
// test-only branch inside this function.
//
// ---- A CALLER CANNOT SUPPLY A VERDICT ----
//
// The dep returns a DECISION, and the decision is checked with
// `executionPermitted`, which verifies a module-private brand
// inside CP250. An injected gate cannot return `{permitted:
// true}`: it has to produce a genuine decision, which means
// supplying genuine evidence. The anti-forgery property CP248
// and CP250 built therefore reaches production for free.

/**
 * The production execution-compliance gate.
 *
 * Reads no database and makes no request. There is nothing to
 * read: the evidence set is empty because no store exists.
 */
export function productionExecutionGate({ intent, now = Date.now() }) {

    return evaluateExecution({
        action: "DEPOSIT_CREDIT",
        subjectId: String(intent?.user_id ?? ""),
        subjectKind: "INDIVIDUAL",

        // MEASURED, CP250 Phase 2: no table anywhere records a
        // compliance decision, so there is nothing to load and
        // nothing that could have gone stale.
        evidence: [],
        monitoring: undefined
    }, { now });

}

/** Reasons a credit is deliberately refused. Terminal. */
export const REFUSAL = Object.freeze({
    MISSING_REFERENCE: "MISSING_REFERENCE",
    UNKNOWN_REFERENCE: "UNKNOWN_REFERENCE",
    INTENT_EXPIRED: "INTENT_EXPIRED",
    INTENT_CONSUMED: "INTENT_CONSUMED",
    INTENT_CANCELLED: "INTENT_CANCELLED",
    INTENT_NOT_ACTIVE: "INTENT_NOT_ACTIVE",
    CURRENCY_MISMATCH: "CURRENCY_MISMATCH",
    AMOUNT_MISMATCH: "AMOUNT_MISMATCH",
    AMOUNT_UNSAFE: "AMOUNT_UNSAFE",

    // ---- CP218 ----
    //
    // The stored observation did not satisfy the
    // provider-independent contract. The contract's own code is
    // appended after a colon, so failure_reason says WHICH rule
    // refused - NETWORK_UNSUPPORTED and SIGNATURE_NOT_VERIFIED are
    // very different operational facts - without this file having
    // to restate the contract's vocabulary as a second copy that
    // could drift from it.
    OBSERVATION_REJECTED: "OBSERVATION_REJECTED",

    // CP252. Deliberately coarse: it says the execution was not
    // permitted, never which compliance dimension failed. A
    // refusal reason travels into logs and metrics, and "this
    // user is sanctioned" is not a fact this boundary should
    // broadcast. CP222 reached the same conclusion for its
    // client-facing reasons.
    COMPLIANCE_NOT_PERMITTED: "COMPLIANCE_NOT_PERMITTED",

    // The observation was coherent and authentic, but is not the
    // payment this intent was expecting. Separate from the code
    // above because "your event is malformed" and "your event is
    // for a different payment" are answered by different people.
    OBSERVATION_INTENT_MISMATCH: "OBSERVATION_INTENT_MISMATCH"
});

/** Ledger type for a credited external deposit. */
const LEDGER_DEPOSIT = "DEPOSIT";


/**
 * Builds the provider observation from the STORED event row.
 *
 * ---- CP218: THE ROW IS THE ONLY INPUT ----
 *
 * Every field comes from a column migration 019 added or migration
 * 008 already had. No argument, no request, no header, no payload,
 * no environment. That is what makes this re-checkable long after
 * the HTTP request that carried it has gone.
 *
 * `signatureVerified` is read from the row rather than assumed:
 * the route that authenticated the event recorded the fact, and
 * this boundary reads it back. An event written by hand, by an
 * older build, or by a future adapter that forgot, arrives with
 * FALSE and is refused - which is the fail-closed direction.
 */
function observationFromEvent(event) {

    const row = event || {};

    return {
        // The two identities the contract requires. An event whose
        // provider_event_id was never recorded falls back to its
        // external id: 008 has always made external_id mandatory,
        // and a row that names its transaction but not the
        // provider's envelope is still identified.
        providerEventId: row.provider_event_id || row.external_id,
        externalTransactionId: row.external_id,

        observedAsset: row.currency,
        observedNetwork: row.network,
        observedAmountUnits: row.amount,

        // Booleans, strictly. `=== true` so a string "false", a 1
        // or a truthy object cannot assert finality or
        // authentication - the contract compares with === true and
        // this keeps the two ends honest about the same rule.
        finalised: row.finalised === true,
        signatureVerified: row.signature_verified === true
    };

}


/**
 * Maps a contract refusal onto the refusal vocabulary.
 *
 * The contract's codes are already safe to put on the wire - short,
 * uppercase, naming a rule and never a value - so this passes them
 * through and exists to make that decision explicit rather than
 * incidental. A code that ever stopped being safe would be
 * rewritten here, in one place.
 */
function contractRefusal(reason) {
    return REFUSAL.OBSERVATION_REJECTED + ":" + String(reason);
}


/**
 * Maps a non-ACTIVE intent status to its refusal code.
 *
 * Named per status rather than collapsed into one code, because
 * "you already used this" and "you let it lapse" are different
 * facts and an operator reading failure_reason should not have
 * to guess which happened.
 */
function refusalForStatus(status) {

    if (status === "CONSUMED") {
        return REFUSAL.INTENT_CONSUMED;
    }

    if (status === "CANCELLED") {
        return REFUSAL.INTENT_CANCELLED;
    }

    if (status === "EXPIRED") {
        return REFUSAL.INTENT_EXPIRED;
    }

    return REFUSAL.INTENT_NOT_ACTIVE;

}


/**
 * Credits one already-claimed payment event.
 *
 * Signature is the processor contract PaymentEventRecovery
 * defines: (event, client) => { outcome, ... }.
 *
 * @param {object} event - the locked payment_events row
 * @param {object} client - the sweep's pg client, mid-transaction
 * @param {object} [deps] - injectable for tests only
 * @returns {Promise<object>} { outcome, reason?, userId?,
 *                              depositIntentId? }
 */
export async function creditPaymentEvent(event, client, {
    wallet = WalletService,
    hash = hashReference,
    env = process.env,

    // ---- CP218 + Step 406: THE ALLOWLIST ----
    //
    // `undefined` here means the EFFECTIVE allowlist for this
    // process (config/moneyRails.js): the sandbox env list in
    // sandbox mode with the deposit enable flag, otherwise
    // SUPPORTED_DEPOSIT_NETWORKS - which is empty, so every
    // live production caller still refuses every network.
    // Present as a parameter only so the accounting suites can
    // exercise the ACCEPTANCE path against a network that is
    // allowed. A boundary that can only ever be observed refusing
    // has not been shown to be the thing doing the guarding.
    networks = undefined,

    // ---- CP252 ----
    //
    // Defaults to the real gate, which refuses. A caller that
    // omits it gets the production answer; a caller that
    // supplies one still has to produce a genuine CP250
    // decision, because `executionPermitted` checks a brand this
    // file cannot forge either.
    compliance = productionExecutionGate,

    // ---- Decision #13 (2026-12-14): deposit-window skin ----
    //
    // Best-effort reward hook, run after the credit (step 7).
    // Defaults to the real service with the shipped config —
    // disabled, no window — so production grants nothing while
    // deposits are off. Injectable so suites can drive an
    // enabled window and a throwing grant; `now` likewise, so
    // window boundaries are testable without waiting.
    depositWindowReward =
        DepositWindowRewardService.grantForCreditedDeposit
            .bind(DepositWindowRewardService),
    now = Date.now
} = {}) {

    const effectiveNetworks = networks ??
        effectiveDepositNetworks(
            env, SUPPORTED_DEPOSIT_NETWORKS);

    // ========================================================
    // CP218: THE OBSERVATION, BEFORE ANYTHING ELSE
    // ========================================================
    //
    // ---- WHY HERE AND NOT ONLY AT THE ROUTE ----
    //
    // CP217 found the contract had no production caller. Wiring it
    // into the webhook route alone would not have fixed that: an
    // event is inserted once and credited later, by a recovery
    // sweep, after a crash, possibly in another process, and by
    // whatever adapter exists on that day. The route that
    // authenticated it is long gone by then.
    //
    // So the contract is enforced HERE, at the durable boundary
    // where a stored row becomes money, over the STORED columns.
    // Nothing in this function reads a request, a header or a
    // payload.
    //
    // ---- WHY IT IS FIRST ----
    //
    // It needs no database access, so running it ahead of the
    // reference lookup costs nothing and avoids an oracle: an
    // event that was never authenticated must not be able to learn
    // whether a reference exists by observing which refusal it
    // gets.
    //
    // matchesIntent cannot run here - it needs the locked intent
    // row - so it runs at step 4, still before any money moves.
    // That split is the contract's own: validateObservation asks
    // "is this a coherent authentic claim", matchesIntent asks "is
    // it the payment we were expecting".
    //
    // ---- LOCK ORDER IS UNCHANGED ----
    //
    // payment_events -> deposit_intents -> wallets, exactly as
    // before. This step takes no lock at all, so it cannot invert
    // anything.
    const checked = validateObservation(
        observationFromEvent(event),
        { networks: effectiveNetworks });

    if (!checked.valid) {

        return {
            outcome: OUTCOME.REJECT,
            reason: contractRefusal(checked.reason)
        };

    }

    const observation = checked.observation;

    // ---- 1. the claimed reference ----
    //
    // Ingestion refuses an event without one, so this is a
    // belt-and-braces guard against a row written before Stage 3
    // or by hand.
    if (typeof event.reference !== "string" ||
        event.reference.trim() === "") {

        return {
            outcome: OUTCOME.REJECT,
            reason: REFUSAL.MISSING_REFERENCE
        };

    }

    // ---- 2. resolve, under a lock, by HASH ----
    //
    // FOR UPDATE and not SKIP LOCKED: if another worker holds
    // this intent we must WAIT and then observe what it did,
    // because skipping would let two events both believe the
    // intent was free. The event lock upstream already used SKIP
    // LOCKED for the opposite reason - there, another worker
    // holding it means there is nothing for us to do.
    //
    // Lock order is payment_events -> deposit_intents -> wallets,
    // matching TournamentService.register and
    // MatchSettlementService: the domain row first, the wallet
    // last. Taking them in any other order here would introduce
    // the only deadlock this system could have.
    //
    // `expires_at <= NOW()` is evaluated by PostgreSQL inside
    // this transaction rather than against a JavaScript clock, so
    // the expiry decision is made at the same instant as the lock
    // and cannot drift.
    const found = await client.query(
        `
        SELECT
            id,
            user_id,
            status,
            currency,
            amount,
            provider,
            provider_payment_id,
            network,
            expires_at,
            (expires_at <= NOW()) AS is_expired
        FROM deposit_intents
        WHERE reference_hash = $1
        FOR UPDATE
        `,
        [hash(event.reference)]
    );

    if (found.rows.length === 0) {

        return {
            outcome: OUTCOME.REJECT,
            reason: REFUSAL.UNKNOWN_REFERENCE
        };

    }

    const intent = found.rows[0];

    // ---- 3. it must still be spendable ----
    if (intent.status !== "ACTIVE") {

        return {
            outcome: OUTCOME.REJECT,
            reason: refusalForStatus(intent.status)
        };

    }

    if (intent.is_expired) {

        return {
            outcome: OUTCOME.REJECT,
            reason: REFUSAL.INTENT_EXPIRED
        };

    }

    // ---- 4. the payment must be the one that was intended ----
    //
    // Exact binding, as approved in Stage 2: no tolerance, no
    // partial payment, no automatic overpayment. A mismatch is a
    // deliberate refusal, never a credit of the smaller figure.
    //
    // Compared as BigInt so a value beyond 2^53 cannot be made
    // equal to a different one by rounding. No floating point is
    // involved at any point.
    if (String(event.currency) !== String(intent.currency)) {

        return {
            outcome: OUTCOME.REJECT,
            reason: REFUSAL.CURRENCY_MISMATCH
        };

    }

    if (BigInt(event.amount) !== BigInt(intent.amount)) {

        return {
            outcome: OUTCOME.REJECT,
            reason: REFUSAL.AMOUNT_MISMATCH
        };

    }

    // ---- 4b. CP218: THE CONTRACT, AGAINST THE LOCKED ROW ----
    //
    // The second half of the split. validateObservation has
    // already established that this is a coherent, authentic,
    // finalised claim; matchesIntent decides whether it is the
    // payment THIS intent was expecting - asset, network and
    // amount, compared against a row nobody else can be modifying,
    // because it is held FOR UPDATE.
    //
    // ---- WHY AFTER THE TWO CHECKS ABOVE AND NOT INSTEAD ----
    //
    // The currency and amount comparisons above predate CP218 and
    // are not removed. They are cheap, they name their own
    // refusals, and every existing suite pins those codes.
    // matchesIntent is additive and strictly stronger: it also
    // compares the NETWORK, which nothing above can, and it is the
    // check a future adapter's tests will be written against.
    //
    // Two comparisons of the same fact is not duplication worth
    // removing here. It is the same reasoning as the guard on
    // `intent.status` inside the UPDATE below, which the row lock
    // already makes safe: the redundant one is what makes a future
    // edit that deletes the other fail loudly.
    //
    // ---- STILL BEFORE ANY MONEY ----
    //
    // Nothing above this line has written anything. The credit is
    // the next step, and it cannot be reached with a mismatch.
    const agreement = matchesIntent(observation, intent);

    if (!agreement.match) {

        return {
            outcome: OUTCOME.REJECT,
            reason: REFUSAL.OBSERVATION_INTENT_MISMATCH + ":"
                + String(agreement.reason)
        };

    }

    // WalletService.credit takes a JS number. Anything past
    // 2^53 has already lost precision by the time it is one, so
    // it is refused rather than credited approximately. Both
    // Stage 1-2 and Stage 3 validate against this bound on the
    // way in, so reaching it means a row was written by hand.
    // ---- PROVIDER PAYMENT BINDING (Step 369) ----
    //
    // openDeposit() binds provider/provider_payment_id/network
    // when the provider payment is opened, but until now credit
    // never READ that binding: the SELECT above did not fetch
    // it, so matchesIntent()'s network check compared against
    // undefined and skipped, and nothing compared the event's
    // external_id with the payment the intent was opened for.
    // A signed finalised event naming this intent's reference
    // but a DIFFERENT provider payment (or network) could
    // therefore consume it on amount+currency alone.
    //
    // Rules, all inside the claim transaction with the intent
    // row locked FOR UPDATE:
    //   * bound provider/payment/network must agree exactly -
    //     disagreement is a terminal mismatch refusal;
    //   * an UNBOUND intent (provider create was indeterminate,
    //     or a legacy intent) is bound here, at credit, from
    //     the signature-verified, allowlist-validated
    //     observation - but only if no other intent already
    //     holds that (provider, provider_payment_id); that
    //     conflict is also a terminal refusal, never a steal;
    //   * the bind UPDATE runs BEFORE wallet.credit, and the
    //     unique index idx_deposit_intents_provider_payment is
    //     the race backstop: a concurrent bind of the same
    //     payment to another intent makes this throw, the claim
    //     rolls back to its savepoint (no money moved), records
    //     FAILED, and the retry then sees the binding and
    //     refuses terminally.
    const boundProvider =
        typeof intent.provider === "string" &&
        intent.provider.trim() !== ""
            ? intent.provider.trim().toUpperCase()
            : null;

    const eventProvider =
        typeof event.provider === "string"
            ? event.provider.trim().toUpperCase()
            : "";

    if (boundProvider !== null && boundProvider !== eventProvider) {

        return {
            outcome: OUTCOME.REJECT,
            reason: REFUSAL.OBSERVATION_INTENT_MISMATCH +
                ":PROVIDER_MISMATCH"
        };

    }

    const boundPaymentId =
        typeof intent.provider_payment_id === "string" &&
        intent.provider_payment_id.trim() !== ""
            ? intent.provider_payment_id.trim()
            : null;

    if (boundPaymentId !== null &&
        boundPaymentId !== observation.externalTransactionId) {

        return {
            outcome: OUTCOME.REJECT,
            reason: REFUSAL.OBSERVATION_INTENT_MISMATCH +
                ":PROVIDER_PAYMENT_MISMATCH"
        };

    }

    if (boundPaymentId === null) {

        const heldElsewhere = await client.query(
            `
            SELECT id
            FROM deposit_intents
            WHERE provider = $1
            AND provider_payment_id = $2
            AND id <> $3
            LIMIT 1
            `,
            [
                eventProvider,
                observation.externalTransactionId,
                intent.id
            ]
        );

        if (heldElsewhere.rows.length > 0) {

            return {
                outcome: OUTCOME.REJECT,
                reason: REFUSAL.OBSERVATION_INTENT_MISMATCH +
                    ":PROVIDER_PAYMENT_BOUND_ELSEWHERE"
            };

        }

    }

    const amount = Number(intent.amount);

    if (!Number.isSafeInteger(amount) || amount <= 0) {

        return {
            outcome: OUTCOME.REJECT,
            reason: REFUSAL.AMOUNT_UNSAFE
        };

    }

    // ---- 4.5 THE EXECUTION COMPLIANCE GATE ----
    //
    // Every payment control has now run: the observation was
    // authenticated and coherent, the reference resolved to an
    // intent this server wrote, the intent is locked and ACTIVE,
    // the currency and amount match, and the amount is a safe
    // positive integer.
    //
    // Only now is it safe to ask a question about the PERSON.
    // Asking earlier would let an unauthenticated event reach a
    // compliance decision and learn something from the answer.
    //
    // A refusal here is a REJECT and not a throw, for the reason
    // this file already gives: a compliance state that refuses
    // now will refuse again in five minutes, so retrying forever
    // would fill the sweep with events that can never succeed.
    //
    // A gate that THROWS is different - that is an unknown
    // state, not a refusal, and unknown must never become a
    // credit. It is allowed to propagate and become FAILED,
    // which is retryable.
    // Step 406: the triple-gated sandbox bypass
    // (config/moneyRails.js). Sandbox mode + deposit enable
    // flag + bypass flag, all literal, or the CP250 gate
    // below decides exactly as before. It cannot apply in
    // live mode. A bypassed credit is logged by code so a
    // sandbox credit is never mistaken for a compliance-
    // permitted live credit in the evidence trail.
    const sandboxBypass =
        compliance === productionExecutionGate &&
        sandboxComplianceBypass(env, "deposit");

    const decision = sandboxBypass
        ? null
        : await compliance({ event, intent });

    if (sandboxBypass) {
        console.log(
            "[payments] SANDBOX_COMPLIANCE_BYPASS credit " +
            "attempt (fake sandbox USDT, test user only)");
    }

    if (!sandboxBypass && !executionPermitted(decision)) {

        // ---- CP254: A COMPLIANCE REFUSAL IS NOT A REJECTION ----
        //
        // This used to return OUTCOME.REJECT unconditionally,
        // which the sweep writes as REJECTED — terminal, never
        // selected again. CP253 measured the consequence: a
        // deposit refused while compliance was unavailable could
        // never be credited afterwards, even once evidence
        // existed. Money received, nothing consumed, no way back.
        //
        // The nine refusals above this line stay REJECT, and
        // that is deliberate rather than untouched: each is a
        // property of the STORED ROW — signature, network,
        // asset, amount, reference, intent state — fixed at
        // ingestion and never updated. Re-evaluating them is
        // arithmetic on unchanging inputs, so retrying could
        // only burn attempts.
        //
        // Compliance is a question about an INSTANT. So the
        // disposition is derived from the decision's own
        // refusal reasons, and a temporary one leaves the event
        // FAILED — which the sweep already re-selects and which
        // already permits FAILED -> CREDITED.
        //
        // ---- THIS IS NOT A WEAKENING ----
        //
        // TEMPORARY means "ask again", never "allow". The next
        // attempt re-runs this entire function from the stored
        // row: observation, reference, intent lock, amount, and
        // the full gate against evidence current at THAT
        // instant. No decision is carried forward, nothing is
        // cached, and the CP250 TOCTOU property is untouched.
        const disposition = dispositionForDecision(decision);

        return {
            outcome: disposition === DISPOSITION.PERMANENT
                ? OUTCOME.REJECT
                : OUTCOME.FAIL,

            // Unchanged. The reason names the control; the
            // STATUS carries the disposition. Keeping one stable
            // code means CP252's attribution assertions still
            // say what they said.
            reason: REFUSAL.COMPLIANCE_NOT_PERMITTED
        };

    }

    // ---- 5. move the money, on the SWEEP'S client ----
    //
    // Passing `client` is what keeps the balance, the ledger row,
    // the intent and the event in one transaction. Stage 4
    // guarantees credit() will not connect to the pool, will not
    // BEGIN, and will not COMMIT or ROLLBACK when given a client.
    //
    // provider and external_id carry the payment identity into
    // the ledger, where migration 007's unique index is the final
    // backstop: a second credit for one external payment raises
    // 23505, which unwinds this entire transaction rather than
    // paying twice.
    //
    // reference_id is the EVENT id - the existing meaning of that
    // column for a row that has one. The deposit reference is not
    // put there; it is a correlation token, not a ledger key.
    // Bind (or confirm) provider/payment/network at credit:
    // after compliance, immediately before the money moves,
    // in this same transaction. See binding rules above.
    const bound = await client.query(
        `
        UPDATE deposit_intents
        SET provider = COALESCE(provider, $2),
            provider_payment_id =
                COALESCE(provider_payment_id, $3),
            network = COALESCE(network, $4),
            updated_at = NOW()
        WHERE id = $1
        AND status = 'ACTIVE'
        `,
        [
            intent.id,
            eventProvider,
            observation.externalTransactionId,
            observation.observedNetwork
        ]
    );

    if (bound.rowCount !== 1) {

        throw new Error(
            `Deposit intent ${intent.id} changed status while ` +
            "locked; refusing to credit."
        );

    }

    // Step410: deposit credit is CASH-only (WalletService.credit
    // writes available_balance + a CASH ledger row; the bonus
    // account is never credited by a deposit).
    await wallet.credit(
        intent.user_id,
        amount,
        LEDGER_DEPOSIT,
        event.id,
        "External deposit credited.",
        {
            client,
            provider: event.provider,
            externalId: event.external_id
        }
    );

    // ---- 6. consume the intent, exactly once ----
    //
    // Guarded on status even though the row is held FOR UPDATE.
    // The lock makes the read-modify-write safe; the guard makes
    // the STATEMENT self-describing, so a future edit that moved
    // this out from under the lock would fail loudly instead of
    // silently double-spending.
    //
    // rowCount 0 here means something changed the intent between
    // the SELECT and now, which the lock should make impossible.
    // It throws rather than returning REJECT because it is an
    // invariant violation, not a business refusal - and a throw
    // becomes FAILED, which is retryable, which is the right
    // answer for a state nobody understands.
    const consumed = await client.query(
        `
        UPDATE deposit_intents
        SET status = 'CONSUMED',
            consumed_at = NOW(),
            updated_at = NOW()
        WHERE id = $1
        AND status = 'ACTIVE'
        `,
        [intent.id]
    );

    if (consumed.rowCount !== 1) {

        throw new Error(
            `Deposit intent ${intent.id} changed status while ` +
            "locked; refusing to credit."
        );

    }

    // ---- 7. decision #13: time-window deposit reward skin ----
    //
    // Only here — after wallet.credit and intent consumption,
    // inside the sweep's transaction — is a deposit actually
    // credited, so only here may the reward look at it. An
    // intent, an observation or a refused event never reaches
    // this line.
    //
    // Best-effort behind a SAVEPOINT, the ChallengeService
    // rating-hook pattern: a reward fault (database error,
    // grant refused) rolls back only the reward's claim+grant;
    // the credit above is outside the savepoint and commits
    // regardless. A reward failure must never roll back a
    // deposit credit. With the shipped config (disabled, no
    // window) the service refuses before any query, so this
    // costs one savepoint per credit and grants nothing while
    // deposits are off.
    let reward = null;

    await client.query("SAVEPOINT deposit_window_reward");

    try {

        reward = await depositWindowReward(client, {
            userId: intent.user_id,
            paymentEventId: event.id,
            depositIntentId: intent.id,
            amountUnits: amount,
            now: now()
        });

        await client.query("RELEASE SAVEPOINT deposit_window_reward");

    } catch {

        await client.query(
            "ROLLBACK TO SAVEPOINT deposit_window_reward");
        await client.query("RELEASE SAVEPOINT deposit_window_reward");

        reward = { granted: false, reason: "REWARD_FAILED" };

    }

    // ---- 8. affiliate tracking (plan §7) ----
    //
    // Same shape as the reward above: only a CREDITED deposit
    // records a deposit event, behind its own SAVEPOINT, so a
    // tracking fault can never roll back the credit. The
    // payment event id is the reference, making a retried
    // sweep record nothing twice. Deposits are OFF today, so
    // this simply does not fire until they are enabled.
    await AffiliateService.recordAffiliateEventGuarded(client, {
        inTransaction: true,
        referredUserId: intent.user_id,
        kind: "deposit",
        amountUnits: amount,
        referenceId: event.id
    });

    // The sweep writes the event's terminal state - it owns the
    // event state machine. This hands it the two facts only
    // resolution knows.
    return {
        outcome: OUTCOME.CREDIT,
        userId: intent.user_id,
        depositIntentId: intent.id,
        depositWindowReward: reward
    };

}


export default creditPaymentEvent;
