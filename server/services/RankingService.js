import EloSystem from "../../src/ranking/EloSystem.js";
import XpSystem from "../../src/ranking/XpSystem.js";
import RankManager from "../../src/ranking/RankManager.js";
import { recordMatchResults } from "./SkillPointService.js";

// ============================================================
// RANKING SERVICE - server authoritative
// ============================================================
//
// The only code permitted to change a player's rating, XP,
// level, win/loss record, streak or lifetime winnings.
//
// ---- WHY THERE IS NO SETTER ----
// There is deliberately no updateRating(), addWin() or setXp().
// The single mutating entry point is applyMatchResult(), it
// takes a match id and derives everything else from the database
// itself, and it runs inside the caller's transaction. A route
// handler therefore has nothing it could call with a number that
// came off the wire - the shape of this class is the reason a
// client cannot award itself a rating.
//
// ---- EXACTLY ONCE ----
// applyMatchResult() must be called from inside
// MatchSettlementService's settlement transaction, after the row
// has been proved PLAYING under FOR UPDATE and before COMMIT.
// That transaction is already the system's exactly-once
// boundary: a second settlement is refused by the status guard,
// and a rolled-back payout rolls these statistics back with it.
// This service adds no second guard because a second guard that
// disagreed with the first would be worse than none.
//
// It follows that an ABANDONED or VOIDED match updates nothing
// unless it settles through that same path - a void never
// reaches here, so it can never manufacture a win.
//
// ---- the calculation lives in src/ranking ----
// EloSystem, XpSystem and RankManager are pure and shared with
// the client, which imports them only to render. Duplicating the
// maths server-side would let the two drift; importing it means
// the number the client predicts and the number the server
// stores come from one implementation.
//
// The reference-implementation stub this file replaced was a
// copy of AuthService with the wrong class name, imported by
// nothing.

/** Columns safe to return for ANY player. */
const PUBLIC_COLUMNS = `
    id,
    username,
    avatar,
    level,
    exp,
    rating,
    wins,
    losses,
    matches_played,
    current_streak,
    best_streak,
    total_winnings,
    highest_stake,
    created_at
`;

/** Hard ceiling on one leaderboard page. */
export const MAX_PAGE_SIZE = 50;

export const DEFAULT_PAGE_SIZE = 20;

export default class RankingService {

    /**
     * Applies one completed 1v1 result to both players.
     *
     * MUST run inside an open transaction that already holds the
     * match row. The client is passed in rather than taken from
     * the pool for exactly that reason: this work has to commit
     * or roll back with the payout, never separately.
     *
     * @param {object} client - an open pg client, in transaction
     * @param {object} result
     * @param {string} result.matchId
     * @param {string} result.winnerUserId
     * @param {string} result.loserUserId
     * @param {number} result.entryFeeUnits - the stake, from the
     *   match row. Used for XP and the highest-stake statistic
     *   only; it never reaches the rating.
     * @param {number} result.winnerPayoutUnits - what settlement
     *   actually paid, for the lifetime winnings statistic.
     * @param {object} [result.skillStats] - optional per-player
     *   shot stats ({ winner, loser } - see SkillPointService
     *   observedSubScores). Refines the hidden-point sub-scores;
     *   without it the hidden point still moves on win/loss
     *   alone. Never from a client: only a server caller that
     *   derived the numbers from its own shot record may pass it.
     * @returns {Promise<object>} both players' before/after, for
     *   the result screen.
     */
    static async applyMatchResult(client, {
        matchId,
        winnerUserId,
        loserUserId,
        entryFeeUnits = 0,
        winnerPayoutUnits = 0,
        skillStats = null
    } = {}) {

        if (!client || !matchId || !winnerUserId || !loserUserId) {
            throw new Error(
                "applyMatchResult requires a client, a matchId " +
                "and both player ids."
            );
        }

        if (winnerUserId === loserUserId) {
            throw new Error(
                "A match cannot be won and lost by the same player."
            );
        }

        // Both rows, locked, in a deterministic order. Ordering
        // by id rather than by role is what stops two matches
        // settling in opposite directions from deadlocking on
        // the same pair of users.
        const before = await client.query(
            `
            SELECT id, rating, exp, wins, losses, matches_played,
                   current_streak, best_streak, total_winnings,
                   highest_stake
            FROM users
            WHERE id = ANY($1::uuid[])
            ORDER BY id
            FOR UPDATE
            `,
            [[winnerUserId, loserUserId]]
        );

        const rows = new Map(
            before.rows.map((r) => [r.id, r])
        );

        const winnerRow = rows.get(winnerUserId);
        const loserRow = rows.get(loserUserId);

        if (!winnerRow || !loserRow) {
            throw new Error(
                `applyMatchResult: match ${matchId} references a ` +
                "user that does not exist."
            );
        }

        // Both evaluated against the ratings held BEFORE the
        // match, together - never sequentially.
        const swing = EloSystem.exchange(
            winnerRow.rating,
            loserRow.rating
        );

        const stake = Number(entryFeeUnits) || 0;

        const winnerXp = XpSystem.awardFor({
            won: true,
            entryFeeUnits: stake
        });

        const loserXp = XpSystem.awardFor({
            won: false,
            entryFeeUnits: stake
        });

        const winner = await RankingService._writePlayer(client, {
            row: winnerRow,
            won: true,
            rating: swing.winner.after,
            xpAward: winnerXp,
            stake,
            winnings: Number(winnerPayoutUnits) || 0
        });

        const loser = await RankingService._writePlayer(client, {
            row: loserRow,
            won: false,
            rating: swing.loser.after,
            xpAward: loserXp,
            stake,
            winnings: 0
        });

        // The per-match record the history and result screens
        // read. Scoped to this match and this user, so a replay
        // would overwrite identical values rather than doubling
        // anything.
        await RankingService._writeMatchPlayer(client, matchId, {
            userId: winnerUserId,
            before: swing.winner.before,
            after: swing.winner.after,
            xp: winnerXp
        });

        await RankingService._writeMatchPlayer(client, matchId, {
            userId: loserUserId,
            before: swing.loser.before,
            after: swing.loser.after,
            xp: loserXp
        });

        // ---- Hidden skill point - SAME transaction ----
        // The win/loss moves both players' hidden points in the
        // match's stake band (SkillPointService). This is the
        // only place the hidden point is written, and it inherits
        // the settlement's exactly-once guarantee with it.
        //
        // Deliberately guarded, not fatal: the hidden point is a
        // secondary statistic, and a failure in it must never
        // void a payout that is otherwise correct. A missing
        // skill table (migration 050 not applied) skips with a
        // warning inside recordMatchResults; any other failure
        // is logged loudly here and the settlement still
        // commits. The return value carries hidden points, so it
        // is DROPPED on purpose - it must never reach the result
        // screen payload this function returns.
        try {

            await recordMatchResults(client, {
                matchId,
                winnerUserId,
                loserUserId,
                entryFeeUnits: stake,
                winnerStats: skillStats?.winner ?? null,
                loserStats: skillStats?.loser ?? null
            });

        } catch (error) {

            console.error(
                "[ranking] hidden skill point update failed " +
                `for match ${matchId} - settlement continues: ` +
                error.message
            );

        }

        return {
            matchId,
            winner: { ...winner, ratingDelta: swing.winner.delta },
            loser: { ...loser, ratingDelta: swing.loser.delta }
        };

    }

    /**
     * One player's row update. Every value written here is
     * derived from the row we just locked plus the pure
     * calculators - nothing from a request body.
     */
    static async _writePlayer(client, {
        row, won, rating, xpAward, stake, winnings
    }) {

        const xp = Number(row.exp || 0) + xpAward;

        const level = XpSystem.levelForXp(xp);

        // A win extends the streak; a loss ends it. best_streak
        // is a high-water mark and never decreases.
        const currentStreak = won
            ? Number(row.current_streak || 0) + 1
            : 0;

        const bestStreak = Math.max(
            Number(row.best_streak || 0),
            currentStreak
        );

        const updated = await client.query(
            `
            UPDATE users
            SET
                rating = $2,
                exp = $3,
                level = $4,
                wins = wins + $5,
                losses = losses + $6,
                matches_played = matches_played + 1,
                current_streak = $7,
                best_streak = $8,
                total_winnings = total_winnings + $9,
                highest_stake = GREATEST(highest_stake, $10),
                updated_at = NOW()
            WHERE id = $1
            RETURNING ${PUBLIC_COLUMNS}
            `,
            [
                row.id,
                rating,
                xp,
                level,
                won ? 1 : 0,
                won ? 0 : 1,
                currentStreak,
                bestStreak,
                Math.max(0, Math.trunc(winnings)),
                Math.max(0, Math.trunc(stake))
            ]
        );

        return RankingService.toPublicProfile(updated.rows[0], {
            xpAwarded: xpAward,
            ratingBefore: Number(row.rating)
        });

    }

    static async _writeMatchPlayer(client, matchId, {
        userId, before, after, xp
    }) {

        await client.query(
            `
            UPDATE match_players
            SET rating_before = $3,
                rating_after = $4,
                xp_awarded = $5
            WHERE match_id = $1
            AND user_id = $2
            `,
            [matchId, userId, before, after, xp]
        );

    }

    // --------------------------------------------------------
    // Reads
    // --------------------------------------------------------

    /**
     * One player's public profile.
     *
     * @param {object} db - pool or client
     * @param {string} userId
     * @returns {Promise<object|null>}
     */
    static async getProfile(db, userId) {

        if (typeof userId !== "string" || !userId) {
            return null;
        }

        const result = await db.query(
            `SELECT ${PUBLIC_COLUMNS} FROM users WHERE id = $1`,
            [userId]
        );

        return result.rows.length
            ? RankingService.toPublicProfile(result.rows[0])
            : null;

    }

    /**
     * A page of the ladder, ordered by the SERVER.
     *
     * The client cannot choose the sort. It may ask for a page,
     * and the size is clamped here - an unbounded limit is how a
     * leaderboard becomes a way to dump the whole user table.
     *
     * @param {object} db
     * @param {object} [options]
     * @param {number} [options.page] - 1-based
     * @param {number} [options.pageSize]
     */
    static async getLeaderboard(db, { page = 1, pageSize } = {}) {

        const size = RankingService._clampPageSize(pageSize);
        const index = RankingService._clampPage(page);

        const offset = (index - 1) * size;

        // rating DESC, id ASC matches users_leaderboard_idx, and
        // the id tie-break makes page boundaries stable when two
        // players share a rating.
        const rows = await db.query(
            `
            SELECT ${PUBLIC_COLUMNS}
            FROM users
            WHERE username IS NOT NULL
            ORDER BY rating DESC, id ASC
            LIMIT $1 OFFSET $2
            `,
            [size + 1, offset]
        );

        // One extra row was fetched purely to answer "is there a
        // next page" without a second COUNT over the whole table.
        const hasMore = rows.rows.length > size;

        const page_ = rows.rows.slice(0, size);

        return {
            page: index,
            pageSize: size,
            hasMore,
            entries: page_.map((row, i) => ({
                position: offset + i + 1,
                ...RankingService.toPublicProfile(row)
            }))
        };

    }

    /**
     * One player's own place on the ladder, wherever they are.
     *
     * The leaderboard pins "you" to the bottom of the screen even
     * when you are not on the page being shown, and that number
     * has to be the one the pages themselves would give you. So it
     * is counted with the page query's own rule: the same filter
     * (username IS NOT NULL) and the same order (rating DESC, id
     * ASC). Everyone ahead of you is a higher rating, or the same
     * rating and a smaller id; your position is one more than that
     * count. Never estimated from a page offset on the client.
     *
     * Returns null for a missing id or for an account that is not
     * on the ladder yet (no username), exactly as the pages would
     * leave it out.
     *
     * @param {object} db
     * @param {string} userId - from the verified token, never a
     *        query parameter
     */
    static async getLeaderboardPosition(db, userId) {

        if (typeof userId !== "string" || !userId) {
            return null;
        }

        const result = await db.query(
            `
            SELECT ${PUBLIC_COLUMNS},
                (
                    SELECT COUNT(*)
                    FROM users ahead
                    WHERE ahead.username IS NOT NULL
                    AND (
                        ahead.rating > users.rating
                        OR (ahead.rating = users.rating
                            AND ahead.id < users.id)
                    )
                ) + 1 AS ladder_position
            FROM users
            WHERE id = $1
            AND username IS NOT NULL
            `,
            [userId]
        );

        if (!result.rows.length) {
            return null;
        }

        const row = result.rows[0];

        return {
            position: Number(row.ladder_position),
            ...RankingService.toPublicProfile(row)
        };

    }

    /**
     * A player's completed matches, newest first.
     *
     * Joined to the opponent for a display name. Deliberately
     * exposes no escrow id, no transaction id, no wallet figure
     * and no internal status beyond the result.
     */
    static async getMatchHistory(db, userId, { limit = 20 } = {}) {

        if (typeof userId !== "string" || !userId) {
            return [];
        }

        const size = Math.min(
            MAX_PAGE_SIZE,
            Math.max(1, Math.trunc(Number(limit)) || DEFAULT_PAGE_SIZE)
        );

        const result = await db.query(
            `
            SELECT
                m.id,
                m.entry_fee,
                m.pot_amount,
                m.finished_at,
                m.winner_id,
                mp.rating_before,
                mp.rating_after,
                mp.xp_awarded,
                opponent.username AS opponent_username,
                opponent_mp.user_id AS opponent_id
            FROM match_players mp
            JOIN matches m ON m.id = mp.match_id
            LEFT JOIN match_players opponent_mp
                ON opponent_mp.match_id = m.id
                AND opponent_mp.user_id <> mp.user_id
            LEFT JOIN users opponent
                ON opponent.id = opponent_mp.user_id
            WHERE mp.user_id = $1
            AND m.status = 'FINISHED'
            ORDER BY m.finished_at DESC NULLS LAST
            LIMIT $2
            `,
            [userId, size]
        );

        return result.rows.map((row) => ({
            matchId: row.id,
            playedAt: row.finished_at,
            opponent: row.opponent_username || "Unknown",
            opponentId: row.opponent_id || null,
            won: row.winner_id === userId,
            entryFeeUnits: Number(row.entry_fee),
            potUnits: Number(row.pot_amount),
            ratingBefore: row.rating_before,
            ratingAfter: row.rating_after,
            ratingDelta:
                Number.isInteger(row.rating_after) &&
                Number.isInteger(row.rating_before)
                    ? row.rating_after - row.rating_before
                    : null,
            xpAwarded: row.xp_awarded
        }));

    }

    // --------------------------------------------------------
    // Shaping
    // --------------------------------------------------------

    /**
     * The ONLY shape that leaves this service.
     *
     * Built by naming every field explicitly rather than by
     * deleting sensitive ones from the row. A whitelist cannot
     * leak a column added by a future migration; a blacklist
     * silently does.
     *
     * password_hash, email and every token column are absent by
     * construction - they are not in PUBLIC_COLUMNS and not
     * named here.
     */
    static toPublicProfile(row, extra = {}) {

        if (!row) {
            return null;
        }

        const wins = Number(row.wins || 0);
        const losses = Number(row.losses || 0);
        const played = Number(row.matches_played || 0);
        const rating = Number(row.rating || 0);
        const xp = Number(row.exp || 0);

        const decided = wins + losses;

        return {
            id: row.id,
            username: row.username,
            avatar: row.avatar || null,

            rating,
            rank: RankManager.describe(rating),

            xp,
            level: XpSystem.levelForXp(xp),
            progression: XpSystem.describe(xp),

            wins,
            losses,
            matchesPlayed: played,

            // Integer percent, computed here so the client cannot
            // present a different number from the leaderboard.
            winRate: decided > 0
                ? Math.round((wins / decided) * 100)
                : 0,

            currentStreak: Number(row.current_streak || 0),
            bestStreak: Number(row.best_streak || 0),

            totalWinningsUnits: Number(row.total_winnings || 0),
            highestStakeUnits: Number(row.highest_stake || 0),

            createdAt: row.created_at,

            ...extra
        };

    }

    static _clampPageSize(value) {

        const n = Math.trunc(Number(value));

        if (!Number.isFinite(n) || n <= 0) {
            return DEFAULT_PAGE_SIZE;
        }

        return Math.min(MAX_PAGE_SIZE, n);

    }

    static _clampPage(value) {

        const n = Math.trunc(Number(value));

        if (!Number.isFinite(n) || n < 1) {
            return 1;
        }

        return n;

    }

}
