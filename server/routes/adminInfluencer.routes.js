// ============================================================
// ADMIN PARTNER ("INFLUENCER") ROUTES - /api/admin/influencers
// (client changes 14 Dec §8, 2026-12-15, Wave 3)
// ============================================================
//
// Registered into the admin router (admin.routes.js), so
// every route here is already behind authenticate +
// PLATFORM_ADMIN. There is no player-facing surface in
// this file and no route here moves real money: promo
// grants/revokes move the separate promo ledger only, and
// every mutation requires a reason and lands in
// influencer_audit via InfluencerService.
//
// Ships disabled: GET config reports programEnabled false
// (kill-switch), winTargetCap null, no promo shop items
// until Sir answers cap/disclosure and an admin PUTs the
// config with a reason. Marking/granting/overrides refuse
// PROGRAM_DISABLED until then.

import {
    getInfluencerConfig,
    updateInfluencerConfig,
    listInfluencers,
    getInfluencerDetail,
    listInfluencerConfigAudit,
    markInfluencer,
    unmarkInfluencer,
    setWinTargetOverride,
    clearWinTargetOverride,
    setBoostSuspended,
    grantPromo,
    revokePromo
} from "../services/InfluencerService.js";

const STATUS_FOR_ERROR = Object.freeze({
    INVALID_USER_ID: 400,
    INVALID_ADMIN_ID: 400,
    REASON_REQUIRED: 400,
    INVALID_AMOUNT: 400,
    INVALID_WIN_TARGET_OVERRIDE: 400,
    INVALID_INFLUENCER_CONFIG: 400,
    EMPTY_CONFIG_CHANGE: 400,
    WIN_TARGET_CAP_NOT_SET: 409,
    OVERRIDE_ABOVE_CAP: 409,
    PROGRAM_DISABLED: 409,
    ALREADY_INFLUENCER: 409,
    NOT_INFLUENCER: 409,
    INSUFFICIENT_PROMO: 409,
    USER_NOT_FOUND: 404
});

function reply(res, outcome) {
    if (!outcome.ok) {
        return res
            .status(STATUS_FOR_ERROR[outcome.error] || 400)
            .json({
                success: false,
                error: outcome.error,
                detail: outcome.detail || undefined
            });
    }
    const { ok, ...rest } = outcome;
    return res.json({ success: true, ...rest });
}

/**
 * @param {object} router the gated admin router
 * @param {object} deps
 * @param {object} deps.db pg pool
 * @param {Function} deps.safe admin.routes error wrapper
 */
export function registerInfluencerAdminRoutes(router, { db, safe }) {

    router.get("/influencers/config", safe(async (req, res) => {
        const config = await getInfluencerConfig(db);
        res.json({ success: true, config });
    }));

    // Activation + kill-switch + cap + shop allowlist +
    // badge label. Reason required; audited per field.
    router.put("/influencers/config", safe(async (req, res) => {
        const body = req.body && typeof req.body === "object"
            ? req.body : {};
        const change = {};
        for (const field of [
            "programEnabled", "winTargetCap",
            "promoShopItems", "badgeLabel"
        ]) {
            if (Object.hasOwn(body, field)) {
                change[field] = body[field];
            }
        }
        const outcome = await updateInfluencerConfig(
            db, change, req.userId, body.reason);
        if (outcome.ok) {
            console.log(
                `[admin] ${req.userId} influencer config: ` +
                (outcome.changed.join(", ") ||
                    "none (already current)"));
        }
        reply(res, outcome);
    }));

    router.get("/influencers/config/audit",
        safe(async (req, res) => {
            reply(res, await listInfluencerConfigAudit(
                db, req.query.limit));
        }));

    router.get("/influencers", safe(async (req, res) => {
        const [config, list] = await Promise.all([
            getInfluencerConfig(db),
            listInfluencers(db)
        ]);
        res.json({
            success: true,
            config,
            influencers: list.influencers
        });
    }));

    router.get("/influencers/:id", safe(async (req, res) => {
        reply(res, await getInfluencerDetail(db, req.params.id));
    }));

    router.post("/influencers/:id/mark", safe(async (req, res) => {
        reply(res, await markInfluencer(
            db, req.params.id, req.userId, req.body?.reason));
    }));

    router.post("/influencers/:id/unmark", safe(async (req, res) => {
        reply(res, await unmarkInfluencer(
            db, req.params.id, req.userId, req.body?.reason));
    }));

    router.put("/influencers/:id/override", safe(async (req, res) => {
        const body = req.body || {};
        reply(res, body.override === null
            ? await clearWinTargetOverride(
                db, req.params.id, req.userId, body.reason)
            : await setWinTargetOverride(
                db, req.params.id, body.override,
                req.userId, body.reason));
    }));

    router.post("/influencers/:id/boost-suspended",
        safe(async (req, res) => {
            reply(res, await setBoostSuspended(
                db, req.params.id,
                req.body?.suspended === true,
                req.userId, req.body?.reason));
        }));

    router.post("/influencers/:id/grant", safe(async (req, res) => {
        reply(res, await grantPromo(
            db, req.params.id,
            Number(req.body?.amountUnits),
            req.userId, req.body?.reason));
    }));

    router.post("/influencers/:id/revoke", safe(async (req, res) => {
        reply(res, await revokePromo(
            db, req.params.id,
            Number(req.body?.amountUnits),
            req.userId, req.body?.reason));
    }));

}

export default registerInfluencerAdminRoutes;
