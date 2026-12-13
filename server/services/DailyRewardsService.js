// ============================================================
// DAILY REWARDS — 7-day cycle (2026-12-12, plan §13)
// ============================================================
//
// The ladder is plan §13 verbatim (config/rewards.js
// DAILY_REWARDS): Day 1: 100 Coins; Day 2: 200 Coins + 1 practice
// ticket; Day 3: 1-day cue skin; Day 4: 500 Coins; Day 5: 3-day
// cue skin; Day 6: 1 free challenge entry; Day 7: 7-day rare skin
// + 1000 Coins. A 7-day streak also opens a mystery box
// (temporary skin or Coins — never USDT).
//
// ---- THE STREAK IS THE SERVER'S ----
// The day is the server's UTC date and the streak lives in
// daily_streaks, the same table StreakService.checkIn advances:
// yesterday → streak + 1, today → same streak, anything older →
// the streak resets to 1. A missed day resets; there is no
// catch-up and no grace day in the plan.
//
// ---- ONE CLAIM PER DAY ----
// daily_reward_claims is unique on (user_id, claim_day) and the
// claim row is inserted FIRST inside the transaction, so two tabs
// claiming at once grant exactly once. The whole claim — streak,
// claim row, Coins, tickets, skin, mystery box — is one
// transaction; any failure rolls all of it back.
//
// ---- NEVER USDT ----
// The only money this file ever touches is CoinsService.earn().
// No WalletService, no wallet table, no ledger row: a daily
// reward cannot give USDT, because there is no path that could.

import {
    DAILY_REWARDS, DAILY_SKIN_POOL, MYSTERY_BOX,
    dailyRewardFor, cycleDayFor
} from "../config/rewards.js";
import { utcDay, daysBetween, liveStreak } from "./StreakService.js";
import CoinsService from "./CoinsService.js";
import TemporarySkinService from "./TemporarySkinService.js";

export const DAILY_ERROR = Object.freeze({
    ALREADY_CLAIMED: "ALREADY_CLAIMED",
    UNAUTHENTICATED: "UNAUTHENTICATED",
    UNAVAILABLE: "UNAVAILABLE"
});

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const fail = (error, extra = {}) => ({ ok: false, error, ...extra });

const dayOf = (value) => String(value).slice(0, 10);

/** Which mystery-box prize a roll picks. Pure, so tests can pin it. */
export function mysteryBoxPrize(roll) {
    // roll in [0, 1): first half Coins, second half a skin.
    if (roll < 0.5) {
        const index = Math.floor(roll / 0.5 * MYSTERY_BOX.COIN_OPTIONS.length);
        return {
            kind: "COINS",
            coins: MYSTERY_BOX.COIN_OPTIONS[
                Math.min(index, MYSTERY_BOX.COIN_OPTIONS.length - 1)]
        };
    }
    const index = Math.floor(
        (roll - 0.5) / 0.5 * MYSTERY_BOX.SKIN_OPTIONS.length);
    const skin = MYSTERY_BOX.SKIN_OPTIONS[
        Math.min(index, MYSTERY_BOX.SKIN_OPTIONS.length - 1)];
    return { kind: "SKIN", skinId: skin.skinId, days: skin.days };
}

export default class DailyRewardsService {

    /**
     * Claims today's daily reward. Counts today for the streak.
     *
     * @param {{connect: Function}} pool
     * @param {string} userId - from the verified token
     * @param {{now?: number, random?: () => number}} [options]
     */
    static async claim(pool, userId, { now = Date.now(), random = Math.random } = {}) {

        if (typeof userId !== "string" || !UUID_PATTERN.test(userId)) {
            return fail(DAILY_ERROR.UNAUTHENTICATED);
        }

        const today = utcDay(now);
        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            const streakResult = await client.query(
                "SELECT streak, best, last_day::text AS last_day FROM daily_streaks WHERE user_id = $1",
                [userId]
            );

            const row = streakResult.rows[0];
            const gap = row ? daysBetween(dayOf(row.last_day), today) : null;
            const current = row ? Number(row.streak) : 0;

            // Same-day re-claim: the streak does not move and the
            // claim row below refuses it anyway; answer early so
            // the caller gets ALREADY_CLAIMED, not a second grant.
            const already = await client.query(
                "SELECT id FROM daily_reward_claims WHERE user_id = $1 AND claim_day = $2::date",
                [userId, today]
            );

            if (already.rows.length > 0) {
                await client.query("ROLLBACK");
                return fail(DAILY_ERROR.ALREADY_CLAIMED, {
                    streak: liveStreak(
                        { streak: current, lastDay: row ? dayOf(row.last_day) : today },
                        today)
                });
            }

            const streak = gap === null ? 1
                : gap === 0 ? current
                : gap === 1 ? current + 1
                : 1;

            const cycleDay = cycleDayFor(streak);
            const reward = dailyRewardFor(cycleDay);
            const skinPool = DAILY_SKIN_POOL[cycleDay] || null;
            const skinId = skinPool
                ? skinPool[(streak - 1) % skinPool.length]
                : null;

            // A completed week opens the mystery box as well.
            const mysteryBox = streak % 7 === 0
                ? mysteryBoxPrize(random())
                : null;

            const granted = {
                coins: reward.coins,
                practiceTickets: reward.practiceTickets,
                freeChallengeEntries: reward.freeChallengeEntries,
                skinDays: reward.skinDays,
                skinId,
                mysteryBox
            };

            const claimed = await client.query(
                `
                INSERT INTO daily_reward_claims
                    (user_id, claim_day, cycle_day, reward)
                VALUES ($1, $2::date, $3, $4::jsonb)
                ON CONFLICT (user_id, claim_day) DO NOTHING
                RETURNING id
                `,
                [userId, today, cycleDay, JSON.stringify(granted)]
            );

            if (claimed.rows.length === 0) {
                await client.query("ROLLBACK");
                return fail(DAILY_ERROR.ALREADY_CLAIMED, { streak });
            }

            await client.query(
                `
                INSERT INTO daily_streaks AS s (user_id, streak, best, last_day)
                VALUES ($1, $2, $2, $3::date)
                ON CONFLICT (user_id) DO UPDATE
                SET streak = $2,
                    best = GREATEST(s.best, $2),
                    last_day = $3::date,
                    updated_at = now()
                `,
                [userId, streak, today]
            );

            if (granted.coins > 0) {
                const earned = await CoinsService.earn(
                    client, userId, granted.coins, "DAILY_LOGIN", claimed.rows[0].id);
                if (!earned.ok) {
                    await client.query("ROLLBACK");
                    return fail(DAILY_ERROR.UNAVAILABLE, { streak });
                }
                granted.coinsBalance = earned.coins;
            }

            if (granted.practiceTickets > 0 || granted.freeChallengeEntries > 0) {
                await client.query(
                    `
                    INSERT INTO reward_entitlements
                        (user_id, practice_tickets, free_challenge_entries)
                    VALUES ($1, $2, $3)
                    ON CONFLICT (user_id) DO UPDATE
                    SET practice_tickets = reward_entitlements.practice_tickets + $2,
                        free_challenge_entries = reward_entitlements.free_challenge_entries + $3,
                        updated_at = now()
                    `,
                    [userId, granted.practiceTickets, granted.freeChallengeEntries]
                );
            }

            if (skinId && granted.skinDays > 0) {
                const skin = await TemporarySkinService.grant(
                    client, userId, skinId, granted.skinDays,
                    "DAILY_REWARD", { now });
                if (!skin.ok) {
                    await client.query("ROLLBACK");
                    return fail(DAILY_ERROR.UNAVAILABLE, { streak });
                }
                granted.skinExpiresAt = skin.expiresAt;
            }

            if (mysteryBox) {
                if (mysteryBox.kind === "COINS") {
                    const earned = await CoinsService.earn(
                        client, userId, mysteryBox.coins,
                        "MYSTERY_BOX", claimed.rows[0].id);
                    if (!earned.ok) {
                        await client.query("ROLLBACK");
                        return fail(DAILY_ERROR.UNAVAILABLE, { streak });
                    }
                    granted.coinsBalance = earned.coins;
                } else {
                    const skin = await TemporarySkinService.grant(
                        client, userId, mysteryBox.skinId, mysteryBox.days,
                        "MYSTERY_BOX", { now });
                    if (!skin.ok) {
                        await client.query("ROLLBACK");
                        return fail(DAILY_ERROR.UNAVAILABLE, { streak });
                    }
                    mysteryBox.expiresAt = skin.expiresAt;
                }
            }

            await client.query("COMMIT");

            return { ok: true, streak, cycleDay, reward: granted };

        } catch (error) {

            try {
                await client.query("ROLLBACK");
            } catch {
                // the connection is gone; the transaction went with it
            }

            throw error;

        } finally {

            client.release();

        }

    }

    /** Today's reward status, without claiming anything. */
    static async status(db, userId, { now = Date.now() } = {}) {

        if (typeof userId !== "string" || !UUID_PATTERN.test(userId)) {
            return fail(DAILY_ERROR.UNAUTHENTICATED);
        }

        const today = utcDay(now);

        const [streakResult, claimResult, coins, entitlements] = await Promise.all([
            db.query(
                "SELECT streak, best, last_day::text AS last_day FROM daily_streaks WHERE user_id = $1",
                [userId]),
            db.query(
                "SELECT cycle_day, reward FROM daily_reward_claims WHERE user_id = $1 AND claim_day = $2::date",
                [userId, today]),
            CoinsService.balance(db, userId),
            db.query(
                "SELECT practice_tickets, free_challenge_entries FROM reward_entitlements WHERE user_id = $1",
                [userId])
        ]);

        const row = streakResult.rows[0];
        const streak = row
            ? liveStreak(
                { streak: Number(row.streak), lastDay: dayOf(row.last_day) },
                today)
            : 0;

        // The claim today would make: same streak if already
        // claimed, +1 if yesterday, 1 if the streak lapsed.
        const gap = row ? daysBetween(dayOf(row.last_day), today) : null;
        const nextStreak = claimResult.rows.length > 0 ? streak
            : gap === 1 ? streak + 1
            : 1;
        const nextCycleDay = cycleDayFor(nextStreak);

        return {
            ok: true,
            streak,
            best: row ? Number(row.best) : 0,
            claimedToday: claimResult.rows.length > 0,
            todayReward: dailyRewardFor(nextCycleDay),
            nextCycleDay,
            mysteryBoxDue: nextStreak % 7 === 0,
            coins: coins.ok ? coins.coins : 0,
            practiceTickets: entitlements.rows.length
                ? Number(entitlements.rows[0].practice_tickets) : 0,
            freeChallengeEntries: entitlements.rows.length
                ? Number(entitlements.rows[0].free_challenge_entries) : 0,
            lastClaim: claimResult.rows.length
                ? { cycleDay: claimResult.rows[0].cycle_day,
                    reward: claimResult.rows[0].reward }
                : null
        };

    }

}
