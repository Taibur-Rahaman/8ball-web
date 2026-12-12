// ============================================================
// STREAK SERVICE - days in a row, by the server's calendar
// ============================================================
//
// A player's streak is how many UTC days in a row they have come
// in: signed in and opened the lobby. The client asks once when the
// lobby shows; the SERVER decides what day it is and whether that
// extends the streak, keeps it, or starts it again.
//
// ---- A DAY COSTS NOTHING ----
// Coming in is enough. No match, no entry and no deposit is needed
// to keep a streak, on purpose: on a platform where matches are
// played for money, a counter that only moved when a player staked
// something would be a reason to stake. This one is not.
//
// ---- WHAT IT GIVES ----
// A cue skin at seven days and another at thirty
// (config/cueSkins.js STREAK_SKINS). A skin paints the cue and
// changes no shot. The grant is a row in cue_skin_grants; this file
// never reads or writes a wallet, a ledger row or a rating.
//
// ---- THE CLIENT SENDS NOTHING ----
// checkIn() takes the verified user id and the server's own clock.
// There is no day, count or timezone in the request to forge.

import { STREAK_SKINS } from "../config/cueSkins.js";

export const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const DAY_MS = 86_400_000;

/** "2026-12-08" for a moment, in UTC. Pure. */
export function utcDay(nowMs) {
    return new Date(nowMs).toISOString().slice(0, 10);
}

/** Whole days from one "YYYY-MM-DD" to another. Pure. */
export function daysBetween(fromDay, toDay) {
    return Math.round(
        (Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / DAY_MS);
}

/**
 * The streak a stored row is worth TODAY. A row last touched
 * yesterday or today still counts; anything older has lapsed. Pure.
 */
export function liveStreak(row, today) {

    if (!row || !Number.isInteger(row.streak) || typeof row.lastDay !== "string") {
        return 0;
    }

    const gap = daysBetween(row.lastDay, today);

    return gap === 0 || gap === 1 ? row.streak : 0;

}

/** The next streak cue not yet reached, or null. Pure. */
export function nextReward(streak) {

    const next = STREAK_SKINS.find((skin) => skin.needs > streak);

    return next
        ? { skinId: next.id, name: next.name, days: next.needs,
            daysLeft: next.needs - streak }
        : null;

}

// last_day is always selected as text ("2026-12-08"). A DATE read as
// a JavaScript Date is midnight in the PROCESS's timezone, and
// turning that back into a day shifts it wherever the server is not
// on UTC - so it is never read that way.
const dayOf = (value) => String(value).slice(0, 10);

export default class StreakService {

    /**
     * Counts today for this player, once. Calling it again the same
     * day changes nothing and returns the same answer.
     *
     * @param {{query: Function}} db
     * @param {string} userId - from the verified token
     * @param {{now?: number}} [options]
     */
    static async checkIn(db, userId, { now = Date.now() } = {}) {

        if (typeof userId !== "string" || !UUID_PATTERN.test(userId)) {
            return { ok: false, error: "UNAUTHENTICATED" };
        }

        const today = utcDay(now);

        // One statement, so two tabs opening at once cannot count
        // the same day twice. The WHERE keeps a row whose last_day
        // is somehow ahead of the server's today (a clock moved
        // back) exactly as it is.
        const result = await db.query(
            `
            INSERT INTO daily_streaks AS s (user_id, streak, best, last_day)
            VALUES ($1, 1, 1, $2::date)
            ON CONFLICT (user_id) DO UPDATE
            SET streak = CASE
                    WHEN s.last_day = $2::date THEN s.streak
                    WHEN s.last_day = $2::date - 1 THEN s.streak + 1
                    ELSE 1
                END,
                best = GREATEST(s.best, CASE
                    WHEN s.last_day = $2::date THEN s.streak
                    WHEN s.last_day = $2::date - 1 THEN s.streak + 1
                    ELSE 1
                END),
                last_day = $2::date,
                updated_at = now()
            WHERE s.last_day <= $2::date
            RETURNING streak, best, last_day::text AS last_day
            `,
            [userId, today]
        );

        let row = result.rows[0];

        if (!row) {

            // The guarded update did not apply: read what is there.
            const kept = await db.query(
                "SELECT streak, best, last_day::text AS last_day FROM daily_streaks WHERE user_id = $1",
                [userId]);

            row = kept.rows[0];

        }

        if (!row) {
            return { ok: false, error: "UNAVAILABLE" };
        }

        const streak = Number(row.streak);
        const granted = [];

        for (const skin of STREAK_SKINS) {

            if (streak < skin.needs) {
                continue;
            }

            const gave = await db.query(
                `
                INSERT INTO cue_skin_grants (user_id, skin_id, source)
                VALUES ($1, $2, 'STREAK')
                ON CONFLICT (user_id, skin_id) DO NOTHING
                RETURNING skin_id
                `,
                [userId, skin.id]
            );

            if (gave.rows.length > 0) {
                granted.push({ skinId: skin.id, name: skin.name });
            }

        }

        return {
            ok: true,
            streak,
            best: Number(row.best),
            day: dayOf(row.last_day),
            next: nextReward(streak),
            granted
        };

    }

    /** The player's streak as it stands, without counting today. */
    static async get(db, userId, { now = Date.now() } = {}) {

        if (typeof userId !== "string" || !UUID_PATTERN.test(userId)) {
            return { ok: false, error: "UNAUTHENTICATED" };
        }

        const result = await db.query(
            "SELECT streak, best, last_day::text AS last_day FROM daily_streaks WHERE user_id = $1",
            [userId]);

        const row = result.rows[0];

        const streak = row
            ? liveStreak(
                { streak: Number(row.streak), lastDay: dayOf(row.last_day) },
                utcDay(now))
            : 0;

        return {
            ok: true,
            streak,
            best: row ? Number(row.best) : 0,
            next: nextReward(streak)
        };

    }

}
