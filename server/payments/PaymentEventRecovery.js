import pool from "../config/database.js";

// ============================================================
// PAYMENT EVENT RECOVERY - CLAIM INFRASTRUCTURE, NO CREDITING
// ============================================================
//
// Finds payment events that were durably received but never
// reached a terminal state, claims one at a time so two workers
// cannot process the same event, and hands each to a processor.
//
// ---- IT CANNOT CREDIT A WALLET, BY CONSTRUCTION ----
// This file imports no wallet module, contains no UPDATE against
// wallets, writes no ledger row, and its only writable table is
// payment_events - its own state machine. There is no processor
// installed by default, so with the repository as it stands the
// sweep performs a single read-only count and returns.
//
// It also REFUSES to write CREDITED. Not "does not currently" -
// refuses: a processor that reports a credit is rejected and the
// event is left retryable. Marking an event CREDITED is a claim
// that money moved, and only the transaction that actually moved
// it may make that claim. When a PaymentService exists it will
// own that transaction and write the terminal state inside it,
// with this file's claim still held. Until then the boundary is
// enforced here rather than trusted.
//
// ---- WHY THE SWEEP STOPS AT THE BOUNDARY ----
// The phase that created this table was asked to stop before
// crediting. A recovery loop that selects and claims but cannot
// finish is not a half-built feature; it is the half that is
// independently verifiable. Whether two workers can collide,
// whether a crash leaves an event recoverable, and whether a
// terminal event is ever re-selected are all answerable now, and
// answering them now means the credit path is written against
// infrastructure already known to work.
//
// ---- A ROW LOCK IS NOT A LEASE ----
// SELECT ... FOR UPDATE SKIP LOCKED gives exclusivity for the
// life of a TRANSACTION and nothing longer. If this process dies
// mid-claim, PostgreSQL rolls the transaction back and releases
// the lock immediately - the row reverts to exactly what it was.
// That is not a weakness to work around; it is the property that
// makes crash recovery correct. The durable state stays RECEIVED
// or FAILED, so the next sweep finds it.
//
// It is also why nothing here writes a "claimed" or "processing"
// status. A status like that WOULD survive the crash, and would
// survive it as a lie: an event marked in-progress by a process
// that no longer exists, needing its own timeout to unstick. The
// lock already expresses in-progress correctly, and expresses it
// for exactly as long as it is true.

/**
 * How long an event must sit before the sweep will touch it.
 *
 * ---- CHOSEN, NOT COPIED ----
 * TournamentService deliberately does not reuse EXPIRY_GRACE_MS
 * for its finalisation recovery, and the same reasoning applies
 * here: a grace period means something different in each place
 * and sharing a number silently couples them.
 *
 * This one has to exceed the longest legitimate time between an
 * event being written and its credit committing. That is a
 * single short transaction - well under a second - so five
 * minutes is not a tuned value, it is an order of magnitude of
 * headroom, chosen so the sweep can never race a handler that is
 * simply still working.
 *
 * It doubles as the boot guard. An event received seconds before
 * a restart is still fresh and is not selected, so no separate
 * startup delay is needed - the same property the finalisation
 * sweep relies on.
 */
export const PAYMENT_EVENT_RECOVERY_GRACE_MS = 5 * 60_000;

/** Events examined per sweep. Bounds one tick, not the backlog. */
export const PAYMENT_EVENT_RECOVERY_LIMIT = 20;


// ---- CP217: THE CEILING ----
//
// How many times one event may be attempted before the sweep
// stops picking it up.
//
// ---- WHAT WAS WRONG ----
//
// There was no ceiling. `ORDER BY attempt_count ASC` stopped a
// broken event from STARVING the queue - it always sorted last -
// but nothing ever stopped it being retried. An event that can
// never succeed (a malformed row, a reference that will never
// resolve, a provider bug) was attempted on every sweep, forever,
// for the life of the deployment.
//
// That is an unbounded retry loop. It burns a database round trip
// and a transaction per sweep per broken event, it writes a
// failure_reason every time, and it hides the one thing an
// operator needs to know: that this event is never going to work
// and a human has to look at it.
//
// ---- 12, MATCHING PAYOUT_MAX_ATTEMPTS ----
//
// The same number as the sending side, for the same reason: a
// transient fault - a database failover, a deploy, a lock timeout
// - resolves well inside a dozen attempts, and something that has
// failed twelve times is not transient.
//
// ---- WHAT REACHING IT DOES, AND DOES NOT, DO ----
//
// It stops the sweep claiming the row. It does NOT reject the
// event, does NOT touch a balance, and does NOT discard anything:
// the row stays FAILED with its attempt_count and its
// failure_reason intact, which is exactly the durable evidence
// migration 008 built this table to preserve.
//
// The payout side escalates a ceilinged row to REVIEW_REQUIRED.
// This side cannot: payment_event_status_check admits only
// RECEIVED, CREDITED, REJECTED and FAILED, and adding a state
// means a migration. CP217 deliberately does not add one - see
// docs/CP217_DEPOSIT_RAIL.md for the minimum migration. Until
// then a ceilinged event is surfaced by reconciliation rather
// than by a status, which keeps the money untouched either way.
export const PAYMENT_EVENT_MAX_ATTEMPTS = 12;

/** Retryable: a sweep may pick these up. */
export const RETRYABLE_STATUSES = Object.freeze([
    "RECEIVED",
    "FAILED"
]);

/** Terminal: never selected again, by anyone, ever. */
export const TERMINAL_STATUSES = Object.freeze([
    "CREDITED",
    "REJECTED"
]);

/**
 * Outcomes a processor may return.
 *
 * DEFER leaves the event exactly as it was - the correct answer
 * when there is nothing that can act on it yet.
 *
 * FAIL records an attempt that errored and keeps the event
 * retryable.
 *
 * CREDIT and REJECT were added in Phase 010 Stage 5, when a
 * processor that can actually resolve a beneficiary came to
 * exist. Until then this enum deliberately had no way to express
 * either, and the sweep refused any processor that tried - see
 * the header note on why that refusal was enforced rather than
 * trusted.
 *
 * CREDIT means the processor has ALREADY moved the money on this
 * client, inside this transaction. The sweep writes the event's
 * terminal state and commits; it does not move money itself and
 * still cannot.
 *
 * REJECT means the event can never be credited - an unknown,
 * expired or consumed reference, or an amount that does not
 * match. Terminal, and deliberately distinct from FAIL: an
 * expired intent will still be expired on the next sweep, so
 * retrying it forever would fill the queue with work that cannot
 * succeed.
 */
export const OUTCOME = Object.freeze({
    DEFER: "DEFER",
    FAIL: "FAIL",
    CREDIT: "CREDIT",
    REJECT: "REJECT"
});


/**
 * Sweep stale payment events.
 *
 * Safe to call repeatedly, concurrently, and on an empty table.
 *
 * ---- WITH NO PROCESSOR ----
 * Performs ONE read-only count of stale events and returns. No
 * transaction, no lock, no write. That is the repository's
 * current state: nothing writes payment_events, so there is
 * never anything to find, and the count exists so that if there
 * ever IS something stranded an operator can see it.
 *
 * @param {object}   [options]
 * @param {object}   [options.db]        pool
 * @param {number}   [options.graceMs]
 * @param {number}   [options.limit]
 * @param {Function} [options.process]   async (event, client) =>
 *                                       { outcome, reason }
 * @returns {Promise<{
 *   scanned: number,
 *   claimed: number,
 *   deferred: number,
 *   failed: number,
 *   processor: boolean
 * }>}
 */
export async function reapPaymentEvents({
    db = pool,
    graceMs = PAYMENT_EVENT_RECOVERY_GRACE_MS,
    limit = PAYMENT_EVENT_RECOVERY_LIMIT,
    process: processEvent = null,

    // CP217. Injectable FOR TESTS ONLY, exactly as
    // PayoutRecoveryWorker takes maxAttempts: a ceiling of 12
    // would otherwise need twelve round trips to reach.
    // Production takes PAYMENT_EVENT_MAX_ATTEMPTS.
    maxAttempts = PAYMENT_EVENT_MAX_ATTEMPTS
} = {}) {

    const summary = {
        scanned: 0,
        claimed: 0,
        deferred: 0,
        failed: 0,
        credited: 0,
        rejected: 0,
        processor: typeof processEvent === "function"
    };

    // ---- DORMANT PATH ----
    if (!summary.processor) {

        const stale = await db.query(
            `
            SELECT COUNT(*)::int AS n
            FROM payment_events
            WHERE status = ANY($1::text[])
            AND received_at <
                NOW() - ($2::bigint * INTERVAL '1 millisecond')
            `,
            [RETRYABLE_STATUSES, graceMs]
        );

        summary.scanned = stale.rows[0].n;

        return summary;

    }

    // ---- CLAIMING PATH ----
    //
    // One event per transaction, deliberately. A single
    // transaction spanning the whole batch would hold every lock
    // until the slowest event finished, and one failure would
    // roll back the work already done on the others. Per-event
    // transactions mean per-event isolation, which is what
    // "isolate failures" has to mean when the failures are
    // database errors rather than thrown exceptions.
    // ---- WHY A SWEEP MUST REMEMBER WHAT IT HAS HANDLED ----
    //
    // Neither outcome this sweep can produce makes an event stop
    // matching the selection predicate. DEFER leaves it RECEIVED
    // and FAIL sets it FAILED, and BOTH are retryable by design -
    // that is the whole point of the state machine.
    //
    // So without this list the loop re-selects the same row every
    // iteration and processes it `limit` times: one stale event
    // produced scanned=20, claimed=20, attempt_count=20. The
    // ordering clause hides it rather than preventing it, because
    // a row whose attempt_count has just been incremented is
    // still the lowest when it is the only candidate.
    //
    // Excluding ids already handled IN THIS PASS is what makes
    // `limit` mean "up to 20 distinct events" instead of "up to 20
    // attempts, possibly all on one event". Nothing is excluded
    // across sweeps: the next call starts with an empty list, so a
    // deferred event is picked up again next tick, which is what
    // retryable has to mean.
    const handled = [];


    for (let taken = 0; taken < limit; taken += 1) {

        const claimed = await claimOne({
            db, graceMs, processEvent, exclude: handled,
            maxAttempts
        });

        if (claimed === null) {

            // Nothing left that is both stale and unlocked.
            break;

        }

        handled.push(claimed.id);

        summary.scanned += 1;
        summary.claimed += 1;

        // Counted per outcome rather than "FAIL or everything
        // else". Folding a credit into `deferred` would make the
        // one number an operator most wants - how much money
        // moved this sweep - the one number the summary did not
        // report.
        if (claimed.outcome === OUTCOME.FAIL) {
            summary.failed += 1;
        } else if (claimed.outcome === OUTCOME.CREDIT) {
            summary.credited += 1;
        } else if (claimed.outcome === OUTCOME.REJECT) {
            summary.rejected += 1;
        } else {
            summary.deferred += 1;
        }

    }

    return summary;

}


/**
 * Records that a processor threw, in a transaction of its own,
 * ON THE CLIENT THE CALLER IS ALREADY HOLDING.
 *
 * ---- WHY THIS TAKES `client` AND NOT `db` (CP268) ----
 *
 * It took the POOL until CP268 and called `db.connect()` here.
 * That asked for a SECOND connection while claimOne was still
 * holding its first - claimOne's `finally` does not release
 * until after this returns.
 *
 * Every concurrent worker whose processor threw therefore held
 * one connection and waited for another. Once N concurrent
 * throwing workers reached the pool size, every connection was
 * held by a caller waiting for one that could never be freed:
 * a permanent deadlock, not slowness. CP267 measured it at
 * max=2/workers=2, max=4/workers=4 and max=8/workers=8, with
 * max=5/workers=4 and max=8/workers=4 completing normally - the
 * threshold is exactly the pool size, so a bigger pool only
 * moves it. This is the same shape CP264 found in the ingestion
 * duplicate path and CP265 closed.
 *
 * ---- THE OLD RATIONALE, AND WHY IT DID NOT SURVIVE ----
 *
 * The previous comment argued for a fresh connection: if the
 * processor threw BECAUSE its connection died, reusing that
 * client would guarantee the failure could not be recorded
 * either.
 *
 * The trade is the wrong way round, and CP268 measured both
 * halves. In the saturated case the separate connection records
 * NOTHING AT ALL - at max=N/workers=N the run wedged with
 * attempts advanced = 0 and failure records = 0 - while the
 * held client records every one. And in the dead-connection
 * case the held client simply throws, which the `catch` below
 * already handles by returning false: exactly the outcome the
 * old code produced when it could not get a connection. So
 * reusing the client is never worse, and is the difference
 * between "all failure records" and "none" under load.
 *
 * ---- THE CLIENT IS IDLE HERE, MEASURED ----
 *
 * claimOne has already run ROLLBACK on this client before
 * calling us. CP268 measured pg_stat_activity across the
 * boundary: `idle in transaction` after BEGIN and the claim,
 * then `idle` after that ROLLBACK. So this opens its own
 * transaction on a connection with none in progress, and the
 * row it writes is byte-identical to the one the separate
 * connection wrote.
 *
 * ---- WHY FAILING TO RECORD IS STILL SAFE ----
 * If this cannot commit, the event keeps whatever status it had -
 * RECEIVED or FAILED, both retryable - and the next sweep picks
 * it up again. An unrecorded attempt costs one wasted retry. The
 * alternative, committing the money transaction so the marker
 * could ride along with it, costs a credit that nothing records.
 *
 * ---- THE STATUS GUARD ----
 * `AND status = ANY(retryable)` means this can never overwrite a
 * terminal state. A CREDITED or REJECTED event is never demoted
 * to FAILED by a late-arriving marker.
 *
 * ---- THE CEILING GUARD (CP268) ----
 *
 * `AND attempt_count < $4` is the SAME predicate claimOne's
 * SELECT already uses, on the same constant. It is here because
 * the status guard alone does not bound this write.
 *
 * claimOne holds a row lock from `FOR UPDATE SKIP LOCKED` - but
 * it ROLLS BACK before calling us, and the rollback DROPS that
 * lock. A second worker can then select the same row, still at
 * its old attempt_count, and both workers add one. CP268
 * measured an event seeded at 11 reaching 13 with eight workers
 * and 14 with sixteen.
 *
 * This is NOT a regression from CP268's liveness fix: the same
 * breach was measured on the OLD nested-acquisition code once
 * it was given pool headroom to avoid deadlocking (11 -> 13 at
 * pool=16/workers=8). The deadlock had been masking it, because
 * the throwing path never ran concurrently far enough to race.
 *
 * The guard does not change the ceiling. It enforces the
 * existing one on the one write that lacked it.
 *
 * ---- OWNERSHIP ----
 * This does NOT release the client. claimOne acquired it and
 * claimOne's `finally` releases it, which is what keeps
 * acquisitions and releases balanced at one apiece.
 *
 * @returns {Promise<boolean>} whether the marker was committed
 */
async function recordProcessorFailure({
    client, eventId, reason,
    maxAttempts = PAYMENT_EVENT_MAX_ATTEMPTS,

    // ---- CP443 ----
    //
    // FALSE means the CALLER's transaction is still open and still
    // holds the claim lock, so this must NOT open or close one of
    // its own: the increment joins the transaction that owns the
    // claim and becomes durable with it. TRUE is the fallback
    // path, where the claim transaction could not be salvaged and
    // the marker needs a transaction of its own.
    ownTransaction = true
}) {

    try {

        if (ownTransaction) {
            await client.query("BEGIN");
        }

        await client.query(
            `
            UPDATE payment_events
            SET status = 'FAILED',
                attempt_count = attempt_count + 1,
                last_attempt_at = NOW(),
                failure_reason = $2,
                updated_at = NOW()
            WHERE id = $1
            AND status = ANY($3::text[])
            AND attempt_count < $4::int
            `,
            [
                eventId,
                String(reason).slice(0, 500),
                RETRYABLE_STATUSES,
                maxAttempts
            ]
        );

        if (ownTransaction) {
            await client.query("COMMIT");
        }

        return true;

    } catch (error) {

        // Only this function's own transaction may be rolled back
        // here. When the caller owns it, the caller decides -
        // rolling it back from inside would discard the claim it
        // is still holding.
        if (ownTransaction) {
            await client.query("ROLLBACK").catch(() => {});
        }

        console.error(
            `[payments] could not record failure for event ` +
            `${eventId}: ${error.message}. The event stays ` +
            "retryable."
        );

        return false;

    }

}



/**
 * Inline attempt for ONE event, immediately after a finalised
 * ingest (Step 369). Same claim, same processor, same terminal
 * write as the reaper sweep below - the only differences are
 * that it names the event and skips the grace period, because
 * the caller has just durably recorded a finalised notice and
 * waiting five minutes to credit a finished deposit is the bug
 * this fixes.
 *
 * ---- THE REAPER IS THE BACKSTOP, NOT A SECOND PATH ----
 * If this attempt crashes, is skipped because another worker
 * holds the row (SKIP LOCKED), or records FAILED, the event
 * stays retryable and reapPaymentEvents() picks it up exactly
 * as before. Nothing here weakens that: attempt_count and
 * maxAttempts are honoured identically, terminal rows are never
 * claimed, and a processor throw is recorded the same way.
 *
 * Returns { id, outcome, claimed }. claimed=false with
 * outcome DEFER means the row was terminal, exhausted, locked
 * by another worker, or absent - all safe no-ops for a webhook
 * caller, which must still acknowledge the recorded event.
 */
export async function attemptPaymentEventCredit(eventId, {
    db = pool,
    process: processEvent = null,
    maxAttempts = PAYMENT_EVENT_MAX_ATTEMPTS
} = {}) {

    if (typeof processEvent !== "function" ||
        typeof eventId !== "string" || eventId.trim() === "") {

        return {
            id: eventId ?? null,
            outcome: OUTCOME.DEFER,
            claimed: false
        };

    }

    const claimed = await claimOne({
        db, processEvent, maxAttempts, eventId
    });

    if (claimed === null) {

        return { id: eventId, outcome: OUTCOME.DEFER, claimed: false };

    }

    return { ...claimed, claimed: true };

}


/**
 * Claims and processes exactly one event.
 *
 * Returns null when nothing was available - which covers both
 * "no stale events" and "every stale event is already held by
 * another worker". Those are the same answer from this worker's
 * point of view: there is nothing here for it to do.
 *
 * @returns {Promise<{id: string, outcome: string}|null>}
 */
async function claimOne({
    db, graceMs, processEvent, exclude = [],
    maxAttempts = PAYMENT_EVENT_MAX_ATTEMPTS,
    eventId = null
}) {

    const client = await db.connect();

    // Set only when the processor throws.
    let processorError = null;

    try {

        await client.query("BEGIN");

        // ---- THE CLAIM ----
        //
        // SKIP LOCKED rather than plain FOR UPDATE. Plain
        // FOR UPDATE would make a second worker BLOCK on the row
        // the first is holding, then wake up and process an event
        // that is by then already done. SKIP LOCKED steps over it
        // instead, which is the same choice MatchmakingService
        // makes when two players race for one opponent.
        //
        // Least-tried first so a permanently failing event cannot
        // starve the queue behind it, then oldest first.
        // Targeted (inline) claim: one named row, no grace.
        // Sweep claim: oldest retryable row past the grace.
        // Both are FOR UPDATE SKIP LOCKED on a retryable status
        // under the attempt cap - one claim discipline, two
        // selectors.
        const selected = eventId !== null
            ? await client.query(
                `
                SELECT *
                FROM payment_events
                WHERE id = $1::uuid
                AND status = ANY($2::text[])
                AND attempt_count < $3::int
                FOR UPDATE SKIP LOCKED
                `,
                [eventId, RETRYABLE_STATUSES, maxAttempts]
            )
            : await client.query(
                `
                SELECT *
                FROM payment_events
                WHERE status = ANY($1::text[])
                AND received_at <
                    NOW() - ($2::bigint * INTERVAL '1 millisecond')
                AND id <> ALL($3::uuid[])
                AND attempt_count < $4::int
                ORDER BY attempt_count ASC, received_at ASC
                LIMIT 1
                FOR UPDATE SKIP LOCKED
                `,
                [RETRYABLE_STATUSES, graceMs, exclude, maxAttempts]
            );

        if (selected.rows.length === 0) {

            await client.query("ROLLBACK");

            return null;

        }

        const event = selected.rows[0];

        // Belt and braces. The predicate above already excludes
        // terminal rows; this refuses to act on one even if a
        // future edit to that predicate stopped excluding them.
        if (TERMINAL_STATUSES.includes(event.status)) {

            await client.query("ROLLBACK");

            return null;

        }

        let result;

        // ---- CP443: THE CLAIM MUST OUTLIVE THE PROCESSOR ----
        //
        // THE DEFECT THIS CLOSES. The throwing path used to
        // ROLLBACK the whole transaction, and a rollback DROPS the
        // FOR UPDATE lock taken above. Between that rollback and
        // the increment, the row was unlocked and still matched
        // the claim predicate, so a second worker claimed the SAME
        // event. CP442 measured four workers producing four
        // increments spread across THREE rows - one event counted
        // twice, one never claimed at all:
        //
        //     ev_0 -> 5    ev_1 -> 6    ev_2 -> 5    ev_3 -> 4
        //
        // The rollback itself is NOT optional. Stage 5 let the
        // processor move money on this client, and a processor
        // that credits a wallet and then throws must leave no
        // trace - that is what PaymentCreditProcessorTest G4 and
        // F7 pin down.
        //
        // A SAVEPOINT satisfies both. Rolling back TO a savepoint
        // discards everything written after it while keeping the
        // transaction - and every lock taken BEFORE it - alive.
        // The claim lock was taken by the SELECT above, so it
        // survives; the processor's money work does not.
        await client.query("SAVEPOINT processor_work");

        // Set when the savepoint rollback succeeded, meaning the
        // claim transaction is still open and still holds the row.
        let claimStillHeld = false;

        try {

            // The processor runs INSIDE the claim, and is handed
            // the same client, so the balance, the ledger row,
            // the intent and this event's terminal state commit
            // together - there is no window in which money moved
            // and the event does not say so.
            result = await processEvent(event, client);

        } catch (error) {

            // ---- A THROWN PROCESSOR KILLS THE TRANSACTION ----
            //
            // This used to convert the throw into OUTCOME.FAIL,
            // mark the event FAILED, and fall through to the
            // COMMIT below. That was safe while the processor
            // could not write anything - Phase 008, where it
            // provably could not. Stage 5 gave it the ability to
            // move money and the failure path was not revisited.
            //
            // The result was the one outcome this phase forbids:
            // a processor that credited a wallet and then threw
            // had its credit, its intent consumption AND the
            // FAILED marker committed together. Money moved while
            // the record said it had not. PaymentCreditProcessor
            // Test G4 caught it.
            //
            // So the transaction dies here and nothing it wrote
            // survives. The event is recorded as FAILED
            // afterwards, in a transaction of its own - see
            // recordProcessorFailure below.
            processorError = error;

            // CP443. Discard the processor's work, keep the claim.
            //
            // If the savepoint rollback itself fails - a dead
            // connection, a transaction the server already
            // aborted - the claim cannot be salvaged. Fall back to
            // the pre-CP443 behaviour: abandon the transaction and
            // record the failure in one of its own. That reopens
            // the double-claim window for this one event, which is
            // strictly better than losing the failure record.
            try {

                await client.query(
                    "ROLLBACK TO SAVEPOINT processor_work");

                claimStillHeld = true;

            } catch {

                await client.query("ROLLBACK").catch(() => {});

                claimStillHeld = false;

            }

            result = null;

        }

        if (processorError) {

            // The money transaction is dead. Nothing it wrote
            // survives, and nothing further may be written on
            // that client - so the outcome machinery below is
            // skipped entirely rather than being handed a status
            // to record on a rolled-back transaction.
            //
            // The FAILED marker goes through its own connection
            // and its own transaction. `client` is still checked
            // out at this moment, but its transaction is already
            // rolled back, so there is nothing it could leak.
            const recorded = await recordProcessorFailure({
                client,
                maxAttempts,
                eventId: event.id,

                // CP443. When the claim survived, the increment
                // goes INTO the claim's transaction and the COMMIT
                // below releases the lock - so no other worker can
                // see this row between the failure and the record
                // of it.
                ownTransaction: !claimStillHeld,
                reason: processorError.message
                    ? processorError.message
                    : "processor threw"
            });

            if (claimStillHeld) {

                // One claim, one processing result, one increment,
                // one commit. The lock is released HERE and not
                // before.
                await client.query("COMMIT");

            }

            return {
                id: event.id,
                outcome: OUTCOME.FAIL,
                recorded
            };

        }

        const outcome = result && result.outcome
            ? result.outcome
            : OUTCOME.DEFER;

        // ---- THE REFUSAL, NARROWED ----
        //
        // Still a closed set. Stage 5 added CREDIT and REJECT
        // because a processor that can resolve a beneficiary now
        // exists; anything OUTSIDE the set is still rolled back
        // and thrown, so a typo or an invented outcome cannot
        // quietly become a terminal state.
        //
        // CREDIT additionally has to carry a beneficiary. The
        // database enforces that too - migration 008's
        // payment_event_credited_needs_user refuses a CREDITED
        // row with a NULL user_id - but a named error here is a
        // better failure than a 23514 after the money moved.
        if (outcome !== OUTCOME.DEFER &&
            outcome !== OUTCOME.FAIL &&
            outcome !== OUTCOME.CREDIT &&
            outcome !== OUTCOME.REJECT) {

            await client.query("ROLLBACK");

            throw new Error(
                `Payment event ${event.id}: processor returned ` +
                `"${outcome}". This sweep may only defer, fail, ` +
                "credit or reject an event. Crediting must " +
                "happen in the transaction that moves the money."
            );

        }

        if (outcome === OUTCOME.CREDIT && !result.userId) {

            await client.query("ROLLBACK");

            throw new Error(
                `Payment event ${event.id}: a credit was reported ` +
                "without a beneficiary. Money cannot be credited " +
                "to nobody."
            );

        }

        if (outcome === OUTCOME.CREDIT) {

            // The processor has already moved the balance, written
            // the ledger row and consumed the intent ON THIS
            // CLIENT. This statement is the last of that set, and
            // the COMMIT below is what makes all of it real at
            // once - there is no instant at which money has moved
            // and the event does not say so.
            //
            // processed_at and user_id are both required by 008's
            // CHECK constraints for a CREDITED row.
            await client.query(
                `
                UPDATE payment_events
                SET status = 'CREDITED',
                    user_id = $2,
                    deposit_intent_id = $3,
                    processed_at = NOW(),
                    attempt_count = attempt_count + 1,
                    last_attempt_at = NOW(),
                    updated_at = NOW()
                WHERE id = $1
                `,
                [
                    event.id,
                    result.userId,
                    result.depositIntentId || null
                ]
            );

        } else if (outcome === OUTCOME.REJECT) {

            // Terminal and stamped. No wallet, ledger or intent
            // was touched to get here: every refusal in the
            // processor is a RETURN taken before the credit, so
            // this UPDATE is the only write in the transaction.
            //
            // failure_reason carries a stable code, never a
            // payload, a reference or a secret.
            await client.query(
                `
                UPDATE payment_events
                SET status = 'REJECTED',
                    processed_at = NOW(),
                    failure_reason = $2,
                    attempt_count = attempt_count + 1,
                    last_attempt_at = NOW(),
                    updated_at = NOW()
                WHERE id = $1
                `,
                [
                    event.id,
                    result.reason
                        ? String(result.reason).slice(0, 500)
                        : "rejected"
                ]
            );

        } else if (outcome === OUTCOME.FAIL) {

            // Status becomes FAILED, which is RETRYABLE. The
            // event stays in the sweep's sights.
            //
            // processed_at is deliberately NOT set: it means
            // "reached a terminal state", and FAILED is not one.
            await client.query(
                `
                UPDATE payment_events
                SET status = 'FAILED',
                    attempt_count = attempt_count + 1,
                    last_attempt_at = NOW(),
                    failure_reason = $2,
                    updated_at = NOW()
                WHERE id = $1
                `,
                [
                    event.id,
                    result.reason
                        ? String(result.reason).slice(0, 500)
                        : "unspecified failure"
                ]
            );

        } else {

            // DEFER records that the event was examined and
            // changes nothing else. attempt_count moves so the
            // ordering above stays fair and so a stuck event is
            // visibly stuck rather than invisibly re-read.
            await client.query(
                `
                UPDATE payment_events
                SET attempt_count = attempt_count + 1,
                    last_attempt_at = NOW(),
                    updated_at = NOW()
                WHERE id = $1
                `,
                [event.id]
            );

        }

        await client.query("COMMIT");

        return { id: event.id, outcome };

    } catch (error) {

        await client.query("ROLLBACK").catch(() => {});

        throw error;

    } finally {

        client.release();

    }

}


export default reapPaymentEvents;
