// ============================================================
// VOID A PLAYING MATCH - DOUBLE ABANDONMENT
// ============================================================
//
// Both players walked away from a live paid match. There is no
// winner to derive and no honest way to invent one, so the match
// is voided and both stakes go back.
//
// ---- WHY THIS IS NOT cancelWaitingMatch ----
// The audit's first question was whether the verified WAITING
// cancellation could be reused. It cannot, and deliberately so:
// it re-reads the match status INSIDE its own FOR UPDATE and
// returns NOT_WAITING for anything else. That refusal is a
// security property, not an inconvenience - it is what stops a
// player cancelling a match that is already in progress and
// walking off with their stake. Relaxing it to accept PLAYING
// would widen the socket-reachable matchmaking:cancel path to
// cover live games, which is precisely the hole 17.9 closed.
//
// So this is a separate, narrower operation. It is NOT reachable
// from any socket or REST handler: the only caller is the durable
// abandonment sweep, and the only condition under which it acts
// is one no player can manufacture on demand - BOTH players
// stale past the grace period.
//
// ---- WHAT IS SHARED ----
// The ledger type is imported, not redeclared, so a refund
// written here is indistinguishable from one written by the
// WAITING path. Accounting SHAPE is identical: positive amount,
// available_balance before/after, reference_id = matchId,
// locked_balance not represented on either side.
//
// ---- LOCK ORDER: matches -> match_players -> escrows -> wallets
// Identical to cancelWaitingMatch, and compatible with
// settleMatch (matches -> escrows -> wallets). Every money path
// in this project starts at `matches`. Escrows and wallets are
// taken ORDER BY user_id so two concurrent operations on the same
// match acquire in the same sequence.
//
// ---- INTEGER UNITS ----
// Every amount is a BIGINT read into a JS integer and written
// back unchanged. No division, no rates, no floats.

import pool from "../config/database.js";
import { LEDGER_MATCH_REFUND } from "./MatchmakingService.js";
import BonusWalletService from "./BonusWalletService.js";

/** The terminal status a voided match takes. */
export const VOID_STATUS = "CANCELLED";

export const VOID_RESULT = {
    VOIDED: "VOIDED",
    NOT_FOUND: "NOT_FOUND",
    NOT_PLAYING: "NOT_PLAYING",
    ALREADY_VOIDED: "ALREADY_VOIDED",
    NOT_BOTH_ABANDONED: "NOT_BOTH_ABANDONED",
    WRONG_PLAYER_COUNT: "WRONG_PLAYER_COUNT",
    ESCROW_NOT_LOCKED: "ESCROW_NOT_LOCKED",

    // The STRANDED_STALE precondition failed when re-read under
    // the match lock. Deliberately ONE code for all three ways it
    // can fail - activity advanced, a seat departed, or the
    // timestamp is NULL - because every one of them means the
    // same thing to the caller: this match is not stranded, do
    // not touch its money.
    NOT_STRANDED: "NOT_STRANDED"
};

/**
 * WHY a match is being voided.
 *
 * Both reasons end in exactly the same money: both stakes back,
 * no winner. What differs is the PRECONDITION that justifies it,
 * and each is checked under the same match row lock.
 *
 * ---- BOTH_ABANDONED ----
 * The original reason. Both players' match_players.left_at are
 * set and older than a grace period, so nobody is left in the
 * match. Requires options.graceMs.
 *
 * ---- STRANDED_STALE (CP63) ----
 * The match is PLAYING, no shot has resolved for a long time,
 * and NEITHER player is recorded as having left. That is the
 * signature of a process that died holding the board: a crash
 * writes no left_at (handleDisconnect derives the matches it
 * marks from the in-memory poolGames, which the crash destroyed),
 * and poolGames is never rebuilt at boot - so neither existing
 * sweep arm can see the match and its escrows stay LOCKED.
 * Requires options.staleMs.
 *
 * ---- WHY STRANDED_STALE STILL ONLY VOIDS ----
 * Nothing durable survives a crash that could name a winner.
 * currentPlayerId, the board and the shot state are all
 * process-local. Refunding both stakes is the only outcome that
 * can be justified from what the database still knows. A board
 * snapshot does not change this: a gameOver snapshot on a
 * PLAYING row is refused, never settled from (fail-closed
 * policy, Wave 18/19).
 *
 * A stranded TOURNAMENT bracket match never reaches this file:
 * it holds no match escrow, so the two-escrow precondition below
 * could only refuse it forever. MatchAbandonmentService routes
 * it to TournamentService.cancelForStrandedMatch instead
 * (Wave 19), which refunds the whole pool.
 */
export const VOID_REASON = {
    BOTH_ABANDONED: "BOTH_ABANDONED",
    STRANDED_STALE: "STRANDED_STALE"
};

export default class MatchVoidService {

    /**
     * Voids a PLAYING match both of whose players have abandoned,
     * returning both stakes. One transaction, all or nothing.
     *
     * Every identity is read from the database inside the
     * transaction. The caller supplies a matchId and a grace
     * period and nothing else - there is no parameter through
     * which a winner, a recipient or an amount could be named.
     *
     * @param {string} matchId
     * @param {object} options
     * @param {number} options.graceMs - REQUIRED. How stale
     *   left_at must be. No default: a caller that has not
     *   thought about the grace period must not void a match.
     * @param {Function} [options._afterWalletUpdate] - fault
     *   injection for the rollback test ONLY. Called after each
     *   wallet UPDATE; throwing from it must leave the database
     *   untouched. No production caller passes this.
     *
     * @returns {Promise<{ok: boolean, reason: string, ...}>}
     */
    static async voidAbandonedMatch(matchId, options = {}) {

        return MatchVoidService.voidMatch({
            ...options,
            matchId,
            reason: VOID_REASON.BOTH_ABANDONED
        });

    }

    /**
     * The ONE money transaction. Both void reasons run through it.
     *
     * ---- WHY GENERALIZED RATHER THAN DUPLICATED (CP63) ----
     *
     * CP63 needed a second justification for voiding a match. The
     * obvious route was a sibling method, and it was the wrong
     * one: steps 3 to 6 below - escrow locking, the all-LOCKED
     * gate, wallet locking, balance restoration, the refund
     * ledger row and the escrow compare-and-set - are the entire
     * money path. Copying them would mean two places that pay
     * people, which is two places to get it wrong.
     *
     * So exactly ONE thing varies by reason: the precondition at
     * step 2b. Everything that touches money is shared, and the
     * BOTH_ABANDONED branch is byte-for-byte the behaviour it had
     * before.
     *
     * @param {object} options
     * @param {string} options.matchId
     * @param {string} options.reason - a VOID_REASON.
     * @param {number} [options.graceMs] - REQUIRED for
     *   BOTH_ABANDONED. How stale left_at must be. No default: a
     *   caller that has not thought about the grace period must
     *   not void a match.
     * @param {number} [options.staleMs] - REQUIRED for
     *   STRANDED_STALE. How old last_activity_at must be.
     * @param {Function} [options._afterWalletUpdate] - fault
     *   injection for the rollback test ONLY.
     *
     * @returns {Promise<{ok: boolean, reason: string, ...}>}
     */
    static async voidMatch(options = {}) {

        const { matchId, reason } = options;

        if (
            reason !== VOID_REASON.BOTH_ABANDONED &&
            reason !== VOID_REASON.STRANDED_STALE
        ) {
            throw new Error(
                "voidMatch requires an explicit options.reason of " +
                `${VOID_REASON.BOTH_ABANDONED} or ` +
                `${VOID_REASON.STRANDED_STALE}.`
            );
        }

        const bothAbandoned =
            reason === VOID_REASON.BOTH_ABANDONED;

        // ---- EACH REASON DEMANDS ITS OWN WINDOW ----
        //
        // Kept as two separate options rather than one shared
        // number. They measure different things - how long ago a
        // player LEFT versus how long ago a shot RESOLVED - and a
        // single knob would silently retune both.
        const graceMs = bothAbandoned ? options.graceMs : null;
        const staleMs = bothAbandoned ? null : options.staleMs;

        if (bothAbandoned) {

            // Message unchanged: existing callers and tests assert
            // on this text.
            if (!Number.isFinite(graceMs) || graceMs < 0) {
                throw new Error(
                    "voidAbandonedMatch requires a numeric " +
                    "options.graceMs."
                );
            }

        } else if (!Number.isFinite(staleMs) || staleMs <= 0) {

            // Strictly positive, unlike graceMs. A zero staleness
            // window would make every PLAYING match instantly
            // "stranded" and refund the entire table.
            throw new Error(
                "voidMatch(STRANDED_STALE) requires a positive " +
                "numeric options.staleMs."
            );

        }

        if (!matchId) {
            return { ok: false, reason: VOID_RESULT.NOT_FOUND };
        }

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            // ---- 1. match ----
            //
            // ---- THE STALENESS IS RE-EVALUATED HERE (CP63) ----
            //
            // Not trusted from the caller, and not trusted from
            // whatever discovery query found this match. The
            // sweep's SELECT runs outside any lock and its answer
            // is a HINT that may be seconds old - by the time we
            // get here a shot may have resolved and moved
            // last_activity_at forward. So the predicate is
            // recomputed by PostgreSQL against NOW(), inside this
            // transaction, under the row lock that settlement and
            // the other sweep arm also take. Anything that
            // advanced the timestamp before this line is visible;
            // anything after it blocks on the lock we hold.
            //
            // $2 is NULL on the BOTH_ABANDONED path, which makes
            // stranded_stale false and unread there.
            const matchResult = await client.query(
                `
                SELECT
                    id,
                    status,
                    last_activity_at,
                    (
                        $2::bigint IS NOT NULL
                        AND last_activity_at IS NOT NULL
                        AND last_activity_at <
                            NOW() - ($2::bigint *
                                     INTERVAL '1 millisecond')
                    ) AS stranded_stale
                FROM matches
                WHERE id = $1
                FOR UPDATE
                `,
                [matchId, staleMs]
            );

            if (matchResult.rows.length === 0) {
                await client.query("ROLLBACK");
                return { ok: false, reason: VOID_RESULT.NOT_FOUND };
            }

            const status = matchResult.rows[0].status;

            if (status !== "PLAYING") {

                await client.query("ROLLBACK");

                // A repeat of a void that already happened is a
                // benign race, not a failure - the same shape
                // cancelWaitingMatch uses for a retried cancel.
                if (status === VOID_STATUS) {
                    return {
                        ok: true,
                        reason: VOID_RESULT.ALREADY_VOIDED,
                        matchId,
                        refundedCount: 0,
                        refundedAmount: 0,
                        players: []
                    };
                }

                return {
                    ok: false,
                    reason: VOID_RESULT.NOT_PLAYING,
                    status
                };

            }

            // ---- 2. participants, and their staleness ----
            //
            // Staleness is evaluated by PostgreSQL against NOW()
            // inside this transaction, under the match lock. A
            // reconnect that cleared left_at before this point is
            // therefore visible here, and a reconnect after it
            // cannot slip in - clearPlayerLeft's UPDATE joins
            // `matches` and will block on the row we hold.
            const playerResult = await client.query(
                `
                SELECT
                    user_id,
                    left_at,
                    (
                        $2::bigint IS NOT NULL
                        AND left_at IS NOT NULL
                        AND left_at <
                            NOW() - ($2::bigint *
                                     INTERVAL '1 millisecond')
                    ) AS stale
                FROM match_players
                WHERE match_id = $1
                ORDER BY user_id ASC
                FOR UPDATE
                `,
                [matchId, graceMs]
            );

            const players = playerResult.rows;

            if (players.length !== 2) {
                await client.query("ROLLBACK");
                return {
                    ok: false,
                    reason: VOID_RESULT.WRONG_PLAYER_COUNT,
                    playerCount: players.length
                };
            }

            // ---- 2b. THE REASON-SPECIFIC PRECONDITION ----
            //
            // The ONLY thing that varies between the two void
            // reasons. Everything above and everything below is
            // shared, which is the point: one money path, two
            // justifications for reaching it.
            if (bothAbandoned) {

                // THE condition. Anything less than both players
                // stale means somebody is still in the match, and
                // a match with a live player is not void - it is
                // either ongoing or a one-sided forfeit, and
                // neither is this operation's business.
                if (!players.every((p) => p.stale === true)) {

                    await client.query("ROLLBACK");

                    return {
                        ok: false,
                        reason: VOID_RESULT.NOT_BOTH_ABANDONED,
                        stale: players.filter((p) => p.stale).length
                    };

                }

            } else {

                // ---- STRANDED_STALE, TWO HALVES ----
                //
                // Both are re-read under the lock, so the
                // discovery query cannot be what decides this.

                // (i) No shot has resolved for the whole window.
                // Recomputed by PostgreSQL against NOW() above -
                // if a shot landed between discovery and here,
                // last_activity_at has moved and this is false.
                // Also false when last_activity_at IS NULL, which
                // is deliberate: a legacy row with no recorded
                // activity is left alone rather than aged from
                // started_at, because a long healthy match is old
                // too and started_at cannot tell them apart.
                if (matchResult.rows[0].stranded_stale !== true) {

                    await client.query("ROLLBACK");

                    return {
                        ok: false,
                        reason: VOID_RESULT.NOT_STRANDED,
                        detail: "activity is not stale",
                        lastActivityAt:
                            matchResult.rows[0].last_activity_at
                    };

                }

                // (ii) NEITHER player is recorded as having left.
                //
                // This is what makes the stranded arm DISJOINT
                // from the BOTH_ABANDONED arm rather than merely
                // unlikely to collide: that one requires
                // left_at IS NOT NULL, this one requires the
                // opposite. A match cannot satisfy both.
                //
                // It is also the disconnect race guard. If a
                // player's socket dropped between discovery and
                // now, left_at is set, this fails, and the match
                // is handed back to the disconnect grace
                // mechanism - which can name a forfeit winner,
                // where this operation cannot.
                if (!players.every((p) => p.left_at === null)) {

                    await client.query("ROLLBACK");

                    return {
                        ok: false,
                        reason: VOID_RESULT.NOT_STRANDED,
                        detail: "a player is recorded as departed",
                        departed: players.filter(
                            (p) => p.left_at !== null
                        ).length
                    };

                }

            }

            // ---- 3. escrows ----
            const escrowResult = await client.query(
                `
                SELECT id, user_id, amount, cash_amount,
                    bonus_amount, status
                FROM escrows
                WHERE match_id = $1
                ORDER BY user_id ASC
                FOR UPDATE
                `,
                [matchId]
            );

            const escrows = escrowResult.rows;

            if (escrows.length !== 2) {
                await client.query("ROLLBACK");
                return {
                    ok: false,
                    reason: VOID_RESULT.WRONG_PLAYER_COUNT,
                    escrowCount: escrows.length
                };
            }

            // All or nothing. A match with one LOCKED and one
            // SETTLED escrow is a state this operation must not
            // half-resolve - refunding the survivor would leave
            // the books inconsistent in a new way.
            if (!escrows.every((e) => e.status === "LOCKED")) {
                await client.query("ROLLBACK");
                return {
                    ok: false,
                    reason: VOID_RESULT.ESCROW_NOT_LOCKED,
                    statuses: escrows.map((e) => e.status)
                };
            }

            let refundedCount = 0;
            let refundedAmount = 0;

            // ---- 4. wallets, in escrow (user_id) order ----
            for (const escrow of escrows) {

                const amount = Number(escrow.amount);
                // Step414: void returns each part to its OWN
                // account - bonus never lands in cash.
                const parts = BonusWalletService.escrowParts(escrow);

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
                        `No wallet for user ${escrow.user_id}`
                    );
                }

                const available =
                    Number(walletResult.rows[0].available_balance);

                const locked =
                    Number(walletResult.rows[0].locked_balance);
                const { bonus, bonusLocked } =
                    BonusWalletService.walletBonus(
                        walletResult.rows[0]);

                // The ledger and the wallet disagree. Abort the
                // whole transaction rather than paying out money
                // that was never held.
                if (locked < parts.cashPart ||
                    bonusLocked < parts.bonusPart) {
                    throw new Error(
                        `Locked balance ${locked} is less than ` +
                        `escrow amount ${amount} for user ` +
                        escrow.user_id
                    );
                }

                const newAvailable = available + parts.cashPart;
                const newLocked = locked - parts.cashPart;
                const newBonus = bonus + parts.bonusPart;
                const newBonusLocked = bonusLocked - parts.bonusPart;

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
                    [newAvailable, newLocked, newBonus,
                        newBonusLocked, escrow.user_id]
                );

                if (
                    typeof options._afterWalletUpdate === "function"
                ) {
                    await options._afterWalletUpdate({
                        escrow, available, newAvailable
                    });
                }

                // Same type, same shape, same reference as the
                // WAITING refund - one refund vocabulary.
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
                        LEDGER_MATCH_REFUND,
                        parts.cashPart,
                        available,
                        newAvailable,
                        matchId,
                        bothAbandoned
                            ? "Match voided; both players abandoned."
                            : "Match voided; server lost the game " +
                              "state and no winner could be " +
                              "determined."
                    ]
                );

                if (parts.bonusPart > 0) {
                    await BonusWalletService.insertBonusLedger(
                        client, {
                            userId: escrow.user_id,
                            type: LEDGER_MATCH_REFUND,
                            amount: parts.bonusPart,
                            before: bonus, after: newBonus,
                            referenceId: matchId,
                            description:
                                "Match voided; bonus stake " +
                                "returned to bonus."
                        });
                }

                await client.query(
                    `
                    UPDATE escrows
                    SET status = 'REFUNDED'
                    WHERE id = $1
                    AND status = 'LOCKED'
                    `,
                    [escrow.id]
                );

                refundedCount += 1;
                refundedAmount += amount;

            }

            // ---- 5. terminal match ----
            //
            // winner_id is deliberately NOT written. There was no
            // winner, and leaving it NULL is what distinguishes a
            // void from a forfeit in the record.
            await client.query(
                `
                UPDATE matches
                SET status = $2,
                    finished_at = NOW()
                WHERE id = $1
                AND status = 'PLAYING'
                `,
                [matchId, VOID_STATUS]
            );

            await client.query("COMMIT");

            // One line per voided match, not per player and not
            // per sweep - a sweep that finds nothing says nothing.
            // The cause is named so an operator can tell a double
            // abandonment from a crash-stranded recovery without
            // reading the ledger. No balances are logged.
            console.log(
                `[void] match=${matchId} voided - ` +
                (bothAbandoned
                    ? "both players abandoned"
                    : "stranded: no resolved shot within " +
                      `${staleMs}ms and neither player departed`) +
                `. refunded=${refundedCount} ` +
                `amount=${refundedAmount}`
            );

            return {
                ok: true,
                reason: VOID_RESULT.VOIDED,

                // ADDITIVE. `reason` keeps meaning the RESULT, as
                // every existing caller and test expects; this
                // says WHY, for observability.
                voidReason: reason,

                matchId,
                refundedCount,
                refundedAmount,
                players: players.map((p) => p.user_id)
            };

        } catch (error) {

            try {
                await client.query("ROLLBACK");
            } catch {
                // Ignore rollback error
            }

            console.error(
                `[void] FAILED match=${matchId} ` +
                `reason=${reason}: ${error.message}`
            );

            throw error;

        } finally {

            client.release();

        }

    }

}
