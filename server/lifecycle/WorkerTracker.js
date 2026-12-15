// ============================================================
// WORKER TRACKER - WHO IS STILL RUNNING WHEN WE STOP
// ============================================================
//
// CP194. CP181b's finding, closed.
//
// ---- THE GAP THIS EXISTS FOR ----
//
// performShutdown already drains two things, and it drains them
// carefully:
//
//   inFlightSettlements     settlement transactions moving USDT
//   inFlightPresenceWrites  match_players.left_at markers
//
// It drained NOTHING ELSE. `runReaperOnce` owns five sweeps that
// all touch PostgreSQL - stale waiting matches, expired
// tournaments, unfinalised tournaments, payment events, and the
// reconciliation scan with its run-history writes - and not one
// of them was tracked. Shutdown cleared the reaper's timer and
// then closed the pool, so a sweep that happened to be running
// had the connection pulled out from under it mid-statement.
//
// CP181b recorded that as an open finding four checkpoints ago.
// This is the barrier.
//
// ---- WHY A SEPARATE MODULE ----
//
// The interesting cases are "a worker throws", "shutdown starts
// while a worker is mid-flight" and "the drain times out". None
// of those can be exercised by booting a server and hoping; all
// of them are deterministic against a tracker you can drive
// directly. So the counting lives here, where it is testable, and
// server.js composes it with its own shutdown state rather than
// growing a fourth counter inline.
//
// ---- WHAT IT IS NOT ----
//
// Not a scheduler, not a lock, not a queue. It counts. It does
// not decide whether a worker may start - that is the caller's
// shutdown state, deliberately, because this module must not
// become a second shutdown state machine.
//
// ---- AND IT IS PROCESS-LOCAL. THAT IS THE WHOLE SCOPE. ----
//
// It knows nothing about other instances and claims nothing about
// them. Draining here means THIS process has no tracked worker
// left; another process may be sweeping the same tables at the
// same moment and that is fine, because the database is the
// authority for concurrent work - CP189's deterministic identity
// and partial unique index, and every conditional write in the
// money paths. No distributed lock, no leader election, no Redis.
// A barrier that claimed otherwise would be lying.

/**
 * Names the tracker will accept.
 *
 * A closed vocabulary rather than free text, so a typo becomes a
 * refusal instead of a phantom worker that never drains. The
 * count is what shutdown waits on; a name nobody decrements is
 * a hang.
 */
export const WORKER = Object.freeze({
    /** runReaperOnce: matchmaking, tournaments, payments, recon. */
    REAPER: "REAPER",

    /** runAbandonmentOnce: stranded PLAYING matches. */
    ABANDONMENT: "ABANDONMENT",

    /**
     * CP224. runScheduledBackup: one pg_dump attempt.
     *
     * Added here rather than given its own barrier so shutdown
     * has ONE thing to wait on. A backup is the longest-running
     * worker in the process by a wide margin, and the 5s drain
     * below will frequently time out on one - which is the
     * honest outcome, not a bug: SIGKILL follows SIGTERM either
     * way, and an abandoned dump is a file the next run replaces.
     * It is never a half-written balance.
     */
    BACKUP: "BACKUP",

    /**
     * 2026-12-13. runScheduledSeasonRollover: one season-end
     * rollover attempt (Coins + tier skin + visible-rating
     * reset). Added here rather than given its own barrier so
     * shutdown has ONE thing to wait on. A rollover is
     * idempotent (a second run pays nothing), so a drain that
     * times out on one costs a cycle of latency, not a player's
     * balance: the next run finishes it.
     */
    SEASON_ROLLOVER: "SEASON_ROLLOVER",

    /**
     * 2026-12-13. runBotFillOnce: one bot-fill sweep (free
     * practice matches only). A sweep is idempotent (a second
     * run fills nothing twice), so a drain that times out on
     * one costs a cycle of latency, not a player's balance:
     * the next run fills it.
     */
    BOT_FILL: "BOT_FILL",

    /**
     * Wave 7 (2026-12-15). runScheduledShareTokenSweep: one
     * replay share-token housekeeping sweep (expired rows +
     * revoked rows past audit retention, batched deletes).
     * Idempotent; a drain that times out on one costs a cycle
     * of housekeeping latency, nothing else.
     */
    SHARE_TOKEN_SWEEP: "SHARE_TOKEN_SWEEP"
});

/** How a drain ended. */
export const DRAIN_RESULT = Object.freeze({
    /** Nothing was running. */
    IDLE: "IDLE",

    /** Everything tracked finished within the deadline. */
    DRAINED: "DRAINED",

    /** The deadline passed with work still in flight. */
    TIMED_OUT: "TIMED_OUT"
});

/**
 * How long shutdown waits for application workers.
 *
 * ---- THE NUMBER IS BORROWED, NOT INVENTED ----
 *
 * 5 seconds, matching SHUTDOWN_PRESENCE_DRAIN_MS exactly. The
 * repository already has two drain budgets - 10s for settlements
 * (DEFAULT_SHUTDOWN_DRAIN_MS, because a settlement moves real
 * money and must reach COMMIT or ROLLBACK on its own) and 5s for
 * presence writes. A sweep sits with the presence writes in
 * importance: losing one costs a cycle of latency, not a player's
 * balance, because every sweep is idempotent and the next boot
 * runs one immediately.
 *
 * It is deliberately NOT short. A reconciliation scan over a
 * large wallets table is the slowest thing in the sweep, and
 * cutting it off at a few hundred milliseconds would make the
 * barrier decorative.
 *
 * It is also deliberately NOT unbounded. An orchestrator follows
 * SIGTERM with SIGKILL, and a process that refuses to die is
 * worse than one that reports honestly that it gave up.
 */
export const SHUTDOWN_WORKER_DRAIN_MS = 5_000;

/** Interval between drain polls. Matches the presence barrier. */
const POLL_MS = 25;

const freshState = () => ({
    active: new Map(),
    total: 0,
    started: 0,
    completed: 0,
    rejected: 0,
    lastDrain: null
});

let state = freshState();

/**
 * Test-only reset.
 *
 * Refused in production, in the same spirit as __testInternals in
 * server.js and __resetAlertCounters in the alert contract: a
 * hook reachable from a live process is not a test hook.
 */
export function __resetWorkerTracker() {

    if (process.env.NODE_ENV === "production") {
        throw new Error(
            "__resetWorkerTracker is a test-only accessor and " +
            "must never be used in production.");
    }

    state = freshState();

}

/**
 * A worker has begun.
 *
 * ---- IT RETURNS A LEAVE FUNCTION, ON PURPOSE ----
 *
 * The obvious API is enter(name) / leave(name), and it is the one
 * that leaks: a `finally` block that calls leave("REPAER") on a
 * typo, or a worker that returns early before its leave, silently
 * holds the barrier open for the full drain timeout on every
 * shutdown thereafter - and the symptom appears minutes later in
 * a completely different place.
 *
 * Handing back the exact decrement for THIS entry makes the pair
 * impossible to mismatch, and makes double-release a no-op rather
 * than a negative count.
 *
 * @param {string} name a WORKER value
 * @returns {Function} idempotent release. Call it in a `finally`.
 */
export function enterWorker(name) {

    if (!Object.values(WORKER).includes(name)) {
        throw new Error(
            `Unknown worker name. Add it to WORKER first: ${name}`);
    }

    const key = Symbol(name);

    state.active.set(key, name);
    state.total += 1;
    state.started += 1;

    let released = false;

    return function leaveWorker() {

        // ---- DOUBLE RELEASE IS A NO-OP, NOT A NEGATIVE ----
        //
        // A `finally` that runs after an early return which also
        // released would otherwise decrement twice, and a count
        // below zero makes the drain exit immediately while work
        // is still running - the exact failure the barrier
        // exists to prevent, arrived at from the other side.
        if (released) {
            return false;
        }

        released = true;

        state.active.delete(key);
        state.total -= 1;
        state.completed += 1;

        return true;

    };

}

/** How many tracked workers are running right now. */
export function inFlightWorkerCount() {
    return state.total;
}

/** Which workers, by name. For an honest shutdown log. */
export function inFlightWorkerNames() {
    return [...new Set(state.active.values())].sort();
}

/**
 * Records that a worker was refused because shutdown had begun.
 *
 * Counted rather than silent: "we skipped three sweeps while
 * draining" is a fact an operator reading a shutdown log should
 * be able to see.
 */
export function noteWorkerRejected() {
    state.rejected += 1;
}

/**
 * Waits for tracked workers, bounded.
 *
 * ---- IT DOES NOT LIE WHEN IT GIVES UP ----
 *
 * A timeout returns TIMED_OUT and reports what was still running.
 * It does not return DRAINED, and the caller must not treat
 * closing the pool afterwards as evidence that the work finished
 * - PostgreSQL terminating a connection is not a worker
 * completing, and conflating the two is how a shutdown log comes
 * to say everything was fine.
 *
 * @param {object} [options]
 * @param {number} [options.timeoutMs]
 * @param {Function} [options.sleep] test seam
 * @returns {Promise<{result: string, waitedMs: number,
 *                    remaining: number, names: string[]}>}
 */
export async function drainWorkers({
    timeoutMs = SHUTDOWN_WORKER_DRAIN_MS,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    now = () => Date.now()
} = {}) {

    const began = now();

    if (state.total === 0) {

        const idle = {
            result: DRAIN_RESULT.IDLE,
            waitedMs: 0,
            remaining: 0,
            names: []
        };

        state.lastDrain = idle;

        return idle;

    }

    const deadline = began + timeoutMs;

    while (state.total > 0 && now() < deadline) {
        await sleep(POLL_MS);
    }

    const outcome = {
        result: state.total === 0
            ? DRAIN_RESULT.DRAINED
            : DRAIN_RESULT.TIMED_OUT,
        waitedMs: now() - began,
        remaining: state.total,
        names: inFlightWorkerNames()
    };

    state.lastDrain = outcome;

    return outcome;

}

/**
 * The tracker's own state, for an operator or a test.
 *
 * Counts and names only. No user id, no balance, no query.
 */
export function describeWorkerTracker() {

    return Object.freeze({
        inFlight: state.total,
        names: inFlightWorkerNames(),
        started: state.started,
        completed: state.completed,
        rejected: state.rejected,
        lastDrainResult: state.lastDrain
            ? state.lastDrain.result
            : null,
        lastDrainRemaining: state.lastDrain
            ? state.lastDrain.remaining
            : null,

        // Process-local, and said in the payload rather than only
        // in a comment. It describes THIS process and makes no
        // claim about any other instance.
        durable: false,
        scope: "PROCESS_LOCAL"
    });

}

export default enterWorker;
