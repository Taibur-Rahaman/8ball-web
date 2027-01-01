// ============================================================\
// SEASON ROLLOVER SCHEDULER (2026-12-13, Step 3)
// ============================================================
//
// The cadence boundary for the season rollover job. Follows the
// BackupScheduler pattern exactly, because it is the same shape
// of problem: one timer, refuses to overlap, stops on shutdown,
// and does not exist at all unless somebody explicitly
// configures and starts it.
//
// ---- IMPORTING THIS MODULE STARTS NOTHING ----
// No timer is created at module scope, no work is queued, and
// `startSeasonRolloverScheduler()` must be called by name. A
// module that schedules itself on import is a module that runs
// inside every unit test, every script, and every tool that
// happens to touch the import graph.
//
// ---- ONE SCHEDULER, NOT A SECOND LIFECYCLE ----
// server.js already owns its setInterval schedulers and a
// shutdown that clears them, drains WorkerTracker and then
// exits. This does not add a third lifecycle: it registers as
// a WorkerTracker worker (WORKER.SEASON_ROLLOVER), so the
// existing drain barrier is what waits for an in-flight
// rollover, and `stopSeasonRolloverScheduler()` is called from
// the existing shutdown path.
//
// ---- CONFIGURED AT THE CALL SITE ----
// server.js wires this scheduler (2026-12-14) inside its sweeps
// block, passing configured: true explicitly, and calls
// stopSeasonRolloverScheduler() from the existing shutdown path.
// The module default stays unconfigured on purpose: importing it
// starts nothing, start() with configured !== true reports
// NOT_CONFIGURED and starts nothing, and the test harness
// (startSweeps: false) never reaches the start call. The CLI
// (scripts/run-season-rollover.mjs) remains for manual runs.
//
// ---- CADENCE ----
// A tick rolls over the most recently finished season. The job
// itself is idempotent (a second run pays nothing), so a daily
// tick is safe: on the 1st of a month it pays the season that
// just ended, and every later tick that month finds it already
// paid. The floor is one hour — a season cadence shorter than
// that is a misconfiguration, not a schedule.
//
// ---- BOOT TICK (audit fix, 2026-12-15) ----
// Starting the scheduler also ticks once immediately (next
// microtask), instead of waiting a full interval for the
// first tick: a server restarted on the 1st of a month
// otherwise left the finished season unpaid for up to 24h.
// The boot tick goes through the same overlap/shutdown
// guards as a timer tick, and idempotence makes it a no-op
// (ALREADY_PAID) whenever the season was already rolled
// over - including on every ordinary restart.
//
// ---- NO QUEUE ----
// A tick that arrives while a rollover is running is REFUSED,
// not queued. Queueing would mean a slow rollover silently
// accumulating pending jobs that all fire at once when it
// finishes. The refusal is counted and reported.

import {
    runSeasonRolloverCatchUp, previousSeasonId
} from "./SeasonRolloverJob.js";

import { WORKER, enterWorker } from "../lifecycle/WorkerTracker.js";

/** What the scheduler is doing. */
export const SEASON_ROLLOVER_SCHEDULER_STATE = Object.freeze({
    /** No cadence configured. The production state. */
    NOT_CONFIGURED: "NOT_CONFIGURED",

    /** Configured, not started. */
    STOPPED: "STOPPED",

    /** Started, waiting for the next tick. */
    IDLE: "IDLE",

    /** A job is in flight. */
    RUNNING: "RUNNING",

    /** Shutdown began. No new job will start. */
    DRAINING: "DRAINING"
});

/** Module default: unconfigured. server.js opts in explicitly. */
export const SEASON_ROLLOVER_SCHEDULE_CONFIGURED = false;

/** One tick a day: a season ends once a month. */
export const SEASON_ROLLOVER_SCHEDULE_INTERVAL_MS = 86_400_000;

/** The smallest cadence that will be accepted. */
export const SEASON_ROLLOVER_MINIMUM_INTERVAL_MS = 3_600_000;

/** How many results are kept. Bounded. */
export const HISTORY_LIMIT = 32;

const freshState = () => ({
    state: SEASON_ROLLOVER_SCHEDULER_STATE.NOT_CONFIGURED,
    timer: null,
    running: false,
    shuttingDown: false,
    ticks: 0,
    started: 0,
    completed: 0,
    refusedOverlap: 0,
    refusedShutdown: 0,
    lastResult: null,
    lastReason: null,
    lastCompletedAt: null,
    // Bounded, and small on purpose. A scheduler that keeps every
    // result it ever produced is an unbounded in-memory structure
    // in a long-lived process.
    history: []
});

let state = freshState();

/**
 * Test-only reset.
 *
 * Refused in production, matching __resetWorkerTracker and
 * __resetBackupScheduler. A hook reachable from a live process
 * is not a test hook.
 */
export function __resetSeasonRolloverScheduler() {

    if (process.env.NODE_ENV === "production") {
        throw new Error(
            "__resetSeasonRolloverScheduler is a test-only accessor and " +
            "must never be used in production.");
    }

    if (state.timer !== null) {
        clearInterval(state.timer);
    }

    state = freshState();

}

/**
 * Starts the cadence.
 *
 * Returns what it did rather than throwing, because a server boot
 * that cannot take a season rollover should log and continue
 * serving, not fail to start.
 *
 * @returns {{started: boolean, state: string, reason: string|null}}
 */
export function startSeasonRolloverScheduler({
    configured = SEASON_ROLLOVER_SCHEDULE_CONFIGURED,
    intervalMs = SEASON_ROLLOVER_SCHEDULE_INTERVAL_MS,
    db = null,
    runJob = (handle, opts) => runSeasonRolloverCatchUp(handle, opts),
    timerFactory = null
} = {}) {

    if (configured !== true) {

        state.state = SEASON_ROLLOVER_SCHEDULER_STATE.NOT_CONFIGURED;

        return {
            started: false,
            state: state.state,
            reason: "NO_SCHEDULE_CONFIGURED"
        };

    }

    if (!Number.isFinite(intervalMs) ||
        intervalMs < SEASON_ROLLOVER_MINIMUM_INTERVAL_MS) {

        state.state = SEASON_ROLLOVER_SCHEDULER_STATE.STOPPED;

        return {
            started: false,
            state: state.state,
            reason: "NO_SCHEDULE_CONFIGURED"
        };

    }

    if (state.timer !== null) {

        // Already running. Starting twice would create a second
        // timer against the same target - the exact duplicate
        // scheduler this module exists to prevent.
        return {
            started: false,
            state: state.state,
            reason: "OVERLAPPING_JOB_REFUSED"
        };

    }

    state.shuttingDown = false;
    state.state = SEASON_ROLLOVER_SCHEDULER_STATE.IDLE;

    const tick = () => {
        // The promise is deliberately not awaited here - a timer
        // callback has nobody to await it - and cannot reject,
        // because runScheduledSeasonRollover catches everything.
        void runScheduledSeasonRollover({ db, runJob });
    };

    const create = typeof timerFactory === "function"
        ? timerFactory
        : (fn, ms) => setInterval(fn, ms);

    state.timer = create(tick, intervalMs);

    // A season cadence must not by itself keep a process alive.
    if (state.timer && typeof state.timer.unref === "function") {
        state.timer.unref();
    }

    // The boot tick: roll over a season that finished while
    // this process was down, now instead of one interval
    // from now. Deferred to a microtask so start() returns
    // first (a caller stopping the scheduler synchronously
    // still wins - the tick then records a shutdown refusal
    // and runs no job), and routed through the same tick()
    // guards as the timer. Idempotent, like every tick.
    queueMicrotask(tick);

    return { started: true, state: state.state, reason: null };

}

/**
 * One scheduled attempt, with the overlap and shutdown guards.
 *
 * Exported so a test can drive a tick directly rather than
 * waiting on wall-clock time, and so an operator tool can run one
 * attempt through exactly the same guards the timer uses. There
 * is no second path into a rollover.
 */
export async function runScheduledSeasonRollover({
    db = null,
    runJob = (handle, opts) => runSeasonRolloverCatchUp(handle, opts),
    manualInvocation = false
} = {}) {

    state.ticks += 1;

    // ---- SHUTDOWN WINS, AND IS CHECKED FIRST ----
    if (state.shuttingDown) {

        state.refusedShutdown += 1;

        return record(Object.freeze({
            ok: false,
            error: "SHUTTING_DOWN",
            seasonId: null,
            manualInvocation
        }));

    }

    // ---- ONE AT A TIME, PER PROCESS ----
    // A plain boolean, set and cleared synchronously around the
    // await. It is set BEFORE the first await, so two ticks
    // arriving in the same turn cannot both pass.
    if (state.running) {

        state.refusedOverlap += 1;

        return record(Object.freeze({
            ok: false,
            error: "OVERLAPPING_JOB_REFUSED",
            seasonId: null,
            manualInvocation
        }));

    }

    state.running = true;
    state.started += 1;
    state.state = SEASON_ROLLOVER_SCHEDULER_STATE.RUNNING;

    // The existing drain barrier, not a new one. `release` is
    // idempotent and is called in `finally`, so an exception
    // cannot leave the barrier held open.
    const release = enterWorker(WORKER.SEASON_ROLLOVER);

    try {

        // The tick always targets the most recently finished
        // season. The job is idempotent, so ticks after the
        // season is paid are no-ops that report ALREADY_PAID.
        const result = await runJob(db, { seasonId: previousSeasonId() });

        state.completed += 1;

        return record(Object.freeze({
            ...result,
            manualInvocation
        }));

    } catch {

        // runSeasonRollover is written never to throw. This exists
        // because "written never to" and "cannot" are different
        // claims, and an exception escaping a timer callback in a
        // money-adjacent process is an unhandled rejection.
        return record(Object.freeze({
            ok: false,
            error: "ROLLOVER_FAILED",
            seasonId: null,
            manualInvocation
        }));

    } finally {

        release();

        state.running = false;

        state.state = state.shuttingDown
            ? SEASON_ROLLOVER_SCHEDULER_STATE.DRAINING
            : SEASON_ROLLOVER_SCHEDULER_STATE.IDLE;

    }

}

/**
 * Stops the cadence and refuses further jobs.
 *
 * Does NOT wait for an in-flight job: WorkerTracker's drain does
 * that, and the whole point of registering there was to avoid
 * writing a second barrier that could disagree with the first.
 */
export function stopSeasonRolloverScheduler() {

    state.shuttingDown = true;

    if (state.timer !== null) {
        clearInterval(state.timer);
        state.timer = null;
    }

    state.state = state.running
        ? SEASON_ROLLOVER_SCHEDULER_STATE.DRAINING
        : SEASON_ROLLOVER_SCHEDULER_STATE.STOPPED;

    return Object.freeze({
        state: state.state,
        inFlight: state.running
    });

}

/** Bounded history, newest last. */
function record(result) {

    state.lastResult = result.ok === true ? "ROLLED_OVER" : "NOT_ROLLED_OVER";
    state.lastReason = result.error || null;
    state.lastCompletedAt = Date.now();

    state.history.push(Object.freeze({
        ok: result.ok === true,
        seasonId: result.seasonId || null,
        paid: typeof result.paid === "number" ? result.paid : null,
        alreadyPaid: typeof result.alreadyPaid === "number"
            ? result.alreadyPaid : null,
        error: result.error || null,
        at: state.lastCompletedAt
    }));

    while (state.history.length > HISTORY_LIMIT) {
        state.history.shift();
    }

    return result;

}

/** Counters and states only. No player data, no database name. */
export function describeSeasonRolloverScheduler() {

    return Object.freeze({
        state: state.state,
        configured: SEASON_ROLLOVER_SCHEDULE_CONFIGURED,
        intervalMs: SEASON_ROLLOVER_SCHEDULE_INTERVAL_MS,
        running: state.running,
        shuttingDown: state.shuttingDown,
        ticks: state.ticks,
        started: state.started,
        completed: state.completed,
        refusedOverlap: state.refusedOverlap,
        refusedShutdown: state.refusedShutdown,
        lastResult: state.lastResult,
        lastReason: state.lastReason,
        historyLength: state.history.length,
        historyLimit: HISTORY_LIMIT
    });

}

/** The bounded history. Copied, never the array. */
export function seasonRolloverHistory() {
    return Object.freeze(state.history.map((h) => Object.freeze({
        ...h
    })));
}

export default startSeasonRolloverScheduler;
