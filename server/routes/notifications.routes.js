import express from "express";
import authenticate from "../middleware/authenticate.js";
import NotificationService from "../services/NotificationService.js";import { announceNotification } from "../net/notificationNotifier.js";

// ============================================================
// /api/notifications (2026-12-13, plan P5)
// ============================================================
//
//   GET  /                       list newest-first + unreadCount
//   POST /:id/read               mark one read
//   POST /read-all               mark all read
//
// Every route is behind authenticate and acts for req.userId,
// the verified token's subject. No route reads a user id from
// the body or the path - a mark-read for a notification that
// is not yours is a 404, so the response never confirms
// whether another player's notification exists.
//
// The list is the badge's source of truth: the client
// refetches on entry, and the socket (notification:new) is
// only a nudge to refetch. A notification created for a
// player is announced live by its creator (ChallengeService
// hooks, server.js turn hook) - never by this router.

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createNotificationsRouter(
    { notificationService } = {}) {
    const service = notificationService || new NotificationService();

    const router = express.Router();

    router.use(authenticate);

    const guarded = (handler) => async (req, res) => {
        try {
            return await handler(req, res);
        } catch (error) {
            console.error(
                "[notifications] request failed: " +
                (error && error.message));
            return res.status(503).json({
                success: false,
                error: "UNAVAILABLE"
            });
        }
    };

    router.get("/", guarded(async (req, res) => {
        const result = await service.list(req.userId);
        if (!result.ok) {
            return res.status(400).json({
                success: false,
                error: result.reason || "BAD_NOTIFICATION"
            });
        }
        res.set("Cache-Control", "no-store");
        return res.json({
            success: true,
            notifications: result.notifications,
            unreadCount: result.unreadCount
        });
    }));

    // /read-all must be registered before /:id/read: express
    // matches in order, and "read-all" is not a UUID, so the
    // :id route would 404 it first.
    router.post("/read-all", guarded(async (req, res) => {
        const result = await service.markAllRead(req.userId);
        if (!result.ok) {
            return res.status(400).json({
                success: false,
                error: result.reason || "BAD_NOTIFICATION"
            });
        }
        res.set("Cache-Control", "no-store");
        return res.json({ success: true, marked: result.marked });
    }));

    router.post("/:id/read", guarded(async (req, res) => {
        if (!UUID_PATTERN.test(req.params.id)) {
            return res.status(404).json({
                success: false,
                error: "NOT_FOUND"
            });
        }
        const result = await service.markRead(req.userId, req.params.id);
        if (!result.ok) {
            return res.status(404).json({
                success: false,
                error: "NOT_FOUND"
            });
        }
        res.set("Cache-Control", "no-store");
        return res.json({
            success: true,
            notification: result.notification
        });
    }));

    return router;
}

export default createNotificationsRouter;
