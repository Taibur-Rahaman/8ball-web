// ============================================================
// REPLAY SHARE-TOKEN SWEEPER SCHEDULER (Wave 7, 2026-12-15)
// ============================================================
//
// The cadence boundary for the share-token sweeper job
// (ShareTokenSweeperJob.js). Follows the SeasonRolloverScheduler
// pattern exactly, because it is the same shape of problem: one
// timer, refuses to overlap, stops on shutdown, and does not
// exist at all unless somebody explicitly configures and
// starts it.
//
// ---- IMPORTING THIS MODULE STARTS NOTHING ----
// No timer is created at module scope, no work is queued, and
// `startShareTokenSweeper()` must be called by name.
//
// ---- ONE SCHEDULER, NOT A SECOND LIFECYCLE ----
// server.js wires this inside its sweeps block, passing
// configured: true explicitly, and calls
// stopShareTokenSweeper() from the existing shutdown path. It
// registers as a WorkerTracker worker
// (WORKER.SHARE_TOKEN_SWEEP), so the existing drain barrier is
// what waits for an in-flight sweep. The test harness
// (startSweeps: false) never reaches the start call.
//
// ---- CADENCE ----
// A tick deletes expired share-token rows and revoked rows past
// their 30-day audit retention, in bounded batches. The job is
// idempotent and resolve already refuses dead rows, so a daily
// tick is housekeeping, not correctness: nothing waits on it.
// The floor is one hour - a housekeeping cadence shorter than
// that is a misconfiguration, not a schedule. A tick that
// arrives while a sweep is running is REFUSED, not queued, and
// the refusal is counted.

import { runShareTokenSweep } from "./ShareTokenSweeperJob.js";

import { WORKER, enterWorker } from "../lifecycle/WorkerTracker.js";

/** What the scheduler is doing. */
export const SHARE_TOKEN_SWEEPER_STATE = Object.freeze({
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
export const SHARE_TOKEN_SWEEP_CONFIGURED = false;

/** One tick a day: links live 30 days; daily is plenty. */
export const SHARE_TOKEN_SWEEP_INTERVAL_MS = 86_400_000;

/** The smallest cadence that will be accepted. */
export const SHARE_TOKEN_SWEEP_MINIMUM_INTERVAL_MS = 3_600_000;

/** How many results are kept. Bounded. */
export const HISTORY_LIMIT = 32;

const freshState = () => ({
    state: SHARE_TOKEN_SWEEPER_STATE.NOT_CONFIGURED,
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
export function __resetShareTokenSweeper() {

    if (process.env.NODE_ENV === "production") {
        throw new Error(
            "__resetShareTokenSweeper is a test-only accessor and " +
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
 * that cannot take a housekeeping sweep should log and continue
 * serving, not fail to start.
 *
 * @returns {{started: boolean, state: string, reason: string|null}}
 */
export function startShareTokenSweeper({
    configured = SHARE_TOKEN_SWEEP_CONFIGURED,
    intervalMs = SHARE_TOKEN_SWEEP_INTERVAL_MS,
    db = null,
    runJob = (handle) => runShareTokenSweep(handle),
    timerFactory = null
} = {}) {

    if (configured !== true) {

        state.state = SHARE_TOKEN_SWEEPER_STATE.NOT_CONFIGURED;

        return {
            started: false,
            state: state.state,
            reason: "NO_SCHEDULE_CONFIGURED"
        };

    }

    if (!Number.isFinite(intervalMs) ||
        intervalMs < SHARE_TOKEN_SWEEP_MINIMUM_INTERVAL_MS) {

        state.state = SHARE_TOKEN_SWEEPER_STATE.STOPPED;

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
    state.state = SHARE_TOKEN_SWEEPER_STATE.IDLE;

    const tick = () => {
        // The promise is deliberately not awaited here - a timer
        // callback has nobody to await it - and cannot reject,
        // because runScheduledShareTokenSweep catches everything.
        void runScheduledShareTokenSweep({ db, runJob });
    };

    const create = typeof timerFactory === "function"
        ? timerFactory
        : (fn, ms) => setInterval(fn, ms);

    state.timer = create(tick, intervalMs);

    // A housekeeping cadence must not by itself keep a process alive.
    if (state.timer && typeof state.timer.unref === "function") {
        state.timer.unref();
    }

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
export async function runScheduledShareTokenSweep({
    db = null,
    runJob = (handle) => runShareTokenSweep(handle),
    manualInvocation = false
} = {}) {

    state.ticks += 1;

    // ---- SHUTDOWN WINS, AND IS CHECKED FIRST ----
    if (state.shuttingDown) {

        state.refusedShutdown += 1;

        return record(Object.freeze({
            ok: false,
            error: "SHUTTING_DOWN",
            deletedExpired: 0,
            deletedRevoked: 0,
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
            deletedExpired: 0,
            deletedRevoked: 0,
            manualInvocation
        }));

    }

    state.running = true;
    state.started += 1;
    state.state = SHARE_TOKEN_SWEEPER_STATE.RUNNING;

    // The existing drain barrier, not a new one. `release` is
    // idempotent and is called in `finally`, so an exception
    // cannot leave the barrier held open.
    const release = enterWorker(WORKER.SHARE_TOKEN_SWEEP);

    try {

        // The job is idempotent and bounded per tick; a
        // backlog drains over successive ticks, oldest first.
        const result = await runJob(db);

        state.completed += 1;

        return record(Object.freeze({
            ...result,
            manualInvocation
        }));

    } catch {

        // runShareTokenSweep is written never to throw. This exists
        // because "written never to" and "cannot" are different
        // claims, and an exception escaping a timer callback is
        // an unhandled rejection.
        return record(Object.freeze({
            ok: false,
            error: "SWEEP_FAILED",
            deletedExpired: 0,
            deletedRevoked: 0,
            manualInvocation
        }));

    } finally {

        release();

        state.running = false;

        state.state = state.shuttingDown
            ? SHARE_TOKEN_SWEEPER_STATE.DRAINING
            : SHARE_TOKEN_SWEEPER_STATE.IDLE;

    }

}

/**
 * Stops the cadence and refuses further jobs.
 *
 * Does NOT wait for an in-flight sweep: WorkerTracker's drain does
 * that, and the whole point of registering there was to avoid
 * writing a second barrier that could disagree with the first.
 */
export function stopShareTokenSweeper() {

    state.shuttingDown = true;

    if (state.timer !== null) {
        clearInterval(state.timer);
        state.timer = null;
    }

    state.state = state.running
        ? SHARE_TOKEN_SWEEPER_STATE.DRAINING
        : SHARE_TOKEN_SWEEPER_STATE.STOPPED;

    return Object.freeze({
        state: state.state,
        inFlight: state.running
    });

}

/** Bounded history, newest last. */
function record(result) {

    state.lastResult = result.ok === true ? "SWEPT" : "NOT_SWEPT";
    state.lastReason = result.error || null;
    state.lastCompletedAt = Date.now();

    state.history.push(Object.freeze({
        ok: result.ok === true,
        skipped: result.skipped === true,
        deletedExpired: typeof result.deletedExpired === "number"
            ? result.deletedExpired : null,
        deletedRevoked: typeof result.deletedRevoked === "number"
            ? result.deletedRevoked : null,
        error: result.error || null,
        at: state.lastCompletedAt
    }));

    while (state.history.length > HISTORY_LIMIT) {
        state.history.shift();
    }

    return result;

}

/** Counters and states only. No player data, no database name. */
export function describeShareTokenSweeper() {

    return Object.freeze({
        state: state.state,
        configured: SHARE_TOKEN_SWEEP_CONFIGURED,
        intervalMs: SHARE_TOKEN_SWEEP_INTERVAL_MS,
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
export function shareTokenSweepHistory() {
    return Object.freeze(state.history.map((h) => Object.freeze({
        ...h
    })));
}

export default startShareTokenSweeper;
