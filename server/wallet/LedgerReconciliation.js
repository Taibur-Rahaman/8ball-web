import pool from "../config/database.js";

// ============================================================
// LEDGER RECONCILIATION - DETECTION ONLY
// ============================================================
//
// Answers one question for each wallet: does the balance the
// wallets table reports agree with the history the ledger
// records?
//
// It NEVER answers it by changing anything. There is no UPDATE,
// no INSERT and no DELETE anywhere in this file, and there is no
// "repair" entry point for a caller to reach for. A disagreement
// between a balance and its ledger is a symptom whose cause is
// unknown, and writing a correction before the cause is known
// would destroy the evidence needed to find it. This file
// reports; a human decides.
//
// ------------------------------------------------------------
// THE LEDGER SEMANTICS THIS IS BUILT ON
// ------------------------------------------------------------
//
// These were established by reading every INSERT INTO
// wallet_transactions in the repository - MatchService,
// MatchmakingService, MatchSettlementService, MatchVoidService,
// TournamentService, EscrowService and WalletService - not
// assumed.
//
//   1. balance_before and balance_after track available_balance
//      ONLY. Not available + locked. Every one of the fourteen
//      insert sites passes the available balance either side of
//      the change, without exception.
//
//   2. `amount` DOES NOT CARRY A CONSISTENT SIGN, and an earlier
//      version of this file was wrong to assume it did.
//
//      Twelve of the fourteen writers store a positive amount and
//      put the direction in the before/after pair, so a fee and a
//      payout are both positive: MatchService MATCH_ENTRY,
//      TournamentService TOURNAMENT_ENTRY, MATCH_WIN,
//      MATCH_REFUND, TOURNAMENT_PRIZE, TOURNAMENT_REFUND.
//
//      Two store a NEGATIVE amount for an outflow:
//      WalletService.debit() (line 270, `-amount`) and
//      WalletService.lockFunds() (line 393, `-amount`).
//
//      So the SAME type is written with opposite signs by
//      different writers: lockFunds records MATCH_ENTRY negative
//      while MatchService records MATCH_ENTRY positive.
//
//      ---- WHY THAT IS NOT A PRODUCTION DEFECT ----
//      Both signed writers are reachable ONLY from devOnly REST
//      routes - /test-debit and /test-lock - which return 404
//      when IS_PRODUCTION. No production money path calls either,
//      and both MatchmakingService and TournamentService document
//      in prose that they deliberately inline the wallet
//      arithmetic rather than call lockFunds, precisely so the
//      ledger credits the right writer. Nothing reads `amount`
//      arithmetically; getTransactions returns rows verbatim.
//
//      The sign is therefore a real inconsistency confined to
//      dev-only code. Rows carrying it CAN exist in a developer's
//      database, so this file has to accept them - but flipping
//      the sign in production code would rewrite the meaning of
//      historical rows to fix nothing.
//
//      What this means practically: SUM(amount) is meaningless as
//      a balance, and so is the sign of any single row. Only the
//      MAGNITUDE is dependable.
//
//   3. Some rows move nothing. MATCH_LOSS is written with
//      amount 0 and balance_before = balance_after, because the
//      loser's stake left available_balance when it was locked,
//      not when the match settled. It is a history entry, not a
//      transfer.
//
//   4. locked_balance is never described by this ledger at all.
//      A lock writes a row whose delta shows money LEAVING
//      available; where it went is recorded elsewhere, not here.
//      So locked has to be reconciled against the tables that DO
//      record it.
//
//      ---- THERE ARE TWO SUCH TABLES, NOT ONE ----
//      Until Phase 011 there was only escrows, and this file said
//      so. Stage 3 added a second: a RESERVED withdrawal moves
//      available into locked and records itself in `withdrawals`,
//      writing no escrow and - correctly - no ledger row, because
//      nothing was transferred.
//
//      Reconciling against escrows alone therefore reported every
//      correctly reserved withdrawal as a LOCKED_MISMATCH whose
//      delta was exactly the reserved amount. That was a false
//      positive on sound state, which is the worst kind of
//      detector failure: it trains an operator to ignore the
//      alert that will one day be real.
//
//      The complete set of contributors was established by
//      reading every production writer of wallets.locked_balance
//      - MatchmakingService, MatchService, TournamentService,
//      MatchSettlementService, MatchVoidService, EscrowService
//      and WalletService.lockFunds - and confirming that every
//      one of them writes or updates an escrow row in the same
//      transaction. WithdrawalService is the only writer that
//      does not. So the two terms below are exhaustive as the
//      repository stands, and a third would need this comment
//      revisited rather than a new term quietly appended.
//
//      ---- PHASE 012 WIDENED THE SECOND TERM ----
//
//      That instruction was followed rather than bypassed.
//      Migration 012 gave withdrawals a payout lifecycle, and
//      four of its seven states describe funds STILL SITTING IN
//      wallet.locked:
//
//        RESERVED         reserved, nothing submitted
//        SUBMITTING       claimed, provider outcome unknown
//        SUBMITTED        provider accepted, not yet confirmed
//        REVIEW_REQUIRED  outcome undeterminable, held pending
//                         an operator
//
//      None of them has returned the money and none has spent
//      it, so every one must be explained by the locked balance.
//      Counting only RESERVED - which is what this file did
//      between 012 and this change - would have reported every
//      in-flight payout as a LOCKED_MISMATCH: the exact false
//      positive described four paragraphs above, reintroduced by
//      the same omission it warns about.
//
//      The other three contribute NOTHING, and by exclusion
//      rather than arithmetic:
//
//        PAID       locked was consumed when the payout landed
//        FAILED     locked was returned to available
//        CANCELLED  locked was returned to available
//
//      The warning stands and now covers seven states rather
//      than two: a FUTURE withdrawal state that leaves money in
//      wallet.locked must be added to the predicate below AND
//      named here. A state omitted from this list is not a
//      missing feature - it is a detector that lies.
//
//   5. A wallet's opening balance is not necessarily zero and
//      not necessarily ledgered. Test fixtures and the dev
//      seeding script insert wallets with a starting
//      available_balance directly. The ledger's own first row
//      states the balance it began from, in its balance_before,
//      and that is the only opening figure this file trusts.
//
// From 1-5, the derivation:
//
//      expected available = balance_after of the LAST row
//                         - SUM(withdrawals.amount)
//                           over that user's withdrawals in
//                           RESERVED, SUBMITTING, SUBMITTED or
//                           REVIEW_REQUIRED
//
//      expected locked    = SUM(escrows.amount -
//                               escrows.released_amount)
//                           over that user's LOCKED escrows
//                         + SUM(withdrawals.amount)
//                           over that user's withdrawals in
//                           RESERVED, SUBMITTING, SUBMITTED or
//                           REVIEW_REQUIRED
//
// ---- THE WITHDRAWAL TERM APPEARS TWICE, ON PURPOSE ----
//
// The first line said only "balance_after of the LAST row" until
// this change, and that was wrong from the moment note 4's
// reservation existed: the conclusion note 4 draws about locked
// applies with equal force to available, and only the locked half
// was ever drawn. A reservation moves money OUT of available and
// INTO locked while writing no ledger row, so the head overstates
// available by exactly the amount locked understates without it.
//
// One movement, two ends, one figure. Subtracted where the money
// left, added where it arrived. That is not double-counting - it
// is the only way either comparison can be right, and omitting it
// from either side reintroduces the false positive.
//
// A CANCELLED, FAILED or PAID withdrawal contributes zero to BOTH
// sums, and does so by being excluded rather than by any
// arithmetic: the first two have already returned the money to
// available - which raises available back to the head on its own,
// so subtracting for them as well would report a sound wallet as
// short - and the third has spent it. None has anything left to
// explain on either side.
//
// with the chain (each row's balance_before equalling the
// previous row's balance_after) checked as well, because a head
// that happens to match can still sit on top of a broken
// history.

const CODE = {
    AVAILABLE_MISMATCH: "AVAILABLE_MISMATCH",
    LOCKED_MISMATCH: "LOCKED_MISMATCH",
    LEDGER_CHAIN_BREAK: "LEDGER_CHAIN_BREAK",
    MALFORMED_LEDGER_ROW: "MALFORMED_LEDGER_ROW",
    ORPHAN_LEDGER_ROWS: "ORPHAN_LEDGER_ROWS"
};

const NOTE = {
    NO_LEDGER: "NO_LEDGER",
    AMBIGUOUS_ORDER: "AMBIGUOUS_ORDER"
};

export const RECONCILIATION_CODES = CODE;
export const RECONCILIATION_NOTES = NOTE;


/**
 * BIGINT arrives from node-postgres as a string, deliberately -
 * the driver refuses to silently narrow it. Parsing to BigInt
 * rather than Number keeps that refusal intact: a balance
 * comparison is the last place to accept a value that MIGHT have
 * been rounded. Reported figures go back out as strings for the
 * same reason.
 */
function big(value) {

    if (value === null || value === undefined) {
        return 0n;
    }

    return BigInt(value);

}


/**
 * Reconcile wallet balances against the existing ledger.
 *
 * READ ONLY. Runs no transaction, takes no lock and writes
 * nothing.
 *
 * ---- WHY NO LOCK ----
 * Locking every wallet to read them would block live settlement
 * for the length of a full scan. The cost of not locking is that
 * a wallet mutating DURING the scan can be read half-updated and
 * reported as a discrepancy that is not real. That trade is
 * correct for a detector: a false positive costs someone a
 * second look, while a settlement stalled behind an audit costs
 * a player their match. Re-run against the named user to
 * confirm anything the scan reports.
 *
 * @param {object}  [options]
 * @param {object}  [options.db]      pool or client
 * @param {string}  [options.userId]  reconcile one wallet only
 * @param {number}  [options.limit]   cap wallets scanned
 * @returns {Promise<{
 *   checked: number,
 *   balanced: number,
 *   discrepancies: Array<object>,
 *   notes: Array<object>
 * }>}
 */
export async function reconcileWallets({
    db = pool,
    userId = null,
    limit = null
} = {}) {

    // ---- wallets in scope ----
    const wallets = await db.query(
        `
        SELECT
            user_id,
            available_balance,
            locked_balance,
            bonus_balance,
            bonus_locked_balance
        FROM wallets
        WHERE ($1::uuid IS NULL OR user_id = $1::uuid)
        ORDER BY user_id
        LIMIT $2::int
        `,
        [userId, limit]
    );

    const inScope = wallets.rows.map((row) => row.user_id);

    // ---- their ledger, in chain order ----
    //
    // created_at is the TRANSACTION timestamp in PostgreSQL, so
    // two rows written by one transaction share it exactly. id
    // breaks that tie deterministically; whether it breaks it
    // CORRECTLY is unknowable, which is what the ambiguity note
    // below exists to say out loud rather than paper over.
    const ledger = await db.query(
        `
        SELECT
            user_id,
            type,
            amount,
            balance_before,
            balance_after,
            account_type,
            created_at
        FROM wallet_transactions
        WHERE user_id = ANY($1::uuid[])
        ORDER BY user_id, created_at, id
        `,
        [inScope]
    );

    // ---- locked, from escrows ----
    //
    // Only LOCKED escrows count. A SETTLED or REFUNDED escrow
    // has already left locked_balance, and 1v1 settlement marks
    // escrows SETTLED without touching released_amount - so
    // filtering on status rather than on the remainder is what
    // makes this correct for both the 1v1 and the tournament
    // path.
    const escrows = await db.query(
        `
        SELECT
            user_id,
            -- Step414: locked_balance holds only the CASH part
            -- (released consumes bonus first, so cash released
            -- is whatever released_amount exceeds bonus_amount);
            -- bonus_locked_balance holds the bonus remainder.
            SUM(COALESCE(cash_amount, amount - bonus_amount)
                - GREATEST(0, released_amount - bonus_amount))
                AS outstanding,
            SUM(bonus_amount
                - LEAST(released_amount, bonus_amount))
                AS bonus_outstanding
        FROM escrows
        WHERE user_id = ANY($1::uuid[])
        AND status = 'LOCKED'
        GROUP BY user_id
        `,
        [inScope]
    );

    // ---- locked, from withdrawals still holding funds ----
    //
    // The second contributor. FOUR states count, not one: a
    // withdrawal holds wallet.locked from the moment it is
    // RESERVED until the moment its outcome returns the money
    // (FAILED, CANCELLED) or spends it (PAID). SUBMITTING,
    // SUBMITTED and REVIEW_REQUIRED all sit between those two
    // points, so all three still have to be explained.
    //
    // REVIEW_REQUIRED is the one worth naming twice. It means the
    // external outcome could not be determined, and the funds
    // stay locked precisely BECAUSE nobody knows - returning them
    // to a user whose payout may already have landed would pay
    // twice. A reconciler that ignored it would report the held
    // amount as a mismatch and invite exactly that release.
    //
    // The excluded three contribute zero by being absent from
    // this predicate, not by being subtracted somewhere: there is
    // no arithmetic for a terminal row to get wrong.
    //
    // There is no `released_amount` analogue to subtract. A
    // withdrawal has no partial state - it holds its whole amount
    // or none of it - which is why this sums `amount` directly
    // where the escrow query sums a remainder.
    //
    // A PLAIN SELECT. No lock, no transaction - see the note on
    // reconcileWallets above for why a detector must not block
    // the money paths it is auditing.
    const reserved = await db.query(
        `
        SELECT
            user_id,
            SUM(amount) AS reserved
        FROM withdrawals
        WHERE user_id = ANY($1::uuid[])
        AND status IN (
            'RESERVED', 'SUBMITTING', 'SUBMITTED', 'REVIEW_REQUIRED'
        )
        GROUP BY user_id
        `,
        [inScope]
    );

    const byUser = new Map();

    for (const row of ledger.rows) {

        if (!byUser.has(row.user_id)) {
            byUser.set(row.user_id, []);
        }

        byUser.get(row.user_id).push(row);

    }

    // ---- the two contributors, summed per user ----
    //
    // Kept as separate maps and added at the comparison rather
    // than merged blindly: a wallet may appear in either, both or
    // neither, and `|| 0n` at the point of use is what makes all
    // four cases the same line of code.
    const escrowByUser = new Map(
        escrows.rows.map((row) => [
            row.user_id,
            big(row.outstanding)
        ])
    );

    const bonusEscrowByUser = new Map(
        escrows.rows.map((row) => [
            row.user_id,
            big(row.bonus_outstanding)
        ])
    );

    const reservedByUser = new Map(
        reserved.rows.map((row) => [
            row.user_id,
            big(row.reserved)
        ])
    );

    const discrepancies = [];
    const notes = [];

    let balancedCount = 0;

    for (const wallet of wallets.rows) {

        const uid = wallet.user_id;
        const rows = byUser.get(uid) || [];

        const available = big(wallet.available_balance);
        const locked = big(wallet.locked_balance);
        const bonusAvailable = big(wallet.bonus_balance);
        const bonusLocked = big(wallet.bonus_locked_balance);
        // Step414: two ledger chains. CASH rows track
        // available_balance, BONUS rows track bonus_balance;
        // interleaving them would break both chains.
        const cashRows = rows.filter(
            (r) => (r.account_type || "CASH") !== "BONUS");
        const bonusRows = rows.filter(
            (r) => r.account_type === "BONUS");

        let clean = true;

        // ---------------------------------------------------
        // Per-row shape
        // ---------------------------------------------------
        //
        // The invariant is on MAGNITUDE, not on value:
        //
        //     |balance_after - balance_before| == |amount|
        //
        // Verified against all fourteen writers. It holds for
        // the twelve positive ones because the amount IS the
        // transfer; for debit() and lockFunds() because negating
        // both sides changes nothing; and for MATCH_LOSS because
        // zero equals zero.
        //
        // Comparing signed values instead would reject every row
        // the two dev-only writers produce - see note 2 in the
        // header - which is exactly the false positive this
        // check used to raise against a sound wallet.
        for (const row of rows) {

            const before = big(row.balance_before);
            const after = big(row.balance_after);
            const amount = big(row.amount);

            const delta = after - before;

            const moved = delta < 0n ? -delta : delta;
            const claimed = amount < 0n ? -amount : amount;

            if (moved !== claimed) {

                clean = false;

                discrepancies.push({
                    userId: uid,
                    code: CODE.MALFORMED_LEDGER_ROW,
                    type: row.type,
                    expected: claimed.toString(),
                    actual: moved.toString(),
                    delta: (moved - claimed).toString(),
                    detail:
                        "|balance_after - balance_before| does " +
                        "not equal |amount|"
                });

            }

        }

        // ---------------------------------------------------
        // Chain continuity
        // ---------------------------------------------------
        for (const chain of [cashRows, bonusRows]) {
        for (let i = 1; i < chain.length; i += 1) {

            const previousAfter = big(chain[i - 1].balance_after);
            const thisBefore = big(chain[i].balance_before);

            if (previousAfter !== thisBefore) {

                clean = false;

                discrepancies.push({
                    userId: uid,
                    code: CODE.LEDGER_CHAIN_BREAK,
                    type: chain[i].type,
                    expected: previousAfter.toString(),
                    actual: thisBefore.toString(),
                    delta: (thisBefore - previousAfter).toString(),
                    detail:
                        "balance_before does not continue from " +
                        "the preceding row's balance_after"
                });

            }

            if (
                chain[i].created_at.getTime() ===
                chain[i - 1].created_at.getTime()
            ) {

                notes.push({
                    userId: uid,
                    note: NOTE.AMBIGUOUS_ORDER,
                    detail:
                        "two ledger rows share a created_at; " +
                        "chain order was resolved by id"
                });

            }

        }
        }

        // ---- ONE TERM, READ ONCE, USED BY BOTH CHECKS ----
        //
        // Hoisted out of the locked block below so that the two
        // comparisons provably read the SAME number. They use it
        // in opposite directions - subtracted from the ledger
        // head, added to the escrow total - and that is the whole
        // point: the money left available and arrived in locked,
        // so the same figure has to explain both sides. Two
        // separate lookups could drift; one cannot.
        const holdingWithdrawals = reservedByUser.get(uid) || 0n;

        // ---------------------------------------------------
        // Available balance against the ledger head
        // ---------------------------------------------------
        if (cashRows.length === 0) {

            // Not a discrepancy. A funded wallet that has never
            // transacted is exactly this, and so is every wallet
            // the moment createWallet() returns.
            notes.push({
                userId: uid,
                note: NOTE.NO_LEDGER,
                detail:
                    "wallet has no ledger rows; available " +
                    "balance cannot be derived"
            });

        } else {

            const head = big(
                cashRows[cashRows.length - 1].balance_after
            );

            // ---- THE HEAD IS NOT THE WHOLE EXPECTATION ----
            //
            // This compared `head` directly against available,
            // and note 4 above has stated the fact that breaks
            // that comparison since Phase 011 Stage 3 without
            // anyone drawing the available-side conclusion from
            // it: a reservation moves available into locked and
            // writes NO LEDGER ROW.
            //
            // So the head stops following available the moment a
            // reservation is open. Deposit 100, reserve 30: the
            // head still says 100 because nothing was
            // transferred, available says 70 because the money
            // stopped being spendable. Both are correct. Compared
            // directly they disagree by exactly the reserved
            // amount, and every wallet with an open withdrawal
            // and any ledger history was reported as an
            // AVAILABLE_MISMATCH - the same false positive on
            // sound state that note 4 was written to prevent on
            // the locked side.
            //
            // ---- WHY THE FIX IS A SUBTRACTION, NOT A ROW ----
            //
            // The alternative was to make reserveWithdrawal write
            // a ledger row, which would make the head follow
            // available again. That is refused for the reason
            // 011:29-35 gives: wallet_transactions records money
            // that MOVED, and a reservation moves nothing - it
            // shifts available into locked on one wallet and the
            // sum is unchanged. A row would claim a transfer that
            // did not happen, in the one table whose entire job
            // is to be the record of transfers.
            //
            // So the ledger stays silent and the EXPECTATION
            // carries the term instead:
            //
            //     expected available = head
            //                        - SUM(withdrawals.amount)
            //                          over the four holding
            //                          states
            //
            // Exactly the same four states the locked check adds,
            // read from the same map, one line above. The three
            // terminal states contribute nothing by exclusion,
            // not by arithmetic: PAID spent the money, FAILED and
            // CANCELLED returned it to available - and when they
            // returned it they raised available back to the head
            // on their own, which is why this subtraction must
            // never count them.
            //
            // ---- WHY THIS IS NOT DOUBLE-COUNTING ----
            //
            // The same amount appears in both comparisons because
            // it genuinely left one column and entered the other.
            // Subtracting it from the head and adding it to the
            // escrow total describes ONE movement from two ends.
            // Omitting it from either side is what would be
            // wrong.
            const expectedAvailable = head - holdingWithdrawals;

            if (expectedAvailable !== available) {

                clean = false;

                discrepancies.push({
                    userId: uid,
                    code: CODE.AVAILABLE_MISMATCH,
                    expected: expectedAvailable.toString(),
                    actual: available.toString(),
                    delta: (available - expectedAvailable)
                        .toString(),

                    // Both parts of the expectation, named. An
                    // operator reading a mismatch needs to know
                    // whether the head or the holding term moved,
                    // and re-deriving that by hand from a single
                    // combined figure is exactly the step that
                    // gets skipped at 3am. Aggregates of this
                    // wallet's own rows - no counterparty, no id.
                    head: head.toString(),
                    holding: holdingWithdrawals.toString(),

                    detail:
                        "wallets.available_balance does not " +
                        "equal the last ledger row's " +
                        "balance_after minus withdrawals still " +
                        "holding funds"
                });

            }

        }

        // ---------------------------------------------------
        // Locked balance against escrows AND reserved
        // withdrawals - the two things that put money there
        // ---------------------------------------------------
        const outstandingEscrow = escrowByUser.get(uid) || 0n;

        // The same term the available check subtracted, not a
        // second lookup of it. See the note where it is declared.
        const reservedWithdrawals = holdingWithdrawals;

        const outstanding = outstandingEscrow + reservedWithdrawals;

        if (outstanding !== locked) {

            clean = false;

            discrepancies.push({
                userId: uid,
                code: CODE.LOCKED_MISMATCH,
                expected: outstanding.toString(),
                actual: locked.toString(),
                delta: (locked - outstanding).toString(),

                // Named separately so an operator can see WHICH
                // contributor the balance was measured against
                // without re-running the queries by hand. Both
                // are aggregates this wallet's own rows already
                // state - no user id, no counterparty, nothing
                // the previous detail did not already imply.
                escrow: outstandingEscrow.toString(),
                reserved: reservedWithdrawals.toString(),

                detail:
                    "wallets.locked_balance does not equal " +
                    "outstanding LOCKED escrow plus RESERVED " +
                    "withdrawals"
            });

        }

        // ---- Bonus balance against the BONUS ledger head ----
        if (bonusRows.length > 0) {
            const bonusHead = big(
                bonusRows[bonusRows.length - 1].balance_after);
            if (bonusHead !== bonusAvailable) {
                clean = false;
                discrepancies.push({
                    userId: uid,
                    code: CODE.AVAILABLE_MISMATCH,
                    account: "BONUS",
                    expected: bonusHead.toString(),
                    actual: bonusAvailable.toString(),
                    delta: (bonusAvailable - bonusHead).toString(),
                    detail:
                        "wallets.bonus_balance does not equal " +
                        "the last BONUS ledger row's balance_after"
                });
            }
        }

        // ---- Bonus locked against outstanding bonus escrow ----
        const bonusOutstanding = bonusEscrowByUser.get(uid) || 0n;
        if (bonusOutstanding !== bonusLocked) {
            clean = false;
            discrepancies.push({
                userId: uid,
                code: CODE.LOCKED_MISMATCH,
                account: "BONUS",
                expected: bonusOutstanding.toString(),
                actual: bonusLocked.toString(),
                delta: (bonusLocked - bonusOutstanding).toString(),
                escrow: bonusOutstanding.toString(),
                detail:
                    "wallets.bonus_locked_balance does not equal " +
                    "outstanding LOCKED escrow bonus parts"
            });
        }

        if (clean) {
            balancedCount += 1;
        }

    }

    // ---- ledger rows belonging to no wallet ----
    //
    // Only meaningful on a full scan; a single-user query has
    // nothing to compare against.
    if (userId === null && limit === null) {

        const orphans = await db.query(
            `
            SELECT t.user_id, COUNT(*) AS n
            FROM wallet_transactions t
            LEFT JOIN wallets w ON w.user_id = t.user_id
            WHERE w.user_id IS NULL
            GROUP BY t.user_id
            `
        );

        for (const row of orphans.rows) {

            discrepancies.push({
                userId: row.user_id,
                code: CODE.ORPHAN_LEDGER_ROWS,
                expected: "0",
                actual: String(row.n),
                delta: String(row.n),
                detail: "ledger rows exist for a missing wallet"
            });

        }

    }

    return {
        checked: wallets.rows.length,
        balanced: balancedCount,
        discrepancies,
        notes
    };

}
