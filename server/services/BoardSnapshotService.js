// ============================================================
// BOARD SNAPSHOT SERVICE - server-restart recovery, part (a)
// (Wave 17, 2026-12-15)
// ============================================================
//
// The authoritative board lives only in process memory:
// poolGames (server.js) holds one PoolMatchState per live
// match, and inside it a ServerPoolSimulation wrapping a
// Rapier GameplayScene holds the only copy of where every
// ball is. Socket reconnect and page reload recover from
// that in-memory board (pool:syncState /
// rehydratePlayingMatch) while the process lives - but a
// server restart mid-match loses the board outright, and
// the crash case can strand a PLAYING match with LOCKED
// escrows that neither abandonment sweep arm can discover
// (CP59, characterised by StrandedMatchTest).
//
// This module is part (a) of the two-part fix scoped in
// Wave 16: PERSISTENCE ONLY. It serializes a PoolMatchState
// to a versioned JSON document, writes it best-effort to
// match_board_snapshots (migration 075) at every board
// mutation site, and can restore a document into a fresh
// PoolMatchState whose toSyncState() is identical and whose
// next shot resolves identically. Nothing reads the table
// in production yet - restore-on-rehydrate, the stranded
// sweep and the no-snapshot money policy are part (b).
// Restart behaviour does not change in this wave.
//
// ---- WHY THIS FILE IS NOT IN server/game/ ----
// server/game is inside the PHYSICS-TEXT digest scope
// (scripts/physics-digest.mjs): one added line there moves
// the digest and reads as a physics change. This module
// changes no physics, so it lives with the other services
// and composes only what PoolMatchState already exposes
// publicly (toSyncState's sources, simulation.snapshot(),
// the rules fields, the ledger/streak maps) plus the one
// restore primitive the client already uses,
// GameplayScene.applyAuthoritativeState.
//
// ---- WHAT A SNAPSHOT IS ----
// A REST state: balls stopped, no shot in flight. Every
// write hook sits after a mutation completes (match start,
// shot resolve, timeout pass / forfeit refusal, cue-ball
// placement). beginShot is deliberately NOT a hook: a crash
// mid-shot leaves the pre-shot snapshot standing, whose
// ledger does not contain the in-flight shot id and whose
// sequence has not advanced - so part (b) restoring it and
// the shooter retransmitting that same shot id is admitted
// and simulated from the pre-shot board, exactly once.
// Snapshotting at beginShot would instead persist a board
// whose balls have not moved but whose ledger claims the
// shot already happened.
//
// shotInProgress is therefore never restored as true: a
// restored match locked by a shot that died with the old
// process would refuse every future shot.
//
// ---- BEST-EFFORT, ALWAYS ----
// save() never throws and is never awaited by gameplay or
// money paths. A failed snapshot write (pre-075 table
// missing, database hiccup, match row already gone) loses
// restart recovery for that mutation; it must never block,
// roll back or delay a shot, a turn or a settlement. The
// pre-075 case (42P01) skips silently, per the drills-074
// pattern inverted: drills fail closed because their limits
// are anti-farming guards, but a board snapshot is a
// recovery aid, so the safe failure is to play on.
//
// ---- WRITE ORDER ----
// Two mutations in quick succession (a shot resolves, the
// incoming player places the cue ball) issue two saves.
// They are chained per match in-process so they land in
// call order, and the upsert additionally refuses to move
// shot_sequence backwards, so even a reordered write from
// another path cannot resurrect an older board.

import PoolMatchState from "../game/PoolMatchState.js";

export const SNAPSHOT_VERSION = 1;

const isPlainObject = (value) =>
    value !== null && typeof value === "object" &&
    !Array.isArray(value);

const finiteNumber = (value) =>
    typeof value === "number" && Number.isFinite(value);

/**
 * Serializes a live PoolMatchState to the snapshot document.
 * Pure read: nothing on the game is mutated. The result is
 * JSON-safe by construction (Maps/Sets become arrays).
 *
 * Field inventory, verified against PoolMatchState,
 * GameRules and ServerPoolSimulation.snapshot():
 *   board  balls+rotations, cueBall, pottedBalls
 *   rules  state, current seat, openTable, per-seat groups,
 *          pottedBalls, ball-in-hand + zone, winner,
 *          gameOver, shotCount, lastResult, the re-place
 *          zone, the 8-announced seats, callShots
 *   match  shotSequence, current/last shot id, the shot
 *          ledger (id -> turn/server sequence), the last
 *          authoritative result, timeout streaks, the last
 *          placed cue-ball position, disconnected seats,
 *          createdAt
 *
 * disconnected is captured for fidelity but part (b) must
 * NOT trust it after a restart - nobody is connected to a
 * fresh process; it is the state as of the last board
 * mutation, and connect/disconnect are deliberately not
 * write hooks.
 */
export function serializeBoardSnapshot(game, reason = null) {

    const rules = game.rules;
    const board = game.simulation.snapshot();

    return {
        version: SNAPSHOT_VERSION,
        matchId: game.matchId,
        userIds: [...game.userIds],
        reason,
        capturedAt: Date.now(),

        board: {
            balls: board.balls,
            cueBall: board.cueBall,
            pottedBalls: [...board.pottedBalls]
        },

        rules: {
            state: rules.state,
            currentPlayerId: rules.currentPlayerId,
            openTable: rules.openTable,
            groups: rules.players.map((p) => p.group),
            pottedBalls: [...rules.pottedBalls],
            ballInHand: rules.ballInHand,
            ballInHandZone: rules.ballInHandZone,
            winner: rules.winner,
            gameOver: rules.gameOver,
            shotCount: rules.shotCount,
            lastResult: rules.lastResult,
            replaceZone: rules._replaceZone ?? null,
            eightAnnounced: [...(rules._eightAnnounced || [])],
            callShots: rules.callShots === true
        },

        match: {
            shotSequence: game.shotSequence || 0,
            currentShotId: game.currentShotId ?? null,
            shotLedger: [...game.shotLedger.entries()].map(
                ([shotId, entry]) => ({
                    shotId,
                    turnSequence: entry.turnSequence,
                    serverShotId: entry.serverShotId
                })),
            lastResult: game.lastResult ?? null,
            lastResultShotId: game.lastResultShotId ?? null,
            timeoutStreaks: [...game.timeoutStreaks.entries()]
                .map(([userId, streak]) => ({ userId, streak })),
            cueBallPosition: game.cueBallPosition ?? null,
            disconnected: [...game.disconnected],
            createdAt: game.createdAt ?? null
        }
    };

}

/**
 * Validates a snapshot document's shape. Returns null when
 * usable, or a short refusal reason. A reader must refuse a
 * document it does not understand rather than guess - a
 * half-restored board in a money match is worse than the
 * stranded-match path part (b) already has to handle.
 */
export function snapshotRefusal(snapshot) {

    if (!isPlainObject(snapshot)) {
        return "NOT_AN_OBJECT";
    }

    if (snapshot.version !== SNAPSHOT_VERSION) {
        return "UNSUPPORTED_VERSION";
    }

    if (typeof snapshot.matchId !== "string" ||
        snapshot.matchId.length === 0) {
        return "NO_MATCH_ID";
    }

    if (!Array.isArray(snapshot.userIds) ||
        snapshot.userIds.length !== 2 ||
        snapshot.userIds.some(
            (id) => typeof id !== "string" || id.length === 0)) {
        return "BAD_USER_IDS";
    }

    const { board, rules, match } = snapshot;

    if (!isPlainObject(board) || !Array.isArray(board.balls) ||
        !Array.isArray(board.pottedBalls)) {
        return "BAD_BOARD";
    }

    for (const ball of board.balls) {
        if (!isPlainObject(ball) ||
            !Number.isInteger(ball.id) ||
            ball.id < 1 || ball.id > 15 ||
            !["x", "y", "z", "qx", "qy", "qz", "qw"]
                .every((k) => finiteNumber(ball[k]))) {
            return "BAD_BALL";
        }
    }

    if (board.cueBall !== null &&
        (!isPlainObject(board.cueBall) ||
            !["x", "y", "z", "qx", "qy", "qz", "qw"]
                .every((k) => finiteNumber(board.cueBall[k])))) {
        return "BAD_CUE_BALL";
    }

    if (!isPlainObject(rules) ||
        typeof rules.state !== "string" ||
        ![1, 2].includes(rules.currentPlayerId) ||
        !Array.isArray(rules.groups) ||
        rules.groups.length !== 2 ||
        !Array.isArray(rules.pottedBalls)) {
        return "BAD_RULES";
    }

    if (!isPlainObject(match) ||
        !Number.isInteger(match.shotSequence) ||
        match.shotSequence < 0 ||
        !Array.isArray(match.shotLedger) ||
        !Array.isArray(match.timeoutStreaks)) {
        return "BAD_MATCH";
    }

    return null;

}

/**
 * Restores a snapshot document into a FRESH PoolMatchState.
 * Throws on a refused document (snapshotRefusal) - the
 * caller decides what a refused restore means; silently
 * returning a fresh rack would be a lie about the board.
 *
 * The board goes in through applyAuthoritativeState with a
 * zero threshold - the same primitive a reconnecting
 * client reconciles with: balls absent from the snapshot
 * are potted (body removed, pocketed set), balls present
 * are stopped and placed at their exact translation and
 * rotation. Rules and match bookkeeping are then written
 * field by field from the document; no event is emitted,
 * because nothing has happened - the match is being
 * reconstituted, not played.
 */
export async function restoreBoardSnapshot(snapshot) {

    const refusal = snapshotRefusal(snapshot);

    if (refusal) {
        throw new Error(
            `board snapshot refused: ${refusal}`);
    }

    const game = await PoolMatchState.create(
        snapshot.matchId, [...snapshot.userIds]);

    const gameplay = game.simulation.gameplay;

    gameplay.applyAuthoritativeState(
        {
            balls: snapshot.board.balls,
            cueBall: snapshot.board.cueBall
        },
        0,
        0
    );

    const rules = game.rules;
    const saved = snapshot.rules;

    rules.state = saved.state;
    rules.currentPlayerId = saved.currentPlayerId;
    rules.openTable = saved.openTable === true;
    rules.players.forEach((player, index) => {
        player.group = saved.groups[index];
    });
    rules.pottedBalls = [...saved.pottedBalls];
    rules.ballInHand = saved.ballInHand === true;
    rules.ballInHandZone = saved.ballInHandZone;
    rules.winner = saved.winner ?? null;
    rules.gameOver = saved.gameOver === true;
    rules.shotCount = saved.shotCount || 0;
    rules.lastResult = saved.lastResult ?? null;
    rules.currentShot = null;
    rules._replaceZone = saved.replaceZone ?? null;
    rules._eightAnnounced = new Set(saved.eightAnnounced || []);
    rules.callShots = saved.callShots === true;

    // The scene's own copy of the last verdict, kept in step
    // the way shot completion leaves it.
    gameplay.lastShotResult = rules.lastResult;

    // Ball-in-hand is two facts: the rules flag (who may
    // place, which zone) and the controller's active state
    // (takeShotInstant refuses while it is active, and
    // placeCueBall ends it). Shot completion begins the
    // controller whenever the rules grant it; a restore
    // must leave the pair in the same agreement.
    if (rules.ballInHand) {
        gameplay.ballInHand.begin(rules.ballInHandZone);
    } else if (gameplay.ballInHand.active) {
        gameplay.ballInHand.end();
    }

    const match = snapshot.match;

    game.shotSequence = match.shotSequence;
    game.currentShotId = match.currentShotId ?? null;
    game.shotLedger = new Map(
        match.shotLedger.map((entry) => [
            entry.shotId,
            {
                turnSequence: entry.turnSequence,
                serverShotId: entry.serverShotId
            }
        ]));
    game.lastResult = match.lastResult ?? null;
    game.lastResultShotId = match.lastResultShotId ?? null;
    game.timeoutStreaks = new Map(
        match.timeoutStreaks.map(
            ({ userId, streak }) => [userId, streak]));
    game.cueBallPosition = match.cueBallPosition ?? null;
    game.disconnected = new Set(match.disconnected || []);
    if (match.createdAt) {
        game.createdAt = match.createdAt;
    }

    // A snapshot is a rest state; never restore the lock.
    game.shotInProgress = false;

    return game;

}

/**
 * Best-effort persistence of board snapshots. Constructed
 * with a pg pool (server.js wires pgPool); with no pool
 * every save is a silent no-op, which is what tests and
 * tooling that drive PoolMatchState directly want.
 */
export class BoardSnapshotStore {

    constructor(db = null, { logger = console } = {}) {
        this.db = db;
        this.logger = logger;
        // matchId -> promise chain, so saves land in call
        // order even when issued back to back.
        this.chains = new Map();
    }

    /**
     * Fire-and-forget from every hook: returns a promise
     * that always resolves ({ ok, skipped? }) and never
     * rejects, so an un-awaited call cannot become an
     * unhandled rejection in a live match.
     */
    save(game, reason = null) {

        if (!this.db || !game) {
            return Promise.resolve({ ok: false, skipped: "NO_DB" });
        }

        let snapshot;

        try {
            snapshot = serializeBoardSnapshot(game, reason);
        } catch (error) {
            this.logger.error(
                "[board-snapshot] serialize failed " +
                `match=${game.matchId}: ${error.message}`);
            return Promise.resolve(
                { ok: false, skipped: "SERIALIZE_FAILED" });
        }

        const prior = this.chains.get(game.matchId) ||
            Promise.resolve();

        const run = prior.then(() => this._write(snapshot));

        // The chain itself must never reject ( _write does
        // not), and the entry is dropped once it is the
        // tail, so the map does not grow per match forever.
        this.chains.set(game.matchId, run);
        run.then(() => {
            if (this.chains.get(game.matchId) === run) {
                this.chains.delete(game.matchId);
            }
        });

        return run;

    }

    async _write(snapshot) {

        try {

            const { rowCount } = await this.db.query(
                `INSERT INTO match_board_snapshots
                     (match_id, snapshot, shot_sequence, updated_at)
                 VALUES ($1, $2::jsonb, $3, to_timestamp($4 / 1000.0))
                 ON CONFLICT (match_id) DO UPDATE
                    SET snapshot = EXCLUDED.snapshot,
                        shot_sequence = EXCLUDED.shot_sequence,
                        updated_at = EXCLUDED.updated_at
                  WHERE EXCLUDED.shot_sequence >
                            match_board_snapshots.shot_sequence
                     OR (EXCLUDED.shot_sequence =
                            match_board_snapshots.shot_sequence
                         AND EXCLUDED.updated_at >=
                            match_board_snapshots.updated_at)`,
                [
                    snapshot.matchId,
                    JSON.stringify(snapshot),
                    snapshot.match.shotSequence,
                    snapshot.capturedAt
                ]
            );

            return { ok: rowCount > 0, skipped: rowCount > 0
                ? undefined : "STALE" };

        } catch (error) {

            // Pre-075: the table does not exist yet. Skip
            // silently - playing on without restart recovery
            // is the designed degradation, and a log line per
            // shot would bury real errors until the deploy
            // migrates.
            if (error && error.code === "42P01") {
                return { ok: false, skipped: "PRE_075" };
            }

            this.logger.error(
                "[board-snapshot] write failed " +
                `match=${snapshot.matchId}: ${error.message}`);
            return { ok: false, skipped: "WRITE_FAILED" };

        }

    }

    /**
     * The stored document for a match, or null (absent,
     * pre-075, or unreadable - all three mean part (b)
     * takes its no-snapshot path). Never throws.
     */
    async load(matchId) {

        if (!this.db || !matchId) {
            return null;
        }

        try {

            const { rows } = await this.db.query(
                `SELECT snapshot FROM match_board_snapshots
                  WHERE match_id = $1`,
                [matchId]
            );

            return rows.length > 0 ? rows[0].snapshot : null;

        } catch (error) {

            if (error && error.code === "42P01") {
                return null;
            }

            this.logger.error(
                "[board-snapshot] read failed " +
                `match=${matchId}: ${error.message}`);
            return null;

        }

    }

}
