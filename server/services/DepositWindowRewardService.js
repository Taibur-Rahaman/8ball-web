// ============================================================
// TIME-WINDOW DEPOSIT REWARD SKINS (2026-12-14, co-founder
// decision #13)
// ============================================================
//
// Deposit inside a configured UTC window -> temporary skin.
// No peak-hour skins (none existed); the best-shot prize is
// untouched and keeps its own machinery — this reuses
// TemporarySkinService.grant exactly as BestShotService does.
//
// ---- INERT TODAY ----
// The default config (server/config/rewards.js
// DEPOSIT_WINDOW_REWARD) is disabled with no window, and
// deposits are OFF (empty allowlist). This service is only
// ever called from PaymentCreditProcessor AFTER a deposit has
// actually credited, and with the default config it refuses
// before touching the database. It cannot enable deposits,
// read the allowlist, or grant on an intent, an observation,
// or anything short of a credited deposit.
//
// ---- ONE GRANT PER USER PER WINDOW, CLAIM ROW FIRST ----
// Same shape as DailyRewardsService: the claim row
// (deposit_window_skin_grants, migration 057) is inserted
// FIRST, ON CONFLICT DO NOTHING. UNIQUE (user_id, window_key)
// stops deposit-splitting from farming extensions; UNIQUE
// (payment_event_id) stops a replayed credit from granting
// twice. Only a won claim proceeds to the skin grant.
//
// ---- FAILURE CONTRACT ----
// A refusal (disabled / outside window / below minimum /
// already granted) is a RETURN, never a throw. A genuine
// fault (database error, skin grant refused after the claim
// was won) THROWS, so the caller's SAVEPOINT rolls back claim
// and grant together — the deposit credit itself is outside
// that savepoint and still commits (best-effort reward, the
// ChallengeService rating-hook pattern). A grant lost this
// way is lost, not retried: no outbox, same as rating.

import {
    DEPOSIT_WINDOW_REWARD, depositWindowRewardAt
} from "../config/rewards.js";
import TemporarySkinService from "./TemporarySkinService.js";

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const DAY_MS = 86_400_000;

export default class DepositWindowRewardService {

    /**
     * Grants the window skin for one credited deposit, when
     * eligible. Runs on the caller's client/transaction.
     *
     * @param {{query: Function}} db - pg client mid-transaction
     * @param {object} args - { userId, paymentEventId,
     *   depositIntentId, amountUnits, now, config }
     * @returns {Promise<{granted: boolean, reason: string,
     *   skinId?: string, expiresAt?: string}>}
     */
    static async grantForCreditedDeposit(db, {
        userId,
        paymentEventId,
        depositIntentId = null,
        amountUnits,
        now = Date.now(),
        config = DEPOSIT_WINDOW_REWARD
    } = {}) {

        // Config/window/amount first: with the shipped default
        // (disabled, no window) this returns before any query.
        const check = depositWindowRewardAt(now, amountUnits, config);

        if (!check.eligible) {
            return { granted: false, reason: check.reason };
        }

        if (typeof userId !== "string" || !UUID_PATTERN.test(userId) ||
            typeof paymentEventId !== "string" ||
            !UUID_PATTERN.test(paymentEventId)) {
            return { granted: false, reason: "INVALID_IDENTITY" };
        }

        const expiresAt =
            new Date(now + config.skinDays * DAY_MS).toISOString();

        // Claim first. DO NOTHING (no conflict target) covers
        // both unique constraints: same user+window, or same
        // payment event replayed.
        const claim = await db.query(
            `
            INSERT INTO deposit_window_skin_grants
                (user_id, window_key, payment_event_id,
                 deposit_intent_id, skin_id, amount_units,
                 expires_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)
            ON CONFLICT DO NOTHING
            RETURNING id
            `,
            [userId, check.windowKey, paymentEventId,
                depositIntentId, config.skinId, amountUnits,
                expiresAt]
        );

        if (claim.rows.length === 0) {
            return { granted: false, reason: "ALREADY_GRANTED" };
        }

        const granted = await TemporarySkinService.grant(
            db, userId, config.skinId, config.skinDays,
            "DEPOSIT_WINDOW", { now });

        if (!granted.ok) {
            // Throw so the caller's savepoint discards the
            // claim with the failed grant; a claim without its
            // skin would block a later legitimate grant.
            throw new Error(
                "Deposit window skin grant failed: " +
                String(granted.error));
        }

        return {
            granted: true,
            reason: "GRANTED",
            skinId: granted.skinId,
            expiresAt: granted.expiresAt
        };

    }

}
