import express from "express";
import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import FriendshipService from "../services/FriendshipService.js";

// ============================================================
// /api/friends (2026-12-07)
// ============================================================
//
//   GET  /api/friends                  your friends, requests to
//                                      you, requests you sent
//   GET  /api/friends/search?q=prefix  find players by name
//   POST /api/friends/requests         { username } - ask, or
//                                      accept if they asked you
//   POST /api/friends/:userId/accept   accept their request
//   POST /api/friends/:userId/remove   unfriend, decline or cancel
//
// Every route is behind authenticate and acts for req.userId, the
// verified token's subject. No route reads a user id from the
// body. Nothing here touches money; see FriendshipService.

/** HTTP status for each refusal a player can cause. */
const STATUS = Object.freeze({
    UNAUTHENTICATED: 401,
    INVALID_QUERY: 400,
    INVALID_USERNAME: 400,
    INVALID_PLAYER: 400,
    CANNOT_ADD_SELF: 400,
    PLAYER_NOT_FOUND: 404,
    REQUEST_NOT_FOUND: 404,
    NOT_FOUND: 404,
    FRIEND_LIMIT: 409,
    TOO_MANY_PENDING: 409,
    TRY_AGAIN: 409
});

function reply(res, result) {

    res.set("Cache-Control", "no-store");

    if (result.ok) {
        const { ok, ...rest } = result;
        return res.json({ success: ok, ...rest });
    }

    return res.status(STATUS[result.error] || 400).json({
        success: false,
        error: result.error
    });

}

/**
 * @param {object} [options]
 * @param {{ query: Function }} [options.db]
 * @param {(userId: string) => boolean} [options.isOnline] - true
 *        while the player has a live socket
 * @param {object} [options.notifications] - NotificationService
 *        (Wave 13): a new request notifies the addressee, an
 *        accept notifies the requester. Optional - without it
 *        the routes work exactly as before.
 */
export function createFriendsRouter({
    db = pool,
    isOnline = () => false,
    isPlaying = () => false,
    notifications = null
} = {}) {

    const router = express.Router();

    router.use(authenticate);

    const guarded = (handler) => async (req, res) => {

        try {
            return reply(res, await handler(req));
        } catch (error) {

            console.error(
                "[friends] request failed: " + (error && error.message));

            return res.status(503).json({
                success: false,
                error: "UNAVAILABLE"
            });

        }

    };

    router.get("/", guarded((req) =>
        FriendshipService.list(db, req.userId, { isOnline, isPlaying })));

    router.get("/search", guarded((req) =>
        FriendshipService.search(db, req.userId, req.query.q)));

    router.post("/requests", guarded((req) =>
        FriendshipService.request(
            db, req.userId, req.body && req.body.username,
            { notifications })));

    router.post("/:userId/accept", guarded((req) =>
        FriendshipService.accept(
            db, req.userId, req.params.userId,
            { notifications })));

    router.post("/:userId/remove", guarded((req) =>
        FriendshipService.remove(db, req.userId, req.params.userId)));

    // Wave 24-B: gift 50 Coins to a friend (daily, transfer).
    router.post("/:userId/gift", guarded((req) =>
        FriendshipService.giftCoins(
            db, req.userId, req.params.userId)));

    return router;

}

export default createFriendsRouter;
