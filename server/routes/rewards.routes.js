// ============================================================
// REWARDS ROUTES (2026-12-12, plan §12/§13)
// ============================================================
//
//   GET  /api/rewards/me                  coins, streak, today's
//        reward, inventory, boards, best-shot prize
//   POST /api/rewards/daily/claim         claim today's reward
//   POST /api/rewards/coins/spend         spend Coins (use only)
//   POST /api/rewards/skins/:skinId/rent  rent a temp skin w/ Coins
//   GET  /api/rewards/boards              board catalog + contest
//   POST /api/rewards/boards/:id/purchase buy a permanent board (USDT)
//   POST /api/rewards/boards/:id/equip    play with a board you own
//   POST /api/rewards/boards/contest      submit a contest design
//   POST /api/rewards/boards/contest/:entryId/vote
//
// Signed-in players only; every route acts on req.userId, the
// token's subject. No route reads a user id, a price or an amount
// from the request: the only inputs are a skin/design id, a use
// name, or contest text. There is NO route that earns Coins from
// a client request and NO route that withdraws or converts Coins
// — earning happens server-side (match finish, daily claim).
//
// ---- THE MONEY BOUNDARY (launch P0, Lane 8 F2) ----
// Board purchase is the one USDT spend here, and the shop UI
// shows BUY - SOON while the money rails are off. A priced
// board (catalog price > 0, judged server-side) therefore
// calls the same requireRealMoneyEligibility boundary as
// deposits/withdrawals and answers 503
// COMPLIANCE_NOT_AVAILABLE while no compliance policy is
// configured. Promo purchase, every Coins path and the free
// board never call it; an unknown design keeps its 404.

import express from "express";

import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import { userWriteLimiter } from "../middleware/rateLimit.js";
import { COIN_USES, findBoardDesign } from "../config/rewards.js";
import {
    requireRealMoneyEligibility
} from "../compliance/EligibilityService.js";
import { MONEY_ACTION } from "../compliance/ComplianceModel.js";
import { findCueSkin } from "../config/cueSkins.js";
import CoinsService from "../services/CoinsService.js";
import DailyRewardsService from "../services/DailyRewardsService.js";
import TemporarySkinService from "../services/TemporarySkinService.js";
import BestShotService from "../services/BestShotService.js";
import BoardDesignService from "../services/BoardDesignService.js";
import { mysteryBoxOdds } from "../config/badges.js";

const STATUS = Object.freeze({
    UNKNOWN_SKIN: 404,
    UNKNOWN_DESIGN: 404,
    NOT_OWNED: 403,
    UNKNOWN_ENTRY: 404,
    ALREADY_OWNED: 409,
    ALREADY_CLAIMED: 409,
    ALREADY_VOTED: 409,
    NOT_FOR_SALE: 409,
    WALLET_NOT_FOUND: 404,
    INSUFFICIENT_BALANCE: 402,
    INSUFFICIENT_COINS: 402,
    PROGRAM_DISABLED: 409,
    ITEM_NOT_PROMO_ELIGIBLE: 403,
    NOT_INFLUENCER: 403,
    INSUFFICIENT_PROMO: 402,
    INVALID_AMOUNT: 400,
    INVALID_SOURCE: 400,
    INVALID_USE: 400,
    INVALID_ENTRY: 400,
    INVALID_DAYS: 400,
    NOT_ELIGIBLE: 403,
    UNAUTHENTICATED: 401,
    UNAVAILABLE: 503,
    COMPLIANCE_NOT_AVAILABLE: 503
});

function reply(res, result) {

    res.set("Cache-Control", "no-store");

    if (result.ok) {
        const { ok, ...rest } = result;
        return res.json({ success: ok, ...rest });
    }

    const { ok, error, ...rest } = result;

    return res.status(STATUS[error] || 400).json({
        success: false,
        error,
        ...rest
    });

}

/**
 * Writes per signed-in user per minute (claim, spend, rent,
 * purchase, contest, vote). Generous for a person, stops a
 * script looping claim/spend transactions. Until 2026-12-15
 * the limiter seam defaulted to null and server.js injected
 * nothing, so these writes were unlimited.
 */
export const REWARD_WRITE_RATE_LIMIT = Object.freeze({
    max: 30, windowMs: 60 * 1000
});

/**
 * @param {object} [options]
 * @param {object} [options.db] - a pg pool
 * @param {Function} [options.limiter] - write rate limit;
 *   the per-user default above when not injected
 * @param {object} [options.writeRateLimit] - {max, windowMs}
 *   override for the default limiter (tests)
 * @param {Function} [options.now] - injectable clock (tests)
 */
export function createRewardsRouter({
    db = pool,
    limiter = null,
    writeRateLimit = REWARD_WRITE_RATE_LIMIT,
    now = () => Date.now()
} = {}) {

    const router = express.Router();

    router.use(authenticate);

    const guarded = (handler) => async (req, res) => {

        try {
            return reply(res, await handler(req));
        } catch (error) {

            console.error(
                "[rewards] request failed: " + (error && error.message));

            return res.status(503).json({
                success: false,
                error: "UNAVAILABLE"
            });

        }

    };

    const writes = [limiter ||
        userWriteLimiter({ ...writeRateLimit, now })];

    router.get("/me", guarded(async (req) => {

        const [daily, temp, boards, prize] = await Promise.all([
            DailyRewardsService.status(db, req.userId),
            TemporarySkinService.list(db, req.userId),
            BoardDesignService.list(db, req.userId),
            BestShotService.latest(db, req.userId)
        ]);

        if (!daily.ok) {
            return daily;
        }

        return {
            ok: true,
            coins: daily.coins,
            streak: daily.streak,
            bestStreak: daily.best,
            claimedToday: daily.claimedToday,
            todayReward: daily.todayReward,
            nextCycleDay: daily.nextCycleDay,
            mysteryBoxDue: daily.mysteryBoxDue,
            // Published odds (plan §3): the box table is
            // shown to the player before opening, never hidden.
            mysteryBoxOdds: mysteryBoxOdds(),
            practiceTickets: daily.practiceTickets,
            freeChallengeEntries: daily.freeChallengeEntries,
            lastClaim: daily.lastClaim,
            temporarySkins: temp.ok ? temp.skins : [],
            boards: boards.ok ? boards.designs : [],
            equippedBoard: boards.ok ? boards.equipped : null,
            bestShotPrize: prize.ok ? prize.prize : null
        };

    }));

    router.post("/daily/claim", ...writes, guarded((req) =>
        DailyRewardsService.claim(db, req.userId)));

    router.post("/coins/spend", ...writes, guarded((req) =>
        CoinsService.spend(
            db, req.userId,
            typeof req.body === "object" && req.body
                ? req.body.use
                : undefined)));

    // Rent a temporary skin with Coins: days 1-7, per-day price
    // from COIN_USES.SKIN_RENTAL_PER_DAY. The skin must exist in
    // the catalog; the price is the server's, never the request's.
    router.post("/skins/:skinId/rent", ...writes, guarded(async (req) => {

        const skin = findCueSkin(req.params.skinId);

        if (!skin) {
            return { ok: false, error: "UNKNOWN_SKIN" };
        }

        const days = Number(
            typeof req.body === "object" && req.body ? req.body.days : NaN);

        if (!Number.isInteger(days) || days < 1 || days > 7) {
            return { ok: false, error: "INVALID_DAYS" };
        }

        const cost = COIN_USES.SKIN_RENTAL_PER_DAY.coins * days;

        // Spend + grant in ONE transaction: if the grant fails,
        // the Coins never leave. A rental must never take Coins
        // for a skin the player did not get.
        const client = await db.connect();

        try {

            await client.query("BEGIN");

            const spent = await CoinsService.spendAmount(
                client, req.userId, cost, "SKIN_RENTAL_PER_DAY", req.params.skinId);

            if (!spent.ok) {
                await client.query("ROLLBACK");
                return spent;
            }

            const granted = await TemporarySkinService.grant(
                client, req.userId, skin.id, days, "SKIN_RENTAL");

            if (!granted.ok) {
                await client.query("ROLLBACK");
                return { ok: false, error: "UNAVAILABLE" };
            }

            await client.query("COMMIT");

            return { ok: true, ...granted, coins: spent.coins, spent: cost };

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

    }));

    router.get("/boards", guarded(async (req) => {

        const [boards, contest] = await Promise.all([
            BoardDesignService.list(db, req.userId),
            BoardDesignService.listContestEntries(db)
        ]);

        if (!boards.ok) {
            return boards;
        }

        return { ok: true, designs: boards.designs, contest: contest.entries };

    }));

    router.post("/boards/:designId/purchase", ...writes,
        guarded(async (req) => {

        const design = findBoardDesign(req.params.designId);

        if (design && design.priceUnits > 0) {

            const eligibility = await requireRealMoneyEligibility(
                req.userId, MONEY_ACTION.SHOP_PURCHASE);

            if (!eligibility.allowed) {
                return {
                    ok: false,
                    error: "COMPLIANCE_NOT_AVAILABLE",
                    reasons: eligibility.reasons
                };
            }

        }

        return BoardDesignService.purchase(
            db, req.userId, req.params.designId);

    }));

    // Step427 deep-QA: equip an owned board design. No money
    // boundary - ownership is judged in the service, and the
    // choice is a look only (cloth/rail tints on your side).
    router.post("/boards/:designId/equip", ...writes, guarded((req) =>
        BoardDesignService.equip(db, req.userId, req.params.designId)));

    // Partner promo purchase (plan §8), as in cues.routes.
    router.post("/boards/:designId/purchase-promo", ...writes, guarded((req) =>
        BoardDesignService.purchase(db, req.userId, req.params.designId, {
            paymentSource: "promo"
        })));

    router.post("/boards/contest", ...writes, guarded((req) =>
        BoardDesignService.submitContestEntry(db, req.userId, {
            name: typeof req.body === "object" && req.body ? req.body.name : undefined,
            description: typeof req.body === "object" && req.body
                ? req.body.description : undefined
        })));

    router.post("/boards/contest/:entryId/vote", ...writes, guarded((req) =>
        BoardDesignService.voteContestEntry(db, req.userId, req.params.entryId)));

    return router;

}

export default createRewardsRouter;
