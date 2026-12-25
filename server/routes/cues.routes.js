import express from "express";

import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import { userWriteLimiter } from "../middleware/rateLimit.js";
import CueSkinService from "../services/CueSkinService.js";
import { findCueSkin } from "../config/cueSkins.js";
import {
    requireRealMoneyEligibility
} from "../compliance/EligibilityService.js";
import { MONEY_ACTION } from "../compliance/ComplianceModel.js";

// ============================================================
// CUE SHOP ROUTES (2026-12-08)
// ============================================================
//
//   GET  /api/cues                    the catalog, what you own, what you use
//   POST /api/cues/:skinId/purchase   buy one from your balance
//   POST /api/cues/:skinId/equip      play with one you own
//
// Every route is behind authenticate and acts on req.userId, the
// token's subject. No route reads a user id, a price or an amount
// from the request: the only input is the skin id in the path.
//
// ---- THE MONEY BOUNDARY (launch P0, Lane 8 F2) ----
// The UI shows BUY - SOON and disables buying while the money
// rails are off; this route now says the same. A USDT purchase
// (catalog price > 0, judged server-side) calls the same
// requireRealMoneyEligibility boundary as deposits/withdrawals
// and answers 503 COMPLIANCE_NOT_AVAILABLE while no compliance
// policy is configured. The promo route below and free/earned
// skins (price 0) never call it: promo balance and Coins are
// not real money, and an unknown skin keeps its 404.

const STATUS = Object.freeze({
    UNKNOWN_SKIN: 404,
    ALREADY_OWNED: 409,
    NOT_OWNED: 403,
    NOT_FOR_SALE: 409,
    WALLET_NOT_FOUND: 404,
    INSUFFICIENT_BALANCE: 402,
    // Partner promo branch (plan §8)
    PROGRAM_DISABLED: 409,
    ITEM_NOT_PROMO_ELIGIBLE: 403,
    NOT_INFLUENCER: 403,
    INSUFFICIENT_PROMO: 402,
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
 * Writes per signed-in user per minute. Buying/equipping is a
 * handful of taps; 30/min is generous for a person and stops a
 * script hammering purchase transactions in a loop. Until
 * 2026-12-15 the limiter seam defaulted to null and server.js
 * injected nothing, so these writes were unlimited.
 */
export const CUE_WRITE_RATE_LIMIT = Object.freeze({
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
export function createCuesRouter({
    db = pool,
    limiter = null,
    writeRateLimit = CUE_WRITE_RATE_LIMIT,
    now = () => Date.now()
} = {}) {

    const router = express.Router();

    router.use(authenticate);

    const guarded = (handler) => async (req, res) => {

        try {
            return reply(res, await handler(req));
        } catch (error) {

            console.error(
                "[cues] request failed: " + (error && error.message));

            return res.status(503).json({
                success: false,
                error: "UNAVAILABLE"
            });

        }

    };

    const writes = [limiter ||
        userWriteLimiter({ ...writeRateLimit, now })];

    router.get("/", guarded((req) =>
        CueSkinService.list(db, req.userId)));

    router.post("/:skinId/purchase", ...writes, guarded(async (req) => {

        const skin = findCueSkin(req.params.skinId);

        if (skin && skin.priceUnits > 0) {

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

        return CueSkinService.purchase(
            db, req.userId, req.params.skinId);

    }));

    // Partner promo purchase (plan §8): spends the promo
    // balance on config-gated items only. A separate route
    // rather than a body flag, so this file still reads no
    // price, amount or user id from the request.
    router.post("/:skinId/purchase-promo", ...writes, guarded((req) =>
        CueSkinService.purchase(db, req.userId, req.params.skinId, {
            paymentSource: "promo"
        })));

    router.post("/:skinId/equip", ...writes, guarded((req) =>
        CueSkinService.equip(db, req.userId, req.params.skinId)));

    return router;

}

export default createCuesRouter;
