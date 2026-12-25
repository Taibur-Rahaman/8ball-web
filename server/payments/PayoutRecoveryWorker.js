import pool from "../config/database.js";

import {
    resolveProvider,
    PAYOUT_ERROR
} from "./payoutProvider.js";

import { WITHDRAWAL_STATE } from "./WithdrawalStateMachine.js";

import {
    SUPPORTED_PAYOUT_NETWORKS
} from "./PayoutProviderContract.js";
import { effectivePayoutNetworks }
    from "../config/moneyRails.js";

// ============================================================
// PAYOUT RECOVERY - IT ASKS, IT NEVER SENDS
// ============================================================
//
// CP180.3. After a crash, a withdrawal can be sitting in
// SUBMITTING or SUBMITTED with no idea whether money left. This
// worker is the only thing that resolves that, and the only
// question it is allowed to ask is:
//
//     what happened to operation <withdrawals.id>?
//
// ---- IT NEVER SUBMITS ----
// There is no call to provider.submit() anywhere in this file,
// and the test suite asserts that by handing the worker a rail
// whose submit() records every invocation - it is never touched.
// "If the status is unknown, send another one" is the single
// worst thing a payout recovery loop can do, and the reason
// migration 012 wrote the SUBMITTING state before any rail
// existed: the claim is committed BEFORE the call, so a crash
// mid-call is distinguishable from a crash before it.
//
// ---- WHAT IT DOES WITH EACH ANSWER ----
//
//   PAID      the rail confirms the transfer, with its own
//             identifier -> settle. One negative WITHDRAW row.
//   FAILED    the rail confirms nothing was sent -> release the
//             locked funds.
//   UNKNOWN   the rail cannot say -> REVIEW_REQUIRED, where the
//             funds STAY LOCKED and a human decides. Returning
//             them to a user whose payout may have landed pays
//             twice (012:43-48).
//
// A THROWN error is none of those. A rail that is unreachable has
// not said "unknown" - it has said nothing, and the row is left
// exactly as it was for the next sweep. Turning a timeout into
// REVIEW_REQUIRED would manufacture human work out of a network
// blip, and REVIEW_REQUIRED is resolvable only by an operator.
//
// ---- WHY IT IS INERT TODAY ----
// resolveProvider() returns the refusal while
// WITHDRAWAL_SEND_IMPLEMENTED is false, and this worker checks
// that BEFORE claiming anything. With no rail it claims no row,
// increments no counter and touches no wallet: it reports that
// there is nothing to ask and returns.
//
// That is deliberately not "call lookup() and see it throw". Every
// withdrawal would consume an attempt for a fact about
// configuration, and a rail that does not exist has not failed to
// answer - it was never asked.

/** How many rows one sweep may claim. Matches 008's recovery. */
export const PAYOUT_RECOVERY_LIMIT = 20;

/**
 * How long a row must have sat before recovery touches it.
 *
 * A withdrawal that entered SUBMITTING two seconds ago is
 * probably still being submitted by a live process. Sweeping it
 * immediately would race the very code that owns it, so recovery
 * waits - the same reason PaymentEventRecovery has a grace.
 */
export const PAYOUT_RECOVERY_GRACE_MS = 5 * 60_000;

/**
 * How many automatic attempts one payout gets before a human is
 * asked instead. CP181a, finding F-3.
 *
 * ---- WHERE 12 COMES FROM ----
 * Not chosen for its own sake. The grace above is five minutes,
 * so a row that keeps failing is asked about at most twelve times
 * an hour; twelve attempts is therefore ONE HOUR of automatic
 * retrying before the question is handed over. That is long
 * enough to ride out a rail outage or a deploy and short enough
 * that a genuinely stuck payout reaches a person the same
 * morning it broke.
 *
 * The two sibling constants are the only other tuning in this
 * design (limit 20, grace 5min, both mirroring
 * PaymentEventRecovery), and neither defines a maximum - which is
 * exactly the gap CP181 recorded. This derives from the interval
 * that already exists rather than adding a third dial.
 *
 * ---- WHY NOT AN ENVIRONMENT VARIABLE ----
 * A payout that has failed twelve times is a money incident, and
 * how many times to retry before escalating is a policy decision,
 * not a deployment detail. An env var would let it be raised in a
 * hurry at 3am - precisely when nobody should be quietly
 * extending automatic retries on an unresolved payout.
 *
 * ---- WHAT REACHING IT MEANS ----
 * REVIEW_REQUIRED, where the funds STAY LOCKED. It does not mean
 * FAILED: releasing on "we gave up asking" would return money to
 * a user whose transfer may have landed. 012:43-48 is the
 * authority for that, and this respects it.
 */
export const PAYOUT_MAX_ATTEMPTS = 12;

/**
 * The only two states recovery may touch.
 *
 * RESERVED is excluded because nothing has been submitted, so
 * there is nothing to look up; it is the submit path's business,
 * which does not exist yet. PAID, FAILED and CANCELLED are
 * terminal. REVIEW_REQUIRED is excluded because it is resolved by
 * a person and sweeping it would take the decision away from
 * them - which is also why 012's queue index omits it.
 */
export const RECOVERABLE_STATES = Object.freeze([
    WITHDRAWAL_STATE.SUBMITTING,
    WITHDRAWAL_STATE.SUBMITTED
]);

/** What a rail may answer. Anything else is treated as UNKNOWN. */
export const LOOKUP_STATUS = Object.freeze({
    PAID: "PAID",
    FAILED: "FAILED",
    UNKNOWN: "UNKNOWN"
});

/** Stable codes. Safe to log. */
export const RECOVERY_OUTCOME = Object.freeze({
    NO_PROVIDER: "PAYOUT_PROVIDER_NOT_IMPLEMENTED",

    // ---- CP221 ----
    //
    // A rail exists and says it can send, but no chain it could
    // send on has been approved. CP220 built
    // SUPPORTED_PAYOUT_NETWORKS for exactly this question and left
    // it empty; the worker had no reason to consult it while the
    // provider gate refused first, so it never did.
    //
    // Distinct from NO_PROVIDER because they are two different
    // pieces of missing external work, finished by two different
    // people at two different times - and an operator reading a
    // sweep summary needs to know WHICH one is outstanding.
    NO_NETWORK: "PAYOUT_NETWORK_NOT_CONFIGURED",

    SETTLED: "SETTLED",
    RELEASED: "RELEASED",
    REVIEW: "REVIEW_REQUIRED",
    UNRESOLVED: "UNRESOLVED",
    SKIPPED: "SKIPPED"
});

const nonEmpty = (value) =>
    typeof value === "string" && value.trim() !== "";

/**
 * One pass of the recovery sweep.
 *
 * ---- THE CLAIM IS COMMITTED BEFORE THE LOOKUP ----
 * Claiming and asking are two transactions on purpose. The claim
 * takes FOR UPDATE SKIP LOCKED, bumps attempt_count and
 * last_attempt_at, and COMMITS. Only then is the rail called.
 *
 * Holding a row lock across an external call would be the
 * classic mistake: a slow rail would pin the row - and, through
 * it, anything waiting on that row - for the length of a network
 * timeout. Committing first also means the attempt is RECORDED
 * even if the process dies during the call, which is what stops a
 * permanently failing row being retried forever at the front of
 * the queue.
 *
 * The cost is that the state may move between claim and
 * transition. That is handled rather than prevented:
 * transitionWithdrawal re-locks the row and re-reads its status,
 * so a row that became terminal in the gap is refused there.
 *
 * ---- ORDERING ----
 * (attempt_count, reserved_at) ASC, exactly the index 012 built
 * for it. Least-tried first so a row that keeps failing cannot
 * starve the queue behind it, then oldest first within a tier.
 *
 * @param {object} [options]
 * @param {object} [options.db]
 * @param {number} [options.limit]
 * @param {number} [options.graceMs]
 * @param {object} [options.provider] - INJECTABLE FOR TESTS ONLY.
 *   Production takes resolveProvider(), which cannot return
 *   anything that sends while the capability gate is false. The
 *   same idiom PaymentCreditProcessor uses for `wallet` and
 *   reapPaymentEvents for `process`.
 * @param {Function} [options.transition] - injectable for tests
 * @param {number} [options.maxAttempts] - INJECTABLE FOR TESTS
 *   ONLY, so a ceiling can be reached in a test without twelve
 *   round trips. Production takes PAYOUT_MAX_ATTEMPTS, which is
 *   a constant in this file and reads no environment: there is no
 *   deployment in which this number is larger.
 * @returns {Promise<object>} counts only. No user id, no amount.
 */
export async function reapPayouts({
    db = pool,
    limit = PAYOUT_RECOVERY_LIMIT,
    graceMs = PAYOUT_RECOVERY_GRACE_MS,
    provider = resolveProvider(),
    transition = null,
    maxAttempts = PAYOUT_MAX_ATTEMPTS,

    // CP221 + Step 406. The approved chains. Defaulted to the
    // EFFECTIVE list (sandbox env list in sandbox mode with
    // the payout flag; otherwise CP220's real, empty live
    // allowlist); injectable for the same reason `provider`
    // is, so the acceptance path is reachable by a test.
    networks = undefined,
    env = process.env
} = {}) {

    if (networks === undefined) {
        networks = effectivePayoutNetworks(
            env, SUPPORTED_PAYOUT_NETWORKS);
    }

    const summary = {
        claimed: 0,
        settled: 0,
        released: 0,
        review: 0,
        unresolved: 0,
        skipped: 0,
        // How many rows this sweep handed to a human because they
        // reached the ceiling with nothing resolved. A subset of
        // `review`, counted separately so "the rail is slow" and
        // "we have stopped asking" are distinguishable in a log.
        escalated: 0,
        providerImplemented: provider.implemented === true
    };

    // ---- FAIL CLOSED, AND CLAIM NOTHING ----
    //
    // No rail means no question to ask. Returning here rather
    // than calling lookup() and catching the refusal is the
    // difference between "we have not asked" and "we asked and it
    // failed" - only the second should ever cost an attempt.
    if (!summary.providerImplemented) {

        summary.outcome = RECOVERY_OUTCOME.NO_PROVIDER;

        return summary;

    }

    // ---- CP221: AND NO CHAIN MEANS NO QUESTION EITHER ----
    //
    // The same reasoning one guard down. A rail that says it can
    // send, on a chain nobody has approved, is a half-built
    // capability - which is the state most likely to move money by
    // accident. CP220's allowlist is the machine-readable form of
    // "the network is an unresolved P0", and it is empty.
    //
    // Claims nothing and costs no attempt, for the same reason:
    // this is a fact about CONFIGURATION, not about a payout. A
    // row must never be marched toward its ceiling because an
    // operator has not finished choosing a chain.
    //
    // Injectable allowlist, defaulted to the real, empty one. No
    // production caller passes one - server.js calls reapPayouts
    // with a label and nothing else - and
    // PayoutRecoveryWiringTest W4 pins that.
    if (!Array.isArray(networks) || networks.length === 0) {

        summary.outcome = RECOVERY_OUTCOME.NO_NETWORK;

        return summary;

    }

    const move = transition || (await import(
        "../wallet/WithdrawalSettlementService.js"
    )).transitionWithdrawal;

    const claimed = await claimBatch({
        db,
        limit,
        graceMs,
        maxAttempts
    });

    summary.claimed = claimed.length;

    for (const row of claimed) {

        // ---- PAST THE CEILING: HANDED OVER, NEVER ASKED ----
        //
        // A row the claim marked `askable: false` is one that
        // reached the ceiling in an earlier sweep that died before
        // it could escalate. It is finished with the rail: no
        // lookup, no attempt, straight to a person. This is the
        // branch that makes "NO extra provider call after the
        // ceiling" true even across a crash.
        if (row.askable === false) {

            const escalation = await escalateExhausted(move, row);

            if (escalation === RECOVERY_OUTCOME.REVIEW) {
                summary.review += 1;
                summary.escalated += 1;
            } else {
                summary.skipped += 1;
            }

            continue;

        }

        let answer = null;

        try {

            // THE ONLY CALL. By our own operation identity -
            // withdrawals.id, server-generated, one per withdrawal
            // forever (012 section 6). Never by a rail-side
            // reference we may not have, and never a second
            // submission.
            answer = await provider.lookup(row.id);

            // Step 406: NOWPayments cannot look up by our
            // operation id (lookup answers UNKNOWN honestly),
            // but the accepted payout's provider reference
            // was stored at submission (migration 083), so
            // reconciliation asks status(reference) - the
            // provider's own identity for the transfer.
            const lookupOutcome = answer &&
                typeof answer === "object"
                ? (answer.status ?? answer.outcome)
                : null;
            if (lookupOutcome === LOOKUP_STATUS.UNKNOWN &&
                nonEmpty(row.provider_reference) &&
                typeof provider.status === "function") {
                answer = await provider.status(
                    row.provider_reference);
            }

        } catch (error) {

            console.error(
                "[payouts] lookup failed: " +
                (error && error.code
                    ? error.code
                    : RECOVERY_OUTCOME.UNRESOLVED));

            // ---- THE CEILING, ON THE ATTEMPT THAT REACHED IT ----
            //
            // Normally the rail being unreachable is not an
            // answer, so it is not a transition: the row keeps
            // its state and its place in the queue, one attempt
            // poorer, and the next sweep asks again.
            //
            // There is no next sweep for a row at the ceiling.
            // The claim predicate excludes attempt_count >=
            // maxAttempts, so leaving this one alone would leave
            // it recoverable and unclaimable - the exact shape of
            // a stuck payout nobody is looking at. It is escalated
            // HERE, in the sweep that spent the last attempt,
            // which is what makes the attempt that REACHES the
            // ceiling the one that escalates rather than some
            // later sweep discovering the wreckage.
            //
            // ---- AN EXCEPTION STILL MOVES NO MONEY ----
            // REVIEW_REQUIRED leaves the funds LOCKED and hands
            // the decision to a person. A transient network
            // failure therefore cannot become a payment or a
            // release; it can only become a question. Answering
            // FAILED here would return money to a user whose
            // transfer may have landed, on the evidence that we
            // could not reach the rail - which is no evidence at
            // all (012:43-48).
            if (row.exhausted) {

                const escalation = await escalateExhausted(
                    move, row);

                if (escalation === RECOVERY_OUTCOME.REVIEW) {
                    summary.review += 1;
                    summary.escalated += 1;
                } else {
                    summary.skipped += 1;
                }

                continue;

            }

            summary.unresolved += 1;

            continue;

        }

        const outcome = await resolveAnswer(move, row, answer);

        if (outcome === RECOVERY_OUTCOME.SETTLED) {
            summary.settled += 1;
        } else if (outcome === RECOVERY_OUTCOME.RELEASED) {
            summary.released += 1;
        } else if (outcome === RECOVERY_OUTCOME.UNRESOLVED) {
            summary.unresolved += 1;
        } else if (outcome === RECOVERY_OUTCOME.REVIEW) {

            summary.review += 1;

            // An UNKNOWN answer already routes to
            // REVIEW_REQUIRED, so a row at the ceiling that could
            // not be resolved needed no extra step - it was
            // escalated by the ordinary path. Counted so the two
            // roads to review are still distinguishable.
            if (row.exhausted) {
                summary.escalated += 1;
            }

        } else {
            summary.skipped += 1;
        }

    }

    return summary;

}

/**
 * Takes up to `limit` recoverable rows and records the attempt.
 *
 * One transaction: select, stamp, commit. SKIP LOCKED is what
 * makes a second worker safe - it takes the next untaken rows
 * rather than blocking on these, so two workers do disjoint work
 * instead of the same work twice.
 */
async function claimBatch({ db, limit, graceMs, maxAttempts }) {

    const client = await db.connect();

    try {

        await client.query("BEGIN");

        // ---- THE STRANDED, FIRST AND WITHOUT A QUESTION ----
        //
        // A row can reach the ceiling and then lose the process
        // before the sweep escalates it: the claim below commits
        // at MAX, and the escalation happens after the lookup
        // (see reapPayouts). Such a row is at MAX and still
        // recoverable, and the ask-predicate below would never
        // select it again - it would sit in SUBMITTING forever,
        // neither retried nor escalated, which is worse than
        // either.
        //
        // So they are claimed here, separately and marked
        // `askable: false`: NO provider lookup, NO attempt spent
        // and NO grace, because there is nothing left to wait for.
        // reapPayouts escalates them and asks the rail nothing.
        //
        // ---- IT STILL WRITES NO STATUS ----
        // The temptation is an UPDATE ... SET status =
        // 'REVIEW_REQUIRED' right here, which is two statements
        // shorter and wrong: it would make this function the
        // second thing in the repository that can move a
        // withdrawal, bypassing the state machine, its actor rules
        // and its terminal-state refusals. Claiming is not a
        // transition. It selects; reapPayouts moves.
        const stranded = await client.query(
            `
            SELECT id, user_id, status, attempt_count,
                   provider, provider_reference
            FROM withdrawals
            WHERE status = ANY($1::text[])
            AND attempt_count >= $2
            ORDER BY reserved_at ASC
            LIMIT $3
            FOR UPDATE SKIP LOCKED
            `,
            [[...RECOVERABLE_STATES], maxAttempts, limit]
        );

        // The stranded count against the same budget. A sweep that
        // took `limit` new attempts ON TOP of `limit` escalations
        // would be twice the promised batch.
        const remaining = limit - stranded.rows.length;

        // `attempt_count < $4` is the ceiling. A row at or beyond
        // it is never claimed for a new automatic attempt, which
        // is what makes the attempt that REACHES the ceiling the
        // last one - not the one after it.
        const selected = remaining > 0
            ? await client.query(
                `
                SELECT id, user_id, status, attempt_count,
                   provider, provider_reference
                FROM withdrawals
                WHERE status = ANY($1::text[])
                AND attempt_count < $4
                AND (
                    last_attempt_at IS NULL
                    OR last_attempt_at <
                        NOW() - ($2::bigint * INTERVAL '1 millisecond')
                )
                ORDER BY attempt_count ASC, reserved_at ASC
                LIMIT $3
                FOR UPDATE SKIP LOCKED
                `,
                [[...RECOVERABLE_STATES], graceMs, remaining,
                    maxAttempts]
            )
            : { rows: [] };

        if (selected.rows.length > 0) {

            // ---- THE ATTEMPT IS RECORDED BEFORE THE CALL ----
            //
            // attempt_count counts how many times we have tried to
            // LEARN THE OUTCOME of one operation, never how many
            // payouts were started (012 section 5). A row at
            // attempt_count = 4 has at most one transfer against
            // it.
            //
            // Only the asked rows are stamped. The stranded above
            // are not asked, so they cost nothing - reaching the
            // ceiling must not keep pushing the counter past it.
            const ids = selected.rows.map((row) => row.id);

            await client.query(
                `
                UPDATE withdrawals
                SET attempt_count = attempt_count + 1,
                    last_attempt_at = NOW(),
                    updated_at = NOW()
                WHERE id = ANY($1::uuid[])
                `,
                [ids]
            );

        }

        await client.query("COMMIT");

        // Each asked row carries whether THIS attempt was the one
        // that reached the ceiling. Computed from the value read
        // under the lock plus the increment just committed, so it
        // cannot disagree with the row.
        return [
            ...stranded.rows.map((row) => ({
                ...row,
                attempt_count: Number(row.attempt_count),
                exhausted: true,
                askable: false
            })),
            ...selected.rows.map((row) => ({
                ...row,
                attempt_count: Number(row.attempt_count) + 1,
                exhausted:
                    Number(row.attempt_count) + 1 >= maxAttempts,
                askable: true
            }))
        ];

    } catch (error) {

        await client.query("ROLLBACK").catch(() => {});

        throw error;

    } finally {

        client.release();

    }

}

/**
 * Hands one row to a human because the ceiling was reached with
 * no answer from the rail. CP181a, finding F-3.
 *
 * ---- IT HAS EXACTLY ONE TARGET ----
 * REVIEW_REQUIRED, always, hardcoded. There is no parameter for
 * a destination state and no branch that could select PAID or
 * FAILED: exhausting the retries tells us how many times we
 * asked, and nothing whatsoever about whether money left. The
 * one thing this function must never be able to do is convert
 * "we stopped asking" into a balance change, so it cannot name a
 * state that causes one.
 *
 * ---- IT DOES NOT OWN THE TRANSITION ----
 * Like every other move in this file it goes through the
 * injected `move` (transitionWithdrawal), which re-locks the row,
 * re-reads its status and refuses anything the state machine
 * forbids. No SQL here, no status written directly.
 *
 * @returns {string} REVIEW if it moved, SKIPPED if the row was no
 *   longer where this sweep left it - a concurrent worker's crash
 *   net, or an operator who got there first. Either way it is
 *   already out of the recoverable states and there is nothing
 *   left to escalate, so a refusal is not an error.
 */
async function escalateExhausted(move, row) {

    const result = await move({
        withdrawalId: row.id,
        to: WITHDRAWAL_STATE.REVIEW_REQUIRED
    });

    return result.moved === true
        ? RECOVERY_OUTCOME.REVIEW
        : RECOVERY_OUTCOME.SKIPPED;

}

/**
 * Turns one rail answer into at most one transition.
 *
 * ---- THE ANSWER IS NEVER INVENTED ----
 * Only an explicit PAID with BOTH halves of the rail identity
 * settles. A PAID answer missing a provider or a transaction id
 * is not a confirmation anyone could reconcile against a rail
 * statement, so it is treated as unknown and sent to review
 * rather than paid on trust. The state machine would refuse it
 * anyway - this makes the refusal a decision rather than an
 * error.
 *
 * Anything that is not PAID or FAILED is UNKNOWN. A rail that
 * answers with a status this repository has never heard of has
 * told us nothing we can act on, and guessing is how a payout
 * gets recorded twice.
 */
async function resolveAnswer(move, row, answer) {

    // Step 406: the provider contract answers { outcome },
    // older fakes answer { status }. Both are read; neither
    // is trusted beyond the evidence checks below.
    const status = answer && typeof answer === "object"
        ? (answer.status ?? answer.outcome)
        : null;

    // Still in flight at the provider (PROCESSING etc.):
    // not an answer about settlement. Leave the row exactly
    // where it is for the next sweep; the attempt ceiling
    // still escalates it if it never resolves.
    if (status === "SUBMITTED") {
        return RECOVERY_OUTCOME.UNRESOLVED;
    }

    const evidenceProvider = nonEmpty(answer?.provider)
        ? answer.provider
        : nonEmpty(row.provider)
            ? row.provider
            : null;

    if (status === LOOKUP_STATUS.PAID &&
        nonEmpty(evidenceProvider) &&
        nonEmpty(answer.providerTxId)) {

        const result = await move({
            withdrawalId: row.id,
            to: WITHDRAWAL_STATE.PAID,
            evidence: {
                provider: evidenceProvider,
                providerTxId: answer.providerTxId
            }
        });

        return result.moved === true
            ? RECOVERY_OUTCOME.SETTLED
            : RECOVERY_OUTCOME.SKIPPED;

    }

    if (status === LOOKUP_STATUS.FAILED) {

        const result = await move({
            withdrawalId: row.id,
            to: WITHDRAWAL_STATE.FAILED
        });

        return result.moved === true
            ? RECOVERY_OUTCOME.RELEASED
            : RECOVERY_OUTCOME.SKIPPED;

    }

    const result = await move({
        withdrawalId: row.id,
        to: WITHDRAWAL_STATE.REVIEW_REQUIRED
    });

    return result.moved === true
        ? RECOVERY_OUTCOME.REVIEW
        : RECOVERY_OUTCOME.SKIPPED;

}

export { PAYOUT_ERROR };

export default reapPayouts;
