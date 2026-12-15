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
//   POST   /api/replays/:matchId/share   mint a share token
//   DELETE /api/replays/:matchId/share   revoke every live
//                                        link for the match
//   GET    /api/replays/share/:token     the shared replay
//   GET    /api/replays/share/:token/clip/:shotNumber
//                                        one shot's clip, for
//                                        the link recipient
//   GET    /api/replays/share/:token/slowmo
//                                        last-shot slow-mo
//                                        (clip included), ditto
//   DELETE /api/replays/share/:token     revoke one link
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
//
// Share links are persistent (Wave 6): minting stores only
// the token's SHA-256 hash (replay_share_tokens, migration
// 068) with a 30-day expiry, resolving re-hydrates the
// replay, and a seated player can revoke. Mint and resolve
// are rate-limited per signed-in user (below); the shared
// payload is the replay envelope only - never money.

import express from "express";
import authenticate from "../middleware/authenticate.js";
import { createRateLimitStore } from "../middleware/rateLimit.js";
import { coachForMatch } from "../services/ShotCoachService.js";

/**
 * Share-link rate limits, per signed-in user per hour.
 * Minting is a write a seated player does a handful of times
 * for a match they are proud of - 30/hour is generous for a
 * person and stops a script minting links (and rows) in a
 * loop. Resolving is a read anyone with a link may repeat -
 * 120/hour allows enthusiastic rewatching while bounding
 * token-guessing and database load from one account. Keyed
 * by user id, not IP: every caller here is signed in, and an
 * IP key would punish everyone behind one NAT for one
 * account's script (the paymentIntents precedent). The
 * counters are in-process, with the same stated limitation
 * as middleware/rateLimit.js: reset by a restart, per
 * instance. Revoke is deliberately NOT limited - the kill
 * switch must never be the thing a limit blocks.
 */
export const SHARE_MINT_RATE_LIMIT = Object.freeze({
    max: 30, windowMs: 60 * 60 * 1000
});
export const SHARE_RESOLVE_RATE_LIMIT = Object.freeze({
    max: 120, windowMs: 60 * 60 * 1000
});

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
 * @param {object} [options.shareMintRateLimit] - {max,
 *   windowMs} override (tests); SHARE_MINT_RATE_LIMIT else.
 * @param {object} [options.shareResolveRateLimit] - ditto.
 * @param {Function} [options.now] - injectable clock for the
 *   rate-limit windows (tests).
 */
export function createReplaysRouter({
    replays,
    shareMintRateLimit = SHARE_MINT_RATE_LIMIT,
    shareResolveRateLimit = SHARE_RESOLVE_RATE_LIMIT,
    now = () => Date.now()
} = {}) {

    if (!replays) {
        throw new Error("createReplaysRouter needs a ReplayService.");
    }

    const router = express.Router();

    router.use(authenticate);

    const mintLimit = createRateLimitStore({
        ...shareMintRateLimit, now
    });
    const resolveLimit = createRateLimitStore({
        ...shareResolveRateLimit, now
    });

    /** Null when allowed; the RATE_LIMITED result when not. */
    const rateLimited = (store, userId) => {

        const outcome = store.consume(String(userId));

        return outcome.allowed
            ? null
            : {
                ok: false,
                error: "RATE_LIMITED",
                retryAfterSeconds: Math.max(
                    1, Math.ceil(outcome.retryAfterMs / 1000))
            };

    };

    const guarded = (handler) => async (req, res) => {

        res.set("Cache-Control", "no-store");

        try {

            const result = await handler(req);

            if (result && result.ok) {
                const { ok, ...rest } = result;
                return res.json({ success: ok, ...rest });
            }

            if (result && result.error === "RATE_LIMITED") {
                res.set("Retry-After",
                    String(result.retryAfterSeconds || 60));
                return res.status(429).json({
                    success: false,
                    error: "RATE_LIMITED",
                    retryAfterSeconds:
                        result.retryAfterSeconds || 60
                });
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

    /**
     * The replay a share token opens, for the recipient
     * reads below. Looks the token up by hash (unknown /
     * expired / revoked all answer REPLAY_NOT_FOUND - no
     * oracle telling them apart) and re-hydrates the replay
     * from the stored record, so a link minted before a
     * restart keeps resolving. Every recipient read spends
     * from the same resolve rate-limit bucket: a clip or
     * slow-mo fetch is another token guess, not a free one.
     */
    const loadSharedReplay = async (req) => {

        const limited = rateLimited(resolveLimit, req.userId);

        if (limited) {
            return limited;
        }

        const replay =
            typeof replays.resolveShareTokenDurable === "function"
                ? await replays.resolveShareTokenDurable(
                    req.params.token)
                : replays.resolveShareToken(req.params.token);

        if (!replay) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        return { ok: true, replay };

    };

    router.get("/share/:token", guarded(async (req) => {

        const loaded = await loadSharedReplay(req);

        if (!loaded.ok) {
            return loaded;
        }

        // A shared link is for anyone with the link - the
        // sharer chose to publish it - but it still shows
        // only what a replay shows: shots, never money.
        return { ok: true, replay: loaded.replay };

    }));

    // The recipient's clip player: the seated-only clip read
    // would refuse a link holder who never sat at the table,
    // so the token itself is the audience proof here. Same
    // clip spec, same no-money allowlist.
    router.get("/share/:token/clip/:shotNumber",
        guarded(async (req) => {

            const loaded = await loadSharedReplay(req);

            if (!loaded.ok) {
                return loaded;
            }

            const shotNumber = Number(req.params.shotNumber);

            if (!Number.isInteger(shotNumber) || shotNumber < 1) {
                return { ok: false, error: "CLIP_NOT_FOUND" };
            }

            return replays.clipForShot(
                loaded.replay.matchId, shotNumber);

        }));

    // The recipient's slow-mo: last shot + factor + phases +
    // the clip spec to animate at that factor.
    router.get("/share/:token/slowmo", guarded(async (req) => {

        const loaded = await loadSharedReplay(req);

        if (!loaded.ok) {
            return loaded;
        }

        return replays.slowMotionLastShot(loaded.replay.matchId);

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

    // Mint: seated-only (loadSeatedReplay), rate-limited per
    // user, persistent when a database is wired - only the
    // token's hash is stored, with its expiry. An injected
    // store without mintShareToken (older fakes) mints the
    // memory-only link it always did.
    router.post("/:matchId/share", guarded(async (req) => {

        const limited = rateLimited(mintLimit, req.userId);

        if (limited) {
            return limited;
        }

        const loaded = await loadSeatedReplay(
            replays, req.params.matchId, req.userId);

        if (!loaded.ok) {
            return loaded;
        }

        return typeof replays.mintShareToken === "function"
            ? replays.mintShareToken(
                req.params.matchId, req.userId)
            : replays.shareReplay(req.params.matchId);

    }));

    // "Stop sharing this match": every live link for it dies,
    // whoever minted them. Seated-only, never rate-limited.
    router.delete("/:matchId/share", guarded(async (req) => {

        const loaded = await loadSeatedReplay(
            replays, req.params.matchId, req.userId);

        if (!loaded.ok) {
            return loaded;
        }

        if (typeof replays.revokeShareTokensForMatch !==
                "function") {
            return { ok: false, error: "SHARE_NOT_FOUND" };
        }

        return replays.revokeShareTokensForMatch(
            req.params.matchId, req.userId);

    }));

    // Revoke one link: its minter, or any player seated in
    // the shared match. SHARE_NOT_FOUND for anyone else and
    // for an unknown / expired / already-revoked token.
    router.delete("/share/:token", guarded(async (req) => {

        if (typeof replays.revokeShareToken !== "function") {
            return { ok: false, error: "SHARE_NOT_FOUND" };
        }

        return replays.revokeShareToken(
            req.params.token, req.userId);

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
