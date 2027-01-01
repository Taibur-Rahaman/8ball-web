import pool from "../config/database.js";
import WalletService from "./WalletService.js";
import BonusWalletService from "./BonusWalletService.js";

export default class MatchService {

    // =========================================================
    // CREATE MATCH
    // =========================================================

    /**
     * How many players a match of each mode seats.
     *
     * ---- WHY THIS IS A CONSTANT NOW ----
     * This map existed THREE times in this file - in join, in
     * readyAndCheckMatch and in the rejoin path - and the three
     * copies disagreed with reality in the same way: TOURNAMENT
     * was 8.
     *
     * A tournament BRACKET match is a head-to-head pair. It is
     * created by TournamentService.start() with exactly two
     * match_players rows, because a single-elimination node has
     * two sides. With the limit at 8, readyAndCheckMatch computed
     * `players.length === 8` and got false forever: both players
     * readied up, allPlayersReady never became true,
     * paidGame:started was never emitted, and the match sat in
     * WAITING permanently. Every tournament was unplayable from
     * the browser and nothing in the money path could see it,
     * because no money is involved in a bracket match.
     *
     * 8 was never right for a bracket - it looks like it was
     * copied from the FRIENDS lobby size when TOURNAMENT was
     * first added as a placeholder mode. One definition now, so
     * the three call sites cannot drift apart again.
     */
    static get PLAYERS_PER_MODE() {

        return Object.freeze({
            "1V1": 2,
            "1V4": 4,
            "1V8": 8,
            FRIENDS: 8,

            // A single-elimination bracket node. Two sides.
            TOURNAMENT: 2,

            // A challenge table (P0-1): duel/king/practice and
            // every bracket node are head-to-head pairs. This
            // entry was missing, so readyAndCheckMatch computed
            // players.length === undefined and a challenge
            // table could never start.
            CHALLENGE: 2
        });

    }

    /**
     * @param {string} mode
     * @param {number} entryFee
     * @param {import("pg").PoolClient} [externalClient] - when
     *   supplied, the INSERT runs on the caller's connection and
     *   therefore inside the caller's transaction. Omit for
     *   standalone use (the REST test endpoints rely on that).
     */
    static async createMatch(
        mode = "1V1",
        entryFee = 0,
        externalClient = null
    ) {

        const validModes = [
            "1V1",
            "1V4",
            "1V8",
            "FRIENDS",
            "TOURNAMENT",
            // 13 Dec 2026, rating movement (plan P4): the
            // Postgres challenge store creates its tables
            // through here, and migration 049 already added
            // 'CHALLENGE' to the matches_mode_check - but this
            // allowlist was never widened with it, so every
            // Postgres challenge start threw "Invalid match
            // mode: CHALLENGE" and the challenge stayed OPEN
            // and full (the join path catches the start
            // failure). The memory store never calls this, so
            // the WS1 memory tests never saw it - the first
            // Postgres-backed challenge run did.
            "CHALLENGE"
        ];

        if (!validModes.includes(mode)) {

            throw new Error(
                `Invalid match mode: ${mode}`
            );

        }

        if (
            !Number.isInteger(entryFee) ||
            entryFee < 0
        ) {

            throw new Error(
                "Entry fee must be a non-negative integer."
            );

        }

        const executor = externalClient || pool;

        const result = await executor.query(
            `
            INSERT INTO matches (
                mode,
                entry_fee,
                pot_amount,
                status
            )
            VALUES ($1, $2, 0, 'WAITING')
            RETURNING *
            `,
            [
                mode,
                entryFee
            ]
        );

        return result.rows[0];

    }

    // =========================================================
// JOIN PAID MATCH
// =========================================================

/**
 * Seats a player in a paid match: locks their entry fee, creates
 * the escrow row, inserts the match_players row and updates the
 * pot.
 *
 * @param {string} matchId
 * @param {string} userId
 * @param {number} seatNumber
 * @param {import("pg").PoolClient} [externalClient] - when
 *   supplied, every statement runs on the caller's connection and
 *   the caller owns BEGIN/COMMIT/ROLLBACK/release. This is what
 *   lets MatchmakingService hold its FOR UPDATE lock on the
 *   candidate match all the way through seating. Omit for
 *   standalone use, which keeps the original self-contained
 *   transaction behaviour the REST test endpoints depend on.
 */
static async joinPaidMatch(
    matchId,
    userId,
    seatNumber,
    externalClient = null
) {

    const client =
        externalClient || await pool.connect();

    const ownsTransaction = !externalClient;

    try {

        if (ownsTransaction) {
            await client.query("BEGIN");
        }

        // -------------------------------------------------
        // Lock match
        // -------------------------------------------------

        const matchResult =
            await client.query(
                `
                SELECT *
                FROM matches
                WHERE id = $1
                FOR UPDATE
                `,
                [matchId]
            );

        if (matchResult.rows.length === 0) {

            throw new Error(
                "Match not found."
            );

        }

        const match =
            matchResult.rows[0];

        if (match.status !== "WAITING") {

            throw new Error(
                "Match is not accepting players."
            );

        }

        // -------------------------------------------------
        // Player limit
        // -------------------------------------------------

        const maxPlayers =
            MatchService.PLAYERS_PER_MODE[match.mode];

        // -------------------------------------------------
        // Current player count
        // -------------------------------------------------

        const countResult =
            await client.query(
                `
                SELECT COUNT(*)::INTEGER AS count
                FROM match_players
                WHERE match_id = $1
                `,
                [matchId]
            );

        const currentPlayers =
            countResult.rows[0].count;

        if (currentPlayers >= maxPlayers) {

            throw new Error(
                "Match is full."
            );

        }

        // -------------------------------------------------
        // Check duplicate player
        // -------------------------------------------------

        const existingPlayer =
            await client.query(
                `
                SELECT id
                FROM match_players
                WHERE match_id = $1
                AND user_id = $2
                `,
                [
                    matchId,
                    userId
                ]
            );

        if (existingPlayer.rows.length > 0) {

            throw new Error(
                "Player is already in this match."
            );

        }

        // -------------------------------------------------
        // Check seat
        // -------------------------------------------------

        const existingSeat =
            await client.query(
                `
                SELECT id
                FROM match_players
                WHERE match_id = $1
                AND seat_number = $2
                `,
                [
                    matchId,
                    seatNumber
                ]
            );

        if (existingSeat.rows.length > 0) {

            throw new Error(
                "Seat is already occupied."
            );

        }

        // -------------------------------------------------
        // Validate entry fee
        // -------------------------------------------------

        const entryFee =
            Number(match.entry_fee);

        if (entryFee <= 0) {

            throw new Error(
                "This match does not require a paid entry."
            );

        }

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

        const availableBalance =
            Number(
                wallet.available_balance
            );

        const lockedBalance =
            Number(
                wallet.locked_balance
            );

        // Step414: split the stake cash/bonus at lock
        // (bonus-first by default; see BonusWalletService).
        // Cash part: available -> locked. Bonus part:
        // bonus_balance -> bonus_locked_balance. Bonus can
        // stake a match but can never become withdrawable.
        const { bonus: bonusBalance, bonusLocked } =
            BonusWalletService.walletBonus(wallet);
        const split = BonusWalletService.splitForStake(
            { cash: availableBalance, bonus: bonusBalance },
            entryFee);

        if (!split.ok) {

            // Stable code for the socket catch's allowlist:
            // the player is told the balance is short, not
            // SERVER_ERROR. The message stays server-side.
            throw Object.assign(new Error(
                "Insufficient USDT balance."
            ), { code: "INSUFFICIENT_BALANCE" });

        }

        const newAvailableBalance =
            availableBalance - split.cashPart;

        const newLockedBalance =
            lockedBalance + split.cashPart;

        const newBonusBalance = bonusBalance - split.bonusPart;
        const newBonusLocked = bonusLocked + split.bonusPart;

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
                newAvailableBalance,
                newLockedBalance,
                newBonusBalance,
                newBonusLocked,
                userId
            ]
        );

        // -------------------------------------------------
        // Create escrow
        // -------------------------------------------------

        const escrowResult =
            await client.query(
                `
                INSERT INTO escrows (
                    match_id,
                    user_id,
                    amount,
                    cash_amount,
                    bonus_amount,
                    status
                )
                VALUES (
                    $1,
                    $2,
                    $3,
                    $4,
                    $5,
                    'LOCKED'
                )
                RETURNING *
                `,
                [
                    matchId,
                    userId,
                    entryFee,
                    split.cashPart,
                    split.bonusPart
                ]
            );

        // -------------------------------------------------
        // Add player
        // -------------------------------------------------

        const playerResult =
            await client.query(
                `
                INSERT INTO match_players (
                    match_id,
                    user_id,
                    seat_number,
                    status
                )
                VALUES (
                    $1,
                    $2,
                    $3,
                    'JOINED'
                )
                RETURNING *
                `,
                [
                    matchId,
                    userId,
                    seatNumber
                ]
            );

        // -------------------------------------------------
        // Update pot
        // -------------------------------------------------

        const newPot =
            Number(match.pot_amount) +
            entryFee;

        await client.query(
            `
            UPDATE matches
            SET
                pot_amount = $1
            WHERE id = $2
            `,
            [
                newPot,
                matchId
            ]
        );

        // -------------------------------------------------
        // Transaction ledger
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
                'MATCH_ENTRY',
                $2,
                $3,
                $4,
                $5,
                $6
            )
            `,
            [
                userId,
                split.cashPart,
                availableBalance,
                newAvailableBalance,
                matchId,
                "Paid match entry fee locked."
            ]
        );

        if (split.bonusPart > 0) {
            await BonusWalletService.insertBonusLedger(client, {
                userId, type: "MATCH_ENTRY",
                amount: split.bonusPart,
                before: bonusBalance, after: newBonusBalance,
                referenceId: matchId,
                description: "Paid match bonus stake locked."
            });
        }

        if (ownsTransaction) {
            await client.query("COMMIT");
        }

        return {
            success: true,
            player: playerResult.rows[0],
            escrow: escrowResult.rows[0],
            availableBalance: newAvailableBalance,
            lockedBalance: newLockedBalance,
            bonusBalance: newBonusBalance,
            bonusLockedBalance: newBonusLocked,
            cashPart: split.cashPart,
            bonusPart: split.bonusPart,
            potAmount: newPot
        };

    } catch (error) {

        // When enlisted in a caller's transaction, the caller
        // rolls back. Rolling back here would abort work the
        // caller may still be reasoning about.
        if (ownsTransaction) {
            await client.query("ROLLBACK");
        }

        throw error;

    } finally {

        if (ownsTransaction) {
            client.release();
        }

    }

}

    // =========================================================
// READY PLAYER AND CHECK MATCH
// =========================================================

static async readyAndCheckMatch(
    matchId,
    userId
) {

    const client = await pool.connect();

    try {

        await client.query("BEGIN");

        // -------------------------------------------------
        // Lock match
        // -------------------------------------------------

        const matchResult =
            await client.query(
                `
                SELECT *
                FROM matches
                WHERE id = $1
                FOR UPDATE
                `,
                [matchId]
            );

        if (matchResult.rows.length === 0) {

            throw new Error(
                "Match not found."
            );

        }

        const match =
            matchResult.rows[0];

        if (match.status !== "WAITING") {

            throw new Error(
                "Match is not waiting for players."
            );

        }

        // -------------------------------------------------
        // Mark player ready
        // -------------------------------------------------

        const playerResult =
            await client.query(
                `
                UPDATE match_players
                SET
                    status = 'READY',
                    ready_at = NOW()
                WHERE match_id = $1
                AND user_id = $2
                AND status = 'JOINED'
                RETURNING *
                `,
                [
                    matchId,
                    userId
                ]
            );

        if (playerResult.rows.length === 0) {

            throw new Error(
                "Player not found or already ready."
            );

        }

        // -------------------------------------------------
        // Check all players
        // -------------------------------------------------

        const playersResult =
            await client.query(
                `
                SELECT *
                FROM match_players
                WHERE match_id = $1
                ORDER BY seat_number ASC
                `,
                [matchId]
            );

        const players =
            playersResult.rows;

        const requiredPlayers =
            MatchService.PLAYERS_PER_MODE[match.mode];

        const allPlayersReady =
            players.length === requiredPlayers &&
            players.every(
                player =>
                    player.status === "READY"
            );

        // -------------------------------------------------
        // Start match if everyone is ready
        // -------------------------------------------------

        if (allPlayersReady) {

            await client.query(
                `
                UPDATE match_players
                SET
                    status = 'PLAYING'
                WHERE match_id = $1
                `,
                [matchId]
            );

            await client.query(
                `
                UPDATE matches
                SET
                    status = 'PLAYING',
                    started_at = NOW(),
                    last_activity_at = NOW()
                WHERE id = $1
                `,
                [matchId]
            );

        }

        await client.query("COMMIT");

        const updatedMatch =
            await pool.query(
                `
                SELECT *
                FROM matches
                WHERE id = $1
                `,
                [matchId]
            );

        return {
            success: true,
            player: playerResult.rows[0],
            match: updatedMatch.rows[0],
            allPlayersReady
        };

    } catch (error) {

        await client.query("ROLLBACK");

        throw error;

    } finally {

        client.release();

    }

}
    // =========================================================
    // ADD PLAYER
    // =========================================================

    /**
     * Seats a player in a match WITHOUT touching a wallet or an
     * escrow: the free path. Used by the practice bot queue
     * (MatchmakingService.joinPracticeQueue) and the dev REST
     * endpoint; paid joins go through joinPaidMatch instead.
     *
     * @param {string} matchId
     * @param {string} userId
     * @param {number} seatNumber
     * @param {import("pg").PoolClient} [externalClient] - when
     *   supplied, every statement runs on the caller's connection
     *   and the caller owns BEGIN/COMMIT/ROLLBACK/release (the
     *   same pattern joinPaidMatch uses). Omit for standalone use.
     */
    static async addPlayer(
        matchId,
        userId,
        seatNumber,
        externalClient = null
    ) {

        const client =
            externalClient || await pool.connect();

        const ownsTransaction = !externalClient;

        try {

            if (ownsTransaction) {
                await client.query("BEGIN");
            }

            // -------------------------------------------------
            // Lock match
            // -------------------------------------------------

            const matchResult =
                await client.query(
                    `
                    SELECT *
                    FROM matches
                    WHERE id = $1
                    FOR UPDATE
                    `,
                    [matchId]
                );

            if (matchResult.rows.length === 0) {

                throw new Error(
                    "Match not found."
                );

            }

            const match =
                matchResult.rows[0];

            // -------------------------------------------------
            // Determine player limit
            // -------------------------------------------------

            const maxPlayers =
                MatchService.PLAYERS_PER_MODE[match.mode];

            // -------------------------------------------------
            // Check current players
            // -------------------------------------------------

            const countResult =
                await client.query(
                    `
                    SELECT COUNT(*)::INTEGER AS count
                    FROM match_players
                    WHERE match_id = $1
                    `,
                    [matchId]
                );

            const currentPlayers =
                countResult.rows[0].count;

            if (currentPlayers >= maxPlayers) {

                throw new Error(
                    "Match is full."
                );

            }

            // -------------------------------------------------
            // Check duplicate user
            // -------------------------------------------------

            const existingPlayer =
                await client.query(
                    `
                    SELECT id
                    FROM match_players
                    WHERE match_id = $1
                    AND user_id = $2
                    `,
                    [
                        matchId,
                        userId
                    ]
                );

            if (existingPlayer.rows.length > 0) {

                throw new Error(
                    "Player is already in this match."
                );

            }

            // -------------------------------------------------
            // Check seat
            // -------------------------------------------------

            const existingSeat =
                await client.query(
                    `
                    SELECT id
                    FROM match_players
                    WHERE match_id = $1
                    AND seat_number = $2
                    `,
                    [
                        matchId,
                        seatNumber
                    ]
                );

            if (existingSeat.rows.length > 0) {

                throw new Error(
                    "Seat is already occupied."
                );

            }

            // -------------------------------------------------
            // Add player
            // -------------------------------------------------

            const playerResult =
                await client.query(
                    `
                    INSERT INTO match_players (
                        match_id,
                        user_id,
                        seat_number,
                        status
                    )
                    VALUES (
                        $1,
                        $2,
                        $3,
                        'JOINED'
                    )
                    RETURNING *
                    `,
                    [
                        matchId,
                        userId,
                        seatNumber
                    ]
                );

            // -------------------------------------------------
            // Update pot
            // -------------------------------------------------

            const newPot =
                Number(match.pot_amount) +
                Number(match.entry_fee);

            await client.query(
                `
                UPDATE matches
                SET
                    pot_amount = $1
                WHERE id = $2
                `,
                [
                    newPot,
                    matchId
                ]
            );

            if (ownsTransaction) {
                await client.query("COMMIT");
            }

            return playerResult.rows[0];

        } catch (error) {

            // When enlisted in a caller's transaction, the caller
            // rolls back. Rolling back here would abort work the
            // caller may still be reasoning about.
            if (ownsTransaction) {
                await client.query("ROLLBACK");
            }

            throw error;

        } finally {

            if (ownsTransaction) {
                client.release();
            }

        }

    }


    // =========================================================
    // GET MATCH
    // =========================================================

    static async getMatch(matchId) {

        const result = await pool.query(
            `
            SELECT *
            FROM matches
            WHERE id = $1
            `,
            [matchId]
        );

        if (result.rows.length === 0) {

            return null;

        }

        return result.rows[0];

    }


    // =========================================================
    // GET MATCH PLAYERS
    // =========================================================

    static async getPlayers(matchId) {

        // The username rides along so the table can name its seats
        // (paidGame:started carries it to both players). It is the
        // only users column read, and it is already public: the
        // leaderboard and every profile show it. The avatar id
        // (2026-12-08) is public in the same way, for the same cards.
        // So is the rating (2026-12-08): the leaderboard prints it, and
        // each player is shown the other's before the first shot.
        // account_type (Wave 4) is the partner mark (§8): public
        // partial disclosure, chipped beside the seat name.
        // House-computer seats (@8ball.bot) are always presented under the
        // one disclosed display name, with no rating. This never exposes the
        // email itself; `house_bot` is the disclosure flag every caller uses.
        const result = await pool.query(
            `
            SELECT mp.*,
                   u.public_uid,
                   CASE WHEN lower(u.email) LIKE '%@8ball.bot'
                        THEN 'H' || u.public_uid || ' · HOUSE'
                        ELSE u.username END AS username,
                   CASE WHEN lower(u.email) LIKE '%@8ball.bot'
                        THEN NULL
                        ELSE u.avatar END AS avatar,
                   CASE WHEN lower(u.email) LIKE '%@8ball.bot'
                        THEN NULL
                        ELSE u.rating END AS rating,
                   CASE WHEN lower(u.email) LIKE '%@8ball.bot'
                        THEN NULL
                        ELSE u.level END AS level,
                   u.account_type,
                   (lower(u.email) LIKE '%@8ball.bot') AS house_bot
            FROM match_players mp
            JOIN users u ON u.id = mp.user_id
            WHERE mp.match_id = $1
            ORDER BY mp.seat_number ASC
            `,
            [matchId]
        );

        return result.rows;

    }

    /**
     * Step421B1: real head-to-head between two seated
     * players for the Vs card - finished matches both
     * played, wins each. Display only; a failed read
     * answers null and the client omits the line.
     */
    static async headToHead(userA, userB) {

        if (!userA || !userB || userA === userB) return null;

        const result = await pool.query(
            `
            SELECT
                COUNT(*)::int AS played,
                COUNT(*) FILTER (
                    WHERE m.winner_id = $1)::int AS wins_a,
                COUNT(*) FILTER (
                    WHERE m.winner_id = $2)::int AS wins_b
            FROM matches m
            JOIN match_players pa
              ON pa.match_id = m.id AND pa.user_id = $1
            JOIN match_players pb
              ON pb.match_id = m.id AND pb.user_id = $2
            WHERE m.status = 'FINISHED'
            `,
            [userA, userB]
        );

        const row = result.rows[0] || {};
        return {
            played: Number(row.played) || 0,
            winsA: Number(row.wins_a) || 0,
            winsB: Number(row.wins_b) || 0
        };

    }


    // =========================================================
    // READY PLAYER
    // =========================================================

    static async markPlayerReady(
        matchId,
        userId
    ) {

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            const result =
                await client.query(
                    `
                    UPDATE match_players
                    SET
                        status = 'READY',
                        ready_at = NOW()
                    WHERE match_id = $1
                    AND user_id = $2
                    AND status = 'JOINED'
                    RETURNING *
                    `,
                    [
                        matchId,
                        userId
                    ]
                );

            if (result.rows.length === 0) {

                throw new Error(
                    "Player not found or already ready."
                );

            }

            await client.query("COMMIT");

            return result.rows[0];

        } catch (error) {

            await client.query("ROLLBACK");

            throw error;

        } finally {

            client.release();

        }

    }


    // =========================================================
    // GET PLAYER COUNT
    // =========================================================

    static async getPlayerCount(
        matchId
    ) {

        const result = await pool.query(
            `
            SELECT COUNT(*)::INTEGER AS count
            FROM match_players
            WHERE match_id = $1
            `,
            [matchId]
        );

        return result.rows[0].count;

    }

}