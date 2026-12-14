// ============================================================
// BEST-SHOT CLIP RENDERING (2026-12-14, plan §12 remainder)
// ============================================================
//
// GAP THIS CLOSES: BestShotService stored only a clip
// REFERENCE (match id + shot number) and said plainly that no
// clip was rendered. Nothing turned that reference into
// anything a player could watch.
//
// WHAT IS BUILT: a deterministic clip SPEC — a frame sequence
// derived from the recorded shot — plus the ReplaysView frame
// player that plays it. No video file is encoded: there is no
// ffmpeg / object-storage infra in this repo, and inventing
// one for a consolation clip would be the wrong weight. The
// spec is the renderable artefact; a future encoder can
// consume the same frames unchanged.
//
// ---- HONEST FIDELITY ----
// The server records the PRE-shot table (cue + ball positions,
// tableSnapshot.js), direction/power/spin, first contact and
// potted balls. It does NOT record per-ball trajectories.
// So frames interpolate between recorded endpoints:
//   * post-shot positions come from the NEXT shot's pre-shot
//     table when the replay has one ("recorded-next-table");
//   * otherwise endpoints are synthesised from the record
//     alone ("synthesised-endpoints"): potted balls travel to
//     the called (or nearest) pocket and drop, other balls
//     stay, the cue ball travels along its recorded direction
//     to the first-contact ball.
// The clip carries `fidelity` naming which, so no screen can
// claim a physics re-simulation that never happened. Motion
// between endpoints is eased interpolation, labelled as such.
//
// ---- SAFETY ----
// Allowlist output only: positions, phases, potted/foul,
// power. No user id, no stake/balance/payout, and never the
// hidden skill point (it is not an input and cannot leak).

import { POCKETS } from "./ShotStatsFeed.js";

export const CLIP_VERSION = 1;
export const CLIP_KIND = "shot-clip";
export const CLIP_FPS = 12;
/** Slow-motion stretch, same factor as ReplayService slow-mo. */
export const CLIP_SLOW_MO_FACTOR = 0.25;

export const CLIP_PHASES = Object.freeze([
    "aim", "strike", "travel", "contact", "settle"
]);

// Phase shares of the clip timeline (sum = 1).
const PHASE_SHARES = Object.freeze({
    aim: 0.22, strike: 0.08, travel: 0.30, contact: 0.25, settle: 0.15
});

const round4 = (v) => Number(v.toFixed(4));
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

function validPoint(p) {
    return p && Number.isFinite(p.x) && Number.isFinite(p.z);
}

function validTable(table) {
    return table && validPoint(table.cue) && Array.isArray(table.balls);
}

function nearestPocket(point) {
    let best = POCKETS[0];
    let bestDist = Infinity;
    for (const pocket of POCKETS) {
        const d = Math.hypot(pocket.x - point.x, pocket.z - point.z);
        if (d < bestDist) {
            bestDist = d;
            best = pocket;
        }
    }
    return best;
}

/**
 * The clip reference stored/returned with a best-shot prize:
 * the old { matchId, shotNumber } pair (kept for compatibility)
 * plus where the rendered clip spec is fetched from. Pure.
 */
export function clipReference(matchId, shotNumber) {
    const n = Number.isInteger(shotNumber) ? shotNumber : null;
    return {
        matchId,
        shotNumber: n,
        kind: CLIP_KIND,
        version: CLIP_VERSION,
        path: n === null
            ? null
            : `/api/replays/${matchId}/clip/${n}`
    };
}

/**
 * Builds the renderable clip spec for one recorded shot. Pure
 * and deterministic: same record in, byte-identical spec out.
 *
 * @param {object} args - { matchId, shot, nextShot, score }
 *   shot/nextShot: ShotRecorder entries (nextShot may be null).
 * @returns {{ok:true, clip:object}|{ok:false, error:string}}
 */
export function buildShotClip({ matchId, shot, nextShot = null, score = null } = {}) {

    if (typeof matchId !== "string" || matchId === "" ||
        !shot || typeof shot !== "object") {
        return { ok: false, error: "CLIP_NOT_FOUND" };
    }

    if (!validTable(shot.table)) {
        // Older records predate table capture. Say so; never
        // fabricate a table to animate.
        return { ok: false, error: "CLIP_TABLE_MISSING" };
    }

    const pre = shot.table;
    const potted = Array.isArray(shot.potted)
        ? shot.potted.filter((b) => Number.isInteger(b))
        : [];
    const pottedSet = new Set(potted);

    const preBalls = pre.balls
        .filter((b) => b && Number.isInteger(b.number) && validPoint(b))
        .slice(0, 15);

    // ---- post-shot endpoints ----
    const recordedPost = validTable(nextShot && nextShot.table)
        ? nextShot.table
        : null;
    const fidelity = recordedPost
        ? "recorded-next-table"
        : "synthesised-endpoints";

    const postByNumber = new Map();
    if (recordedPost) {
        for (const b of recordedPost.balls) {
            if (b && Number.isInteger(b.number) && validPoint(b)) {
                postByNumber.set(b.number, { x: b.x, z: b.z });
            }
        }
    }

    const pocketFor = (ball) => {
        if (Number.isInteger(shot.called) &&
            shot.called >= 0 && shot.called < POCKETS.length &&
            ball.number === shot.first) {
            return POCKETS[shot.called];
        }
        return nearestPocket(ball);
    };

    const ballEnds = preBalls.map((ball) => {
        if (pottedSet.has(ball.number)) {
            const pocket = pocketFor(ball);
            return { number: ball.number, from: ball,
                to: { x: pocket.x, z: pocket.z }, drops: true };
        }
        const post = postByNumber.get(ball.number);
        return { number: ball.number, from: ball,
            to: post || { x: ball.x, z: ball.z }, drops: false };
    });

    // Cue-ball endpoint: recorded next table, else travel along
    // the recorded direction to the first-contact ball (stopping
    // short of it), scaled by power when there is no contact.
    let cueEnd;
    if (recordedPost) {
        cueEnd = { x: recordedPost.cue.x, z: recordedPost.cue.z };
    } else {
        const firstBall = preBalls.find((b) => b.number === shot.first);
        if (firstBall) {
            cueEnd = {
                x: pre.cue.x + (firstBall.x - pre.cue.x) * 0.92,
                z: pre.cue.z + (firstBall.z - pre.cue.z) * 0.92
            };
        } else if (Array.isArray(shot.dir) &&
            Number.isFinite(shot.dir[0]) && Number.isFinite(shot.dir[1])) {
            const len = Math.hypot(shot.dir[0], shot.dir[1]) || 1;
            const travel = 1 + clamp01(Number(shot.power) || 0) * 3;
            cueEnd = {
                x: pre.cue.x + (shot.dir[0] / len) * travel,
                z: pre.cue.z + (shot.dir[1] / len) * travel
            };
        } else {
            cueEnd = { x: pre.cue.x, z: pre.cue.z };
        }
    }
    const cueDrops = Boolean(shot.scratch);

    // ---- timeline ----
    const power = clamp01(Number(shot.power) || 0);
    // Harder shots play a touch longer; slow-mo is the player's
    // playback choice, the spec timeline is real-time.
    const durationMs = Math.round(2000 + power * 800);
    const frameCount = Math.max(2, Math.round(durationMs / 1000 * CLIP_FPS) + 1);

    const phaseBounds = [];
    let cursor = 0;
    for (const phase of CLIP_PHASES) {
        const startMs = Math.round(cursor * durationMs);
        cursor += PHASE_SHARES[phase];
        phaseBounds.push({
            phase, startMs,
            endMs: phase === "settle" ? durationMs
                : Math.round(cursor * durationMs)
        });
    }
    const bound = Object.fromEntries(
        phaseBounds.map((b) => [b.phase, b]));

    // Cue moves during travel; object balls during contact+settle.
    const cueProgress = (tMs) => {
        const { startMs, endMs } = bound.travel;
        if (tMs <= startMs) return 0;
        if (tMs >= endMs) return 1;
        return easeOutCubic((tMs - startMs) / (endMs - startMs));
    };
    const ballProgress = (tMs) => {
        const startMs = bound.contact.startMs;
        if (tMs <= startMs) return 0;
        if (tMs >= durationMs) return 1;
        return easeOutCubic((tMs - startMs) / (durationMs - startMs));
    };
    const phaseAt = (tMs) => {
        for (const b of phaseBounds) {
            if (tMs < b.endMs) return b.phase;
        }
        return "settle";
    };
    const lerp = (a, b, t) => round4(a + (b - a) * t);

    const frames = [];
    for (let i = 0; i < frameCount; i += 1) {
        const tMs = Math.round(i * durationMs / (frameCount - 1));
        const cp = cueProgress(tMs);
        const bp = ballProgress(tMs);
        frames.push({
            tMs,
            phase: phaseAt(tMs),
            cue: {
                x: lerp(pre.cue.x, cueEnd.x, cp),
                z: lerp(pre.cue.z, cueEnd.z, cp),
                visible: !(cueDrops && tMs >= durationMs)
            },
            balls: ballEnds.map((end) => ({
                number: end.number,
                x: lerp(end.from.x, end.to.x, bp),
                z: lerp(end.from.z, end.to.z, bp),
                visible: !(end.drops && tMs >= durationMs)
            }))
        });
    }

    return {
        ok: true,
        clip: {
            kind: CLIP_KIND,
            version: CLIP_VERSION,
            matchId,
            shotNumber: Number.isInteger(shot.n) ? shot.n : null,
            score: Number.isFinite(score) ? score : null,
            fidelity,
            interpolation: "eased-endpoints",
            fps: CLIP_FPS,
            durationMs,
            slowMoFactor: CLIP_SLOW_MO_FACTOR,
            phases: phaseBounds,
            potted: [...potted],
            foul: Boolean(shot.foul),
            power: round4(power),
            frames
        }
    };

}
