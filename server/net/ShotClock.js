// ============================================================
// SHOT CLOCK - 30 seconds a turn, the break included
// ============================================================
//
// The product rule (Javed, 2026-12-06):
//
//   * every turn gets SHOT_CLOCK_MS to take the shot - the break
//     too;
//   * the break's clock starts once BOTH players have the table
//     open, so nobody loses seconds to the other one's download;
//   * running out of time is a foul: the opponent gets ball in
//     hand (on an unbroken rack, the opponent breaks instead);
//   * TIMEOUTS_TO_LOSE timeouts in a row by the same player loses
//     them the match.
//
// ---- WHAT THIS FILE IS, AND IS NOT ----
//
// It decides WHEN. It holds one clock per live match: whether
// the clock has started, which turn is running, that turn's
// deadline, and the timers. It has no sockets, no database and
// no game rules - server.js decides WHAT a lapsed turn means
// (PoolMatchState.applyTurnTimeout) and settles money only
// through MatchSettlementService, whose requireIdleSince guard
// re-checks the durable last_activity_at before any stake moves.
// So an in-memory timer can START a forfeit, but only the
// database can let one through.
//
// ---- THE DURABLE SWEEP IS NOW A BACKSTOP ----
//
// MatchAbandonmentService still forfeits a connected player whose
// turn has gone idle, but with idleBackstopMs() as its window -
// longer than anything a healthy clock allows between two
// recorded activities - so it can only act if this clock failed.
// It must never beat the clock to a decision the clock would
// have made differently (a foul, not a forfeit).
//
// ---- TIMERS ----
//
// Injectable, like the clocks in the rest of the server, so the
// whole state machine is testable without waiting thirty real
// seconds. Production timers are unref'd: a pending turn must
// never keep a stopping process alive.

/** Every turn's window. */
export const SHOT_CLOCK_MS = 30_000;

/**
 * Slack after the deadline before the clock acts. A shot sent
 * with a tenth of a second left is still in flight when the
 * countdown reaches zero on the player's screen; it must land.
 */
export const SHOT_CLOCK_GRACE_MS = 1_500;

/**
 * How long the break waits for the second table before starting
 * anyway. The game engine is preloaded at sign-in, so a table
 * normally opens within a second or two; this bounds the slow
 * phone, and a client that never arrives.
 */
export const TABLE_READY_WAIT_MS = 30_000;

/** Timeouts in a row, by one player, that lose the match. */
export const TIMEOUTS_TO_LOSE = 3;

/**
 * The phase every running turn reports. Mirrors TURN_PHASE.NORMAL
 * in MatchAbandonmentService (pinned by ShotClockTest). There is
 * no separate first-turn phase any more: the break gets the same
 * window, started when both tables are up.
 */
export const NORMAL_TURN_PHASE = "NORMAL_TURN";

/** The server simulates at the clients' render cadence. */
const FRAME_MS = 1000 / 60;

/** Message latency and the last pocket animation. */
export const REPLAY_PAD_MS = 500;

/** No shot's replay is allowed to eat into a turn beyond this. */
export const MAX_REPLAY_ALLOWANCE_MS = 15_000;

/**
 * How long both clients spend WATCHING a shot the server has
 * already resolved.
 *
 * The server knows the result in ~200ms, but the players watch
 * the balls roll for as long as the simulation ran - several
 * seconds. The next player cannot aim until the balls stop, so
 * their thirty seconds start then, not at the server's verdict.
 * Computed from the server's own simulation, never from anything
 * a client says.
 *
 * @param {number} simulationSteps - frames at 1/60s
 * @returns {number} milliseconds, 0 when there is nothing to watch
 */
export function replayAllowanceMs(simulationSteps) {

    if (!Number.isFinite(simulationSteps) || simulationSteps <= 0) {
        return 0;
    }

    return Math.min(
        MAX_REPLAY_ALLOWANCE_MS,
        Math.round(simulationSteps * FRAME_MS) + REPLAY_PAD_MS
    );

}

/**
 * The durable idle sweep's window for an ordinary turn, as a
 * backstop: one full shot clock beyond the most a run of
 * timeouts can take. A healthy match records activity (a shot or
 * a timeout) far more often than this.
 *
 * @param {number} [shotClockMs]
 */
export function idleBackstopMs(shotClockMs = SHOT_CLOCK_MS) {
    return (TIMEOUTS_TO_LOSE + 1) * shotClockMs;
}

/**
 * The same for the opening turn, which may first wait up to
 * TABLE_READY_WAIT_MS for the second table.
 *
 * @param {number} [shotClockMs]
 * @param {number} [tableReadyWaitMs]
 */
export function firstTurnBackstopMs(
    shotClockMs = SHOT_CLOCK_MS,
    tableReadyWaitMs = TABLE_READY_WAIT_MS
) {
    return idleBackstopMs(shotClockMs) + tableReadyWaitMs;
}

function positiveOr(value, fallback) {
    return Number.isFinite(value) && value > 0 ? value : fallback;
}

function nonNegativeOr(value, fallback) {
    return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function defaultSetTimer(fn, ms) {
    const handle = setTimeout(fn, ms);
    if (handle && typeof handle.unref === "function") {
        handle.unref();
    }
    return handle;
}

function defaultClearTimer(handle) {
    clearTimeout(handle);
}

/**
 * One live match's clock.
 *
 * Lifecycle: constructed when the match goes PLAYING (waiting
 * for tables) -> start() once (both tables up, or the wait ran
 * out) -> armTurn() for every turn -> stop() when the match
 * leaves memory. After stop() no callback ever fires again.
 */
export class MatchShotClock {

    /**
     * @param {object} options
     * @param {string[]} options.userIds - the seated players
     * @param {number} [options.shotClockMs]
     * @param {number} [options.graceMs]
     * @param {number} [options.tableReadyWaitMs]
     * @param {() => number} [options.now]
     * @param {(fn: Function, ms: number) => any} [options.setTimer]
     * @param {(handle: any) => void} [options.clearTimer]
     * @param {() => void} [options.onStartDue] - the table wait ran out
     * @param {(turnNo: number) => void} [options.onLapse] - a turn's
     *   time (plus grace) is up
     */
    constructor(options = {}) {

        this.shotClockMs = positiveOr(options.shotClockMs, SHOT_CLOCK_MS);
        this.graceMs = nonNegativeOr(options.graceMs, SHOT_CLOCK_GRACE_MS);
        this.tableReadyWaitMs = nonNegativeOr(
            options.tableReadyWaitMs, TABLE_READY_WAIT_MS);

        this.now = options.now || (() => Date.now());
        this.setTimer = options.setTimer || defaultSetTimer;
        this.clearTimer = options.clearTimer || defaultClearTimer;
        this.onStartDue = options.onStartDue || (() => {});
        this.onLapse = options.onLapse || (() => {});

        this.players = new Set(options.userIds || []);
        this.ready = new Set();

        this.started = false;
        this.stopped = false;

        // Set while a third timeout's forfeit is being settled:
        // the timed-out player's shot is refused in that window.
        this.settling = false;

        // Counts turns. A timer only acts if its turn is still the
        // running one - anything else is a lapse that lost a race
        // with a shot, a timeout or the end of the match.
        this.turnNo = 0;
        this.deadline = null;

        this.turnTimer = null;

        this.startTimer = this.setTimer(() => {
            this.startTimer = null;
            if (!this.stopped && !this.started) {
                this.onStartDue();
            }
        }, this.tableReadyWaitMs);

    }

    /**
     * A player's table is up. True when that makes every seated
     * player ready and the clock has not started yet - the
     * caller's cue to start it.
     *
     * @param {string} userId
     */
    noteTableReady(userId) {

        if (this.stopped || this.started || !this.players.has(userId)) {
            return false;
        }

        this.ready.add(userId);

        return this.ready.size === this.players.size;

    }

    /**
     * Starts the match clock. Once only: true the first time,
     * false after (or once stopped). Does not arm a turn - the
     * caller does, so the first deadline is computed and sent in
     * one place.
     */
    start() {

        if (this.stopped || this.started) {
            return false;
        }

        this.started = true;

        if (this.startTimer !== null) {
            this.clearTimer(this.startTimer);
            this.startTimer = null;
        }

        return true;

    }

    /**
     * A new turn begins. Its deadline is now + allowance + the
     * shot clock; the lapse fires `graceMs` after that.
     *
     * @param {number} [allowanceMs] - time the players spend
     *   watching the previous shot (see replayAllowanceMs)
     * @returns {{turnNo: number, deadline: number}|null}
     */
    armTurn(allowanceMs = 0) {

        if (this.stopped || !this.started) {
            return null;
        }

        this._clearTurnTimer();

        const allowance =
            Number.isFinite(allowanceMs) && allowanceMs > 0
                ? allowanceMs
                : 0;

        this.turnNo += 1;
        this.deadline = this.now() + allowance + this.shotClockMs;

        const turnNo = this.turnNo;

        this.turnTimer = this.setTimer(() => {
            if (this.isCurrent(turnNo)) {
                this.turnTimer = null;
                this.onLapse(turnNo);
            }
        }, allowance + this.shotClockMs + this.graceMs);

        return { turnNo, deadline: this.deadline };

    }

    /**
     * No running turn: the match is decided or being decided.
     * Any pending lapse is cancelled and goes stale.
     */
    halt() {

        this._clearTurnTimer();

        this.turnNo += 1;
        this.deadline = null;

    }

    /** @param {number} turnNo */
    isCurrent(turnNo) {
        return !this.stopped && this.started && turnNo === this.turnNo;
    }

    /**
     * What a payload says about the clock. turnDeadline is an
     * explicit null - "no countdown, clear it" - before the clock
     * starts and when no turn is running.
     *
     * turnWindowMs is the shot clock itself: during the replay
     * allowance the deadline is further away than that, and the
     * client shows the full window until the balls stop rather
     * than a number above thirty.
     */
    payload() {

        const serverNow = this.now();

        if (this.stopped || !this.started || this.deadline === null) {
            return {
                serverNow,
                turnDeadline: null,
                turnPhase: null,
                turnWindowMs: null
            };
        }

        return {
            serverNow,
            turnDeadline: this.deadline,
            turnPhase: NORMAL_TURN_PHASE,
            turnWindowMs: this.shotClockMs
        };

    }

    /** The match left memory. Idempotent; nothing fires after. */
    stop() {

        this.stopped = true;

        this._clearTurnTimer();

        if (this.startTimer !== null) {
            this.clearTimer(this.startTimer);
            this.startTimer = null;
        }

        this.deadline = null;

    }

    _clearTurnTimer() {

        if (this.turnTimer !== null) {
            this.clearTimer(this.turnTimer);
            this.turnTimer = null;
        }

    }

}
