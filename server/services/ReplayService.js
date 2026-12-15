// ============================================================
// REPLAYS - skeleton (WS5, 2026-12-12)
// ============================================================
//
// Plan §9: replay your last matches shot-by-shot, share a
// replay link. Slow-motion replay of the last shot is plan
// §11 (Muse suggestion, not yet approved - built here as the
// replay feature's slow-mo view, not as a gameplay change).
//
// ---- WHERE SHOTS COME FROM ----
// server.js keeps a finished match's shots in ReplayService
// at the same teardown where ShotRecorder's list is taken
// (keepShotRecord). The entries are ShotRecorder's own shape
// - { n, userId, dir, power, spin, called, first, potted,
//   foul, reason, kept, over, at } - plus an optional `table`
// snapshot taken before the shot (server/services/
// tableSnapshot.js), which the shot coach reads. Nothing here
// re-simulates anything: a replay restores the recorded
// sequence, in order, exactly as the server saw it.
//
// ---- SHARE LINKS ----
// A share token is an opaque random id that maps to one
// match. It is NOT a secret: a replay shows a finished
// public match - names, shots, result - and never a stake,
// balance or payout. Anyone with the link may watch it; a
// player who wants a replay private has no toggle in v1.
//
// ---- BOUNDS ----
// MAX_REPLAYS matches kept, MAX_SHOTS_PER_REPLAY shots each
// (ShotRecorder already caps at 400). Past the cap the
// oldest replay is dropped. In memory for the skeleton;
// the durable shape is match_shot_records, which already
// stores the same shots.

import { randomUUID } from "node:crypto";
import { MAX_SHOTS } from "./ShotRecorder.js";
import { buildShotClip } from "./BestShotClip.js";
// Best-shot selection reuses the ONE difficulty derivation and
// the ONE rating the prize already uses (ShotStatsFeed ->
// BestShotService.rateShot), so "your best shot" on the replay
// screen means the same thing as the prize's best shot.
import { deriveShotDifficulty } from "./ShotStatsFeed.js";
import { rateShot } from "./BestShotService.js";

/** Most matches kept in memory. */
export const MAX_REPLAYS = 200;

/** Shots kept per replay (same cap as ShotRecorder). */
export const MAX_SHOTS_PER_REPLAY = MAX_SHOTS;

/**
 * Slow motion stretches one shot's recorded timeline: the
 * client replays the shot at SLOW_MO_FACTOR of real speed,
 * split into the phases a viewer can follow - aim, strike,
 * travel, contact, settle.
 */
export const SLOW_MO_FACTOR = 0.25;

export const SLOW_MO_PHASES = Object.freeze([
    "aim", "strike", "travel", "contact", "settle"
]);

function publicShot(shot) {

    return {
        n: shot.n,
        userId: shot.userId,
        dir: shot.dir,
        power: shot.power,
        spin: shot.spin,
        called: shot.called,
        first: shot.first,
        potted: [...(shot.potted || [])],
        foul: shot.foul,
        scratch: shot.scratch === true,
        reason: shot.reason,
        kept: shot.kept,
        over: shot.over,
        at: shot.at,
        // The pre-shot table, when the server captured one.
        // The coach needs it; a plain replay ignores it.
        table: shot.table || null
    };

}

export default class ReplayService {

    constructor() {
        /** matchId -> { matchId, players, shots, recordedAt }. */
        this.replays = new Map();
        /** shareToken -> matchId. */
        this.shareTokens = new Map();
    }

    /**
     * Records a finished match. `players` is [{ userId,
     * username }] when the session still knows them - taken
     * from paidGameSessions at teardown, so it may be empty
     * for a match whose session already left. Never throws.
     * Returns true when a replay was stored.
     */
    recordMatch(matchId, { players = [], shots = [] } = {}) {

        try {

            if (typeof matchId !== "string" || matchId === "" ||
                !Array.isArray(shots) || shots.length === 0) {
                return false;
            }

            const ordered = [...shots]
                .sort((a, b) => (a.n || 0) - (b.n || 0))
                .slice(0, MAX_SHOTS_PER_REPLAY)
                .map(publicShot);

            this.replays.set(matchId, {
                matchId,
                players: players
                    .filter((p) => p && typeof p.userId === "string")
                    .map((p) => ({
                        userId: p.userId,
                        username: typeof p.username === "string"
                            ? p.username
                            : null
                    })),
                shots: ordered,
                shotCount: ordered.length,
                recordedAt: new Date().toISOString()
            });

            // Oldest out when the cap is hit.
            while (this.replays.size > MAX_REPLAYS) {
                const oldest = this.replays.keys().next().value;
                this.replays.delete(oldest);
            }

            return true;

        } catch {
            return false;
        }

    }

    /** The replay, shot-by-shot in recorded order, or null. */
    getReplay(matchId) {

        const replay = this.replays.get(matchId);

        if (!replay) {
            return null;
        }

        return {
            matchId: replay.matchId,
            players: replay.players.map((p) => ({ ...p })),
            shots: replay.shots.map((s) => ({ ...s, potted: [...s.potted] })),
            shotCount: replay.shotCount,
            recordedAt: replay.recordedAt
        };

    }

    /**
     * Restores the shot sequence for a match: the ordered list
     * a replay client steps through. Identical to getReplay's
     * shots, as its own call - a restorer should not have to
     * know the replay envelope.
     */
    restoreShotSequence(matchId) {

        const replay = this.replays.get(matchId);

        if (!replay) {
            return null;
        }

        return replay.shots.map((s) => ({ ...s, potted: [...s.potted] }));

    }

    /** Mints a share link token for a recorded match. */
    shareReplay(matchId) {

        if (!this.replays.has(matchId)) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        const token = randomUUID();

        this.shareTokens.set(token, matchId);

        return { ok: true, token, matchId };

    }

    /** The match a share token points at, or null. */
    resolveShareToken(token) {

        if (typeof token !== "string" || token === "") {
            return null;
        }

        const matchId = this.shareTokens.get(token);

        if (!matchId) {
            return null;
        }

        return this.getReplay(matchId);

    }

    /**
     * Rendered clip spec for ONE recorded shot (the best-shot
     * prize clip, or any shot a seated player picks): the
     * deterministic frame sequence from BestShotClip, using the
     * next shot's recorded table as post-shot endpoints when
     * the replay has one.
     */
    clipForShot(matchId, shotNumber) {

        const replay = this.replays.get(matchId);

        if (!replay) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        const index = replay.shots.findIndex(
            (s) => s.n === shotNumber);

        if (index === -1) {
            return { ok: false, error: "CLIP_NOT_FOUND" };
        }

        return buildShotClip({
            matchId,
            shot: replay.shots[index],
            nextShot: replay.shots[index + 1] || null
        });

    }


    /**
     * The caller's OWN best shot in a recorded match: their
     * highest-rated shot (deriveShotDifficulty + rateShot, the
     * prize's own maths) that also has a recorded table, so a
     * clip can actually be rendered from it. Null when no own
     * shot can be rated - never a guess, never the opponent's.
     */
    bestShotFor(matchId, userId) {

        const replay = this.replays.get(matchId);

        if (!replay || typeof userId !== "string" || userId === "") {
            return null;
        }

        let best = null;

        for (const shot of replay.shots) {

            if (shot.userId !== userId ||
                !Number.isInteger(shot.n)) {
                continue;
            }

            const rated = deriveShotDifficulty(shot);

            if (!rated) {
                continue;
            }

            const score = rateShot(rated);

            if (score <= 0) {
                continue;
            }

            if (!best || score > best.score) {
                best = {
                    shotNumber: shot.n,
                    score,
                    potted: [...(shot.potted || [])]
                };
            }

        }

        return best;

    }

    /**
     * The rendered clip spec for the caller's best shot in a
     * match (bestShotFor + clipForShot), with the score the
     * clip was picked by. { ok:false, error:"NO_BEST_SHOT" }
     * when nothing of theirs can be rated.
     */
    bestClipFor(matchId, userId) {

        if (!this.replays.has(matchId)) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        const best = this.bestShotFor(matchId, userId);

        if (!best) {
            return { ok: false, error: "NO_BEST_SHOT" };
        }

        const built = this.clipForShot(matchId, best.shotNumber);

        if (!built.ok) {
            return built;
        }

        return {
            ok: true,
            matchId,
            shotNumber: best.shotNumber,
            score: best.score,
            clip: { ...built.clip, score: best.score, isBest: true }
        };

    }

    /**
     * The caller's own recorded matches, newest first - the
     * replay list. Summaries only (players, shot count, when,
     * own best shot); the shots themselves stay behind the
     * seated-player replay read. A match the caller did not
     * sit in never appears.
     */
    listForUser(userId, limit = 20) {

        if (typeof userId !== "string" || userId === "") {
            return [];
        }

        const cap = Number.isInteger(limit)
            ? Math.max(1, Math.min(50, limit))
            : 20;

        // Newest first; recordedAt ties (same millisecond)
        // break by record order, latest recorded first.
        return [...this.replays.values()]
            .map((replay, index) => ({ replay, index }))
            .filter(({ replay }) =>
                replay.players.some((p) => p.userId === userId))
            .sort((a, b) =>
                String(b.replay.recordedAt).localeCompare(
                    String(a.replay.recordedAt)) ||
                b.index - a.index)
            .map(({ replay }) => replay)
            .slice(0, cap)
            .map((replay) => ({
                matchId: replay.matchId,
                players: replay.players.map((p) => ({ ...p })),
                shotCount: replay.shotCount,
                recordedAt: replay.recordedAt,
                bestShot: this.bestShotFor(replay.matchId, userId)
            }));

    }

    /**
     * Slow-motion view of the LAST shot: the shot, the stretch
     * factor, and the phases the client steps through. The
     * client replays from the recorded direction/power; the
     * server does not re-simulate - the numbers are the ones
     * the server already resolved.
     */
    slowMotionLastShot(matchId) {

        const replay = this.replays.get(matchId);

        if (!replay || replay.shots.length === 0) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        const last = replay.shots[replay.shots.length - 1];

        return {
            ok: true,
            matchId,
            shot: { ...last, potted: [...last.potted] },
            slowMoFactor: SLOW_MO_FACTOR,
            phases: [...SLOW_MO_PHASES]
        };

    }

}
