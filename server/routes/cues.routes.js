import express from "express";

import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import CueSkinService from "../services/CueSkinService.js";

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
    INSUFFICIENT_PROMO: 402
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
 * @param {object} [options]
 * @param {object} [options.db] - a pg pool
 * @param {Function} [options.limiter] - rate limit for the two writes
 */
export function createCuesRouter({ db = pool, limiter = null } = {}) {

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

    const writes = limiter ? [limiter] : [];

    router.get("/", guarded((req) =>
        CueSkinService.list(db, req.userId)));

    router.post("/:skinId/purchase", ...writes, guarded((req) =>
        CueSkinService.purchase(db, req.userId, req.params.skinId)));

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
