import express from "express";

import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import {
    requirePlatformAdmin, isPlatformAdmin
} from "../auth/PlatformAdminAuthority.js";
import AffiliateService from "../services/AffiliateService.js";
import InviteRewardService, {
    publicInviteOffer
} from "../services/InviteRewardService.js";

// ============================================================
// /api/affiliate (client changes 14 Dec §7, 2026-12-15)
// ============================================================
//
//   GET /invite-reward         public reward offer summary
//                              (demo, non-withdrawable; the
//                              login form shows it pre-signup)
//   GET /me                    own code, invite path, stats
//                              (referred names starred, never
//                              balances) - any signed-in player
//   GET /admin/top-referrers   PLATFORM_ADMIN only
//   GET /admin/cluster-flags   PLATFORM_ADMIN only
//
// Read-only. Tracking writes happen at account creation and
// inside settlement/deposit transactions (AffiliateService
// guarded hooks), never through an HTTP endpoint a client
// could call to manufacture events. No endpoint here moves
// money or defines a benefit.
//
// WIRING (coordinator merge, server.js is a shared hot file):
//   import { createAffiliateRouter }
//       from "./routes/affiliate.routes.js";
//   app.use("/api/affiliate", createAffiliateRouter());

export function createAffiliateRouter({
    db = pool,
    service = AffiliateService
} = {}) {

    const router = express.Router();

    router.get("/invite-reward", async (req, res) => {

        try {

            const config =
                await InviteRewardService.getConfig(db);

            return res.json({
                success: true,
                offer: publicInviteOffer(config)
            });

        } catch (error) {

            console.error(
                "[affiliate] GET /invite-reward:", error);

            return res.status(500).json({
                success: false,
                error: "INVITE_REWARD_FAILED"
            });

        }

    });

    router.get("/me", authenticate, async (req, res) => {

        try {

            const stats = await service.getAffiliateStats(
                db, req.userId);

            return res.json({ success: true, ...stats });

        } catch (error) {

            console.error("[affiliate] GET /me:", error);

            return res.status(500).json({
                success: false,
                error: "AFFILIATE_STATS_FAILED"
            });

        }

    });

    const adminGate = [
        authenticate,
        requirePlatformAdmin({
            check: (userId) => isPlatformAdmin(userId, { db })
        })
    ];

    router.get("/admin/top-referrers", ...adminGate,
        async (req, res) => {

            try {

                const referrers = await service.adminTopReferrers(
                    db, { limit: req.query.limit });

                return res.json({ success: true, referrers });

            } catch (error) {

                console.error(
                    "[affiliate] GET /admin/top-referrers:", error);

                return res.status(500).json({
                    success: false,
                    error: "AFFILIATE_ADMIN_FAILED"
                });

            }

        });

    router.get("/admin/cluster-flags", ...adminGate,
        async (req, res) => {

            try {

                const flags = await service.adminClusterFlags(
                    db, { limit: req.query.limit });

                return res.json({ success: true, flags });

            } catch (error) {

                console.error(
                    "[affiliate] GET /admin/cluster-flags:", error);

                return res.status(500).json({
                    success: false,
                    error: "AFFILIATE_ADMIN_FAILED"
                });

            }

        });

    return router;

}

export default createAffiliateRouter;
