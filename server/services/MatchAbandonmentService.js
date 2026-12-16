// ============================================================
// DURABLE PLAYING ABANDONMENT
// ============================================================
//
// The in-memory grace timer (17.11b-2) handles the common case.
// It dies with the process. This is the half that survives a
// restart: the database already records WHO left and WHEN, in
// match_players.left_at (written since 17.11b-1), and this
// service is what finally reads it.
//
// ---- DISCOVERY AND ORCHESTRATION ONLY ----
// Zero accounting. No wallet arithmetic, no escrow arithmetic,
// no ledger inserts, no MATCH_WIN / MATCH_LOSS / MATCH_REFUND.
// This file decides WHICH match and WHAT KIND of ending; the
// money belongs to two other files:
//
//   one player abandoned  -> MatchSettlementService.settleMatch()
//   both players abandoned -> MatchVoidService.voidAbandonedMatch()
//   both players abandoned a TOURNAMENT bracket match (P1F-81)
//                          -> TournamentService
//                               .cancelForDoubleAbandonment()
//   crash-stranded match (CP63) -> MatchVoidService.voidMatch()
//   crash-stranded TOURNAMENT bracket match (Wave 19)
//                          -> TournamentService
//                               .cancelForStrandedMatch()
//
// A bracket match holds no match escrow - its entry fees live in
// the tournament pool - so the two-escrow void can never succeed
// for it. The product decision is to cancel the whole tournament
// and refund every entrant: for double abandonment only once BOTH
// players are past their full grace, and for a stranded bracket
// match once its activity is stale past the stranded threshold
// with neither seat recorded as departed (before Wave 19 that
// state refused the void forever and the pool stayed LOCKED).
//
// Both outcomes notify the socket layer through an INJECTED
// callback - onMatchSettled and onMatchVoided respectively - so
// this file still imports nothing that knows what a socket is.
//
// Same division as reapStaleWaitingMatches -> cancelWaitingMatch.
//
// ---- WHY VERIFICATION CANNOT HOLD THE MATCH LOCK ----
// settleMatch opens its OWN connection and takes the match row
// FOR UPDATE. A caller holding that row would deadlock against
// itself. So verification here is deliberately advisory - the
// discover-unlocked / lock-inside philosophy the WAITING reaper
// already uses - and the authoritative re-check lives inside
// settleMatch's transaction via options.requireAbandonedBy.
// That is what makes the reconnect race fail CLOSED rather than
// merely unlikely.
//
// ---- WHAT THIS DELIBERATELY REFUSES TO DO ----
//   * "Server restarted" is not "player forfeited". A PLAYING
//     match with left_at IS NULL is never a FORFEIT candidate,
//     however long it has been running and however empty
//     poolGames is. There is no evidence anyone abandoned it.
//     The only arm that may touch it is the stranded one (CP63 /
//     Wave 19), after the full stale-activity threshold, and its
//     outcomes are refunds - a void, or a tournament
//     cancellation - never a winner.
//   * Both players stale is never SETTLED. Choosing a winner
//     there would be inventing a policy out of scheduler order.
//     Since 17.11d it is VOIDED instead: the match ends with no
//     winner and both stakes go back.
//
// ---- MULTI-INSTANCE ----
// Two processes can sweep the same match. That is safe but not
// coordinated here: MatchSettlementService's match row lock plus
// its PLAYING-only status guard is the cross-process authority,
// and the loser of the race gets a benign "already FINISHED".
// This service adds no distributed locking and does not claim to.

import pool from "../config/database.js";
import MatchSettlementService from "./MatchSettlementService.js";
import MatchVoidService, { VOID_REASON, VOID_RESULT }
    from "./MatchVoidService.js";
import TournamentService from "./TournamentService.js";

import { PLAYING_DISCONNECT_GRACE_MS }
    from "../net/PlayerDisconnectGrace.js";
import { matchPresenceLockKey }
    from "../net/playerPresence.js";

/**
 * How long after boot before reconciliation may forfeit anything.
 *
 * WHY 150s, and not something smaller: after a restart every
 * client is disconnected through no fault of its own. Socket.IO
 * is configured with reconnectionDelay 1000 and infinite
 * attempts, so a client that is still open reconnects within a
 * few seconds - but the player may be on a phone that backgrounded
 * the tab, or on a network that takes a while to notice. This
 * window has to comfortably exceed the 120s disconnect grace so
 * that a player whose left_at was written just before the crash
 * still gets their full grace period measured from a point where
 * reconnection was actually possible.
 *
 * 150_000 = the 120s grace plus 30s of slack (the slack this
 * constant always carried; it moved up with the grace when the
 * rejoin window went 90s -> 120s, 2026-12-13 decision #4, so
 * boot grace still comfortably exceeds it). It is a deliberate
 * bias towards NOT forfeiting: the cost of waiting too long is a
 * delayed payout, the cost of forfeiting too early is taking
 * money from someone who did nothing wrong.
 */
export const PLAYING_RECONCILIATION_BOOT_GRACE_MS = 150_000;

/**
 * How often the durable sweep runs once boot grace has passed.
 *
 * 30s against a 120s grace means an abandoned match is recovered
 * within about two and a half minutes of becoming eligible. The in-memory
 * timer already covers the fast path when the process survives,
 * so this cadence only has to be good enough for the restart and
 * multi-instance cases.
 */
export const PLAYING_ABANDONMENT_SWEEP_INTERVAL_MS = 30_000;

/**
 * How long a CONNECTED player may leave their own turn unplayed
 * before they forfeit it.
 *
 * ---- WHY THIS EXISTS ----
 *
 * Disconnect abandonment covers the player who leaves. It cannot
 * cover the player who stays: findAbandonedMatches requires
 * match_players.left_at, so a client that holds its socket open
 * and simply never shoots is not a candidate for anything. Before
 * this, such a match had no terminal path at all - the opponent
 * could not win, could not leave without forfeiting themselves,
 * and both stakes stayed in LOCKED escrow indefinitely.
 *
 * ---- WHY IT IS A FORFEIT AND NOT A VOID ----
 *
 * A void refunds both players, which rewards the stall: a player
 * who is losing can freeze the table and get their stake back.
 * The idle player loses; the opponent wins. That is a product
 * decision, recorded here because the code cannot derive it.
 *
 * ---- WHY 30s AND WHAT THE REAL LATENCY IS ----
 *
 * The sweep runs every PLAYING_ABANDONMENT_SWEEP_INTERVAL_MS
 * (also 30s), so a forfeit lands somewhere between 30s and 60s
 * after the turn went idle. That is deliberate slack, not an
 * accident: this is a money-moving decision and the cost of
 * firing late is an annoyed winner, while the cost of firing
 * early is taking a stake from somebody who was still thinking.
 */
export const TURN_TIMEOUT_MS = 30_000;

/**
 * The FIRST turn's window, which is longer and has to be.
 *
 * ---- WHY THE FIRST TURN IS DIFFERENT ----
 *
 * matches.status becomes PLAYING when the second player's
 * paidMatch:ready arrives (MatchService). But READY is emitted
 * from AppShell's matchmaking handlers on action === "JOINED" -
 * it does not consult, and does not await, the 3D scene.
 *
 * The gameplay engine is a deferred ~3.4 MB chunk: main3d.js
 * loads three + Rapier lazily and binds the board only on
 * paidGame:started, parking an early match in `pendingMatchId`
 * when the scene is not up yet. So the authoritative clock can
 * legitimately start while a player is still downloading and
 * initialising, and on a cold cache or a slow phone that is not
 * a hypothetical.
 *
 * Charging 30 seconds against that would take a real stake from
 * somebody who never saw a table.
 *
 * ---- WHY 90 SECONDS ----
 *
 * Not invented here. It is the magnitude this codebase already
 * uses for "give a client time to actually be present" - the
 * disconnect grace was 90s when this was chosen (it is 120s
 * since the 2026-12-13 reconnect decision, and boot grace
 * 150s), all chosen with the same bias the boot grace states
 * outright - the cost of waiting too long is a delayed payout,
 * the cost of acting too early is taking money from someone
 * who was still playing. This first-turn window deliberately
 * stays 90s: it is a connected player's loading time, not the
 * reconnect window, and the decision did not move it.
 *
 * Defined separately rather than imported from
 * PlayerDisconnectGrace for the same reason turnTimeoutMs is not
 * graceMs: they measure different things and must be tunable
 * apart, even while the numbers happen to agree today.
 *
 * ---- HOW THE FIRST TURN IS DETECTED ----
 *
 * With no new column. MatchService sets started_at and
 * last_activity_at in ONE statement, and NOW() is transaction
 * time in PostgreSQL, so the two are EXACTLY equal until the
 * server resolves a shot and recordMatchActivity moves one of
 * them. Equality therefore means "no shot has resolved yet",
 * which is precisely the first turn.
 */
export const FIRST_TURN_TIMEOUT_MS = 90_000;

/**
 * How long a PLAYING match may go with no resolved shot before
 * it is treated as CRASH-STRANDED and refunded - voided for a
 * 1v1, whole-tournament cancellation for a bracket match
 * (Wave 19). (CP63)
 *
 * ---- THE STATE THIS EXISTS FOR ----
 *
 * A non-graceful stop - SIGKILL, OOM, an uncaught exception, power
 * loss - runs no socket 'disconnect' handler, so no left_at is
 * written; and poolGames is never rebuilt at boot. The match is
 * then invisible to BOTH existing arms: findAbandonedMatches
 * requires left_at IS NOT NULL, findIdleTurnCandidates requires an
 * in-memory board. Its escrows stay LOCKED with no path back.
 *
 * ---- THIS IS NOT A HEARTBEAT, AND THE NUMBER REFLECTS THAT ----
 *
 * last_activity_at only advances when a shot RESOLVES, through a
 * fire-and-forget write. It says nothing about whether a process
 * is alive, and nothing about which process owns the board. So
 * the threshold is not "how long before we declare a server
 * dead" - it is "how long with no gameplay progress at all before
 * refunding is safer than waiting."
 *
 * ---- WHY THIRTY MINUTES ----
 *
 * A healthy owned match cannot go this long: the turn timeout
 * ends an idle turn after 30s (90s on the first), the sweep runs
 * every 30s, and the disconnect grace covers a departed seat in
 * 120s. Nominally a live match either advances this timestamp or
 * terminates within ~180s. Thirty minutes is roughly twelve times
 * that, which leaves room for the degraded cases the audit found -
 * a failed activity write, a wedged sweep, a hung shot - without
 * making the window so wide that money sits locked for hours.
 *
 * It is an ACCEPTED-RISK policy, not a proof. See the
 * multi-instance note on findStrandedMatches. The same threshold
 * gates the stranded bracket cancellation: a false positive
 * there refunds every entrant and takes no fee, so nobody loses
 * money either - the tournament ends early, which is the cost.
 */
export const STRANDED_MATCH_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * The two turn phases, and the absence of one.
 *
 * Named rather than boolean because the client has THREE cases
 * to render, not two: a first turn, an ordinary turn, and no
 * running turn at all (game over, rematch, a match that is not
 * PLAYING). A boolean would collapse the third into "false",
 * which reads as "ordinary turn" - the exact confusion that
 * leaves an expired countdown on screen after a game ends.
 */
export const TURN_PHASE = Object.freeze({
    FIRST: "FIRST_TURN",
    NORMAL: "NORMAL_TURN"
});

/**
 * The turn deadline implied by a match's durable timestamps.
 *
 * NAMING: this was briefly turnWindowFor, which is arguably the
 * better word - but "window" is one of the tokens
 * MatchAbandonmentServiceTest 32g forbids in this file's
 * executable source, as part of proving the orchestration layer
 * has no UI or socket dependency. The identifier tripped a
 * tripwire that exists for a good reason. Renaming the function
 * was the cheaper of the two options; weakening the tripwire was
 * not on the table.
 *
 * ONE definition, exported so the countdown the player watches
 * and the sweep that takes their money cannot drift apart. The
 * SQL in findIdleTurnCandidates encodes the same rule; this is
 * its JavaScript twin for the socket payload.
 *
 * Returns the PHASE as well as the deadline so the client never
 * has to infer "is this the first turn?" by measuring how long
 * the window is. That inference would work today, purely because
 * the two constants differ, and would silently start lying the
 * day somebody tunes them together. The server knows which
 * window it applied; it says so.
 *
 * @param {object} row
 * @param {Date|string|number} row.startedAt
 * @param {Date|string|number|null} row.lastActivityAt
 * @param {number} [row.turnTimeoutMs]
 * @param {number} [row.firstTurnTimeoutMs]
 * @returns {{deadline: number|null, phase: string|null}}
 */
export function turnDeadlineFor(row) {

    const unknown = { deadline: null, phase: null };

    if (!row) {
        return unknown;
    }

    const started = row.startedAt == null
        ? null
        : new Date(row.startedAt).getTime();

    const activity = row.lastActivityAt == null
        ? null
        : new Date(row.lastActivityAt).getTime();

    // COALESCE, mirroring the SQL: a match with no recorded
    // activity falls back to its start rather than reading as
    // infinitely idle.
    const base = activity == null ? started : activity;

    if (base == null || !Number.isFinite(base)) {
        return unknown;
    }

    const normal = Number.isFinite(row.turnTimeoutMs)
        ? row.turnTimeoutMs
        : TURN_TIMEOUT_MS;

    const first = Number.isFinite(row.firstTurnTimeoutMs)
        ? row.firstTurnTimeoutMs
        : FIRST_TURN_TIMEOUT_MS;

    // The same predicate as the SQL CASE, for the same reason.
    const onFirstTurn = activity == null || activity === started;

    return {
        deadline: base + (onFirstTurn ? first : normal),
        phase: onFirstTurn ? TURN_PHASE.FIRST : TURN_PHASE.NORMAL
    };

}

/** Outcomes, stable for logging and for tests. */
export const ABANDONMENT = {
    SETTLED: "SETTLED",
    NOT_FOUND: "NOT_FOUND",
    NOT_PLAYING: "NOT_PLAYING",
    NOT_ABANDONED: "NOT_ABANDONED",
    RECONNECTED: "RECONNECTED",
    BOTH_ABANDONED: "BOTH_ABANDONED",
    VOIDED: "VOIDED",
    // ---- CRASH-STRANDED RECOVERY (CP63) ----
    //
    // STRANDED_VOID is the success case: a match no process was
    // holding, with no resolved shot for the stale window and
    // neither player recorded as departed, voided with both
    // stakes returned. Kept distinct from VOIDED so an operator
    // can tell a double abandonment from a crash recovery.
    //
    // NOT_STRANDED is the guard doing its job, not an error: the
    // discovery hint went stale before the lock was taken.
    STRANDED_VOID: "STRANDED_VOID",
    NOT_STRANDED: "NOT_STRANDED",

    // ---- SOMEBODY ELSE GOT THERE FIRST ----
    //
    // The match is already CANCELLED, so voidMatch rolled back
    // and returned ok:true with refundedCount 0 - "it is voided",
    // not "I voided it". Those are different facts and only one
    // of them is a recovery.
    //
    // Distinct from STRANDED_VOID because conflating them
    // double-counts: two concurrent workers would each report a
    // crash recovery, inflating the one metric that exists to
    // measure how often boards are being lost, and firing the
    // terminal notification twice. Distinct from NOT_STRANDED
    // because the precondition did NOT fail - the match really
    // was stranded, and really was recovered, just not by this
    // caller.
    //
    // Mirrors ALREADY_SETTLED below: benign, expected under
    // concurrency, counted as skipped.
    ALREADY_VOIDED: "ALREADY_VOIDED",

    // ---- TOURNAMENT CANCELLATION (P1F-81 + Wave 19) ----
    //
    // TOURNAMENT_CANCELLED is the success case: both players of a
    // bracket match are past their full grace - or, Wave 19, the
    // bracket match is crash-stranded past the stale threshold -
    // the whole tournament was cancelled and every entrant
    // refunded. cancellationReason on the outcome/result says
    // which trigger fired.
    //
    // AWAITING_GRACE: both players of a bracket match have left,
    // but at least one is still inside their own grace. Nothing is
    // settled, voided or cancelled yet - the next sweep re-judges.
    //
    // TOURNAMENT_NOT_CANCELLED: the cancellation re-checked under
    // its locks and refused (a player came back, the match was
    // settled, the tournament is not running). reason2 says why.
    //
    // TOURNAMENT_ALREADY_CANCELLED: somebody else cancelled it
    // first. Benign, counted as skipped, never notified twice.
    TOURNAMENT_CANCELLED: "TOURNAMENT_CANCELLED",
    AWAITING_GRACE: "AWAITING_GRACE",
    TOURNAMENT_NOT_CANCELLED: "TOURNAMENT_NOT_CANCELLED",
    TOURNAMENT_ALREADY_CANCELLED: "TOURNAMENT_ALREADY_CANCELLED",

    AMBIGUOUS_PLAYERS: "AMBIGUOUS_PLAYERS",
    LIVE_GAME_OVER: "LIVE_GAME_OVER",
    ALREADY_SETTLED: "ALREADY_SETTLED",
    FAILED: "FAILED",

    // ---- CONNECTED-IDLE TURN TIMEOUT ----
    //
    // TIMEOUT_FORFEIT is the success case, kept distinct from
    // SETTLED so a log or a test can tell WHY a match ended.
    TIMEOUT_FORFEIT: "TIMEOUT_FORFEIT",

    // The live board is no longer on the turn this candidate was
    // discovered for. The candidate is stale and must not settle.
    TURN_ADVANCED: "TURN_ADVANCED",

    // This process is not running the match, so currentUserId is
    // unavailable and no forfeiting player can be named. After a
    // restart this is every match, which is exactly why the
    // durable stranded-match reconciliation stays authoritative.
    NOT_LIVE: "NOT_LIVE"
};

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default class MatchAbandonmentService {

    /**
     * @param {object} [deps] - injected so the whole service is
     *   testable without booting server.js.
     * @param {object} [deps.db] - anything with .query()
     * @param {Function} [deps.settleMatch] - (matchId, winnerId,
     *   options) => Promise. The EXISTING settlement path.
     * @param {Map} [deps.poolGames] - live games, for the
     *   gameOver interlock. Legitimately EMPTY after a restart,
     *   which is not by itself evidence of anything.
     * @param {object} [deps.logger]
     * @param {number} [deps.graceMs]
     * @param {number} [deps.bootGraceMs]
     * @param {Function} [deps.now] - () => ms, injectable clock.
     */
    constructor(deps = {}) {

        this.db = deps.db || pool;

        this.settleMatch =
            deps.settleMatch ||
            ((matchId, winnerId, options) =>
                MatchSettlementService.settleMatch(
                    matchId, winnerId, options
                ));

        // The double-abandonment void. Same division of labour
        // as settleMatch: this service decides WHICH match, that
        // service decides what the money does. Still zero
        // accounting in this file.
        this.voidMatch =
            deps.voidMatch ||
            ((matchId, options) =>
                MatchVoidService.voidAbandonedMatch(
                    matchId, options
                ));

        // ---- THE STRANDED SEAM, SEPARATE FROM voidMatch (CP63) ----
        //
        // A parallel injection rather than a new argument on
        // this.voidMatch above. That one is wired to
        // voidAbandonedMatch and every existing test that stubs it
        // means BOTH_ABANDONED by it; widening its contract would
        // change what those stubs are asserting. This adds a
        // second door instead of repainting the first.
        this.voidStrandedMatch =
            deps.voidStrandedMatch ||
            ((matchId, options) =>
                MatchVoidService.voidMatch({
                    ...options,
                    matchId,
                    reason: VOID_REASON.STRANDED_STALE
                }));

        // Separate from graceMs and turnTimeoutMs for the same
        // reason they are separate from each other: it measures a
        // different thing - gameplay progress, not player presence
        // - and tuning one must not move the others.
        this.strandedTimeoutMs =
            Number.isFinite(deps.strandedTimeoutMs)
                ? deps.strandedTimeoutMs
                : STRANDED_MATCH_TIMEOUT_MS;

        // Called after a successful void so the socket layer can
        // tell any returning player what happened. Injected, so
        // this service has no socket dependency of its own.
        this.onMatchVoided = deps.onMatchVoided || null;

        // The same idea for a ONE-SIDED forfeit.
        //
        // Until 17.11g the durable path settled the money and
        // told nobody: the in-memory grace timer routes through
        // settlePaidMatch, which emits pool:gameOver, but this
        // service calls MatchSettlementService directly and had
        // no way to reach a socket. A player who stayed at the
        // table through a restart got their pot and no
        // notification.
        //
        // Injected for the same reason as onMatchVoided: this
        // file must stay socket-free, and does.
        this.onMatchSettled = deps.onMatchSettled || null;

        // ---- TOURNAMENT DOUBLE ABANDONMENT (P1F-81) ----
        //
        // Same division of labour as settleMatch and voidMatch:
        // this service decides WHICH match; TournamentService owns
        // the cancellation and every refund. Injected for tests.
        // The default passes this service's own pool, so a test
        // that injects `db` keeps the whole cancellation on it.
        this.cancelTournament =
            deps.cancelTournament ||
            ((matchId, options) =>
                TournamentService.cancelForDoubleAbandonment(
                    matchId, options
                ));

        // ---- STRANDED BRACKET MATCH (Wave 19) ----
        //
        // The parallel seam for a crash-stranded bracket match,
        // mirroring cancelTournament above and voidStrandedMatch
        // beside voidMatch: a second door rather than a widened
        // contract on the first, so existing cancelTournament
        // stubs keep meaning double abandonment.
        this.cancelStrandedTournament =
            deps.cancelStrandedTournament ||
            ((matchId, options) =>
                TournamentService.cancelForStrandedMatch(
                    matchId, options
                ));

        // Called once, after the cancellation has COMMITTED, with
        // the method's result. Injected so this file stays
        // socket-free; a throw from it cannot undo the commit.
        this.onTournamentCancelled =
            deps.onTournamentCancelled || null;

        this.poolGames = deps.poolGames || new Map();
        this.logger = deps.logger || console;

        this.graceMs = Number.isFinite(deps.graceMs)
            ? deps.graceMs
            : PLAYING_DISCONNECT_GRACE_MS;

        this.bootGraceMs = Number.isFinite(deps.bootGraceMs)
            ? deps.bootGraceMs
            : PLAYING_RECONCILIATION_BOOT_GRACE_MS;

        // Separate from graceMs on purpose. They measure different
        // things - graceMs is how long a DISCONNECTED player has
        // to come back, turnTimeoutMs is how long a CONNECTED
        // player may sit on their own turn - and tuning one must
        // not silently move the other.
        this.turnTimeoutMs = Number.isFinite(deps.turnTimeoutMs)
            ? deps.turnTimeoutMs
            : TURN_TIMEOUT_MS;

        // And separate again from turnTimeoutMs, because the first
        // turn is not measuring the player's willingness to shoot -
        // it is measuring whether their client has finished loading
        // at all. See FIRST_TURN_TIMEOUT_MS.
        this.firstTurnTimeoutMs = Number.isFinite(deps.firstTurnTimeoutMs)
            ? deps.firstTurnTimeoutMs
            : FIRST_TURN_TIMEOUT_MS;

        this.now = deps.now || (() => Date.now());

        this.bootedAt = this.now();

        this.running = false;

    }

    /** True once the post-restart reconnect window has passed. */
    bootGraceElapsed() {
        return (this.now() - this.bootedAt) >= this.bootGraceMs;
    }

    // =========================================================
    // DISCOVERY
    // =========================================================

    /**
     * Stale PLAYING matches, by database state alone.
     *
     * No client input reaches this query. There is no username,
     * no socket payload, no caller-supplied winner and - on the
     * production path - no caller-supplied match id either.
     *
     * Runs OUTSIDE any transaction on purpose. A row it returns
     * may already have been settled, reconnected into, or claimed
     * by another process; that is fine, because every one of
     * those is re-checked under a lock before money moves. The
     * list is a hint.
     *
     * @param {string[]|null} onlyMatchIds - null in production.
     */
    async findAbandonedMatches(onlyMatchIds = null) {

        const scoped = Array.isArray(onlyMatchIds);

        const result = await this.db.query(
            `
            SELECT DISTINCT m.id
            FROM matches m
            JOIN match_players mp ON mp.match_id = m.id
            WHERE m.status = 'PLAYING'
            AND mp.left_at IS NOT NULL
            AND mp.left_at <
                NOW() - ($1::bigint * INTERVAL '1 millisecond')
            ${scoped ? "AND m.id = ANY($2::uuid[])" : ""}
            ORDER BY m.id
            `,
            scoped
                ? [this.graceMs, onlyMatchIds]
                : [this.graceMs]
        );

        return result.rows.map((row) => row.id);

    }

    /**
     * CRASH-STRANDED matches, by database state alone. (CP63)
     *
     * ---- WHY THIS ARM CANNOT LOOK AT poolGames ----
     *
     * That is the entire point. The other two arms are scoped to
     * what this process is holding or to a player it watched
     * leave; a crash-stranded match has neither. The only thing
     * left is what the database still knows, so this query reads
     * nothing else - which also means it works after a restart,
     * on a process that has never seen the match.
     *
     * ---- THE PREDICATE, AND WHY EACH CLAUSE IS THERE ----
     *
     *   status = 'PLAYING'
     *       still live as far as the record is concerned.
     *
     *   last_activity_at IS NOT NULL
     *       explicit, and NOT coalesced to started_at. A legacy
     *       row that predates the column has no recorded activity
     *       and cannot be aged safely: a legitimate long match is
     *       old too, and started_at cannot tell the two apart.
     *       Such rows are left alone.
     *
     *   last_activity_at < NOW() - staleMs
     *       no shot has RESOLVED in the window. Evaluated by
     *       PostgreSQL so the clock is the database's, not this
     *       process's.
     *
     *   NOT EXISTS (... left_at IS NOT NULL)
     *       neither player is recorded as having left. This is
     *       what makes this arm DISJOINT from
     *       findAbandonedMatches, which requires the opposite. A
     *       match cannot be selected by both.
     *
     * ---- MULTI-INSTANCE: AN ACCEPTED RISK, STATED PLAINLY ----
     *
     * There is no durable owner or lease in this schema, so this
     * query cannot tell "instance A is happily running this
     * match" from "nobody is". If A's activity writes were
     * failing while play continued, B could void a live game.
     *
     * Two things make that tolerable rather than reckless: the
     * threshold is far larger than any healthy match's gap, and
     * the outcome is a REFUND - a false positive ends a match and
     * returns both stakes, so nobody loses money. A durable lease
     * is the hardening path, and it needs a migration.
     *
     * Runs OUTSIDE any transaction, like the other two. The list
     * is a hint; voidMatch (1v1) or cancelForStrandedMatch
     * (bracket) re-checks every clause under its locks before
     * touching money.
     *
     * @param {string[]|null} onlyMatchIds - null in production.
     */
    async findStrandedMatches(onlyMatchIds = null) {

        const scoped = Array.isArray(onlyMatchIds);

        const result = await this.db.query(
            `
            SELECT m.id
            FROM matches m
            WHERE m.status = 'PLAYING'
            AND m.last_activity_at IS NOT NULL
            AND m.last_activity_at <
                NOW() - ($1::bigint * INTERVAL '1 millisecond')
            AND NOT EXISTS (
                SELECT 1
                FROM match_players mp
                WHERE mp.match_id = m.id
                AND mp.left_at IS NOT NULL
            )
            ${scoped ? "AND m.id = ANY($2::uuid[])" : ""}
            ORDER BY m.id
            `,
            scoped
                ? [this.strandedTimeoutMs, onlyMatchIds]
                : [this.strandedTimeoutMs]
        );

        return result.rows.map((row) => row.id);

    }

    /**
     * Refunds ONE crash-stranded match. (CP63 + Wave 19)
     *
     * Deliberately thin. It names no winner, reads no board and
     * consults no in-memory state - there is none to consult, and
     * nothing durable survives a crash that could identify a
     * winner fairly. Every precondition is re-checked inside the
     * money transaction under its locks.
     *
     * A TOURNAMENT bracket match cannot take the void: it holds
     * no match escrow, so voidMatch would refuse
     * WRONG_PLAYER_COUNT on every sweep forever while the pool
     * stayed LOCKED. It routes to whole-tournament cancellation
     * instead (the P1F-81 outcome, on the CP63 trigger). The
     * tournament_id read here is advisory routing only;
     * cancelForStrandedMatch re-proves the whole precondition -
     * PLAYING, exactly two seats, both left_at NULL, activity
     * stale, tournament IN_PROGRESS - under its own locks.
     */
    async reconcileStrandedMatch(matchId) {

        let snapshot;

        try {
            snapshot = await this._inspect(matchId);
        } catch (error) {

            this.logger.error(
                `[abandon] stranded recovery FAILED ` +
                `match=${matchId}: ${error.message} Escrows ` +
                "remain LOCKED; the next sweep will retry."
            );

            return this._outcome(matchId, ABANDONMENT.FAILED, {
                error: error.message
            });

        }

        if (snapshot && snapshot.tournamentId) {

            // Same GAMEOVER INTERLOCK as the tournament branch of
            // reconcileMatch: a game this process has already
            // decided belongs to normal settlement, never to a
            // cancellation. (A gameOver board SNAPSHOT is a
            // different thing and stays fail-closed: nothing here
            // settles from it, the refund proceeds.)
            const decided = this.poolGames.get(matchId);

            if (
                decided && decided.rules &&
                decided.rules.gameOver === true
            ) {
                return this._outcome(
                    matchId, ABANDONMENT.LIVE_GAME_OVER, {
                        tournamentId: snapshot.tournamentId
                    }
                );
            }

            return this._cancelTournament(
                matchId,
                snapshot.tournamentId,
                snapshot.players,
                "STRANDED"
            );

        }

        try {

            const outcome = await this.voidStrandedMatch(matchId, {
                staleMs: this.strandedTimeoutMs
            });

            if (!outcome || outcome.ok !== true) {

                // Not a failure. The row was a hint and the hint
                // went stale: a shot landed, a player's socket
                // dropped, or settlement won the race. All three
                // are the guard working.
                return this._outcome(
                    matchId,
                    ABANDONMENT.NOT_STRANDED,
                    { detail: outcome ? outcome.reason : "no result" }
                );

            }

            // ---- ok:true IS NOT THE SAME AS "I VOIDED IT" ----
            //
            // voidMatch answers ok:true for BOTH "I just voided
            // this" and "this was already voided". The second is
            // what a concurrent worker sees after losing the race
            // for the match row lock: it wakes, finds CANCELLED,
            // rolls back and moves no money at all
            // (refundedCount 0).
            //
            // Reporting that as a recovery would double-count the
            // sweep summary and fire the terminal notification a
            // second time, while the [void] log line - printed
            // only after a real COMMIT - stayed silent. Counters
            // and logs would then disagree about the same event.
            if (outcome.reason === VOID_RESULT.ALREADY_VOIDED) {

                return this._outcome(
                    matchId,
                    ABANDONMENT.ALREADY_VOIDED,
                    { outcome }
                );

            }

            if (this.onMatchVoided) {

                try {
                    await this.onMatchVoided(matchId, outcome);
                } catch (error) {
                    this.logger.error(
                        "[abandon] stranded void notification " +
                        `failed match=${matchId}: ${error.message}`
                    );
                }

            }

            return this._outcome(
                matchId, ABANDONMENT.STRANDED_VOID, { outcome }
            );

        } catch (error) {

            this.logger.error(
                `[abandon] stranded recovery FAILED ` +
                `match=${matchId}: ${error.message} Escrows ` +
                "remain LOCKED; the next sweep will retry."
            );

            return this._outcome(matchId, ABANDONMENT.FAILED, {
                error: error.message
            });

        }

    }

    /**
     * Live matches whose CURRENT player has sat idle too long.
     *
     * ---- WHY THIS STARTS FROM poolGames AND NOT FROM SQL ----
     *
     * Whose turn it is exists only in the in-memory
     * PoolMatchState. It is not a column, and deliberately does
     * not become one: persisting it would mean writing a row on
     * every turn change purely to serve this sweep, and would
     * still be a stale copy of the authority rather than the
     * authority itself.
     *
     * So the candidate set is bounded by the matches THIS process
     * is actually running. That is not a limitation to work
     * around - it is the correct scope. A connected player is by
     * definition on a socket this process owns, and a match this
     * process does not hold is one where no forfeiting player can
     * be named at all.
     *
     * ---- ONE QUERY, NOT ONE PER MATCH ----
     *
     * The in-memory filter runs first and is free; the database is
     * then asked once, for the surviving ids together. A table
     * with a thousand live matches costs one query, not a
     * thousand, and an idle process with none costs zero.
     *
     * @param {string[]|null} onlyMatchIds - null in production.
     * @returns {Promise<Array<{matchId: string, currentUserId: string}>>}
     */
    async findIdleTurnCandidates(onlyMatchIds = null) {

        const scoped = Array.isArray(onlyMatchIds);
        const allowed = scoped ? new Set(onlyMatchIds) : null;

        // ---- IN-MEMORY PREFILTER ----
        const turnOwner = new Map();

        for (const [matchId, game] of this.poolGames.entries()) {

            if (scoped && !allowed.has(matchId)) {
                continue;
            }

            if (!game || !game.rules) {
                continue;
            }

            // A decided board is not idle, it is finished. The
            // same interlock reconcileMatch applies.
            if (game.rules.gameOver === true) {
                continue;
            }

            // Mid-shot is not idle either: the player acted, the
            // simulation simply has not returned yet.
            if (game.shotInProgress === true) {
                continue;
            }

            const currentUserId = game.currentUserId;

            if (!currentUserId) {
                continue;
            }

            turnOwner.set(matchId, currentUserId);

        }

        if (turnOwner.size === 0) {
            return [];
        }

        // ---- DURABLE FILTER ----
        //
        // COALESCE mirrors the stranded-match reconciliation: a
        // match that has had no shot resolved yet falls back to
        // started_at rather than reading as infinitely idle.
        //
        // The NOT EXISTS is what makes this path DISJOINT from
        // disconnect abandonment. If either seat has left_at set,
        // that match belongs to the disconnect-grace mechanism and
        // this sweep must not touch it - not "should not race
        // it", must not see it at all.
        //
        // ---- AND WHY THE TIMEOUT IS A CASE, NOT A CONSTANT ----
        //
        // The first turn gets the longer window, because the clock
        // starts when the SECOND player's READY lands, which does
        // not wait for either player's 3D scene to exist. See
        // FIRST_TURN_TIMEOUT_MS.
        //
        // "First turn" is read straight out of the columns already
        // there: MatchService writes started_at and last_activity_at
        // in one statement, and NOW() is transaction time, so while
        // they are still equal no shot has resolved. IS NULL is
        // carried alongside for the same reason COALESCE is - the
        // pre-CP44 rows that predate last_activity_at must not read
        // as though a shot had already happened.
        //
        // is_first_turn comes back to the caller so the settlement
        // guard re-checks against the SAME window this sweep used,
        // rather than assuming 30s.
        const result = await this.db.query(
            `
            SELECT
                m.id,
                (m.last_activity_at IS NULL
                 OR m.last_activity_at = m.started_at) AS is_first_turn
            FROM matches m
            WHERE m.id = ANY($1::uuid[])
            AND m.status = 'PLAYING'
            AND COALESCE(m.last_activity_at, m.started_at) <
                NOW() - (
                    CASE
                        WHEN m.last_activity_at IS NULL
                          OR m.last_activity_at = m.started_at
                        THEN $3::bigint
                        ELSE $2::bigint
                    END * INTERVAL '1 millisecond'
                )
            AND NOT EXISTS (
                SELECT 1
                FROM match_players mp
                WHERE mp.match_id = m.id
                AND mp.left_at IS NOT NULL
            )
            ORDER BY m.id
            `,
            [
                [...turnOwner.keys()],
                this.turnTimeoutMs,
                this.firstTurnTimeoutMs
            ]
        );

        return result.rows.map((row) => ({
            matchId: row.id,
            currentUserId: turnOwner.get(row.id),
            isFirstTurn: row.is_first_turn === true
        }));

    }

    /**
     * Forfeits one connected-idle turn, through the one money
     * path.
     *
     * `currentUserId` is passed in rather than re-read because the
     * caller captured it in the same pass that produced the
     * candidate. It is re-checked here against the live board, and
     * re-checked AGAIN inside settleMatch's transaction by
     * requireIdleSince - which is the check that actually decides.
     */
    async reconcileIdleTurn(matchId, currentUserId, isFirstTurn = false) {

        const live = this.poolGames.get(matchId);

        if (!live || !live.rules) {
            return this._outcome(matchId, ABANDONMENT.NOT_LIVE);
        }

        if (live.rules.gameOver === true) {
            return this._outcome(matchId, ABANDONMENT.LIVE_GAME_OVER);
        }

        // ---- FIRST STALE-TURN GATE ----
        //
        // Advisory, like everything before the transaction. If the
        // idle player shot between discovery and now, the board
        // has moved on and this candidate describes a turn that no
        // longer exists.
        if (live.currentUserId !== currentUserId) {
            return this._outcome(matchId, ABANDONMENT.TURN_ADVANCED);
        }

        const snapshot = await this._inspect(matchId);

        if (!snapshot) {
            return this._outcome(matchId, ABANDONMENT.NOT_FOUND);
        }

        if (snapshot.status !== "PLAYING") {
            return this._outcome(matchId, ABANDONMENT.NOT_PLAYING);
        }

        // Identity comes from the database, never from the caller
        // and never from a socket - the same rule reconcileMatch
        // follows. currentUserId only selects WHICH participant
        // forfeits; it cannot introduce one.
        const loser = snapshot.players.find(
            (p) => p.user_id === currentUserId
        );

        if (!loser) {
            return this._outcome(
                matchId, ABANDONMENT.AMBIGUOUS_PLAYERS
            );
        }

        const winner = snapshot.players.find(
            (p) => p.user_id !== currentUserId
        );

        if (!winner || !winner.user_id) {
            return this._outcome(
                matchId, ABANDONMENT.AMBIGUOUS_PLAYERS
            );
        }

        try {

            const outcome = await this.settleMatch(
                matchId,
                winner.user_id,
                {
                    requireIdleSince: {
                        userId: currentUserId,
                        // The SAME window the candidate query used.
                        // If discovery allowed 90s because this was
                        // the opening turn, the transactional guard
                        // must not then re-check against 30s and
                        // wave through a match the sweep would never
                        // have selected.
                        timeoutMs: isFirstTurn
                            ? this.firstTurnTimeoutMs
                            : this.turnTimeoutMs
                    }
                }
            );

            this.logger.log(
                `[abandon] match=${matchId} timeout forfeit: ` +
                `${currentUserId} idle, ${winner.user_id} wins.`
            );

            if (this.onMatchSettled) {
                try {
                    this.onMatchSettled(
                        matchId, winner.user_id, outcome
                    );
                } catch (error) {
                    this.logger.error(
                        "[abandon] onMatchSettled threw: " +
                        error.message
                    );
                }
            }

            return this._outcome(
                matchId,
                ABANDONMENT.TIMEOUT_FORFEIT,
                {
                    winnerId: winner.user_id,
                    loserId: currentUserId
                }
            );

        } catch (error) {

            // A refusal is the SYSTEM WORKING. requireIdleSince
            // rejects a candidate whose turn advanced, and the
            // status guard rejects one already decided. Neither is
            // a failure of this sweep, and neither must be retried
            // into existence.
            if (/already/i.test(error.message)) {
                return this._outcome(
                    matchId, ABANDONMENT.ALREADY_SETTLED
                );
            }

            if (/no longer idle|not a participant/i
                .test(error.message)) {
                return this._outcome(
                    matchId, ABANDONMENT.TURN_ADVANCED
                );
            }

            this.logger.error(
                `[abandon] timeout forfeit FAILED ` +
                `match=${matchId}: ${error.message}`
            );

            return this._outcome(
                matchId,
                ABANDONMENT.FAILED,
                { error: error.message }
            );

        }

    }

    /**
     * Everything needed to judge one match, read together.
     *
     * left_at staleness is computed by PostgreSQL against NOW(),
     * not in JavaScript against a clock that may disagree with
     * the database's.
     */
    async _inspect(matchId) {

        const match = await this.db.query(
            "SELECT id, status, tournament_id FROM matches " +
            "WHERE id = $1",
            [matchId]
        );

        if (match.rows.length === 0) {
            return null;
        }

        // P1F-81: tournament_id travels with the seats, so a
        // bracket match can be routed to tournament cancellation
        // rather than the two-escrow void. NULL for a 1v1 match.
        const players = await this.db.query(
            `
            SELECT
                mp.user_id,
                mp.seat_number,
                mp.left_at,
                (
                    mp.left_at IS NOT NULL
                    AND mp.left_at <
                        NOW() - ($2::bigint *
                                 INTERVAL '1 millisecond')
                ) AS stale,
                m.tournament_id
            FROM match_players mp
            JOIN matches m ON m.id = mp.match_id
            WHERE mp.match_id = $1
            ORDER BY mp.seat_number ASC
            `,
            [matchId, this.graceMs]
        );

        // From the match row itself, so routing still sees the
        // tournament when the seat rows are missing or malformed
        // (the cancellation then refuses WRONG_PLAYER_COUNT under
        // its locks instead of the match falling to the void).
        const tournamentId =
            match.rows[0].tournament_id ??
            (players.rows.length > 0
                ? (players.rows[0].tournament_id ?? null)
                : null);

        return {
            matchId,
            status: match.rows[0].status,
            tournamentId,
            players: players.rows
        };

    }

    // =========================================================
    // ONE MATCH
    // =========================================================

    /**
     * Judges and, if warranted, forfeits a single match.
     *
     * Every identity here comes from the database. Nothing is
     * accepted from a caller except the match id, and on the
     * production path even that came from findAbandonedMatches.
     */
    async reconcileMatch(matchId) {

        // ---- PRESENCE SERIALISATION (double-abandonment race) ----
        //
        // The inspect below and the settle/void it decides are
        // two steps, and a presence write landing between them
        // used to change the facts under the decision: one seat
        // stale and the other present at inspect time, the
        // other seat disconnecting before settleMatch took its
        // seat lock, and the forfeit then paid a winner who had
        // also abandoned - the exact "last to leave wins"
        // outcome CP536 forbids. The settlement guard re-reads
        // only the LOSER's left_at, so nothing downstream
        // caught it.
        //
        // Holding the per-match presence advisory lock across
        // inspect + decision + money call serialises the two:
        // recordPlayerLeft takes the same lock
        // (playerPresence.js), so a departure either commits
        // before the inspect - and both-departed voids - or
        // waits until the outcome is terminal, where its
        // PLAYING guard updates nothing. Two concurrent sweeps
        // of the same match serialise the same way, so the
        // outcome and its notification are exactly-once, not
        // merely the money. A reconnect takes no lock and is
        // unchanged: it still wins until the money
        // transaction's seat lock, whose guard refuses.
        //
        // A db without connect() is a unit-test stub: it has no
        // concurrent presence writes to serialise against, so
        // the decision runs unlocked there. Production always
        // passes the real pool.
        if (!matchId || typeof this.db.connect !== "function") {
            return this.#reconcileMatch(matchId);
        }

        const client = await this.db.connect();
        let locked = false;

        try {

            await client.query(
                "SELECT pg_advisory_lock(hashtext($1))",
                [matchPresenceLockKey(matchId)]
            );
            locked = true;

            return await this.#reconcileMatch(matchId);

        } finally {

            if (locked) {

                try {

                    await client.query(
                        "SELECT pg_advisory_unlock(hashtext($1))",
                        [matchPresenceLockKey(matchId)]
                    );
                    client.release();

                } catch {

                    // Never return a client that may still hold
                    // the lock to the pool.
                    client.release(true);

                }

            } else {

                client.release();

            }

        }

    }

    async #reconcileMatch(matchId) {

        const snapshot = await this._inspect(matchId);

        if (!snapshot) {
            return this._outcome(matchId, ABANDONMENT.NOT_FOUND);
        }

        if (snapshot.status !== "PLAYING") {
            // A concurrent sweep that lost the presence lock
            // inspects only after the winner committed, so it
            // lands here rather than in the money transaction.
            // Name the terminal outcome it lost to - CANCELLED
            // is the void's terminal status - instead of a
            // generic NOT_PLAYING that reads like a refusal.
            return this._outcome(
                matchId,
                snapshot.status === "FINISHED"
                    ? ABANDONMENT.ALREADY_SETTLED
                    : snapshot.status === "CANCELLED"
                        ? ABANDONMENT.ALREADY_VOIDED
                        : ABANDONMENT.NOT_PLAYING,
                { status: snapshot.status }
            );
        }

        // A 1v1 with anything other than two seats is a data
        // problem. Refuse rather than guess.
        if (snapshot.players.length !== 2) {
            this.logger.error(
                `[abandon] match=${matchId} has ` +
                `${snapshot.players.length} players - refusing ` +
                "to derive a winner."
            );
            return this._outcome(
                matchId, ABANDONMENT.AMBIGUOUS_PLAYERS
            );
        }

        const stale = snapshot.players.filter((p) => p.stale);

        if (stale.length === 0) {
            // Either nobody left, or they left recently enough to
            // still be inside their grace period. Both mean the
            // match is not abandoned.
            return this._outcome(
                matchId, ABANDONMENT.NOT_ABANDONED
            );
        }

        // ---- TOURNAMENT BRACKET MATCH, BOTH PLAYERS GONE (P1F-81) ----
        //
        // A bracket match carries no match escrow, so the two-escrow
        // void below can never succeed for it (P1F-76). The decision
        // is to cancel the whole tournament and refund every entrant
        // - but only once BOTH players are past their own full
        // grace. One stale and one still inside its grace is not a
        // decision point: nothing is settled, voided or cancelled,
        // and the next sweep judges again.
        //
        // Exactly one departed seat falls through to the ordinary
        // one-sided forfeit further down, unchanged.
        if (snapshot.tournamentId) {

            const departedSeats = snapshot.players.filter(
                (p) => p.left_at !== null && p.left_at !== undefined
            );

            if (stale.length === 2 || departedSeats.length === 2) {

                // Same GAMEOVER INTERLOCK as below: a game this
                // process has already decided belongs to normal
                // settlement, never to a cancellation.
                const decided = this.poolGames.get(matchId);

                if (
                    decided && decided.rules &&
                    decided.rules.gameOver === true
                ) {
                    return this._outcome(
                        matchId, ABANDONMENT.LIVE_GAME_OVER
                    );
                }

                if (stale.length === 2) {
                    return this._cancelTournament(
                        matchId, snapshot.tournamentId, stale
                    );
                }

                return this._outcome(
                    matchId,
                    ABANDONMENT.AWAITING_GRACE,
                    {
                        tournamentId: snapshot.tournamentId,
                        stale: stale.length,
                        departed: departedSeats.length
                    }
                );

            }

        }

        // ---- BOTH PLAYERS GONE ----
        //
        // Never settled. There is no winner to derive, and
        // picking one from disconnect order would be inventing a
        // policy out of scheduler timing. The product decision
        // (17.11d) is VOID + REFUND BOTH, which is a different
        // operation with different accounting - delegated, like
        // settlement, rather than implemented here.
        if (stale.length === 2) {
            return this._void(matchId, stale);
        }

        // ---- BOTH GONE, ONE STILL INSIDE ITS GRACE (CP536) ----
        //
        // One seat is stale and the other has ALSO left (left_at
        // set) but recently enough that its own grace period has
        // not run out. Both players are disconnected at this
        // decision point, so this is the same BOTH_ABANDONED void
        // + refund as above - NOT a forfeit to an absent opponent
        // merely because they dropped second.
        //
        // graceMs 0 makes MatchVoidService re-verify, inside its
        // own transaction under the match and player row locks,
        // that BOTH left_at are set (left_at < NOW()). A genuine
        // reconnect clears left_at and blocks on that lock, so a
        // player who came back makes the void refuse
        // (NOT_BOTH_ABANDONED) and the next sweep re-judges the
        // match as an ordinary forfeit. No new money path: the
        // same _void, the same voidMatch, the same refund.
        const departed = snapshot.players.filter(
            (p) => p.left_at !== null && p.left_at !== undefined
        );

        if (departed.length === 2) {

            // Same GAMEOVER INTERLOCK the forfeit branch below
            // applies: a game this process has already decided
            // belongs to normal settlement, and a void must not
            // race it to the escrow.
            const decided = this.poolGames.get(matchId);

            if (
                decided && decided.rules &&
                decided.rules.gameOver === true
            ) {
                return this._outcome(
                    matchId, ABANDONMENT.LIVE_GAME_OVER
                );
            }

            return this._void(matchId, departed, { graceMs: 0 });

        }

        const loserId = stale[0].user_id;

        const winner = snapshot.players.find(
            (p) => p.user_id !== loserId
        );

        if (!winner || !winner.user_id) {
            return this._outcome(
                matchId, ABANDONMENT.AMBIGUOUS_PLAYERS
            );
        }

        // ---- GAMEOVER INTERLOCK ----
        //
        // Only meaningful when this process is the one running
        // the match. After a restart poolGames is empty, and its
        // emptiness proves NOTHING - it must not be read as
        // "no game over happened". The database side of the same
        // question is matches.status, already checked above: a
        // decided match is FINISHED, and settleMatch refuses it
        // again under its own lock. No database gameOver flag is
        // invented here.
        const live = this.poolGames.get(matchId);

        if (live && live.rules && live.rules.gameOver === true) {
            return this._outcome(
                matchId, ABANDONMENT.LIVE_GAME_OVER
            );
        }

        // ---- SETTLE, THROUGH THE ONE MONEY PATH ----
        //
        // requireAbandonedBy re-reads left_at inside settleMatch's
        // own transaction, under the match row lock it is already
        // holding. Everything checked above is advisory; that is
        // the check that decides. If the player reconnected in
        // the meantime, settlement refuses and nothing moves.
        try {

            const outcome = await this.settleMatch(
                matchId,
                winner.user_id,
                {
                    requireAbandonedBy: {
                        userId: loserId,
                        graceMs: this.graceMs
                    }
                }
            );

            this.logger.log(
                `[abandon] match=${matchId} forfeited: ` +
                `${loserId} abandoned, ${winner.user_id} wins.`
            );

            // ---- NOTIFY, and ONLY from here ----
            //
            // Reached only when settleMatch RESOLVED, which means
            // its transaction committed. Every other outcome -
            // ALREADY_SETTLED, RECONNECTED, NOT_ABANDONED,
            // AMBIGUOUS_PLAYERS, LIVE_GAME_OVER, FAILED, VOIDED -
            // returns from a different branch and never reaches
            // this line. That placement is what makes the
            // notification exactly-once:
            //
            //   * a losing concurrent sweep throws "already
            //     FINISHED" from settleMatch and lands in the
            //     catch below, returning ALREADY_SETTLED
            //   * a repeated sweep never rediscovers the match,
            //     because findAbandonedMatches filters
            //     status = 'PLAYING'
            //   * a player who came back is refused by
            //     requireAbandonedBy inside settleMatch's own
            //     transaction
            //
            // The callback is isolated: it runs AFTER the money
            // is committed, so a throw from it cannot roll
            // anything back, and swallowing it is correct -
            // failing to deliver a notification must not turn a
            // successful settlement into a reported failure.
            if (typeof this.onMatchSettled === "function") {

                try {

                    this.onMatchSettled(
                        matchId, winner.user_id, outcome
                    );

                } catch (error) {

                    this.logger.error(
                        "[abandon] settlement notification " +
                        `failed for match=${matchId}: ` +
                        error.message +
                        " The settlement itself is committed."
                    );

                }

            }

            return this._outcome(matchId, ABANDONMENT.SETTLED, {
                winnerId: winner.user_id,
                loserId,
                outcome
            });

        } catch (error) {

            const message = error.message || "";

            // The player came back between discovery and the
            // lock. Working as designed, not a fault.
            if (/no longer abandoned/i.test(message)) {
                return this._outcome(
                    matchId, ABANDONMENT.RECONNECTED
                );
            }

            // Someone else - the in-memory timer, a normal game
            // over, another process - got there first.
            if (/already/i.test(message)) {
                return this._outcome(
                    matchId, ABANDONMENT.ALREADY_SETTLED
                );
            }

            this.logger.error(
                `[abandon] forfeit FAILED match=${matchId}: ` +
                message + " Escrows remain LOCKED; the next " +
                "sweep will retry."
            );

            return this._outcome(matchId, ABANDONMENT.FAILED, {
                error: message
            });

        }

    }

    // =========================================================
    // SWEEPS
    // =========================================================

    /**
     * The production sweep. UNSCOPED, every stale PLAYING match.
     *
     * The scope argument is not read from any options object, so
     * nothing can narrow this by smuggling in a field.
     */
    async reapAbandonedMatches() {
        return this.#sweep(null);
    }

    /**
     * Startup reconciliation.
     *
     * Refuses to do anything until the boot grace has elapsed.
     * Immediately after a restart every PLAYING match looks
     * abandoned from this process's point of view, and acting on
     * that would forfeit healthy games whose only crime was being
     * live when the server went down.
     */
    async reconcilePlayingMatches() {

        if (!this.bootGraceElapsed()) {

            const waited = this.now() - this.bootedAt;

            this.logger.log(
                "[abandon] boot grace not elapsed " +
                `(${waited}ms of ${this.bootGraceMs}ms) - ` +
                "reconciliation deferred."
            );

            return {
                skipped: true,
                reason: "BOOT_GRACE",
                waitedMs: waited,
                examined: 0,
                settled: 0
            };

        }

        return this.#sweep(null);

    }

    // ---- TEST-ONLY SCOPED ENTRY POINT ----------------------
    //
    // Same reasoning, and the same four barriers, as
    // MatchmakingService.__reapOnlyTheseMatchIdsForTests: this is
    // a money-moving sweep and a test must never be able to run
    // it across the developer's real rows.
    //
    //   1. Not referenced by server.js or any route.
    //   2. The scope is a positional argument, not an options
    //      field, so it cannot arrive via a spread request body.
    //   3. Throws when NODE_ENV === "production".
    //   4. Throws unless given a non-empty array of well-formed
    //      uuids. No default, no fall-through: an absent, empty
    //      or malformed list is an error, never a full sweep.
    //
    // The scope is an additional AND on the discovery query, so
    // it can only REMOVE candidates. A fresh, reconnected or
    // non-PLAYING fixture stays safe even when named explicitly.
    async __reapOnlyTheseMatchIdsForTests(matchIds) {

        if (process.env.NODE_ENV === "production") {
            throw new Error(
                "__reapOnlyTheseMatchIdsForTests is a test-only " +
                "entry point and must never run in production."
            );
        }

        if (!Array.isArray(matchIds) || matchIds.length === 0) {
            throw new Error(
                "__reapOnlyTheseMatchIdsForTests requires an " +
                "explicit non-empty array of match ids. It does " +
                "NOT fall back to an unscoped sweep."
            );
        }

        for (const id of matchIds) {
            if (typeof id !== "string" || !UUID_RE.test(id)) {
                throw new Error(
                    "__reapOnlyTheseMatchIdsForTests: not a " +
                    "uuid: " + String(id)
                );
            }
        }

        return this.#sweep(matchIds);

    }

    /**
     * The one sweep implementation. Candidates are discovered
     * without locks and processed ONE AT A TIME, so a large
     * backlog cannot open a connection per match and one bad
     * match cannot stop the others.
     */
    async #sweep(onlyMatchIds) {

        const summary = {
            scoped: Array.isArray(onlyMatchIds),
            examined: 0,
            settled: 0,
            voided: 0,
            skipped: 0,
            bothAbandoned: 0,

            // Counted separately from `settled` as well as inside
            // it: a caller that only wants "did money move" reads
            // settled, one that wants "why" reads this.
            timedOut: 0,

            // Same idea for crash recovery: counted inside
            // `voided` because a refund really did happen, and
            // separately here so "the server lost a board" is
            // visible without parsing outcomes. (CP63)
            //
            // Wave 19 semantics: `stranded` counts stranded
            // RECOVERIES - a stranded 1v1 void AND a stranded
            // bracket tournament cancellation. The latter is not
            // counted in `voided` (no match escrow was voided;
            // the pool was refunded), it is counted in
            // `tournamentCancelled` below as well.
            stranded: 0,

            // P1F-81 + Wave 19: whole tournaments cancelled
            // because both players of a bracket match abandoned
            // it, or because a bracket match was crash-stranded.
            tournamentCancelled: 0,

            failed: 0,
            outcomes: []
        };

        let candidates;

        try {
            candidates =
                await this.findAbandonedMatches(onlyMatchIds);
        } catch (error) {
            this.logger.error(
                "[abandon] discovery failed: " + error.message
            );
            summary.failed += 1;
            return summary;
        }

        for (const matchId of candidates) {

            summary.examined += 1;

            let result;

            try {
                result = await this.reconcileMatch(matchId);
            } catch (error) {
                summary.failed += 1;
                this.logger.error(
                    `[abandon] unexpected error match=${matchId}: ` +
                    error.message
                );
                continue;
            }

            summary.outcomes.push(result);

            if (result.reason === ABANDONMENT.SETTLED) {
                summary.settled += 1;
            } else if (result.reason === ABANDONMENT.VOIDED) {
                summary.voided += 1;
            } else if (
                result.reason === ABANDONMENT.BOTH_ABANDONED
            ) {
                summary.bothAbandoned += 1;
            } else if (
                result.reason === ABANDONMENT.TOURNAMENT_CANCELLED
            ) {
                summary.tournamentCancelled += 1;
            } else if (result.reason === ABANDONMENT.FAILED) {
                summary.failed += 1;
            } else {
                summary.skipped += 1;
            }

        }

        // =====================================================
        // SECOND PASS - CONNECTED-IDLE TURN TIMEOUT
        // =====================================================
        //
        // Same sweep, same cadence, same process. A second
        // scheduler would double the rate at which this file can
        // move money for no benefit, and the money path deserves
        // exactly one.
        //
        // Runs AFTER the disconnect pass on purpose. If a match
        // qualifies for both - which findIdleTurnCandidates
        // already prevents via its NOT EXISTS on left_at - the
        // disconnect mechanism has priority, because it is the
        // one with a durable signal.
        //
        // Discovery failure here must not discard the disconnect
        // results already accumulated above, so it is caught and
        // counted rather than returned.
        let idle = [];

        try {
            idle = await this.findIdleTurnCandidates(onlyMatchIds);
        } catch (error) {
            this.logger.error(
                "[abandon] idle-turn discovery failed: " +
                error.message
            );
            summary.failed += 1;
        }

        for (const candidate of idle) {

            summary.examined += 1;

            let result;

            try {
                result = await this.reconcileIdleTurn(
                    candidate.matchId,
                    candidate.currentUserId,
                    candidate.isFirstTurn === true
                );
            } catch (error) {
                summary.failed += 1;
                this.logger.error(
                    "[abandon] unexpected idle-turn error " +
                    `match=${candidate.matchId}: ${error.message}`
                );
                continue;
            }

            summary.outcomes.push(result);

            if (result.reason === ABANDONMENT.TIMEOUT_FORFEIT) {
                summary.timedOut += 1;
                summary.settled += 1;
            } else if (result.reason === ABANDONMENT.FAILED) {
                summary.failed += 1;
            } else {
                summary.skipped += 1;
            }

        }

        // =====================================================
        // THIRD PASS - CRASH-STRANDED RECOVERY (CP63)
        // =====================================================
        //
        // Same sweep, same interval, same process. No new timer:
        // the money path gets exactly one scheduler, and this arm
        // is one more query inside the pass that already exists.
        //
        // Runs LAST on purpose. The two arms above both have a
        // stronger signal than this one - a player this process
        // watched leave, or a board it is actually holding - and
        // either can name a forfeit winner. This arm can only
        // refund, so it should never pre-empt a mechanism that
        // could resolve the match properly.
        //
        // It cannot collide with them anyway: the disconnect arm
        // requires left_at IS NOT NULL and this one requires the
        // opposite, and the idle arm requires a live board this
        // process holds while this one is for matches nobody
        // holds. Disjoint by predicate, not by ordering.
        //
        // Discovery failure is counted, not returned, so it
        // cannot discard the results of the two passes above.
        let stranded = [];

        try {
            stranded = await this.findStrandedMatches(onlyMatchIds);
        } catch (error) {
            this.logger.error(
                "[abandon] stranded discovery failed: " +
                error.message
            );
            summary.failed += 1;
        }

        for (const matchId of stranded) {

            summary.examined += 1;

            let result;

            try {
                result = await this.reconcileStrandedMatch(matchId);
            } catch (error) {
                summary.failed += 1;
                this.logger.error(
                    "[abandon] unexpected stranded error " +
                    `match=${matchId}: ${error.message}`
                );
                continue;
            }

            summary.outcomes.push(result);

            if (result.reason === ABANDONMENT.STRANDED_VOID) {

                // Counted in BOTH: `voided` so existing money
                // reporting stays complete, and `stranded` so a
                // crash recovery is distinguishable from a double
                // abandonment without parsing outcomes.
                summary.voided += 1;
                summary.stranded += 1;

            } else if (
                result.reason === ABANDONMENT.TOURNAMENT_CANCELLED
            ) {

                // Wave 19: a stranded bracket recovery. Counted
                // in `tournamentCancelled` (the money outcome)
                // and in `stranded` (the trigger), NOT in
                // `voided` - no match escrow was voided.
                summary.tournamentCancelled += 1;
                summary.stranded += 1;

            } else if (result.reason === ABANDONMENT.FAILED) {
                summary.failed += 1;
            } else {
                summary.skipped += 1;
            }

        }

        return summary;

    }

    /**
     * Both players abandoned: void the match and return both
     * stakes.
     *
     * Delegated in full. This method chooses nothing about the
     * money - not the amounts, not the recipients, not the order.
     * MatchVoidService re-verifies every precondition inside its
     * own transaction under the match row lock, so everything
     * decided above is advisory and a reconnect between here and
     * there causes a refusal, not a wrong refund.
     */
    async _void(matchId, stalePlayers, options = {}) {

        // CP536: callers may narrow the staleness the void
        // transaction re-checks. Default unchanged: this.graceMs
        // (both seats past their grace). 0 means "both currently
        // disconnected", still re-verified under the row lock.
        const graceMs = Number.isFinite(options.graceMs)
            ? options.graceMs
            : this.graceMs;

        this.logger.warn(
            `[abandon] match=${matchId}: BOTH players abandoned ` +
            "- voiding and refunding both stakes."
        );

        try {

            const result = await this.voidMatch(matchId, {
                graceMs
            });

            if (!result || result.ok !== true) {

                // Refused, not failed: somebody came back, or
                // another worker got there first.
                return this._outcome(
                    matchId,
                    ABANDONMENT.BOTH_ABANDONED,
                    {
                        voided: false,
                        reason2: result ? result.reason : "NO_RESULT",
                        players: stalePlayers.map((p) => p.user_id)
                    }
                );

            }

            // ---- THE SAME ok:true AMBIGUITY (CP63) ----
            //
            // Pre-existing, and latent rather than observed: this
            // branch has always read ok:true as "I voided it",
            // when voidMatch also answers ok:true for "this was
            // already voided" - refundedCount 0, no money moved,
            // rolled back. A second worker, or a re-entrant call,
            // was therefore reported as a fresh VOIDED and fired
            // the terminal notification again.
            //
            // Never surfaced here because no existing test runs
            // two workers or re-enters this path; the stranded
            // arm's concurrency test found it. Corrected in the
            // same shape, so both reasons classify identically.
            //
            // The void TRANSACTION is untouched - this only
            // changes what is reported about it.
            if (result.reason === VOID_RESULT.ALREADY_VOIDED) {

                return this._outcome(
                    matchId,
                    ABANDONMENT.ALREADY_VOIDED,
                    {
                        voided: false,
                        players: stalePlayers.map((p) => p.user_id)
                    }
                );

            }

            // Tell the socket layer, if one is attached. Failure
            // here must never undo a committed refund.
            if (typeof this.onMatchVoided === "function") {
                try {
                    this.onMatchVoided(matchId);
                } catch (error) {
                    this.logger.error(
                        "[abandon] void notification failed for " +
                        `match=${matchId}: ${error.message}`
                    );
                }
            }

            return this._outcome(matchId, ABANDONMENT.VOIDED, {
                refundedCount: result.refundedCount,
                refundedAmount: result.refundedAmount,
                players: result.players
            });

        } catch (error) {

            this.logger.error(
                `[abandon] void FAILED match=${matchId}: ` +
                error.message + " Escrows remain LOCKED; the " +
                "next sweep will retry."
            );

            return this._outcome(matchId, ABANDONMENT.FAILED, {
                error: error.message
            });

        }

    }

    /**
     * A tournament bracket match cannot resolve - both players
     * past their full grace (P1F-81), or crash-stranded past the
     * stale threshold (Wave 19): cancel the tournament and refund
     * every entrant.
     *
     * Delegated in full, like _void. TournamentService re-checks
     * every precondition - the match still PLAYING, the trigger's
     * seat/activity condition, the tournament IN_PROGRESS - inside
     * its own transaction under its own locks, so everything
     * decided above is advisory. A reconnect between here and
     * there produces a refusal, not a wrong refund.
     *
     * Notified ONLY on a fresh, committed cancellation. A refusal
     * or a repeat notifies nobody, so a second sweep or a second
     * process can never announce the same cancellation twice.
     *
     * @param {string} [trigger] - "BOTH_ABANDONED" (default, the
     *   P1F-81 path, unchanged) or "STRANDED" (Wave 19).
     */
    async _cancelTournament(
        matchId, tournamentId, stalePlayers, trigger = "BOTH_ABANDONED"
    ) {

        const stranded = trigger === "STRANDED";

        this.logger.warn(
            stranded
                ? `[abandon] match=${matchId}: bracket match of ` +
                  `tournament=${tournamentId} is crash-stranded - ` +
                  "cancelling the tournament and refunding every " +
                  "entrant."
                : `[abandon] match=${matchId}: BOTH players ` +
                  "abandoned a bracket match of " +
                  `tournament=${tournamentId} - cancelling the ` +
                  "tournament and refunding every entrant."
        );

        let result;

        try {

            result = stranded
                ? await this.cancelStrandedTournament(matchId, {
                    staleMs: this.strandedTimeoutMs,
                    db: this.db
                })
                : await this.cancelTournament(matchId, {
                    graceMs: this.graceMs,
                    db: this.db
                });

        } catch (error) {

            this.logger.error(
                `[abandon] tournament cancellation FAILED ` +
                `match=${matchId} tournament=${tournamentId}: ` +
                error.message + " Nothing was committed; the next " +
                "sweep will retry."
            );

            return this._outcome(matchId, ABANDONMENT.FAILED, {
                error: error.message,
                tournamentId
            });

        }

        if (!result || result.success !== true) {

            return this._outcome(
                matchId,
                ABANDONMENT.TOURNAMENT_NOT_CANCELLED,
                {
                    tournamentId,
                    reason2: result ? result.reason : "NO_RESULT",
                    players: stalePlayers.map((p) => p.user_id)
                }
            );

        }

        if (result.alreadyCancelled === true) {

            return this._outcome(
                matchId,
                ABANDONMENT.TOURNAMENT_ALREADY_CANCELLED,
                { tournamentId: result.tournamentId }
            );

        }

        // After COMMIT only. A failure here must never undo or
        // misreport the committed cancellation.
        if (typeof this.onTournamentCancelled === "function") {
            try {
                this.onTournamentCancelled(result);
            } catch (error) {
                this.logger.error(
                    "[abandon] tournament cancellation notification " +
                    `failed for tournament=${result.tournamentId}: ` +
                    error.message + " The cancellation itself is " +
                    "committed."
                );
            }
        }

        return this._outcome(matchId, ABANDONMENT.TOURNAMENT_CANCELLED, {
            tournamentId: result.tournamentId,
            cancellationReason: result.cancellationReason ||
                (stranded
                    ? "STRANDED_MATCH"
                    : "BOTH_PLAYERS_ABANDONED"),
            cancelledMatchIds: result.cancelledMatchIds,
            refundedPlayers: result.refundedPlayers,
            refundedUnits: result.refundedUnits,
            players: stalePlayers.map((p) => p.user_id)
        });

    }

    _outcome(matchId, reason, extra = {}) {
        return { matchId, reason, ...extra };
    }

}
