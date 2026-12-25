import pool from "../config/database.js";
import BonusWalletService from "../services/BonusWalletService.js";

/** Ledger type for a tournament prize payout. */
export const LEDGER_TOURNAMENT_PRIZE = "TOURNAMENT_PRIZE";

/** Ledger type for a cancelled-tournament refund. */
export const LEDGER_TOURNAMENT_REFUND = "TOURNAMENT_REFUND";

export default class EscrowService {

    // =========================================================
    // PARTIAL RELEASE - tournament pooled escrow
    // =========================================================
    //
    // A tournament collects N entry fees before any match
    // exists, then pays a handful of placings out of the pool.
    // releaseToWinner() below cannot express that: it moves one
    // whole escrow row to one winner, which is exactly right for
    // 1v1 and cannot pay 45% of a pool to first place.
    //
    // This adds the missing primitive and changes nothing about
    // the existing one.
    //
    // ---- RUNS INSIDE THE CALLER'S TRANSACTION ----
    // Takes an open client rather than calling pool.connect(),
    // following the convention MatchService.joinPaidMatch
    // already established with its externalClient parameter. A
    // prize payout has to commit or roll back with the rest of
    // the tournament finalisation; a method that owned its own
    // transaction could not offer that.
    //
    // ---- MONEY CANNOT BE CREATED ----
    // released_amount is incremented, never assigned, and the
    // database CHECK escrows_released_bounds refuses any value
    // outside 0..amount. So the guard below is the friendly
    // error and the constraint is the one that actually holds -
    // a bug in this method fails the statement rather than
    // minting funds.
    //
    // ---- IDEMPOTENCY ----
    // This method is NOT idempotent by itself and deliberately
    // does not try to be: it has no way to tell a retry from a
    // legitimate second placing payout. The caller supplies that
    // guarantee with a status guard on the tournament row, the
    // same way settlement does for a match. What IS guaranteed
    // here is that the total released can never exceed the
    // amount collected, whatever the caller does.
    //
    // @param {object} client - an OPEN pg client, in transaction
    // @param {object} options
    // @param {string} options.escrowId
    // @param {string} options.tournamentId - the escrow must
    //   belong to this tournament; a mismatch is refused.
    // @param {string} options.recipientUserId
    // @param {number} options.amount - smallest units, > 0
    // @param {string} [options.description]
    //
    // ---- ONE PRIZE IS ONE LEDGER ROW ----
    // A pooled prize is usually LARGER than any single escrow: a
    // 4-player 2 USDT tournament pays 6.2224 USDT to first place
    // out of four 2 USDT escrows, so that one prize is released
    // in four segments. Left to itself this method writes a
    // ledger row per SEGMENT, and the champion's history shows
    // four "Tournament prize" entries for one win. Worse, the
    // exactly-once audit stops working: counting rows can no
    // longer tell "one prize spanning four escrows" from "the
    // prize paid four times", and balance_before/after on each
    // fragment describes a balance the player never had.
    //
    // deferLedgerToCaller lets a caller that is paying ONE
    // placing across SEVERAL escrows suppress the per-segment
    // rows and write a single row covering the whole payout. The
    // default is false, so a caller that does nothing still gets
    // a ledger row and money cannot move unrecorded by omission.
    // A caller that passes true takes on the obligation, and
    // availableBefore/availableAfter are returned for exactly
    // that purpose: the FIRST segment's availableBefore and the
    // LAST segment's availableAfter bracket the real movement.
    //
    // @param {boolean} [options.deferLedgerToCaller=false]
    // @returns {Promise<object>} what was paid and what remains
    static async releaseAmount(client, {
        escrowId,
        tournamentId,
        recipientUserId,
        amount,
        description = "Tournament prize.",
        deferLedgerToCaller = false
    } = {}) {

        if (!client || typeof client.query !== "function") {
            throw new Error(
                "releaseAmount must run inside an open " +
                "transaction; pass the caller's client."
            );
        }

        if (!escrowId || !tournamentId || !recipientUserId) {
            throw new Error(
                "releaseAmount requires an escrow, a tournament " +
                "and a recipient."
            );
        }

        // Integer units only. A float here would be a rounding
        // error in somebody's balance.
        if (!Number.isInteger(amount) || amount <= 0) {
            throw new Error(
                `Payout amount must be a positive integer, got ` +
                `${amount}.`
            );
        }

        // -----------------------------------------------------
        // Lock the escrow
        // -----------------------------------------------------

        const escrowResult = await client.query(
            `
            SELECT *
            FROM escrows
            WHERE id = $1
            FOR UPDATE
            `,
            [escrowId]
        );

        if (escrowResult.rows.length === 0) {
            throw new Error(`Escrow ${escrowId} not found.`);
        }

        const escrow = escrowResult.rows[0];

        // A tournament escrow, belonging to THIS tournament.
        // Without this a caller holding any escrow id could pay
        // themselves out of an unrelated pool.
        if (escrow.tournament_id !== tournamentId) {
            throw new Error(
                `Escrow ${escrowId} does not belong to tournament ` +
                `${tournamentId}.`
            );
        }

        if (escrow.match_id !== null) {
            throw new Error(
                `Escrow ${escrowId} belongs to a match and cannot ` +
                "be released as a tournament prize."
            );
        }

        if (escrow.status !== "LOCKED") {
            throw new Error(
                `Escrow ${escrowId} is ${escrow.status}, not LOCKED.`
            );
        }

        const total = Number(escrow.amount);
        const already = Number(escrow.released_amount);
        const remaining = total - already;

        if (amount > remaining) {
            throw new Error(
                `Payout of ${amount} exceeds the ${remaining} ` +
                `remaining in escrow ${escrowId}.`
            );
        }

        // -----------------------------------------------------
        // Credit the recipient
        // -----------------------------------------------------

        const walletResult = await client.query(
            `
            SELECT available_balance, locked_balance,
                bonus_balance, bonus_locked_balance
            FROM wallets
            WHERE user_id = $1
            FOR UPDATE
            `,
            [recipientUserId]
        );

        if (walletResult.rows.length === 0) {
            throw new Error(
                `No wallet for recipient ${recipientUserId}.`
            );
        }

        const wallet = walletResult.rows[0];

        // Step414: a segment consumes the escrow's BONUS part
        // first. From ANOTHER player's escrow the whole segment
        // is profit -> recipient CASH. From the recipient's OWN
        // escrow, its bonus portion returns to BONUS (own stake
        // never converts to withdrawable cash).
        const seg = BonusWalletService.segmentParts(escrow, amount);
        const ownEscrow = escrow.user_id === recipientUserId;
        const bonusCredit = ownEscrow ? seg.bonusPart : 0;
        const cashCredit = amount - bonusCredit;
        const { bonus: bonusBefore } =
            BonusWalletService.walletBonus(wallet);
        const bonusAfter = bonusBefore + bonusCredit;

        const availableBefore = Number(wallet.available_balance);
        const availableAfter = availableBefore + cashCredit;

        await client.query(
            `
            UPDATE wallets
            SET available_balance = $1,
                bonus_balance = $2,
                updated_at = NOW()
            WHERE user_id = $3
            `,
            [availableAfter, bonusAfter, recipientUserId]
        );

        // -----------------------------------------------------
        // Release the locked funds of the payer
        // -----------------------------------------------------
        //
        // The amount leaves the ESCROW OWNER's locked_balance -
        // that is whose money it was. Paying a recipient without
        // this would create money.

        const payerResult = await client.query(
            `
            SELECT locked_balance, bonus_locked_balance
            FROM wallets
            WHERE user_id = $1
            FOR UPDATE
            `,
            [escrow.user_id]
        );

        if (payerResult.rows.length === 0) {
            throw new Error(
                `No wallet for escrow owner ${escrow.user_id}.`
            );
        }

        const lockedBefore = Number(payerResult.rows[0].locked_balance);
        const bonusLockedBefore =
            Number(payerResult.rows[0].bonus_locked_balance || 0);

        if (lockedBefore < seg.cashPart ||
            bonusLockedBefore < seg.bonusPart) {
            throw new Error(
                `Escrow owner ${escrow.user_id} has ${lockedBefore} ` +
                `locked, cannot release ${amount}.`
            );
        }

        await client.query(
            `
            UPDATE wallets
            SET locked_balance = $1,
                bonus_locked_balance = $2,
                updated_at = NOW()
            WHERE user_id = $3
            `,
            [lockedBefore - seg.cashPart,
                bonusLockedBefore - seg.bonusPart, escrow.user_id]
        );

        // Another player's bonus segment is consumed for them;
        // the recipient's own returned bonus is not.
        if (!ownEscrow) {
            await BonusWalletService.consumeBonusGrants(
                client, escrow.user_id, seg.bonusPart);
        }

        // -----------------------------------------------------
        // Advance the escrow, and close it when spent
        // -----------------------------------------------------

        const releasedAfter = already + amount;

        await client.query(
            `
            UPDATE escrows
            SET released_amount = $1,
                status = CASE WHEN $1 >= amount
                    THEN 'SETTLED' ELSE status END
            WHERE id = $2
            AND status = 'LOCKED'
            `,
            [releasedAfter, escrowId]
        );

        // -----------------------------------------------------
        // Ledger
        // -----------------------------------------------------
        //
        // Positive amount with balance_before/after showing the
        // direction - the same convention MATCH_ENTRY,
        // MATCH_REFUND and MATCH_WIN already use.
        //
        // Skipped only when the caller has said it is paying one
        // placing across several escrows and will write the one
        // row itself. See the header.

        if (!deferLedgerToCaller) {

            await client.query(
                `
                INSERT INTO wallet_transactions (
                    user_id,
                    type,
                    amount,
                    balance_before,
                    balance_after,
                    reference_id,
                    description
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7)
                `,
                [
                    recipientUserId,
                    LEDGER_TOURNAMENT_PRIZE,
                    cashCredit,
                    availableBefore,
                    availableAfter,
                    tournamentId,
                    description
                ]
            );

            if (bonusCredit > 0) {
                await BonusWalletService.insertBonusLedger(client, {
                    userId: recipientUserId,
                    type: LEDGER_TOURNAMENT_PRIZE,
                    amount: bonusCredit,
                    before: bonusBefore, after: bonusAfter,
                    referenceId: tournamentId,
                    description:
                        "Tournament bonus stake returned to bonus."
                });
            }

        }

        return {
            success: true,
            escrowId,
            tournamentId,
            recipientUserId,
            amount,
            cashCredit,
            bonusCredit,
            availableBefore,
            availableAfter,
            bonusBefore,
            bonusAfter,
            ledgerWritten: !deferLedgerToCaller,
            releasedTotal: releasedAfter,
            remaining: total - releasedAfter,
            fullySettled: releasedAfter >= total
        };

    }

    // =========================================================
    // REFUND A TOURNAMENT ESCROW - inside the caller's txn
    // =========================================================
    //
    // refund() below is match-scoped: it walks matches -> escrow
    // -> wallet and owns its own transaction. A tournament escrow
    // has no match to walk from, and a cancellation must refund
    // EVERY registered player atomically - one player's failure
    // has to roll the whole thing back. Neither is possible
    // through refund(), so this is the tournament equivalent.
    //
    // Returns the amount refunded, or 0 if the escrow was
    // already settled or refunded. Returning 0 rather than
    // throwing is what makes cancellation idempotent: a second
    // cancellation walks the same escrows, finds them all
    // REFUNDED, and credits nobody.
    //
    // @param {object} client - an OPEN pg client, in transaction
    // @param {object} options
    // @param {string} options.escrowId
    // @param {string} options.tournamentId
    // @returns {Promise<{refunded: number, alreadyDone: boolean}>}
    static async refundTournamentEscrow(client, {
        escrowId,
        tournamentId,
        description = "Tournament cancelled; entry fee refunded."
    } = {}) {

        if (!client || typeof client.query !== "function") {
            throw new Error(
                "refundTournamentEscrow must run inside an open " +
                "transaction; pass the caller's client."
            );
        }

        if (!escrowId || !tournamentId) {
            throw new Error(
                "refundTournamentEscrow requires an escrow and a " +
                "tournament."
            );
        }

        const escrowResult = await client.query(
            `
            SELECT *
            FROM escrows
            WHERE id = $1
            FOR UPDATE
            `,
            [escrowId]
        );

        if (escrowResult.rows.length === 0) {
            throw new Error(`Escrow ${escrowId} not found.`);
        }

        const escrow = escrowResult.rows[0];

        if (escrow.tournament_id !== tournamentId) {
            throw new Error(
                `Escrow ${escrowId} does not belong to tournament ` +
                `${tournamentId}.`
            );
        }

        if (escrow.match_id !== null) {
            throw new Error(
                `Escrow ${escrowId} belongs to a match; use ` +
                "refund() for that."
            );
        }

        // Already dealt with. NOT an error - this is the second
        // cancellation, and it must credit nobody.
        if (escrow.status !== "LOCKED") {
            return { refunded: 0, alreadyDone: true };
        }

        const amount = Number(escrow.amount) -
            Number(escrow.released_amount);

        if (amount <= 0) {
            return { refunded: 0, alreadyDone: true };
        }

        const walletResult = await client.query(
            `
            SELECT available_balance, locked_balance,
                bonus_balance, bonus_locked_balance
            FROM wallets
            WHERE user_id = $1
            FOR UPDATE
            `,
            [escrow.user_id]
        );

        if (walletResult.rows.length === 0) {
            throw new Error(
                `No wallet for escrow owner ${escrow.user_id}.`
            );
        }

        const wallet = walletResult.rows[0];

        const availableBefore = Number(wallet.available_balance);
        const lockedBefore = Number(wallet.locked_balance);
        const { bonus: bonusBefore, bonusLocked: bonusLockedBefore } =
            BonusWalletService.walletBonus(wallet);
        // Remaining parts (bonus-first release consumption).
        const parts = BonusWalletService.remainingParts(escrow);

        if (lockedBefore < parts.cashPart ||
            bonusLockedBefore < parts.bonusPart) {
            throw new Error(
                `Escrow owner ${escrow.user_id} has ${lockedBefore} ` +
                `locked, cannot refund ${amount}.`
            );
        }

        const availableAfter = availableBefore + parts.cashPart;
        const bonusAfter = bonusBefore + parts.bonusPart;

        await client.query(
            `
            UPDATE wallets
            SET available_balance = $1,
                locked_balance = $2,
                bonus_balance = $3,
                bonus_locked_balance = $4,
                updated_at = NOW()
            WHERE user_id = $5
            `,
            [availableAfter, lockedBefore - parts.cashPart,
                bonusAfter, bonusLockedBefore - parts.bonusPart,
                escrow.user_id]
        );

        // Guarded on status so a concurrent transaction that
        // somehow reached the same row cannot refund twice - the
        // UPDATE simply matches nothing the second time.
        const marked = await client.query(
            `
            UPDATE escrows
            SET status = 'REFUNDED'
            WHERE id = $1
            AND status = 'LOCKED'
            `,
            [escrowId]
        );

        if (marked.rowCount === 0) {
            throw new Error(
                `Escrow ${escrowId} changed status concurrently; ` +
                "refusing to refund."
            );
        }

        await client.query(
            `
            INSERT INTO wallet_transactions (
                user_id, type, amount,
                balance_before, balance_after,
                reference_id, description
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            `,
            [
                escrow.user_id,
                LEDGER_TOURNAMENT_REFUND,
                parts.cashPart,
                availableBefore,
                availableAfter,
                tournamentId,
                description
            ]
        );

        if (parts.bonusPart > 0) {
            await BonusWalletService.insertBonusLedger(client, {
                userId: escrow.user_id,
                type: LEDGER_TOURNAMENT_REFUND,
                amount: parts.bonusPart,
                before: bonusBefore, after: bonusAfter,
                referenceId: tournamentId,
                description:
                    "Tournament bonus stake returned to bonus."
            });
        }

        return { refunded: amount, cashPart: parts.cashPart,
            bonusPart: parts.bonusPart, alreadyDone: false };

    }

    // =========================================================
    // RELEASE ESCROW TO WINNER
    // =========================================================

    static async releaseToWinner(
        escrowId,
        winnerUserId,
        referenceId = null
    ) {

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            // -------------------------------------------------
            // Lock the escrow row
            // -------------------------------------------------

            const escrowResult = await client.query(
                `
                SELECT *
                FROM escrows
                WHERE id = $1
                FOR UPDATE
                `,
                [escrowId]
            );

            if (escrowResult.rows.length === 0) {

                throw new Error(
                    "Escrow not found."
                );

            }

            const escrow = escrowResult.rows[0];

            // -------------------------------------------------
            // Prevent double settlement
            // -------------------------------------------------

            if (escrow.status !== "LOCKED") {

                throw new Error(
                    `Escrow already settled: ${escrow.status}`
                );

            }

            // -------------------------------------------------
            // Make sure winner is a participant
            // -------------------------------------------------

            if (escrow.user_id === winnerUserId) {

                throw new Error(
                    "Winner cannot be the same user as the escrow owner."
                );

            }

            const amount =
                Number(escrow.amount);
            const parts = BonusWalletService.escrowParts(escrow);

            // -------------------------------------------------
            // Lock winner wallet
            // -------------------------------------------------

            const winnerWalletResult =
                await client.query(
                    `
                    SELECT *
                    FROM wallets
                    WHERE user_id = $1
                    FOR UPDATE
                    `,
                    [winnerUserId]
                );

            if (
                winnerWalletResult.rows.length === 0
            ) {

                throw new Error(
                    "Winner wallet not found."
                );

            }

            const winnerWallet =
                winnerWalletResult.rows[0];

            const winnerBefore =
                Number(
                    winnerWallet.available_balance
                );

            const winnerAfter =
                winnerBefore + amount;

            // -------------------------------------------------
            // Credit winner
            // -------------------------------------------------

            await client.query(
                `
                UPDATE wallets
                SET
                    available_balance = $1,
                    updated_at = NOW()
                WHERE user_id = $2
                `,
                [
                    winnerAfter,
                    winnerUserId
                ]
            );

            // Consume the owner's locked parts (cash + bonus):
            // the whole amount is profit to the winner's CASH,
            // and the owner's bonus grant remaining burns.
            const ownerResult = await client.query(
                `SELECT locked_balance, bonus_locked_balance
                 FROM wallets WHERE user_id = $1 FOR UPDATE`,
                [escrow.user_id]);
            if (ownerResult.rows.length === 0) {
                throw new Error("Escrow owner wallet not found.");
            }
            const ownerLocked =
                Number(ownerResult.rows[0].locked_balance);
            const ownerBonusLocked = Number(
                ownerResult.rows[0].bonus_locked_balance || 0);
            if (ownerLocked < parts.cashPart ||
                ownerBonusLocked < parts.bonusPart) {
                throw new Error(
                    "Escrow owner locked balance is insufficient.");
            }
            await client.query(
                `UPDATE wallets
                 SET locked_balance = $1,
                     bonus_locked_balance = $2,
                     updated_at = NOW()
                 WHERE user_id = $3`,
                [ownerLocked - parts.cashPart,
                    ownerBonusLocked - parts.bonusPart,
                    escrow.user_id]);
            await BonusWalletService.consumeBonusGrants(
                client, escrow.user_id, parts.bonusPart);

            // -------------------------------------------------
            // Update escrow
            // -------------------------------------------------

            await client.query(
                `
                UPDATE escrows
                SET
                    status = 'SETTLED'
                WHERE id = $1
                `,
                [escrowId]
            );

            // -------------------------------------------------
            // Record winner transaction
            // -------------------------------------------------

            await client.query(
                `
                INSERT INTO wallet_transactions (
                    user_id,
                    type,
                    amount,
                    balance_before,
                    balance_after,
                    reference_id,
                    description
                )
                VALUES (
                    $1,
                    'MATCH_WIN',
                    $2,
                    $3,
                    $4,
                    $5,
                    $6
                )
                `,
                [
                    winnerUserId,
                    amount,
                    winnerBefore,
                    winnerAfter,
                    referenceId,
                    "Match winnings."
                ]
            );

            await client.query("COMMIT");

            return {
                success: true,
                winnerUserId,
                amount,
                status: "SETTLED"
            };

        } catch (error) {

            await client.query("ROLLBACK");

            throw error;

        } finally {

            client.release();

        }

    }


    // =========================================================
    // REFUND ESCROW
    // =========================================================
    //
    // ---- SCOPE ----
    // This is DEV/TEST FIXTURE INFRASTRUCTURE. Its only caller is
    // POST /api/wallet/test-refund, which 404s in production. The
    // real refund paths - a player cancelling a WAITING match,
    // and the stale-match reaper - live in
    // MatchmakingService.cancelWaitingMatch() and do not come
    // through here at all. Nothing below changes them.
    //
    // ---- WHY IT NEEDED AUTHORIZATION ----
    // Phase 17.9: this function took an escrow id and refunded
    // it. No actor, no ownership, no match status. The route
    // above it had `authenticate` and nothing else, and the
    // server was emitting escrow ids to clients in
    // matchmaking:joined. A player who was losing could refund
    // their own stake mid-game; settleMatch then failed forever
    // ("Escrow ... is already REFUNDED") and the OPPONENT's stake
    // stayed LOCKED with no recovery path.
    //
    // Authorization is enforced HERE, inside the transaction,
    // rather than only in the route. A check in the route is
    // advisory - it reads rows that can change before the write.
    // Under these locks, what was authorised is what is refunded.
    //
    // ---- LOCK ORDER: match -> escrow -> wallet ----
    // Matches cancelWaitingMatch() and (as of 17.10) settleMatch.
    // The match id is discovered by an UNLOCKED read first, which
    // is only a hint; the authoritative escrow row is re-read
    // FOR UPDATE after the match row is held. Same
    // discover-then-lock shape the reaper uses.
    //
    // @param {string} escrowId
    // @param {string|null} [referenceId] - ledger reference.
    // @param {object} options
    // @param {string} options.actorUserId - REQUIRED. The
    //   authenticated user performing the refund. There is no
    //   default and no system bypass: a caller that cannot name
    //   an actor has no business refunding money.
    // @param {string[]} [options.allowedMatchStatuses] - match
    //   states a refund may be issued in. Defaults to the only
    //   safe pair.

    static async refund(
        escrowId,
        referenceId = null,
        options = {}
    ) {

        const actorUserId = options.actorUserId;

        // Checked before a connection is even taken. A missing
        // actor is a programming error, not a runtime condition,
        // and it must fail identically whether or not a database
        // is reachable.
        if (
            typeof actorUserId !== "string" ||
            actorUserId.length === 0
        ) {

            throw new Error(
                "EscrowService.refund requires options." +
                "actorUserId - the authenticated user performing " +
                "the refund. Refusing to refund anonymously."
            );

        }

        // PLAYING is excluded on purpose: that is the mid-match
        // stake-pull described above. FINISHED is excluded too -
        // a settled match's escrows are already SETTLED, and a
        // refund there would be an attempt to unwind a payout.
        const allowedMatchStatuses =
            Array.isArray(options.allowedMatchStatuses)
                ? options.allowedMatchStatuses
                : ["WAITING", "CANCELLED"];

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            // -------------------------------------------------
            // Discover the match (advisory read, no lock)
            // -------------------------------------------------

            const owningMatch = await client.query(
                `
                SELECT match_id
                FROM escrows
                WHERE id = $1
                `,
                [escrowId]
            );

            if (owningMatch.rows.length === 0) {

                throw new Error(
                    "Escrow not found."
                );

            }

            const matchId = owningMatch.rows[0].match_id;

            // -------------------------------------------------
            // Lock match, then check its status
            // -------------------------------------------------

            const matchResult = await client.query(
                `
                SELECT id, status
                FROM matches
                WHERE id = $1
                FOR UPDATE
                `,
                [matchId]
            );

            if (matchResult.rows.length === 0) {

                throw new Error(
                    "Match not found for this escrow."
                );

            }

            const matchStatus = matchResult.rows[0].status;

            if (!allowedMatchStatuses.includes(matchStatus)) {

                throw new Error(
                    `Refusing to refund an escrow on a ` +
                    `${matchStatus} match. Allowed: ` +
                    allowedMatchStatuses.join(", ") + "."
                );

            }

            // -------------------------------------------------
            // Lock escrow
            // -------------------------------------------------

            const escrowResult = await client.query(
                `
                SELECT *
                FROM escrows
                WHERE id = $1
                FOR UPDATE
                `,
                [escrowId]
            );

            if (escrowResult.rows.length === 0) {

                throw new Error(
                    "Escrow not found."
                );

            }

            const escrow =
                escrowResult.rows[0];

            // -------------------------------------------------
            // Ownership
            // -------------------------------------------------
            // Own escrow only. There is no "refund a teammate"
            // case, and adding one would need a real permission
            // model - which this phase deliberately does not
            // build.

            if (escrow.user_id !== actorUserId) {

                throw new Error(
                    "You may only refund your own escrow."
                );

            }

            // -------------------------------------------------
            // Prevent double refund
            // -------------------------------------------------

            if (escrow.status !== "LOCKED") {

                throw new Error(
                    `Escrow already settled: ${escrow.status}`
                );

            }

            const userId =
                escrow.user_id;

            const amount =
                Number(escrow.amount);
            const parts = BonusWalletService.escrowParts(escrow);

            // -------------------------------------------------
            // Lock wallet
            // -------------------------------------------------

            const walletResult =
                await client.query(
                    `
                    SELECT *
                    FROM wallets
                    WHERE user_id = $1
                    FOR UPDATE
                    `,
                    [userId]
                );

            if (walletResult.rows.length === 0) {

                throw new Error(
                    "Wallet not found."
                );

            }

            const wallet =
                walletResult.rows[0];

            const availableBefore =
                Number(
                    wallet.available_balance
                );

            const lockedBefore =
                Number(
                    wallet.locked_balance
                );
            const { bonus: bonusBefore,
                bonusLocked: bonusLockedBefore } =
                BonusWalletService.walletBonus(wallet);

            if (lockedBefore < parts.cashPart ||
                bonusLockedBefore < parts.bonusPart) {

                throw new Error(
                    "Locked balance is smaller than escrow amount."
                );

            }

            const availableAfter =
                availableBefore + parts.cashPart;

            const lockedAfter =
                lockedBefore - parts.cashPart;
            const bonusAfter = bonusBefore + parts.bonusPart;
            const bonusLockedAfter =
                bonusLockedBefore - parts.bonusPart;

            // -------------------------------------------------
            // Return funds to available balance
            // -------------------------------------------------

            await client.query(
                `
                UPDATE wallets
                SET
                    available_balance = $1,
                    locked_balance = $2,
                    bonus_balance = $3,
                    bonus_locked_balance = $4,
                    updated_at = NOW()
                WHERE user_id = $5
                `,
                [
                    availableAfter,
                    lockedAfter,
                    bonusAfter,
                    bonusLockedAfter,
                    userId
                ]
            );

            // -------------------------------------------------
            // Update escrow
            // -------------------------------------------------

            await client.query(
                `
                UPDATE escrows
                SET
                    status = 'REFUNDED'
                WHERE id = $1
                `,
                [escrowId]
            );

            // -------------------------------------------------
            // Record refund
            // -------------------------------------------------

            await client.query(
                `
                INSERT INTO wallet_transactions (
                    user_id,
                    type,
                    amount,
                    balance_before,
                    balance_after,
                    reference_id,
                    description
                )
                VALUES (
                    $1,
                    'MATCH_REFUND',
                    $2,
                    $3,
                    $4,
                    $5,
                    $6
                )
                `,
                [
                    userId,
                    parts.cashPart,
                    availableBefore,
                    availableAfter,
                    referenceId,
                    "Match escrow refunded."
                ]
            );

            if (parts.bonusPart > 0) {
                await BonusWalletService.insertBonusLedger(client, {
                    userId, type: "MATCH_REFUND",
                    amount: parts.bonusPart,
                    before: bonusBefore, after: bonusAfter,
                    referenceId,
                    description:
                        "Match bonus stake returned to bonus."
                });
            }

            await client.query("COMMIT");

            return {
                success: true,
                userId,
                amount,
                status: "REFUNDED"
            };

        } catch (error) {

            await client.query("ROLLBACK");

            throw error;

        } finally {

            client.release();

        }

    }


    /**
     * Release `amount` from a LOCKED tournament escrow to the
     * PLATFORM rather than to a player: the payer's locked balance
     * drops, the escrow's released_amount rises, and no wallet is
     * credited. The caller records the platform_fees row (one per
     * tournament) so the money is accounted for exactly once.
     *
     * Runs inside the caller's transaction, like releaseAmount.
     */
    static async releaseToPlatform(client, {
        escrowId,
        tournamentId,
        amount
    } = {}) {

        if (!client || typeof client.query !== "function") {
            throw new Error(
                "releaseToPlatform must run inside an open " +
                "transaction; pass the caller's client."
            );
        }

        if (!Number.isInteger(amount) || amount <= 0) {
            throw new Error(
                `Fee amount must be a positive integer, got ${amount}.`
            );
        }

        const escrowResult = await client.query(
            `SELECT * FROM escrows WHERE id = $1 FOR UPDATE`,
            [escrowId]
        );

        if (escrowResult.rows.length === 0) {
            throw new Error(`Escrow ${escrowId} not found.`);
        }

        const escrow = escrowResult.rows[0];

        if (escrow.tournament_id !== tournamentId) {
            throw new Error(
                `Escrow ${escrowId} does not belong to tournament ` +
                `${tournamentId}.`
            );
        }

        if (escrow.status !== "LOCKED") {
            throw new Error(
                `Escrow ${escrowId} is ${escrow.status}, not LOCKED.`
            );
        }

        const remaining =
            Number(escrow.amount) - Number(escrow.released_amount);

        if (amount > remaining) {
            throw new Error(
                `Fee of ${amount} exceeds the ${remaining} ` +
                `remaining in escrow ${escrowId}.`
            );
        }

        const seg = BonusWalletService.segmentParts(escrow, amount);
        const payerResult = await client.query(
            `
            SELECT locked_balance, bonus_locked_balance
            FROM wallets
            WHERE user_id = $1
            FOR UPDATE
            `,
            [escrow.user_id]
        );

        if (payerResult.rows.length === 0) {
            throw new Error(
                `No wallet for escrow owner ${escrow.user_id}.`
            );
        }

        const lockedBefore = Number(payerResult.rows[0].locked_balance);
        const bonusLockedBefore =
            Number(payerResult.rows[0].bonus_locked_balance || 0);

        if (lockedBefore < seg.cashPart ||
            bonusLockedBefore < seg.bonusPart) {
            throw new Error(
                `Escrow owner ${escrow.user_id} has ${lockedBefore} ` +
                `locked, cannot release ${amount} to the platform.`
            );
        }

        await client.query(
            `
            UPDATE wallets
            SET locked_balance = $1,
                bonus_locked_balance = $2,
                updated_at = NOW()
            WHERE user_id = $3
            `,
            [lockedBefore - seg.cashPart,
                bonusLockedBefore - seg.bonusPart, escrow.user_id]
        );
        await BonusWalletService.consumeBonusGrants(
            client, escrow.user_id, seg.bonusPart);

        const releasedAfter = Number(escrow.released_amount) + amount;

        await client.query(
            `
            UPDATE escrows
            SET released_amount = $1,
                status = CASE WHEN $1 >= amount
                    THEN 'SETTLED' ELSE status END
            WHERE id = $2
            AND status = 'LOCKED'
            `,
            [releasedAfter, escrowId]
        );

        return { escrowId, amount, cashPart: seg.cashPart,
            bonusPart: seg.bonusPart, releasedAfter };

    }

}
