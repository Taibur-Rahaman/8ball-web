// ============================================================
// REPLAY + COACH ROUTES (WS5, 2026-12-12)
// ============================================================
//
//   GET  /api/replays/mine              own recorded matches,
//                                       durable + paginated
//                                       (?limit=&offset=, or
//                                       ?page=&pageSize=)
//   GET  /api/replays/:matchId          shot-by-shot replay
//   GET  /api/replays/:matchId/best-clip  own best-shot clip
//   GET  /api/replays/:matchId/slowmo  slow-mo of the last shot
//   GET  /api/replays/:matchId/clip/:shotNumber
//                                       rendered clip spec for
//                                       one shot (best-shot clip)
//   POST /api/replays/:matchId/share   mint a share token
//   GET  /api/replays/share/:token     the shared replay
//   GET  /api/coach/:matchId           2-3 missed shots with
//                                       the ghost-ball line
//
// Signed-in players only. A replay shows a finished match -
// names, shots, result - and never a stake, a balance or a
// payout. Only a player seated in the match may fetch its
// replay or its coach report: the match's own players are
// the audience for a post-mortem, not the lobby.
//
// Detail / clip / slow-mo / share / coach are durable (Wave
// 5 follow-up): a match recorded before a restart loads from
// match_shot_records via ReplayService.ensureReplay, seats
// and all, so the seated-only guard answers identically -
// REPLAY_NOT_FOUND only when no record exists, NOT_A_PLAYER
// for a stranger. A replay already in memory is the fast
// path and never queries.

import express from "express";
import authenticate from "../middleware/authenticate.js";
import { coachForMatch } from "../services/ShotCoachService.js";

/** Only a seated player may read a match's replay. */
const seatedIn = (replay, userId) =>
    Boolean(replay) &&
    replay.players.some((p) => p.userId === userId);

/**
 * The match's replay for a seated caller, loading it from
 * the stored shot record when memory does not hold it (a
 * pre-restart match). When memory holds it but does not
 * seat the caller, the stored seats get the final word via
 * a refresh - teardown may have recorded an empty player
 * list - while a match with no stored record keeps its
 * in-memory answer. Identical errors either way:
 * REPLAY_NOT_FOUND when no replay exists, NOT_A_PLAYER for
 * a stranger. An injected store without ensureReplay (older
 * fakes) stays memory-only.
 */
async function loadSeatedReplay(replays, matchId, userId) {

    let replay = replays.getReplay(matchId);
    const ensure = typeof replays.ensureReplay === "function"
        ? (options) => replays.ensureReplay(matchId, options)
        : null;

    if (!replay && ensure) {
        replay = await ensure();
    } else if (replay && ensure && !seatedIn(replay, userId)) {
        replay = await ensure({ refresh: true }) || replay;
    }

    if (!replay) {
        return { ok: false, error: "REPLAY_NOT_FOUND" };
    }

    if (!seatedIn(replay, userId)) {
        return { ok: false, error: "NOT_A_PLAYER" };
    }

    return { ok: true, replay };

}

/**
 * @param {object} options
 * @param {object} options.replays - ReplayService.
 */
export function createReplaysRouter({ replays } = {}) {

    if (!replays) {
        throw new Error("createReplaysRouter needs a ReplayService.");
    }

    const router = express.Router();

    router.use(authenticate);

    const guarded = (handler) => async (req, res) => {

        res.set("Cache-Control", "no-store");

        try {

            const result = await handler(req);

            if (result && result.ok) {
                const { ok, ...rest } = result;
                return res.json({ success: ok, ...rest });
            }

            return res.status(
                result && result.error === "UNAUTHENTICATED" ? 401 : 400)
                .json({ success: false,
                    error: (result && result.error) || "REQUEST_FAILED" });

        } catch (error) {

            console.error("[replays] request failed: " +
                (error && error.message));

            return res.status(503)
                .json({ success: false, error: "UNAVAILABLE" });

        }

    };

    // Own matches only, newest first, one page at a time.
    // Durable (match_shot_records/matches via listMine) so
    // the list survives restarts and outgrows the in-memory
    // cap; summaries + own best shot only, no shots, no
    // money. Registered before /:matchId so "mine" is never
    // read as a match id. The detail/clip/coach reads below
    // load the same stored record on a memory miss, so a
    // listed row is always watchable by its seated players.
    router.get("/mine", guarded(async (req) => {

        const intParam = (value) => {
            const n = Number.parseInt(value, 10);
            return Number.isInteger(n) ? n : undefined;
        };

        // limit/offset, with page/pageSize as the alias other
        // paginated reads here use. Clamping is the service's.
        const limit = intParam(req.query.limit) ??
            intParam(req.query.pageSize);
        const page = intParam(req.query.page);
        const offset = intParam(req.query.offset) ??
            (page !== undefined && limit !== undefined
                ? Math.max(0, page - 1) * limit
                : undefined);

        if (typeof replays.listMine === "function") {
            return {
                ok: true,
                ...await replays.listMine(
                    req.userId, { limit, offset })
            };
        }

        // An injected store without the durable list (older
        // fakes): same envelope over the in-memory summaries.
        const rows = replays.listForUser(req.userId, limit);

        return {
            ok: true,
            replays: rows,
            total: rows.length,
            limit: limit ?? rows.length,
            offset: 0,
            hasMore: false,
            nextOffset: null
        };

    }));

    router.get("/share/:token", guarded(async (req) => {

        // Re-hydrates from the stored record when the replay
        // has left memory, so a share minted for a
        // pre-restart match keeps resolving.
        const replay =
            typeof replays.resolveShareTokenDurable === "function"
                ? await replays.resolveShareTokenDurable(
                    req.params.token)
                : replays.resolveShareToken(req.params.token);

        if (!replay) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        // A shared link is for anyone with the link - the
        // sharer chose to publish it - but it still shows
        // only what a replay shows: shots, never money.
        return { ok: true, replay };

    }));

    router.get("/:matchId", guarded(async (req) =>
        loadSeatedReplay(replays, req.params.matchId, req.userId)));

    router.get("/:matchId/slowmo", guarded(async (req) => {

        const loaded = await loadSeatedReplay(
            replays, req.params.matchId, req.userId);

        if (!loaded.ok) {
            return loaded;
        }

        return replays.slowMotionLastShot(req.params.matchId);

    }));


    router.get("/:matchId/best-clip", guarded(async (req) => {

        const loaded = await loadSeatedReplay(
            replays, req.params.matchId, req.userId);

        if (!loaded.ok) {
            return loaded;
        }

        return replays.bestClipFor(req.params.matchId, req.userId);

    }));

    router.get("/:matchId/clip/:shotNumber", guarded(async (req) => {

        const loaded = await loadSeatedReplay(
            replays, req.params.matchId, req.userId);

        if (!loaded.ok) {
            return loaded;
        }

        const shotNumber = Number(req.params.shotNumber);

        if (!Number.isInteger(shotNumber) || shotNumber < 1) {
            return { ok: false, error: "CLIP_NOT_FOUND" };
        }

        return replays.clipForShot(req.params.matchId, shotNumber);

    }));

    router.post("/:matchId/share", guarded(async (req) => {

        const loaded = await loadSeatedReplay(
            replays, req.params.matchId, req.userId);

        if (!loaded.ok) {
            return loaded;
        }

        return replays.shareReplay(req.params.matchId);

    }));

    return router;

}

/**
 * @param {object} options
 * @param {object} options.replays - ReplayService.
 */
export function createCoachRouter({ replays } = {}) {

    if (!replays) {
        throw new Error("createCoachRouter needs a ReplayService.");
    }

    const router = express.Router();

    router.use(authenticate);

    router.get("/:matchId", async (req, res) => {

        res.set("Cache-Control", "no-store");

        try {

            const loaded = await loadSeatedReplay(
                replays, req.params.matchId, req.userId);

            if (!loaded.ok) {
                return res.status(400).json({
                    success: false, error: loaded.error
                });
            }

            const replay = loaded.replay;

            const report = coachForMatch({
                shots: replay.shots,
                userId: req.userId
            });

            return res.json({ success: true, matchId: replay.matchId, ...report });

        } catch (error) {

            console.error("[coach] request failed: " +
                (error && error.message));

            return res.status(503)
                .json({ success: false, error: "UNAVAILABLE" });

        }

    });

    return router;

}

export default createReplaysRouter;
