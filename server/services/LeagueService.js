// ============================================================
// LEAGUE SERVICE - the week's table, by rating gained
// ============================================================
//
// A week runs Monday 00:00 UTC to the next Monday. A player's
// league points are the rating they GAINED OR LOST in matches that
// finished in that week: the sum of (rating_after - rating_before)
// over their match_players rows. Both columns are written by
// RankingService at settlement and by nothing else, so the table is
// a different reading of results the server already recorded - it
// adds no new way to earn anything.
//
// ---- WHY RATING AND NOT MATCHES PLAYED ----
// A table that counted games would reward playing more. This one
// rewards winning against good opponents and is set back by losing,
// so the way up is to play well, not to play often.
//
// ---- WHAT A WEEK GIVES ----
// The top LEAGUE_TOP players who finished at least
// LEAGUE_MIN_MATCHES matches get the League Medal cue: a look,
// nothing else. No USDT is paid from here; this file never reads or
// writes a wallet, an escrow or the ledger.
//
// ---- CLOSING A WEEK ----
// There is no timer. The first request after a week ends closes it:
// one INSERT into league_weeks with ON CONFLICT DO NOTHING, so two
// requests at once cannot both close it, and the medals are granted
// only by the request whose INSERT won.
//
// ---- WHOSE NAMES ARE FULL ----
// The same rule as the main ranks (RankingService): your own name and
// your accepted friends' names are written out, everybody else's is
// starred ("Rah***s42"). It is applied here, on the way out, so a full
// name never reaches a stranger's phone. What a closed week stores
// stays whole.

import { LEAGUE_SKIN } from "../config/cueSkins.js";
import { starUsername } from "../../shared/identity/starUsername.js";
import RankingService from "./RankingService.js";

export const LEAGUE_TOP = 3;
export const LEAGUE_MIN_MATCHES = 3;
export const LEAGUE_PAGE = 50;

const DAY_MS = 86_400_000;

/** Monday 00:00 UTC of the week holding `nowMs`, as "YYYY-MM-DD". Pure. */
export function weekStart(nowMs) {

    const d = new Date(nowMs);
    const day = d.getUTCDay();            // 0 Sunday .. 6 Saturday
    const back = (day + 6) % 7;           // days since Monday
    const monday = Date.UTC(
        d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - back * DAY_MS;

    return new Date(monday).toISOString().slice(0, 10);

}

/** The Monday after a "YYYY-MM-DD" Monday. Pure. */
export function weekAfter(startDay) {
    return new Date(Date.parse(`${startDay}T00:00:00Z`) + 7 * DAY_MS)
        .toISOString().slice(0, 10);
}

/** The Monday before. Pure. */
export function weekBefore(startDay) {
    return new Date(Date.parse(`${startDay}T00:00:00Z`) - 7 * DAY_MS)
        .toISOString().slice(0, 10);
}

/**
 * Monday 00:00 UTC as an instant. The week's edges are compared
 * with finished_at as timestamps WITH the zone written out: a bare
 * date would be read as midnight in the database session's own
 * timezone, and the week would start at a different moment on a
 * server that is not on UTC.
 */
export function instant(day) {
    return `${day}T00:00:00Z`;
}

/** Who gets the medal from a finished week's ordered rows. Pure. */
export function medalists(rows) {
    return (Array.isArray(rows) ? rows : [])
        .filter((r) => Number(r.played) >= LEAGUE_MIN_MATCHES &&
            Number(r.points) > 0)
        .slice(0, LEAGUE_TOP);
}

const STANDINGS_SQL = `
    SELECT mp.user_id, u.username, u.avatar, u.level, u.rating,
           SUM(mp.rating_after - mp.rating_before)::int AS points,
           COUNT(*)::int AS played,
           COUNT(*) FILTER (WHERE m.winner_id = mp.user_id)::int AS wins
    FROM match_players mp
    JOIN matches m ON m.id = mp.match_id
    JOIN users u ON u.id = mp.user_id
    WHERE m.status = 'FINISHED'
      AND m.finished_at >= $1::timestamptz
      AND m.finished_at < $2::timestamptz
      AND mp.rating_before IS NOT NULL
      AND mp.rating_after IS NOT NULL
      AND u.username IS NOT NULL
    GROUP BY mp.user_id, u.username, u.avatar, u.level, u.rating
    ORDER BY points DESC, wins DESC, played ASC, mp.user_id ASC
    LIMIT $3
`;

const entry = (row, index) => ({
    position: index + 1,
    id: row.user_id,
    username: row.username,
    avatar: typeof row.avatar === "string" ? row.avatar : null,
    level: Number(row.level) || 1,
    // Step506: unknown rating is null (dash), never 0
    // beside the 1,000 starting rating.
    rating: Number.isFinite(Number(row.rating)) &&
            Number(row.rating) > 0
        ? Number(row.rating) : null,
    points: Number(row.points) || 0,
    played: Number(row.played) || 0,
    wins: Number(row.wins) || 0,
    losses: Math.max(0, (Number(row.played) || 0) - (Number(row.wins) || 0))
});

/** A name as this viewer may see it. Pure. */
export function nameFor(name, id, viewerId, friendIds) {

    const whole = typeof viewerId === "string" && viewerId !== "" &&
        (id === viewerId || friendIds.has(id));

    return {
        username: whole ? name : (starUsername(name) || name),
        usernameStarred: !whole
    };

}

export default class LeagueService {

    /** One week's table, best first. */
    static async standings(db, startDay, { limit = LEAGUE_PAGE } = {}) {

        const n = Math.min(Math.max(Number.parseInt(limit, 10) || LEAGUE_PAGE, 1), 100);

        const result = await db.query(
            STANDINGS_SQL, [instant(startDay), instant(weekAfter(startDay)), n]);

        return result.rows.map(entry);

    }

    /**
     * Closes last week if nobody has yet. Returns the stored
     * standings for it (or null when it had no matches and nothing
     * to store is needed - an empty week is still recorded, so it is
     * closed once).
     */
    static async closeLastWeek(db, { now = Date.now() } = {}) {

        const last = weekBefore(weekStart(now));

        const existing = await db.query(
            "SELECT standings FROM league_weeks WHERE week_start = $1::date",
            [last]);

        if (existing.rows.length > 0) {
            return { week: last, standings: existing.rows[0].standings, closedNow: false };
        }

        const rows = await LeagueService.standings(db, last, { limit: 10 });

        const stored = rows.map((r) => ({
            position: r.position, userId: r.id, username: r.username,
            points: r.points, played: r.played, wins: r.wins
        }));

        const won = await db.query(
            `
            INSERT INTO league_weeks (week_start, standings)
            VALUES ($1::date, $2::jsonb)
            ON CONFLICT (week_start) DO NOTHING
            RETURNING week_start
            `,
            [last, JSON.stringify(stored)]
        );

        // Another request closed it first: theirs is the record.
        if (won.rows.length === 0) {

            const again = await db.query(
                "SELECT standings FROM league_weeks WHERE week_start = $1::date",
                [last]);

            return {
                week: last,
                standings: again.rows.length ? again.rows[0].standings : stored,
                closedNow: false
            };

        }

        for (const r of medalists(rows)) {

            await db.query(
                `
                INSERT INTO cue_skin_grants (user_id, skin_id, source)
                VALUES ($1, $2, 'LEAGUE')
                ON CONFLICT (user_id, skin_id) DO NOTHING
                `,
                [r.id, LEAGUE_SKIN.id]
            );

        }

        return { week: last, standings: stored, closedNow: true };

    }

    /**
     * What the league screen shows: this week's table, the asking
     * player's own line in it, and last week's top three.
     *
     * @param {{query: Function}} db
     * @param {string} userId - from the verified token
     */
    static async overview(db, userId, { now = Date.now() } = {}) {

        const start = weekStart(now);

        let last = null;

        try {
            last = await LeagueService.closeLastWeek(db, { now });
        } catch (error) {
            // Closing is housekeeping. This week's table is still
            // shown if it fails; the next request tries again.
            console.error("[league] close failed: " + (error && error.message));
        }

        const friendIds = await RankingService._friendIds(db, userId);

        const entries = (await LeagueService.standings(db, start))
            .map((e) => ({ ...e, ...nameFor(e.username, e.id, userId, friendIds) }));

        let me = entries.find((e) => e.id === userId) || null;

        if (!me && typeof userId === "string") {

            // Outside the page shown: this player's own totals.
            const mine = await db.query(
                `
                SELECT SUM(mp.rating_after - mp.rating_before)::int AS points,
                       COUNT(*)::int AS played,
                       COUNT(*) FILTER (WHERE m.winner_id = mp.user_id)::int AS wins
                FROM match_players mp
                JOIN matches m ON m.id = mp.match_id
                WHERE mp.user_id = $1
                  AND m.status = 'FINISHED'
                  AND m.finished_at >= $2::timestamptz
                  AND m.finished_at < $3::timestamptz
                  AND mp.rating_before IS NOT NULL
                  AND mp.rating_after IS NOT NULL
                `,
                [userId, instant(start), instant(weekAfter(start))]
            );

            const row = mine.rows[0];

            if (row && Number(row.played) > 0) {
                me = {
                    position: null,
                    id: userId,
                    points: Number(row.points) || 0,
                    played: Number(row.played) || 0,
                    wins: Number(row.wins) || 0,
                    losses: Math.max(0, Number(row.played) - Number(row.wins))
                };
            }

        }

        return {
            ok: true,
            weekStart: start,
            weekEnd: weekAfter(start),
            entries,
            me,
            reward: {
                skinId: LEAGUE_SKIN.id,
                name: LEAGUE_SKIN.name,
                top: LEAGUE_TOP,
                minMatches: LEAGUE_MIN_MATCHES
            },
            lastWeek: last
                ? {
                    weekStart: last.week,
                    top: (Array.isArray(last.standings) ? last.standings : [])
                        .slice(0, LEAGUE_TOP)
                        .map((r) => ({
                            position: r.position,
                            username: nameFor(
                                r.username, r.userId, userId, friendIds).username,
                            points: r.points
                        }))
                }
                : null
        };

    }

}
