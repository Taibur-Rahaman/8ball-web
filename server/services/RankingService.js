import EloSystem from "../../src/ranking/EloSystem.js";
import XpSystem from "../../src/ranking/XpSystem.js";
import RankManager from "../../src/ranking/RankManager.js";
import { recordMatchResults } from "./SkillPointService.js";
import { starUsername } from "../../shared/identity/starUsername.js";
import { maskUsername } from "../../shared/identity/maskUsername.js";
import { displayUid, classifyUidQuery }
    from "../../shared/identity/publicUid.js";
import {
    PARTNER_BADGE_LABEL
} from "../../shared/identity/partnerBadge.js";
import { getInfluencerConfig } from "./InfluencerService.js";
import { readLevelTierConfig }
    from "./PlatformConfigService.js";
import { playerTierLabel }
    from "../../shared/tiers/playerTier.js";
import { yourGameStats } from "./YourGameStatsService.js";

// ============================================================
// RANKING SERVICE - server authoritative
// ============================================================
//
// The only code permitted to change a player's rating, XP,
// level, win/loss record, streak or lifetime winnings.
//
// ---- WHY THERE IS NO SETTER ----
// There is deliberately no updateRating(), addWin() or setXp().
// The mutating entry point for a decided match is
// applyMatchResult(): it takes a match id and derives
// everything else from the database itself, and it runs inside
// the caller's transaction. The one narrower exception is
// recordPrizeWinnings() (2026-12-15), which moves lifetime
// winnings only, for prize payouts with no decided 1v1 behind
// them (tournament placements, bracket champion by bye). A
// route handler therefore has nothing it could call with a
// number that came off the wire - the shape of this class is
// the reason a client cannot award itself a rating.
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
    public_uid,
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
    account_type,
    created_at
`;

/**
 * The player's first featured badge (plan §3), beside their
 * name on the leaderboard and their public card. A lateral
 * join, not a column: user_badges is migration 061, and the
 * shelf is BadgeService's to write - this only reads slot 1.
 */
const FEATURED_BADGE_JOIN = `
    LEFT JOIN LATERAL (
        SELECT badge_id AS featured_badge
        FROM user_badges
        WHERE user_id = users.id
          AND featured_position = 1
        LIMIT 1
    ) fb ON TRUE
`;

/**
 * The player's equipped season frame (Step445A), beside
 * their avatar on the profile and the player card. The
 * choice lives in users.preferences.frame (063); the join
 * only resolves it while a user_season_frames grant row
 * (073) proves the player earned that frame, so a stored
 * choice can never dress a player in a frame they do not
 * own. Cosmetic only.
 */
const EQUIPPED_FRAME_JOIN = `
    LEFT JOIN LATERAL (
        SELECT frame_id AS equipped_frame
        FROM user_season_frames
        WHERE user_id = users.id
          AND frame_id = users.preferences ->> 'frame'
        LIMIT 1
    ) ef ON TRUE
`;

/** Hard ceiling on one leaderboard page. */
export const MAX_PAGE_SIZE = 50;

export const DEFAULT_PAGE_SIZE = 20;

/** Smallest units per USDT (src/shared/money.js is the scale). */
const UNITS_PER_USDT = 1_000_000;

/**
 * The orderings the leaderboard endpoint implements. Anything
 * else a client asks for falls back to "rating" - the ORDER BY
 * is chosen from this whitelist, never built from the query.
 */
export const LEADERBOARD_SORTS =
    Object.freeze(["rating", "winnings", "friends"]);

/**
 * Account types kept off the public board (plan §1/§8,
 * 2026-12-15). Migration 062 landed users.account_type, so
 * the Wave 1 stub is now active: partner ("influencer")
 * accounts are excluded from BOTH orderings - promo
 * winnings must never rank beside real-money winnings, and
 * a boosted rating must not rank on the ladder either.
 * Their own pinned position still resolves (the filter
 * counts only who is ahead), but they never appear in a
 * page of entries. A separate labelled partner showcase,
 * if Sir/client want one, is a different query - never a
 * silent relaxation of this list.
 */
export const LEADERBOARD_EXCLUDED_ACCOUNT_TYPES =
    Object.freeze(["influencer"]);

function accountTypeFilter(alias = "") {

    if (LEADERBOARD_EXCLUDED_ACCOUNT_TYPES.length === 0) {
        return "";
    }

    const types = LEADERBOARD_EXCLUDED_ACCOUNT_TYPES
        .map((t) => `'${String(t).replace(/'/g, "''")}'`)
        .join(", ");

    return ` AND (${alias}account_type IS NULL` +
        ` OR ${alias}account_type NOT IN (${types}))`;

}

/** The sort a request gets: whitelisted, "rating" by default. */
export function normalizeLeaderboardSort(sort) {
    return LEADERBOARD_SORTS.includes(sort) ? sort : "rating";
}

/**
 * Deepest history page a request may ask for (Step 213). The
 * offset is clamped, never trusted: a garbled or negative value
 * reads as the first page, and an absurd one stops here rather
 * than asking Postgres to skip a billion rows.
 */
export const MAX_HISTORY_OFFSET = 100000;

/**
 * History page size: the pre-pagination clamp, unchanged -
 * garbled/zero reads as the default, negatives pin to 1, and
 * nothing exceeds MAX_PAGE_SIZE however large the ask.
 */
export function normalizeHistoryLimit(value) {

    const n = Math.trunc(Number(value));

    if (!Number.isFinite(n) || n === 0) {
        return DEFAULT_PAGE_SIZE;
    }

    return Math.min(MAX_PAGE_SIZE, Math.max(1, n));

}

/** History offset: garbled/negative reads as 0, capped above. */
export function normalizeHistoryOffset(value) {

    const n = Math.trunc(Number(value));

    if (!Number.isFinite(n) || n <= 0) {
        return 0;
    }

    return Math.min(MAX_HISTORY_OFFSET, n);

}

/**
 * Lifetime winnings as the leaderboard may show them: rounded
 * to whole USDT (plan §1). total_winnings is GROSS payout
 * (stake back + profit, after fee), labelled "Total won" and
 * never "profit"; rounding is done here, server-side, so the
 * exact figure never crosses the wire to strangers either.
 */
export function roundedWinningsUnits(units) {

    const n = Number(units);

    if (!Number.isFinite(n) || n <= 0) {
        return 0;
    }

    return Math.round(n / UNITS_PER_USDT) * UNITS_PER_USDT;

}

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

        // Real-money house-bot fallback matches must not affect rating/XP/stats.
        const _isHouseBot = async (uid) => {
            try {
                const r = await client.query(`SELECT email FROM users WHERE id = $1`, [uid]);
                const email = r.rows[0]?.email;
                return typeof email === 'string' && email.toLowerCase().endsWith('@8ball.bot');
            } catch { return false; }
        };
        const [winnerIsBot, loserIsBot] = await Promise.all([_isHouseBot(winnerUserId), _isHouseBot(loserUserId)]);
        if (winnerIsBot || loserIsBot) {
            return { skipped: true, reason: 'HOUSE_BOT_EXCLUDED', winner: null, loser: null };
        }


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
                   highest_stake, account_type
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
                // Partner accounts (plan §8): promo wins
                // credit the promo ledger, never lifetime
                // winnings - total_winnings stays a
                // real-money statistic even if a partner
                // seat somehow reaches this settlement.
                row.account_type === "influencer"
                    ? 0
                    : Math.max(0, Math.trunc(winnings)),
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
            `SELECT ${PUBLIC_COLUMNS}, fb.featured_badge,
                    ef.equipped_frame
             FROM users ${FEATURED_BADGE_JOIN}
             ${EQUIPPED_FRAME_JOIN}
             WHERE users.id = $1`,
            [userId]
        );

        if (!result.rows.length) {
            return null;
        }

        return RankingService.toPublicProfile(result.rows[0], {
            partnerBadgeLabel:
                await RankingService._partnerBadgeLabel(db),
            levelTierConfig:
                await RankingService._levelTierConfig(db)
        });

    }

    /**
     * A page of the ladder, ordered by the SERVER.
     *
     * The client may ask for one of the whitelisted orderings
     * (LEADERBOARD_SORTS: the rating ladder, or "Top winners" by
     * lifetime gross winnings) and for a page; the size is
     * clamped here - an unbounded limit is how a leaderboard
     * becomes a way to dump the whole user table.
     *
     * Names are starred for strangers (plan §1, 2026-12-15):
     * the viewer's own row and accepted friends stay full,
     * everyone else crosses the wire only as "Rah***s42", so a
     * winnings total cannot be linked to a searchable name.
     * Winnings are rounded to whole USDT in the same shaping.
     *
     * @param {object} db
     * @param {object} [options]
     * @param {number} [options.page] - 1-based
     * @param {number} [options.pageSize]
     * @param {string} [options.sort] - "rating" | "winnings"
     * @param {string} [options.viewerId] - verified token subject;
     *        decides whose names stay full. Absent = all starred.
     */
    static async getLeaderboard(db, {
        page = 1, pageSize, sort, viewerId = null
    } = {}) {

        const size = RankingService._clampPageSize(pageSize);
        const index = RankingService._clampPage(page);
        const order = normalizeLeaderboardSort(sort);

        const offset = (index - 1) * size;

        // rating DESC, id ASC matches users_leaderboard_idx, and
        // the id tie-break makes page boundaries stable when two
        // players share a rating. The winnings order breaks its
        // (common, many-zero) ties by rating, then id, for the
        // same stability; its index rides migration 060.
        const orderBy = order === "winnings"
            ? "total_winnings DESC, rating DESC, id ASC"
            : "rating DESC, id ASC";

        // Step420D issue14 Friends tab: viewer + accepted
        // friends only, same rating order. No viewer (or a
        // malformed id) = empty board, never the global one
        // dressed as friends.
        const friendsOnly = order === "friends";
        const viewerOk = typeof viewerId === "string" &&
            UUID_PATTERN.test(viewerId);
        if (friendsOnly && !viewerOk) {
            return { page: index, pageSize: size,
                hasMore: false, sort: order, entries: [] };
        }
        const rows = await db.query(
            `
            SELECT ${PUBLIC_COLUMNS}, fb.featured_badge
            FROM users ${FEATURED_BADGE_JOIN}
            WHERE username IS NOT NULL${accountTypeFilter()}
            ${friendsOnly ? `AND (users.id = $3 OR users.id IN (
                SELECT CASE WHEN requester_id = $3
                            THEN addressee_id
                            ELSE requester_id END
                FROM friendships
                WHERE status = 'ACCEPTED'
                AND (requester_id = $3 OR addressee_id = $3)
            ))` : ""}
            ORDER BY ${orderBy}
            LIMIT $1 OFFSET $2
            `,
            friendsOnly ? [size + 1, offset, viewerId]
                : [size + 1, offset]
        );

        // One extra row was fetched purely to answer "is there a
        // next page" without a second COUNT over the whole table.
        const hasMore = rows.rows.length > size;

        // One row per user id. The query is one row per user
        // today (username is unique; the featured-badge lateral
        // join is LIMIT 1), so this only guards a future join
        // multiplying rows. Distinct ids whose starred names
        // collide (player_1234 / player_9234 -> "pla***234")
        // are distinct players and both stay.
        const seenIds = new Set();
        const page_ = rows.rows.slice(0, size).filter((row) => {
            if (seenIds.has(row.id)) {
                return false;
            }
            seenIds.add(row.id);
            return true;
        });

        const friendIds = await RankingService._friendIds(
            db, viewerId);

        const partnerBadgeLabel =
            await RankingService._partnerBadgeLabel(db);

        const levelTierConfig =
            await RankingService._levelTierConfig(db);

        return {
            page: index,
            pageSize: size,
            hasMore,
            sort: order,
            entries: page_.map((row, i) =>
                RankingService._leaderboardRow(
                    row, offset + i + 1, viewerId, friendIds,
                    partnerBadgeLabel, levelTierConfig))
        };

    }

    /**
     * One leaderboard row as it may cross the wire: public
     * profile, winnings rounded to whole USDT, and the name
     * starred unless the row is the viewer's own or an accepted
     * friend's. `usernameStarred` says which happened, so the
     * client never has to guess (or star again).
     */
    static _leaderboardRow(
        row, position, viewerId, friendIds, partnerBadgeLabel,
        levelTierConfig = null) {

        const profile = RankingService.toPublicProfile(row, {
            partnerBadgeLabel,
            levelTierConfig
        });

        const full = Boolean(viewerId) &&
            (row.id === viewerId || friendIds.has(row.id));

        return {
            position,
            ...profile,
            username: full
                ? profile.username
                : (starUsername(profile.username) ||
                    profile.username),
            usernameStarred: !full,
            totalWinningsUnits:
                roundedWinningsUnits(profile.totalWinningsUnits)
        };

    }

    /**
     * The viewer's accepted-friend ids, for the full-name rule
     * above. A failure here stars everyone but the viewer -
     * the privacy-safe direction - and never fails the board.
     */
    static async _friendIds(db, viewerId) {

        if (typeof viewerId !== "string" ||
            !UUID_PATTERN.test(viewerId)) {
            return new Set();
        }

        try {

            const result = await db.query(
                `
                SELECT CASE WHEN requester_id = $1
                            THEN addressee_id
                            ELSE requester_id END AS friend_id
                FROM friendships
                WHERE status = 'ACCEPTED'
                AND (requester_id = $1 OR addressee_id = $1)
                `,
                [viewerId]
            );

            return new Set(result.rows.map((r) => r.friend_id));

        } catch (error) {

            console.error(
                "[ranking] friend lookup for leaderboard failed, " +
                "starring all but the viewer: " + error.message);

            return new Set();

        }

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
     * The count mirrors the requested ordering (rating ladder or
     * Top winners) with the pages' own tie-breaks, so the pinned
     * row's place is the place its page would give it on either
     * tab. The pinned row is the viewer's own: full name, with
     * winnings rounded to whole USDT like every board row (the
     * exact total stays on their own profile).
     *
     * @param {object} db
     * @param {string} userId - from the verified token, never a
     *        query parameter
     * @param {object} [options]
     * @param {string} [options.sort] - "rating" | "winnings"
     */
    static async getLeaderboardPosition(db, userId, { sort } = {}) {

        if (typeof userId !== "string" || !userId) {
            return null;
        }

        const order = normalizeLeaderboardSort(sort);

        // "Ahead of you" under each ordering, spelled exactly as
        // the page query's ORDER BY spells it.
        const ahead = order === "winnings"
            ? `(
                        ahead.total_winnings > users.total_winnings
                        OR (ahead.total_winnings =
                                users.total_winnings
                            AND ahead.rating > users.rating)
                        OR (ahead.total_winnings =
                                users.total_winnings
                            AND ahead.rating = users.rating
                            AND ahead.id < users.id)
                    )`
            : `(
                        ahead.rating > users.rating
                        OR (ahead.rating = users.rating
                            AND ahead.id < users.id)
                    )`;

        // Friends position counts only viewer + accepted
        // friends ahead, mirroring the friends page query.
        const friendsScope = order === "friends"
            ? `AND (ahead.id = $1 OR ahead.id IN (
                SELECT CASE WHEN requester_id = $1
                            THEN addressee_id
                            ELSE requester_id END
                FROM friendships
                WHERE status = 'ACCEPTED'
                AND (requester_id = $1 OR addressee_id = $1)
            ))` : "";
        const result = await db.query(
            `
            SELECT ${PUBLIC_COLUMNS}, fb.featured_badge,
                (
                    SELECT COUNT(*)
                    FROM users ahead
                    WHERE ahead.username IS NOT NULL
                    ${accountTypeFilter("ahead.")}
                    ${friendsScope}
                    AND ${ahead}
                ) + 1 AS ladder_position
            FROM users ${FEATURED_BADGE_JOIN}
            WHERE users.id = $1
            AND username IS NOT NULL
            `,
            [userId]
        );

        if (!result.rows.length) {
            return null;
        }

        const row = result.rows[0];

        return RankingService._leaderboardRow(
            row, Number(row.ladder_position), userId, new Set(),
            await RankingService._partnerBadgeLabel(db));

    }

    /**
     * Adds a prize payout to lifetime winnings (plan §1 verify,
     * 2026-12-15).
     *
     * applyMatchResult() covers payouts tied to a decided 1v1
     * (venue settlement, challenge duel/King/bracket final).
     * Two prize paths pay without one and undercounted the
     * board: tournament placements (TournamentService
     * finalisation) and a bracket champion paid after a
     * forfeit/bye completion (ChallengeService resolveNoShow).
     * Those callers use this, inside their own settlement
     * transaction, so the increment commits or rolls back with
     * the payout and inherits its exactly-once guard.
     *
     * Winnings only: no rating, XP, win or streak moves here -
     * a placement prize is not a match win.
     *
     * @param {object} client - open pg client, in transaction
     * @param {string} userId
     * @param {number} amountUnits - gross payout actually paid
     * @returns {Promise<boolean>} true when a row was updated
     */
    static async recordPrizeWinnings(client, userId, amountUnits) {

        const amount = Math.trunc(Number(amountUnits) || 0);

        if (!client || typeof userId !== "string" || !userId ||
            amount <= 0) {
            return false;
        }

        const updated = await client.query(
            `
            UPDATE users
            SET total_winnings = total_winnings + $2,
                updated_at = NOW()
            WHERE id = $1
            AND account_type <> 'influencer'
            `,
            [userId, amount]
        );

        return updated.rowCount > 0;

    }

    /**
     * A page of a player's completed matches, newest first
     * (Step 213: pagination + opponent masking).
     *
     * Joined to the opponent for a display name. Deliberately
     * exposes no escrow id, no transaction id, no wallet figure
     * and no internal status beyond the result.
     *
     * ---- pagination ----
     * limit/offset are clamped here (normalizeHistoryLimit /
     * normalizeHistoryOffset), never trusted from the query
     * string. total counts the same joined rows the page query
     * can return, so hasMore agrees with the pages a caller can
     * actually walk; the m.id tie-break keeps page boundaries
     * stable when two matches share a finished_at.
     *
     * ---- opponent names ----
     * The opponent was shown full here before Step 213. The
     * history screen is a record of matches against that
     * opponent, so the in-match form now applies: first three
     * characters + "###" (maskUsername, decision 12's shape),
     * UNLESS the opponent is an accepted friend (or, defensively,
     * the player themself) - the same full-name rule the
     * leaderboard uses, via the same _friendIds lookup, whose
     * failure masks everyone: the privacy-safe direction.
     * opponentMasked says which happened, so the client never
     * has to guess (or mask again).
     *
     * @returns {Promise<{history: object[], total: number,
     *   wonTotal: number, hasMore: boolean, offset: number,
     *   limit: number}>}
     *   history is the same row shape as before Step 213, plus
     *   opponentMasked; old HTTP callers still read it as the
     *   `history` array, now beside total/hasMore/offset/limit.
     *   Step 214 adds, additively: wonTotal (the design footer
     *   "42 matches in all · 24 won", counted over the same
     *   rows as total), and per row startedAt (detail duration,
     *   null when never stamped) and void (a FINISHED match
     *   with no winner - the design's VOID row; CANCELLED
     *   both-dropped matches are not FINISHED and stay out).
     */
    static async getMatchHistory(db, userId, { limit, offset } = {}) {

        const size = normalizeHistoryLimit(limit);
        const start = normalizeHistoryOffset(offset);

        if (typeof userId !== "string" || !userId) {
            return {
                history: [], total: 0, wonTotal: 0,
                hasMore: false, offset: start, limit: size
            };
        }

        const fromWhere = `
            FROM match_players mp
            JOIN matches m ON m.id = mp.match_id
            LEFT JOIN match_players opponent_mp
                ON opponent_mp.match_id = m.id
                AND opponent_mp.user_id <> mp.user_id
            LEFT JOIN users opponent
                ON opponent.id = opponent_mp.user_id
            LEFT JOIN challenges c ON c.id = m.challenge_id
            WHERE mp.user_id = $1
            AND m.status = 'FINISHED'
        `;

        const [counted, result, friendIds] = await Promise.all([
            db.query(
                `SELECT COUNT(*)::bigint AS total,
                        COUNT(*) FILTER (
                            WHERE m.winner_id = $1)::bigint
                            AS won_total
                 ${fromWhere}`,
                [userId]
            ),
            db.query(
                `
                SELECT
                    m.id,
                    m.entry_fee,
                    m.pot_amount,
                    m.started_at,
                    m.finished_at,
                    m.winner_id,
                    m.mode,
                    m.tournament_id,
                    m.venue_id,
                    c.category AS challenge_category,
                    c.entry_fee AS challenge_entry,
                    mp.rating_before,
                    mp.rating_after,
                    mp.xp_awarded,
                    opponent.username AS opponent_username,
                    opponent_mp.user_id AS opponent_id
                ${fromWhere}
                ORDER BY m.finished_at DESC NULLS LAST, m.id DESC
                LIMIT $2 OFFSET $3
                `,
                [userId, size, start]
            ),
            RankingService._friendIds(db, userId)
        ]);

        const total = Number(counted.rows[0]?.total || 0);
        const wonTotal =
            Number(counted.rows[0]?.won_total || 0);

        const history = result.rows.map((row) => {

            const full = Boolean(row.opponent_id) &&
                (row.opponent_id === userId ||
                    friendIds.has(row.opponent_id));

            const name = row.opponent_username || "Unknown";

            // A challenge's money isn't on its match row, which says 0.
            // A duel's is the challenge's own. What one table of a
            // bracket or a King run moved isn't kept: unknown, not 0.
            let entry = Number(row.entry_fee);
            let pot = Number(row.pot_amount);

            if (row.challenge_category) {
                entry = ["DUEL", "PRACTICE"].includes(row.challenge_category)
                    ? Number(row.challenge_entry) : null;
                pot = entry === null ? null : entry * 2;
            }

            return {
                matchId: row.id,
                startedAt: row.started_at || null,
                playedAt: row.finished_at,
                void: row.winner_id === null ||
                    row.winner_id === undefined,
                opponent: full
                    ? name
                    : (maskUsername(name) || "Unknown"),
                opponentMasked: !full && Boolean(row.opponent_username),
                opponentId: row.opponent_id || null,
                won: row.winner_id === userId,
                mode: row.mode || null,
                tournamentId: row.tournament_id || null,
                knockout: row.mode === "TOURNAMENT" ||
                    Boolean(row.tournament_id),
                // The table that was picked (a challenge), else null.
                venueId: row.venue_id || null,
                entryFeeUnits: entry,
                potUnits: pot,
                ratingBefore: row.rating_before,
                ratingAfter: row.rating_after,
                ratingDelta:
                    Number.isInteger(row.rating_after) &&
                    Number.isInteger(row.rating_before)
                        ? row.rating_after - row.rating_before
                        : null,
                xpAwarded: row.xp_awarded
            };

        });

        return {
            history,
            total,
            wonTotal,
            hasMore: start + history.length < total,
            offset: start,
            limit: size
        };

    }

    /**
     * The "Your game" aggregates for the caller's OWN record
     * (Step 213). Real stored columns only - wins, losses,
     * matches_played, streaks, total_winnings, highest_stake,
     * rating, level, exp - plus recent form and last-played
     * read from real FINISHED matches. Nothing is estimated:
     * where there is no data the answer is null (winRate with
     * no decided match, highestStakeUnits with no stake ever
     * recorded, lastPlayedAt with no finished match), never a
     * fabricated zero presented as a record. A finished match
     * with no winner (a draw) counts for lastPlayedAt but is
     * neither a W nor an L in recentForm.
     *
     * Step 213 group 2 adds, additively, the last-30-days shot
     * aggregates with prior-window deltas, worth-practising
     * and today's summary from YourGameStatsService (recorded
     * shots in match_shot_records; null below a minimum sample
     * and for avgShotTimeMs, which no record supports). The
     * fields above are unchanged.
     *
     * @returns {Promise<object|null>} null when no such user
     */
    static async getYourGame(db, userId, now = new Date()) {

        if (typeof userId !== "string" || !userId) {
            return null;
        }

        const user = await db.query(
            `
            SELECT wins, losses, matches_played,
                   current_streak, best_streak,
                   total_winnings, highest_stake,
                   rating, level, exp
            FROM users
            WHERE id = $1
            `,
            [userId]
        );

        if (!user.rows.length) {
            return null;
        }

        const row = user.rows[0];

        const [form, last] = await Promise.all([
            db.query(
                `
                SELECT m.winner_id
                FROM match_players mp
                JOIN matches m ON m.id = mp.match_id
                WHERE mp.user_id = $1
                AND m.status = 'FINISHED'
                AND m.winner_id IS NOT NULL
                ORDER BY m.finished_at DESC NULLS LAST, m.id DESC
                LIMIT 10
                `,
                [userId]
            ),
            db.query(
                `
                SELECT MAX(m.finished_at) AS last_played_at
                FROM match_players mp
                JOIN matches m ON m.id = mp.match_id
                WHERE mp.user_id = $1
                AND m.status = 'FINISHED'
                `,
                [userId]
            )
        ]);

        const wins = Number(row.wins || 0);
        const losses = Number(row.losses || 0);
        const decided = wins + losses;
        const xp = Number(row.exp || 0);
        const highestStake = Number(row.highest_stake || 0);
        const lastPlayedAt = last.rows[0]?.last_played_at || null;

        const stats = await yourGameStats(db, userId, now);

        return {
            matchesPlayed: Number(row.matches_played || 0),
            wins,
            losses,
            winRate: decided > 0
                ? Math.round((wins / decided) * 10000) / 10000
                : null,
            rating: Number(row.rating || 0),
            level: Number.isInteger(row.level)
                ? row.level
                : XpSystem.levelForXp(xp),
            xp,
            currentStreak: Number(row.current_streak || 0),
            bestStreak: Number(row.best_streak || 0),
            totalWinningsUnits: Number(row.total_winnings || 0),
            highestStakeUnits: highestStake > 0
                ? highestStake
                : null,
            recentForm: form.rows.map((r) =>
                r.winner_id === userId ? "W" : "L"),
            lastPlayedAt: lastPlayedAt instanceof Date
                ? lastPlayedAt.toISOString()
                : lastPlayedAt,
            ...stats
        };

    }

    /**
     * One player's week (Mon UTC, the club week): finished
     * wins/losses + current rating, for the PlayerCard
     * (FinalPlayerCard "this week"). No rating delta - no
     * rating history is recorded, so none is claimed.
     * Username is the exact public name the chat row already
     * showed; unknown name -> null.
     */
    static async getPlayerWeekly(db, username, now = new Date()) {

        // Step502: profile lookup accepts username OR UID
        // in either form (XXXX-XXXX or XXXXXXXX).
        const uidQuery = classifyUidQuery(username);
        if (typeof username !== "string" ||
                (!/^[A-Za-z0-9_]{3,30}$/.test(username) &&
                 !uidQuery)) {
            return null;
        }
        const d = new Date(Date.UTC(now.getUTCFullYear(),
            now.getUTCMonth(), now.getUTCDate()));
        const dow = (d.getUTCDay() + 6) % 7;
        d.setUTCDate(d.getUTCDate() - dow);
        const { rows } = await db.query(
            `SELECT u.username, u.rating,
                    (SELECT f.frame_id
                       FROM user_season_frames f
                      WHERE f.user_id = u.id
                        AND f.frame_id =
                            u.preferences ->> 'frame'
                      LIMIT 1) AS equipped_frame,
                    count(m.id) FILTER (
                        WHERE m.winner_id = u.id)::int AS wins,
                    count(m.id) FILTER (
                        WHERE m.winner_id IS NOT NULL
                          AND m.winner_id <> u.id)::int
                        AS losses
               FROM users u
               LEFT JOIN match_players mp
                 ON mp.user_id = u.id
               LEFT JOIN matches m
                 ON m.id = mp.match_id
                AND m.status = 'FINISHED'
                AND m.finished_at >= $2
              WHERE lower(u.username) = lower($1)
                 OR ($3::text IS NOT NULL
                     AND u.public_uid = $3)
              GROUP BY u.id, u.username, u.rating,
                     u.preferences`,
            [username, d,
             uidQuery && uidQuery.kind === "public"
                 ? uidQuery.uid : null]);
        if (!rows.length) return null;
        return {
            username: rows[0].username,
            rating: rows[0].rating,
            equippedFrame: rows[0].equipped_frame || null,
            weekStart: d.toISOString().slice(0, 10),
            wins: rows[0].wins,
            losses: rows[0].losses
        };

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

        // partnerBadgeLabel is an input to the shaping
        // below, not a payload field of its own.
        const {
            partnerBadgeLabel, levelTierConfig, ...restExtra
        } = extra;

        return {
            id: row.id,
            // Step452H: the player-facing UID - 8 hex digits,
            // ALL CAPITAL (migration 084). Stored value wins;
            // displayUid derives the seed form for rows read
            // without the column. id stays internal.
            publicUid: displayUid(row.public_uid, row.id),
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

            // Partner mark (plan §8): the badge is partial
            // disclosure, shown wherever the name is. Null
            // for ordinary players - no mark, no empty chip.
            // Level tier (decisions #3/#5): derived from the
            // server-stored level; null while the tier config
            // is disabled (the shipped state - Sir's cutoffs
            // pending), never read as Bronze.
            tierLabel: playerTierLabel(
                Number.isInteger(row.level)
                    ? row.level
                    : XpSystem.levelForXp(xp),
                levelTierConfig || null),

            accountType: row.account_type || "player",
            partnerBadge: row.account_type === "influencer"
                ? (partnerBadgeLabel || PARTNER_BADGE_LABEL)
                : null,

            createdAt: row.created_at,

            // The first featured badge (plan §3), only when
            // the query joined for it - a settlement
            // progression row does not, and must not claim
            // the player features nothing.
            ...(row.featured_badge !== undefined
                ? { featuredBadge: row.featured_badge || null }
                : {}),

            // The equipped season frame (Step445A), only when
            // the query joined for it - same rule as the
            // featured badge above.
            ...(row.equipped_frame !== undefined
                ? { equippedFrame: row.equipped_frame || null }
                : {}),

            ...restExtra
        };

    }

    /**
     * The configured partner badge label (plan §8; default
     * "Partner", flagged for Sir/client). Best-effort: a
     * config read failure falls back to the default label
     * rather than failing the board - the mark itself must
     * never disappear because a settings read did.
     */
    /**
     * The level-tier config for tierLabel, best-effort like
     * _partnerBadgeLabel: a read failure resolves to null,
     * which playerTierLabel reads as disabled (label null) -
     * a settings read must never fail the board.
     */
    static async _levelTierConfig(db) {
        try {
            return await readLevelTierConfig(db);
        } catch {
            return null;
        }
    }

    static async _partnerBadgeLabel(db) {
        try {
            const config = await getInfluencerConfig(db);
            return config.badgeLabel || PARTNER_BADGE_LABEL;
        } catch {
            return PARTNER_BADGE_LABEL;
        }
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
