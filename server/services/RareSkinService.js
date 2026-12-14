// ============================================================
// RARE-SKIN AUTO-GRANT BY LIFETIME SHOP SPEND (2026-12-14,
// plan §12)
// ============================================================
//
// RARITY_TIERS / SPEND_SKIN_DAYS / rarityForSpend were defined
// in server/config/rewards.js on 2026-12-12 ("A spend skin is
// granted once, the first time the player crosses its
// threshold, as a TEMPORARY skin (7 days)") but nothing ever
// granted one. This service is that grant, hooked into the two
// shop purchase paths (CueSkinService.purchase and
// BoardDesignService.purchase) behind a SAVEPOINT.
//
// ---- WHAT COUNTS AS SPEND ----
// Lifetime USDT actually spent in the shop: cue_skin_purchases
// plus board_design_purchases with source 'PURCHASE' (contest
// and elite-gift board rows are free and never count, whatever
// price_units a future row might carry). Coins, stakes, entry
// fees and deposits are NOT shop spend and never count.
//
// ---- ONCE PER TIER, EVER ----
// The claim row (rare_skin_grants, migration 058) is inserted
// FIRST, ON CONFLICT DO NOTHING; UNIQUE (user_id, tier) makes
// every later purchase a no-op for that tier, so the temporary
// skin's expiry can never be farmed by buying more. Only a won
// claim proceeds to TemporarySkinService.grant.
//
// PM DEFAULTS (2026-12-14, plan silent, Sir has not set these):
//   * Crossing several tiers in one purchase grants EACH
//     crossed tier once (the plan grants per threshold), not
//     only the highest.
//   * No backfill job: a player who crossed a threshold before
//     this wiring is granted on their NEXT shop purchase,
//     because every purchase re-evaluates lifetime spend.
//   * Thresholds/skins/days stay the OPEN DEFAULTS already in
//     rewards.js (rare 10 USDT -> neon, epic 50 -> royal-gold,
//     legendary 200 -> streak-30, 7 days each). Note today's
//     whole shop costs 64 USDT, so legendary is unreachable
//     until the catalog grows — recorded, not "fixed" here.
//
// ---- FAILURE CONTRACT ----
// Same shape as DepositWindowRewardService: below every
// threshold / already granted is a RETURN, never a throw. A
// genuine fault (database error, skin grant refused after the
// claim was won) THROWS, so the caller's SAVEPOINT rolls back
// claim and grant together — the purchase itself is outside
// that savepoint and still commits. A grant lost this way is
// retried naturally on the next purchase (no claim burned).
// Zero wallet/ledger/coin writes anywhere in this file.

import { RARITY_TIERS, SPEND_SKIN_DAYS } from "../config/rewards.js";
import TemporarySkinService from "./TemporarySkinService.js";

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const DAY_MS = 86_400_000;

export default class RareSkinService {

    /** Lifetime shop spend in minor units. Read-only. */
    static async lifetimeSpendUnits(db, userId) {

        const result = await db.query(
            `
            SELECT
                COALESCE((SELECT SUM(price_units)
                          FROM cue_skin_purchases
                          WHERE user_id = $1), 0)
              + COALESCE((SELECT SUM(price_units)
                          FROM board_design_purchases
                          WHERE user_id = $1
                            AND source = 'PURCHASE'), 0)
                AS spend_units
            `,
            [userId]
        );

        return Number(result.rows[0].spend_units);

    }

    /**
     * Grants every rarity tier the player's lifetime shop
     * spend has crossed and not yet claimed. Runs on the
     * caller's client/transaction (behind its SAVEPOINT).
     *
     * @param {{query: Function}} db - pg client mid-transaction
     * @param {object} args - { userId, now }
     * @returns {Promise<{granted: Array<{tier, skinId,
     *   expiresAt}>, spendUnits: number, reason: string}>}
     */
    static async grantForLifetimeSpend(db, {
        userId,
        now = Date.now()
    } = {}) {

        if (typeof userId !== "string" ||
            !UUID_PATTERN.test(userId)) {
            return { granted: [], spendUnits: 0,
                reason: "INVALID_IDENTITY" };
        }

        const spendUnits =
            await RareSkinService.lifetimeSpendUnits(db, userId);

        const crossed = RARITY_TIERS.filter((tier) =>
            tier.minSpendUnits > 0 &&
            spendUnits >= tier.minSpendUnits);

        if (crossed.length === 0) {
            return { granted: [], spendUnits,
                reason: "BELOW_THRESHOLD" };
        }

        const granted = [];
        const expiresAt =
            new Date(now + SPEND_SKIN_DAYS * DAY_MS).toISOString();

        for (const tier of crossed) {

            // Claim first. A lost claim means this tier was
            // already granted once — skip without touching
            // the temporary skin (no expiry extension).
            const claim = await db.query(
                `
                INSERT INTO rare_skin_grants
                    (user_id, tier, skin_id, spend_units,
                     expires_at)
                VALUES ($1, $2, $3, $4, $5::timestamptz)
                ON CONFLICT (user_id, tier) DO NOTHING
                RETURNING id
                `,
                [userId, tier.tier, tier.skinId, spendUnits,
                    expiresAt]
            );

            if (claim.rows.length === 0) {
                continue;
            }

            const skin = await TemporarySkinService.grant(
                db, userId, tier.skinId, SPEND_SKIN_DAYS,
                "SPEND_RARITY", { now });

            if (!skin.ok) {
                // Throw so the caller's savepoint discards the
                // claim with the failed grant; a claim without
                // its skin would block the tier forever.
                throw new Error(
                    "Rare skin grant failed: " +
                    String(skin.error));
            }

            granted.push({
                tier: tier.tier,
                skinId: skin.skinId,
                expiresAt: skin.expiresAt
            });

        }

        return {
            granted,
            spendUnits,
            reason: granted.length > 0
                ? "GRANTED"
                : "ALREADY_GRANTED"
        };

    }

}
