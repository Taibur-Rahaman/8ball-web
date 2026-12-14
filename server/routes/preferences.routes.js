// ============================================================
// /api/preferences (client changes 14 Dec §2 + §9,
// 2026-12-15, Wave 3)
// ============================================================
//
//   GET   /me   own stored preferences (null = never chosen)
//   PATCH /me   merge a validated patch, returns the stored
//               shape
//
// The user id is the verified token subject, never the body.
// Only the four Settings keys are writable, strictly typed
// (shared/preferences); anything else is a 400 by name.
//
// WIRING (coordinator merge, server.js is a shared hot file):
//   import { createPreferencesRouter }
//       from "./routes/preferences.routes.js";
//   app.use("/api/preferences", createPreferencesRouter());

import express from "express";

import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import PreferencesService, {
    PREFERENCE_ERROR
} from "../services/PreferencesService.js";

export function createPreferencesRouter({
    db = pool,
    service = PreferencesService
} = {}) {

    const router = express.Router();

    router.get("/me", authenticate, async (req, res) => {

        try {

            const preferences =
                await service.getPreferences(db, req.userId);

            if (preferences === null) {
                return res.status(404).json({
                    success: false,
                    error: PREFERENCE_ERROR.NOT_FOUND
                });
            }

            return res.json({ success: true, preferences });

        } catch (error) {

            console.error("[preferences] GET /me:", error);

            return res.status(500).json({
                success: false,
                error: "PREFERENCES_UNAVAILABLE"
            });

        }

    });

    router.patch("/me", authenticate, async (req, res) => {

        try {

            const result = await service.updatePreferences(
                db, req.userId, req.body);

            if (!result.ok) {

                const status =
                    result.error === PREFERENCE_ERROR.NOT_FOUND
                        ? 404 : 400;

                return res.status(status).json({
                    success: false,
                    error: result.error,
                    ...(result.errors
                        ? { errors: result.errors } : {})
                });

            }

            return res.json({
                success: true,
                preferences: result.preferences
            });

        } catch (error) {

            console.error("[preferences] PATCH /me:", error);

            return res.status(500).json({
                success: false,
                error: "PREFERENCES_UNAVAILABLE"
            });

        }

    });

    return router;

}

export default createPreferencesRouter;
