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
// MAX_REPLAYS matches kept in memory, MAX_SHOTS_PER_REPLAY
// shots each (ShotRecorder already caps at 400). Past the cap
// the oldest replay is dropped from MEMORY. The own-matches
// LIST is durable (2026-12-15, Wave 5): listMine() pages
// match_shot_records joined to matches + the caller's own
// match_players seat, so it is neither capped at MAX_REPLAYS
// nor lost on restart. List rows are summaries only -
// players, shot count, when, own best shot - never the shots
// themselves, never money (entry_fee / pot_amount are not
// even selected).
//
// ---- DURABLE DETAIL (Wave 5 follow-up) ----
// The seated-only detail / clip / slow-mo / share / coach
// reads are durable too: on a memory miss ensureReplay()
// loads the match's stored shots (pre-shot tables included,
// so clip and coach work) from match_shot_records, with the
// players taken from the match_players seats, and caches the
// replay in memory - every existing synchronous read then
// runs unchanged. A memory hit is the fast path and never
// queries. No schema change: the stored record already
// carries everything a replay shows, and no money column is
// selected. Share TOKENS stay in memory (a token minted
// before a restart still dies with the process); minting a
// fresh share for a pre-restart match works, and resolving
// it re-hydrates the replay even after cache eviction.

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

/** Own-matches list page bounds (listMine). */
export const REPLAY_LIST_DEFAULT_LIMIT = 20;
export const REPLAY_LIST_MAX_LIMIT = 50;
export const REPLAY_LIST_MAX_OFFSET = 100000;

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const clampLimit = (limit) => Number.isInteger(limit)
    ? Math.max(1, Math.min(REPLAY_LIST_MAX_LIMIT, limit))
    : REPLAY_LIST_DEFAULT_LIMIT;

const clampOffset = (offset) => Number.isInteger(offset)
    ? Math.max(0, Math.min(REPLAY_LIST_MAX_OFFSET, offset))
    : 0;

/**
 * The caller's OWN best shot in a shot list: highest-rated
 * (deriveShotDifficulty + rateShot, the prize's own maths),
 * fouls score 0, the opponent's shots are never picked.
 * Null when nothing of theirs can be rated.
 */
function bestShotInShots(shots, userId) {

    let best = null;

    for (const shot of Array.isArray(shots) ? shots : []) {

        if (!shot || shot.userId !== userId ||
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

/** A JSONB column as pg may hand it back (parsed or string). */
function parseJsonColumn(value, fallback) {

    if (typeof value !== "string") {
        return value ?? fallback;
    }

    try {
        return JSON.parse(value);
    } catch {
        return fallback;
    }

}

const isoOrNull = (value) => {

    if (!value) {
        return null;
    }

    const date = value instanceof Date ? value : new Date(value);

    return Number.isNaN(date.getTime()) ? null : date.toISOString();

};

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

/** Seat-ordered players as the wire shows them, or []. */
function publicPlayers(value) {

    const players = parseJsonColumn(value, []);

    return (Array.isArray(players) ? players : [])
        .filter((p) => p && typeof p.userId === "string")
        .map((p) => ({
            userId: p.userId,
            username: typeof p.username === "string"
                ? p.username
                : null
        }));

}

const finiteOrNull = (value) =>
    Number.isFinite(value) ? value : null;

const pairOrNull = (value) =>
    Array.isArray(value) && Number.isFinite(value[0]) &&
        Number.isFinite(value[1])
        ? [value[0], value[1]]
        : null;

/**
 * A stored pre-shot table, re-bounded to the shape
 * ShotRecorder's tableEntry writes (one cue, at most 16
 * balls, at most 15 targets). Anything else is null: a
 * malformed table only costs that shot its clip/coach line,
 * it never rides into a payload as-is.
 */
function storedTable(table) {

    if (!table || typeof table !== "object" ||
        !table.cue || !Number.isFinite(table.cue.x) ||
        !Number.isFinite(table.cue.z) ||
        !Array.isArray(table.balls)) {
        return null;
    }

    return {
        cue: { x: table.cue.x, z: table.cue.z },
        balls: table.balls
            .filter((b) => b && Number.isInteger(b.number) &&
                b.number >= 1 && b.number <= 15 &&
                Number.isFinite(b.x) && Number.isFinite(b.z))
            .slice(0, 16)
            .map((b) => ({ number: b.number, x: b.x, z: b.z })),
        targets: Array.isArray(table.targets)
            ? table.targets
                .filter((n) => Number.isInteger(n) &&
                    n >= 1 && n <= 15)
                .slice(0, 15)
            : [],
        group: table.group === "SOLIDS" || table.group === "STRIPES"
            ? table.group
            : "NONE",
        isBreak: Boolean(table.isBreak),
        eightOn: Boolean(table.eightOn),
        ballInHand: Boolean(table.ballInHand),
        zone: typeof table.zone === "string" ? table.zone : "ANYWHERE"
    };

}

/**
 * One stored shot, allowlisted to publicShot's fields with
 * their types re-checked. The record was written by
 * ShotRecorder, but the database is not trusted to hand
 * back only that shape: extra fields (money or otherwise)
 * are dropped here and can never reach a payload. Null
 * when the entry has no usable shot number.
 */
function storedShot(shot) {

    if (!shot || typeof shot !== "object" ||
        !Number.isInteger(shot.n) || shot.n < 1) {
        return null;
    }

    return {
        n: shot.n,
        userId: typeof shot.userId === "string" ? shot.userId : null,
        dir: pairOrNull(shot.dir),
        power: finiteOrNull(shot.power),
        spin: pairOrNull(shot.spin),
        called: Number.isInteger(shot.called) ? shot.called : null,
        first: Number.isInteger(shot.first) ? shot.first : null,
        potted: Array.isArray(shot.potted)
            ? shot.potted
                .filter((b) => Number.isInteger(b))
                .slice(0, 16)
            : [],
        foul: Boolean(shot.foul),
        scratch: shot.scratch === true,
        reason: typeof shot.reason === "string"
            ? shot.reason.slice(0, 40)
            : null,
        kept: Boolean(shot.kept),
        over: Boolean(shot.over),
        at: finiteOrNull(shot.at),
        table: storedTable(shot.table)
    };

}

export default class ReplayService {

    /**
     * @param {object} [options]
     * @param {{query: Function}} [options.db] - pg pool for the
     *   durable reads (listMine, ensureReplay). Absent (tests,
     *   no database wired) the list pages the in-memory store
     *   instead - same shape, bounded by MAX_REPLAYS - and
     *   detail reads stay memory-only.
     */
    constructor({ db = null } = {}) {
        this.db = db && typeof db.query === "function" ? db : null;
        /** matchId -> { matchId, players, shots, recordedAt }. */
        this.replays = new Map();
        /** shareToken -> matchId. */
        this.shareTokens = new Map();
    }

    /**
     * Wires the database the durable reads use (server.js
     * constructs the service beside the shot recorder, then
     * attaches the pool). Returns true when a usable pool was
     * attached.
     */
    attachDatabase(db) {

        if (!db || typeof db.query !== "function") {
            return false;
        }

        this.db = db;

        return true;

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
     * The replay, loading it from match_shot_records first
     * when memory does not hold it (Wave 5 follow-up): a
     * match recorded before a restart - or evicted past
     * MAX_REPLAYS - reads exactly as it did in memory, shots
     * and pre-shot tables included, so detail / clip /
     * slow-mo / share / coach all work from the one cached
     * copy. Players come from the match_players seats (seat
     * order, username when the users row exists), which is
     * what the seated-only guard checks - the same audience
     * rule as the in-memory read and the durable list. No
     * money column is selected, and stored shots are
     * allowlisted (storedShot) before they are cached.
     *
     * A memory hit is the fast path: no query. With
     * { refresh: true } a hit is re-read from the database
     * instead - the routes ask for that only when the cached
     * players do not seat the caller (teardown may have
     * recorded an empty player list when the session had
     * already left), so the seats get the final word. A
     * refresh that finds no stored record keeps the cached
     * copy, so the guard still answers NOT_A_PLAYER rather
     * than downgrading a known replay to REPLAY_NOT_FOUND.
     *
     * Null when neither memory nor the database holds the
     * match (including a match with no shot record). A
     * non-UUID id can hold no record, so it never queries
     * (pg would reject the uuid cast). Without a database
     * this is getReplay. Database errors propagate - the
     * routes answer 503, as the durable list does.
     */
    async ensureReplay(matchId, { refresh = false } = {}) {

        const cached = typeof matchId === "string"
            ? this.replays.get(matchId)
            : undefined;

        if (cached && !refresh) {
            return this.getReplay(matchId);
        }

        if (!this.db || typeof matchId !== "string" ||
            !UUID_PATTERN.test(matchId)) {
            return cached ? this.getReplay(matchId) : null;
        }

        const result = await this.db.query(
            `
            SELECT m.id AS match_id,
                   COALESCE(m.finished_at, r.created_at)
                       AS recorded_at,
                   r.shots,
                   (
                       SELECT COALESCE(json_agg(
                           json_build_object(
                               'userId', mp.user_id,
                               'username', u.username)
                           ORDER BY mp.seat_number), '[]'::json)
                       FROM match_players mp
                       LEFT JOIN users u ON u.id = mp.user_id
                       WHERE mp.match_id = m.id
                   ) AS players
            FROM match_shot_records r
            JOIN matches m ON m.id = r.match_id
            WHERE r.match_id = $1
            `,
            [matchId]
        );

        const row = result.rows && result.rows[0];

        if (!row) {
            return cached ? this.getReplay(matchId) : null;
        }

        const stored = parseJsonColumn(row.shots, []);
        const shots = (Array.isArray(stored) ? stored : [])
            .map(storedShot)
            .filter(Boolean)
            .sort((a, b) => a.n - b.n)
            .slice(0, MAX_SHOTS_PER_REPLAY);

        // Delete first so a refresh also moves the replay to
        // the newest end of the cache.
        this.replays.delete(matchId);
        this.replays.set(matchId, {
            matchId,
            players: publicPlayers(row.players),
            shots,
            shotCount: shots.length,
            recordedAt: isoOrNull(row.recorded_at)
        });

        // Oldest out when the cap is hit, as in recordMatch.
        while (this.replays.size > MAX_REPLAYS) {
            const oldest = this.replays.keys().next().value;
            this.replays.delete(oldest);
        }

        return this.getReplay(matchId);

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
     * resolveShareToken, re-hydrating the replay from the
     * stored record when it has left memory (evicted past
     * MAX_REPLAYS) - a share minted for a pre-restart match
     * keeps resolving for the life of the token. The token
     * itself is still in-memory only. Null for an unknown
     * token or a match with no stored record.
     */
    async resolveShareTokenDurable(token) {

        if (typeof token !== "string" || token === "") {
            return null;
        }

        const matchId = this.shareTokens.get(token);

        if (!matchId) {
            return null;
        }

        return this.ensureReplay(matchId);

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

        return bestShotInShots(replay.shots, userId);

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
     * Every own recorded match in memory, newest first, as
     * summaries. The bounded store behind listForUser and the
     * no-database listMine fallback.
     */
    _summariesForUser(userId) {

        if (typeof userId !== "string" || userId === "") {
            return [];
        }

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
            .map(({ replay }) => ({
                matchId: replay.matchId,
                players: replay.players.map((p) => ({ ...p })),
                shotCount: replay.shotCount,
                recordedAt: replay.recordedAt,
                bestShot: this.bestShotFor(replay.matchId, userId)
            }));

    }

    /**
     * The caller's own recorded matches, newest first - the
     * replay list. Summaries only (players, shot count, when,
     * own best shot); the shots themselves stay behind the
     * seated-player replay read. A match the caller did not
     * sit in never appears.
     */
    listForUser(userId, limit = 20) {

        return this._summariesForUser(userId)
            .slice(0, clampLimit(limit));

    }

    /**
     * The durable own-matches list, one page, newest first
     * (Wave 5, 2026-12-15): match_shot_records joined to
     * matches, restricted to matches the caller was SEATED in
     * (their own match_players row - the same audience rule
     * as the seated-only detail read).
     * Survives restarts and is not capped at MAX_REPLAYS.
     *
     * Summaries only: players (seat order, username when the
     * users row exists), shot count, when the match finished
     * (record time when it never finished), and the caller's
     * own best shot, rated here from the stored shots with
     * the prize's own maths. The shots are read only to rate
     * that one shot and are never returned; no money column
     * (entry_fee, pot_amount, winner payout) is selected.
     *
     * No new index is needed: the own-seat EXISTS rides
     * idx_match_players_user (migration 002), matches and
     * match_shot_records join on their primary keys, and the
     * sort only ever orders the caller's own recorded
     * matches.
     *
     * Without a database (tests) this pages the in-memory
     * summaries in the identical envelope. A non-UUID caller
     * id can hold no seat, so it pages empty without querying
     * (pg would reject the uuid cast).
     *
     * @returns {Promise<{replays: object[], total: number,
     *   limit: number, offset: number, hasMore: boolean,
     *   nextOffset: number|null}>}
     */
    async listMine(userId, { limit, offset } = {}) {

        const pageLimit = clampLimit(limit);
        const pageOffset = clampOffset(offset);
        const envelope = (replays, total) => ({
            replays,
            total,
            limit: pageLimit,
            offset: pageOffset,
            hasMore: pageOffset + replays.length < total,
            nextOffset: pageOffset + replays.length < total
                ? pageOffset + replays.length
                : null
        });

        if (typeof userId !== "string" || userId === "") {
            return envelope([], 0);
        }

        if (!this.db) {

            const all = this._summariesForUser(userId);

            return envelope(
                all.slice(pageOffset, pageOffset + pageLimit),
                all.length);

        }

        if (!UUID_PATTERN.test(userId)) {
            return envelope([], 0);
        }

        const counted = await this.db.query(
            `
            SELECT COUNT(*)::int AS total
            FROM match_shot_records r
            JOIN matches m ON m.id = r.match_id
            WHERE EXISTS (
                SELECT 1 FROM match_players own
                WHERE own.match_id = m.id
                AND own.user_id = $1
            )
            `,
            [userId]
        );

        const total = Number(
            counted.rows && counted.rows[0] &&
            counted.rows[0].total) || 0;

        if (total === 0 || pageOffset >= total) {
            return envelope([], total);
        }

        const result = await this.db.query(
            `
            SELECT m.id AS match_id,
                   COALESCE(m.finished_at, r.created_at)
                       AS recorded_at,
                   r.shot_count,
                   r.shots,
                   (
                       SELECT COALESCE(json_agg(
                           json_build_object(
                               'userId', mp.user_id,
                               'username', u.username)
                           ORDER BY mp.seat_number), '[]'::json)
                       FROM match_players mp
                       LEFT JOIN users u ON u.id = mp.user_id
                       WHERE mp.match_id = m.id
                   ) AS players
            FROM match_shot_records r
            JOIN matches m ON m.id = r.match_id
            WHERE EXISTS (
                SELECT 1 FROM match_players own
                WHERE own.match_id = m.id
                AND own.user_id = $1
            )
            ORDER BY COALESCE(m.finished_at, r.created_at) DESC,
                     r.created_at DESC,
                     m.id DESC
            LIMIT $2 OFFSET $3
            `,
            [userId, pageLimit, pageOffset]
        );

        const replays = (result.rows || []).map((row) => {

            const shots = parseJsonColumn(row.shots, []);

            return {
                matchId: row.match_id,
                players: publicPlayers(row.players),
                shotCount: Number.isInteger(row.shot_count)
                    ? row.shot_count
                    : (Array.isArray(shots) ? shots.length : 0),
                recordedAt: isoOrNull(row.recorded_at),
                // Rated from the stored shots, then the shots
                // are dropped - summaries only cross the wire.
                bestShot: bestShotInShots(
                    Array.isArray(shots) ? shots : [], userId)
            };

        });

        return envelope(replays, total);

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
