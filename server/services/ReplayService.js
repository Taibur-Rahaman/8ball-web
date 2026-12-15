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
// ---- SHARE LINKS (persistent, Wave 6) ----
// A share token is 32 random bytes (base64url) mapping to
// one match. It IS a bearer credential for that replay, so
// only its SHA-256 hash is stored (replay_share_tokens,
// migration 068): the token is shown to the minter once and
// a database leak hands out no working links. Links expire
// after SHARE_TOKEN_TTL_MS (30 days) and a seated player can
// revoke one link or every live link for the match; expired
// and revoked tokens answer exactly as unknown ones. Only a
// player seated in the match may mint. A replay shows a
// finished match - names, shots, result - and never a stake,
// balance or payout, shared or not. Without a database (or
// for a match/user with no database row to attach to) a link
// falls back to memory with the same expiry/revoke shape and
// persistent:false in the reply - it dies with the process,
// as every link did before Wave 6.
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
// selected. Share tokens are durable too (Wave 6, above):
// resolving one re-hydrates the replay from the stored
// record, so a link minted before a restart keeps working
// until it expires or is revoked.

import { createHash, randomBytes } from "node:crypto";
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

/** A share link's life: 30 days from mint. */
export const SHARE_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** 32 random bytes, base64url: exactly 43 characters. */
const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** The stored form of a share token: SHA-256, lowercase hex. */
export const hashShareToken = (token) =>
    createHash("sha256").update(token, "utf8").digest("hex");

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
     *   durable reads (listMine, ensureReplay) and the durable
     *   share tokens (mintShareToken / resolve / revoke).
     *   Absent (tests, no database wired) the list pages the
     *   in-memory store instead - same shape, bounded by
     *   MAX_REPLAYS - detail reads stay memory-only, and share
     *   links live in memory (persistent:false).
     * @param {Function} [options.now] - injectable clock (ms),
     *   for share-token expiry.
     * @param {number} [options.shareTokenTtlMs] - link life;
     *   SHARE_TOKEN_TTL_MS unless a test says otherwise.
     */
    constructor({
        db = null,
        now = () => Date.now(),
        shareTokenTtlMs = SHARE_TOKEN_TTL_MS
    } = {}) {
        this.db = db && typeof db.query === "function" ? db : null;
        this.now = typeof now === "function" ? now : () => Date.now();
        this.shareTokenTtlMs =
            Number.isFinite(shareTokenTtlMs) && shareTokenTtlMs > 0
                ? shareTokenTtlMs
                : SHARE_TOKEN_TTL_MS;
        /** matchId -> { matchId, players, shots, recordedAt }. */
        this.replays = new Map();
        /**
         * Memory-only share links (no database, or nothing
         * durable to attach to): token -> { matchId, createdBy,
         * expiresAtMs }. Database-backed links are NOT cached
         * here - the table is the source of truth, so a revoke
         * or expiry takes effect on the very next resolve, in
         * every instance.
         */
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

    /** A fresh share token: 32 random bytes, base64url. */
    _newShareToken() {
        return randomBytes(32).toString("base64url");
    }

    /** Drops expired memory-only links; returns how many. */
    _pruneShareTokens() {

        const nowMs = this.now();
        let removed = 0;

        for (const [token, link] of this.shareTokens) {
            if (link.expiresAtMs <= nowMs) {
                this.shareTokens.delete(token);
                removed += 1;
            }
        }

        return removed;

    }

    /** A memory-only link (see the constructor note). */
    _mintMemoryShareToken(matchId, createdBy) {

        this._pruneShareTokens();

        const token = this._newShareToken();
        const expiresAtMs = this.now() + this.shareTokenTtlMs;

        this.shareTokens.set(token, {
            matchId,
            createdBy: createdBy || null,
            expiresAtMs
        });

        return {
            ok: true,
            token,
            matchId,
            expiresAt: new Date(expiresAtMs).toISOString(),
            persistent: false
        };

    }

    /**
     * Mints a share link token for a recorded match, in
     * memory only. The synchronous legacy shape (tests, older
     * callers); the routes mint through mintShareToken, which
     * persists. Same token format, expiry and resolve path.
     */
    shareReplay(matchId) {

        if (!this.replays.has(matchId)) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        return this._mintMemoryShareToken(matchId, null);

    }

    /**
     * Mints a persistent share link for a match the caller is
     * SEATED in (Wave 6): only the token's SHA-256 hash is
     * stored, with a 30-day expiry, so the link survives a
     * restart and can be revoked. The replay must already be
     * loaded (the routes hydrate via loadSeatedReplay first);
     * NOT_A_PLAYER when the loaded seats do not seat the
     * caller - the same audience rule as every replay read.
     *
     * Falls back to a memory-only link (persistent:false,
     * same expiry) when there is no database, when either id
     * is not a UUID (nothing durable to attach to), or when
     * the match/user row does not exist (FK violation) - a
     * link for an in-memory-only match behaves exactly as it
     * did before Wave 6 rather than failing. Any other
     * database error propagates: the routes answer 503, as
     * the durable reads do.
     */
    async mintShareToken(matchId, userId) {

        const replay = this.replays.get(matchId);

        if (!replay) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        if (!replay.players.some((p) => p.userId === userId)) {
            return { ok: false, error: "NOT_A_PLAYER" };
        }

        if (!this.db || !UUID_PATTERN.test(matchId) ||
            typeof userId !== "string" ||
            !UUID_PATTERN.test(userId)) {
            return this._mintMemoryShareToken(matchId, userId);
        }

        const token = this._newShareToken();
        const expiresAt = new Date(
            this.now() + this.shareTokenTtlMs);

        try {

            await this.db.query(
                `
                INSERT INTO replay_share_tokens
                    (token_hash, match_id, created_by, expires_at)
                VALUES ($1, $2, $3, $4)
                `,
                [hashShareToken(token), matchId, userId, expiresAt]
            );

        } catch (error) {

            // 23503: the match (or the account) has no row to
            // attach a durable link to. Memory-only, as above.
            if (error && error.code === "23503") {
                return this._mintMemoryShareToken(matchId, userId);
            }

            throw error;

        }

        return {
            ok: true,
            token,
            matchId,
            expiresAt: expiresAt.toISOString(),
            persistent: true
        };

    }

    /** A live memory-only link for this token, or null. */
    _memoryShareLink(token) {

        if (typeof token !== "string" || token === "") {
            return null;
        }

        const link = this.shareTokens.get(token);

        if (!link) {
            return null;
        }

        if (link.expiresAtMs <= this.now()) {
            this.shareTokens.delete(token);
            return null;
        }

        return link;

    }

    /** The match a memory-only share token points at, or null. */
    resolveShareToken(token) {

        const link = this._memoryShareLink(token);

        return link ? this.getReplay(link.matchId) : null;

    }

    /**
     * The shared replay for a token, wherever the link lives:
     * a memory-only link resolves from memory; a persistent
     * link is looked up by hash - refused when unknown,
     * expired or revoked, identically - and its replay is
     * re-hydrated from the stored record (ensureReplay), so
     * a link minted before a restart, or whose replay was
     * evicted past MAX_REPLAYS, still resolves. The payload
     * is the replay envelope and nothing else: shots, names,
     * result - no money column is selected on either query.
     * A malformed token never queries. Database errors
     * propagate (503 at the route), never masquerade as an
     * unknown token.
     */
    async resolveShareTokenDurable(token) {

        const link = this._memoryShareLink(token);

        if (link) {
            return this.ensureReplay(link.matchId);
        }

        if (!this.db || typeof token !== "string" ||
            !SHARE_TOKEN_PATTERN.test(token)) {
            return null;
        }

        const result = await this.db.query(
            `
            SELECT match_id
            FROM replay_share_tokens
            WHERE token_hash = $1
              AND revoked_at IS NULL
              AND expires_at > $2
            `,
            [hashShareToken(token), new Date(this.now())]
        );

        const row = result.rows && result.rows[0];

        return row ? this.ensureReplay(row.match_id) : null;

    }

    /**
     * Revokes ONE share link. The minter may always revoke
     * their own link; any player seated in the shared match
     * may too (they never consented to the share). Anyone
     * else - and an unknown, expired or already-revoked
     * token - gets SHARE_NOT_FOUND: the answer never confirms
     * a token exists to someone with no claim on it.
     */
    async revokeShareToken(token, userId) {

        const link = this._memoryShareLink(token);

        if (link) {

            const replay = this.replays.get(link.matchId);
            const seated = Boolean(replay) &&
                replay.players.some((p) => p.userId === userId);

            if (link.createdBy !== userId && !seated) {
                return { ok: false, error: "SHARE_NOT_FOUND" };
            }

            this.shareTokens.delete(token);

            return { ok: true, matchId: link.matchId, revoked: 1 };

        }

        if (!this.db || typeof token !== "string" ||
            !SHARE_TOKEN_PATTERN.test(token) ||
            typeof userId !== "string" ||
            !UUID_PATTERN.test(userId)) {
            return { ok: false, error: "SHARE_NOT_FOUND" };
        }

        const result = await this.db.query(
            `
            UPDATE replay_share_tokens t
            SET revoked_at = $3
            WHERE t.token_hash = $1
              AND t.revoked_at IS NULL
              AND t.expires_at > $3
              AND (t.created_by = $2 OR EXISTS (
                  SELECT 1 FROM match_players mp
                  WHERE mp.match_id = t.match_id
                    AND mp.user_id = $2
              ))
            RETURNING t.match_id
            `,
            [hashShareToken(token), userId, new Date(this.now())]
        );

        const row = result.rows && result.rows[0];

        return row
            ? { ok: true, matchId: row.match_id, revoked: 1 }
            : { ok: false, error: "SHARE_NOT_FOUND" };

    }

    /**
     * "Stop sharing this match": revokes every live link for
     * it - persistent and memory-only - whoever minted them.
     * Seated-only, checked by the caller against the loaded
     * replay (the routes' loadSeatedReplay) and re-checked
     * here when the replay is in memory. Returns how many
     * links died; zero is a success, not an error.
     */
    async revokeShareTokensForMatch(matchId, userId) {

        const replay = this.replays.get(matchId);

        if (!replay) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        if (!replay.players.some((p) => p.userId === userId)) {
            return { ok: false, error: "NOT_A_PLAYER" };
        }

        this._pruneShareTokens();

        let revoked = 0;

        for (const [token, link] of this.shareTokens) {
            if (link.matchId === matchId) {
                this.shareTokens.delete(token);
                revoked += 1;
            }
        }

        if (this.db && UUID_PATTERN.test(matchId)) {

            const result = await this.db.query(
                `
                UPDATE replay_share_tokens
                SET revoked_at = $2
                WHERE match_id = $1
                  AND revoked_at IS NULL
                  AND expires_at > $2
                `,
                [matchId, new Date(this.now())]
            );

            revoked += Number(result.rowCount) || 0;

        }

        return { ok: true, matchId, revoked };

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
     * factor, the phases, and the rendered clip spec for that
     * shot (the same BestShotClip frames the clip player
     * plays, so the client animates them at slowMoFactor
     * instead of printing one text line). The server does not
     * re-simulate - the numbers are the ones it already
     * resolved, and the clip carries its fidelity label. A
     * last shot with no recorded table has no clip to animate:
     * clip is null and clipError says why, never a fabricated
     * table.
     */
    slowMotionLastShot(matchId) {

        const replay = this.replays.get(matchId);

        if (!replay || replay.shots.length === 0) {
            return { ok: false, error: "REPLAY_NOT_FOUND" };
        }

        const last = replay.shots[replay.shots.length - 1];
        const built = buildShotClip({
            matchId, shot: last, nextShot: null
        });

        return {
            ok: true,
            matchId,
            shot: { ...last, potted: [...last.potted] },
            slowMoFactor: SLOW_MO_FACTOR,
            phases: [...SLOW_MO_PHASES],
            clip: built.ok ? built.clip : null,
            clipError: built.ok ? null : built.error
        };

    }

}
