// ============================================================
// BACKUP SCHEDULER - CP224
// ============================================================
//
// The cadence boundary. It owns one timer, refuses to overlap,
// stops on shutdown, and does not exist at all unless somebody
// explicitly configures and starts it.
//
// ---- IMPORTING THIS MODULE STARTS NOTHING ----
//
// No timer is created at module scope, no work is queued, and
// `start()` must be called by name. A module that schedules
// itself on import is a module that runs inside every unit test,
// every script, and every tool that happens to touch the import
// graph - and a backup firing during a test suite is a backup
// against a scratch database nobody wanted. Proved by B11.
//
// ---- ONE SCHEDULER, NOT A SECOND LIFECYCLE ----
//
// server.js already owns two `setInterval` schedulers (the money
// reaper and the abandonment sweep) and a shutdown that clears
// both, drains WorkerTracker and then exits. This does not add a
// third lifecycle: it registers as a WorkerTracker worker, so the
// existing drain barrier is what waits for an in-flight backup,
// and `stop()` is called from the existing shutdown path.
//
// ---- NO QUEUE ----
//
// A tick that arrives while a backup is running is REFUSED, not
// queued. Queueing would mean a slow dump silently accumulating
// pending jobs that all fire at once when it finishes, which is
// how a backup system becomes the outage. The refusal is counted
// and reported, so a cadence that is too fast for the database is
// visible rather than absorbed.

import {
    JOB_RESULT,
    JOB_REASON,
    BACKUP_SCHEDULE_CONFIGURED,
    BACKUP_SCHEDULE_INTERVAL_MS
} from "./BackupJobContract.js";

import { runBackupJob } from "./BackupJob.js";

import { WORKER, enterWorker } from "../lifecycle/WorkerTracker.js";

/** What the scheduler is doing. */
export const SCHEDULER_STATE = Object.freeze({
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

/**
 * The smallest cadence that will be accepted.
 *
 * ---- NOT A POLICY, A FLOOR ----
 *
 * CP203 sets the cadence (daily). This is not that decision: it
 * is a refusal to accept a cadence so short that the scheduler
 * would spend its life refusing overlaps. Fifteen minutes is
 * comfortably below any real backup cadence and comfortably above
 * the runtime of a trivial dump.
 */
export const MINIMUM_INTERVAL_MS = 900_000;

const freshState = () => ({
    state: SCHEDULER_STATE.NOT_CONFIGURED,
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
    // in a long-lived process - the CP221 hazard.
    history: []
});

/** How many results are kept. Bounded. */
export const HISTORY_LIMIT = 32;

let state = freshState();


/**
 * Test-only reset.
 *
 * Refused in production, matching __resetWorkerTracker and
 * __resetAlertSink. A hook reachable from a live process is not a
 * test hook.
 */
export function __resetBackupScheduler() {

    if (process.env.NODE_ENV === "production") {
        throw new Error(
            "__resetBackupScheduler is a test-only accessor and " +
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
 * that cannot take backups should log and continue serving, not
 * fail to start. A platform that refuses to run because its
 * backup schedule is unconfigured is a platform that is down.
 *
 * @returns {{started: boolean, state: string, reason: string|null}}
 */
export function startBackupScheduler({
    configured = BACKUP_SCHEDULE_CONFIGURED,
    intervalMs = BACKUP_SCHEDULE_INTERVAL_MS,
    database = null,
    destination = null,
    sink = null,
    verifier = null,
    runJob = runBackupJob,
    timerFactory = null
} = {}) {

    if (configured !== true) {

        state.state = SCHEDULER_STATE.NOT_CONFIGURED;

        return {
            started: false,
            state: state.state,
            reason: JOB_REASON.NO_SCHEDULE_CONFIGURED
        };

    }

    if (!Number.isFinite(intervalMs) ||
        intervalMs < MINIMUM_INTERVAL_MS) {

        state.state = SCHEDULER_STATE.STOPPED;

        return {
            started: false,
            state: state.state,
            reason: JOB_REASON.NO_SCHEDULE_CONFIGURED
        };

    }

    if (state.timer !== null) {

        // Already running. Starting twice would create a second
        // timer against the same target - the exact duplicate
        // scheduler this module exists to prevent.
        return {
            started: false,
            state: state.state,
            reason: JOB_REASON.OVERLAPPING_JOB_REFUSED
        };

    }

    state.shuttingDown = false;
    state.state = SCHEDULER_STATE.IDLE;

    const tick = () => {
        // The promise is deliberately not awaited here - a timer
        // callback has nobody to await it - and cannot reject,
        // because runScheduledBackup catches everything.
        void runScheduledBackup({
            database, destination, sink, verifier, runJob
        });
    };

    const create = typeof timerFactory === "function"
        ? timerFactory
        : (fn, ms) => setInterval(fn, ms);

    state.timer = create(tick, intervalMs);

    // A backup cadence must not by itself keep a process alive.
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
 * is no second path into a backup.
 */
export async function runScheduledBackup({
    database = null,
    destination = null,
    sink = null,
    verifier = null,
    runJob = runBackupJob,
    manualInvocation = false
} = {}) {

    state.ticks += 1;

    // ---- SHUTDOWN WINS, AND IS CHECKED FIRST ----
    //
    // Before the overlap guard, because during a drain the answer
    // is no regardless of whether anything is running.
    if (state.shuttingDown) {

        state.refusedShutdown += 1;

        return record(Object.freeze({
            result: JOB_RESULT.NOT_CONFIGURED,
            reason: JOB_REASON.SHUTTING_DOWN,
            recoveryPoint: false,
            alerted: false
        }));

    }

    // ---- ONE AT A TIME, PER PROCESS ----
    //
    // A plain boolean, set and cleared synchronously around the
    // await. It is set BEFORE the first await, so two ticks
    // arriving in the same turn cannot both pass - the CP221
    // lesson about not relying on event-loop ordering.
    if (state.running) {

        state.refusedOverlap += 1;

        return record(Object.freeze({
            result: JOB_RESULT.NOT_CONFIGURED,
            reason: JOB_REASON.OVERLAPPING_JOB_REFUSED,
            recoveryPoint: false,
            alerted: false
        }));

    }

    state.running = true;
    state.started += 1;
    state.state = SCHEDULER_STATE.RUNNING;

    // The existing drain barrier, not a new one. `release` is
    // idempotent and is called in `finally`, so an exception
    // cannot leave the barrier held open.
    const release = enterWorker(WORKER.BACKUP);

    try {

        const result = await runJob({
            database,
            destination,
            sink,
            verifier,
            manualInvocation
        });

        state.completed += 1;

        return record(result);

    } catch {

        // runBackupJob is written never to throw. This exists
        // because "written never to" and "cannot" are different
        // claims, and an exception escaping a timer callback in a
        // money-handling process is an unhandled rejection.
        return record(Object.freeze({
            result: JOB_RESULT.BACKUP_FAILED,
            reason: JOB_REASON.DUMP_DID_NOT_START,
            recoveryPoint: false,
            alerted: false
        }));

    } finally {

        release();

        state.running = false;

        state.state = state.shuttingDown
            ? SCHEDULER_STATE.DRAINING
            : SCHEDULER_STATE.IDLE;

    }

}


/**
 * Stops the cadence and refuses further jobs.
 *
 * Does NOT wait for an in-flight job: WorkerTracker's drain does
 * that, and the whole point of registering there was to avoid
 * writing a second barrier that could disagree with the first.
 */
export function stopBackupScheduler() {

    state.shuttingDown = true;

    if (state.timer !== null) {
        clearInterval(state.timer);
        state.timer = null;
    }

    state.state = state.running
        ? SCHEDULER_STATE.DRAINING
        : SCHEDULER_STATE.STOPPED;

    return Object.freeze({
        state: state.state,
        inFlight: state.running
    });

}


/** Bounded history, newest last. */
function record(result) {

    state.lastResult = result.result;
    state.lastReason = result.reason;
    state.lastCompletedAt = Date.now();

    state.history.push(Object.freeze({
        result: result.result,
        reason: result.reason,
        at: state.lastCompletedAt
    }));

    while (state.history.length > HISTORY_LIMIT) {
        state.history.shift();
    }

    return result;

}


/** Counters and states only. No path, no database name, no host. */
export function describeBackupScheduler() {

    return Object.freeze({
        state: state.state,
        configured: BACKUP_SCHEDULE_CONFIGURED,
        intervalMs: BACKUP_SCHEDULE_INTERVAL_MS,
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


/** The bounded history, for RPO evidence. Copied, never the array. */
export function backupHistory() {
    return Object.freeze(state.history.map((h) => Object.freeze({
        ...h
    })));
}


export default startBackupScheduler;
