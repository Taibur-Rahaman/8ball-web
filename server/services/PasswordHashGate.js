import bcrypt from "bcrypt";

// ============================================================
// PASSWORD HASH GATE — bounded bcrypt concurrency (Step 304,
// 2026-12-22; Step300 option 3, defence-in-depth beside the
// Step301 native-bcrypt swap)
// ============================================================
//
// Native bcrypt runs each hash/compare on the libuv threadpool.
// That fixed the main-thread serialisation, but it left the
// queue unbounded: libuv accepts every submitted operation and
// parks the excess internally, so a login flood (many sources,
// each individually inside the per-IP limiter and the
// per-account throttle) accumulates an ever-growing backlog of
// ~0.6 s CPU operations with ever-growing latency and memory,
// and no point at which the server says "no, try again".
//
// This gate is the bound. Every server-side password hash and
// compare on a request path goes through ONE shared semaphore:
//
//   - at most PASSWORD_HASH_MAX_CONCURRENT operations run at
//     once;
//   - at most PASSWORD_HASH_MAX_QUEUE more wait, first in
//     first out, each for at most
//     PASSWORD_HASH_WAIT_TIMEOUT_MS;
//   - anything beyond that is shed immediately (or on wait
//     timeout) with PasswordHashBusyError, which the HTTP layer
//     answers as 503 + Retry-After (see
//     passwordHashBusyResponse below).
//
// ---- WHY THESE NUMBERS ----
//
// Cap 4 = the default UV_THREADPOOL_SIZE. Native bcrypt work
// executes on that pool, so more than 4 concurrent operations
// cannot run faster — they only queue inside libuv where
// nobody can see or bound them. Fewer than 4 would strand
// threadpool capacity the login wave demonstrably uses
// (Step301: 50 concurrent cost-12 compares, wall ~20.9 s, max
// event-loop lag ~65 ms). UV_THREADPOOL_SIZE is deliberately
// NOT raised: Step164 measured 8 as worse on this CPU quota,
// and a bigger pool would also invite every other libuv user
// (fs, dns, zlib) to contend harder. The known cost of cap 4
// is that a full gate can occupy all four pool threads for
// ~0.6 s at a time, so an fs/dns job submitted then waits
// behind password work; that wait is short, bounded, and
// preferable to an unbounded bcrypt backlog. Rounds/cost are
// untouched (12; 10 for the Google/Facebook placeholder
// hashes) — this gate bounds concurrency, never strength.
//
// Queue 64 + wait 25 s, rather than immediate shed: a
// legitimate burst must not be refused for arriving together.
// The measured legitimate burst is LoadTest's 50-login wave:
// 4 run, 46 queue, the last starts after roughly 19 s on the
// Step301 host and the wave lands inside its 30 s per-op
// timeout / 40 s p95 budget. A queue of 64 admits that wave
// with headroom (68 in system) while still bounding memory
// and latency; a 25 s wait cap sheds a waiter whose turn
// cannot come soon enough to be useful, instead of holding
// its request (and socket, and promise chain) indefinitely.
// Immediate shed at the cap would fail the 50-login wave by
// refusing 46 good logins, so it was rejected. Beyond
// 4 + 64 in system, shed is immediate: under a real flood the
// server answers fast and honestly instead of queueing work
// it cannot do.
//
// ---- WHAT THE SHED ANSWER MUST NOT SAY ----
//
// Admission depends only on global load — never on whether
// the account exists, whether the password is right, or which
// route asked. The shed body is one fixed shape for login,
// register and reset alike, so it cannot be used as an
// account-existence oracle, and under the cap nothing about
// any response changes: same statuses, same bodies, same
// dummy-hash timing guard for unknown users. A shed login
// answers 503, not 401, so the per-account failure throttle
// (which counts only 401s) never counts a shed as a wrong
// password.
//
// Honest limit: the browser client's own request timeout
// (AuthClient.REQUEST_TIMEOUT_MS, 15 s) is shorter than the
// 25 s wait cap, so a browser login queued near the back of a
// full queue will give up client-side before the server sheds
// or serves it. The gate still bounds server-side work; it
// does not make a 68-deep queue feel fast, and it is not a
// substitute for the rate limiter / login throttle in front
// of it.

export const PASSWORD_HASH_MAX_CONCURRENT = 4;
export const PASSWORD_HASH_MAX_QUEUE = 64;
export const PASSWORD_HASH_WAIT_TIMEOUT_MS = 25_000;

/** The one shed code every route answers with. */
export const PASSWORD_HASH_BUSY_CODE = "SERVER_BUSY";

/**
 * Thrown when the gate sheds an operation: the queue was full
 * on arrival, or the wait timed out. Carries only a
 * Retry-After estimate — no account, route or queue detail
 * that could distinguish one caller from another.
 */
export class PasswordHashBusyError extends Error {

    constructor(retryAfterSeconds) {

        super("The server is busy. Please try again in a few seconds.");
        this.name = "PasswordHashBusyError";
        this.code = PASSWORD_HASH_BUSY_CODE;
        this.retryAfterSeconds =
            Number.isInteger(retryAfterSeconds) && retryAfterSeconds > 0
                ? retryAfterSeconds
                : 1;

    }

}

export function isPasswordHashBusy(error) {

    return Boolean(error) &&
        (error instanceof PasswordHashBusyError ||
            error.code === PASSWORD_HASH_BUSY_CODE);

}

/**
 * The HTTP answer for a shed operation, shared by every route
 * so the shape cannot drift between login, register and
 * reset. `message` is what the browser client displays;
 * `error.code` matches the rate limiter's shape.
 *
 * @param {unknown} error - a PasswordHashBusyError
 * @returns {{status: number, retryAfterSeconds: number, body: object}}
 */
export function passwordHashBusyResponse(error) {

    const retryAfterSeconds =
        isPasswordHashBusy(error) &&
        Number.isInteger(error.retryAfterSeconds) &&
        error.retryAfterSeconds > 0
            ? error.retryAfterSeconds
            : 1;

    return {
        status: 503,
        retryAfterSeconds,
        body: {
            success: false,
            error: { code: PASSWORD_HASH_BUSY_CODE },
            message:
                "The server is busy. Please try again in a few seconds."
        }
    };

}

/**
 * Builds one gate. The production singleton is
 * `passwordHashGate` below; tests build their own with fake
 * hash/compare implementations so concurrency can be flooded
 * deterministically without burning real bcrypt CPU.
 *
 * @param {object} [options]
 * @param {number} [options.maxConcurrent]
 * @param {number} [options.maxQueue]
 * @param {number} [options.waitTimeoutMs]
 * @param {Function} [options.hashImpl] - (text, rounds) => Promise<string>
 * @param {Function} [options.compareImpl] - (text, digest) => Promise<boolean>
 * @returns {{hash: Function, compare: Function, run: Function, stats: Function}}
 */
export function createPasswordHashGate({
    maxConcurrent = PASSWORD_HASH_MAX_CONCURRENT,
    maxQueue = PASSWORD_HASH_MAX_QUEUE,
    waitTimeoutMs = PASSWORD_HASH_WAIT_TIMEOUT_MS,
    hashImpl = (text, rounds) => bcrypt.hash(text, rounds),
    compareImpl = (text, digest) => bcrypt.compare(text, digest)
} = {}) {

    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
        throw new Error("maxConcurrent must be a positive integer.");
    }
    if (!Number.isInteger(maxQueue) || maxQueue < 0) {
        throw new Error("maxQueue must be a non-negative integer.");
    }
    if (!(waitTimeoutMs > 0)) {
        throw new Error("waitTimeoutMs must be positive.");
    }

    let running = 0;
    let peakRunning = 0;
    let peakQueued = 0;
    let completed = 0;
    let shed = 0;

    /** FIFO waiters: { grant, timer } */
    const queue = [];

    // Retry-After estimate: how many cap-sized waves of work
    // sit ahead of a new arrival, at roughly a second a wave
    // (a cost-12 compare measured ~0.56 s unloaded in Step301,
    // slower under CPU quota). An estimate, clamped so it is
    // never 0 and never absurd; it reveals nothing about any
    // account, only that the server is busy.
    function retryAfterSeconds() {

        const waves = Math.ceil((running + queue.length + 1) / maxConcurrent);
        return Math.min(30, Math.max(1, waves));

    }

    function release() {

        const next = queue.shift();

        if (next) {
            // Hand the slot straight to the longest waiter:
            // `running` is unchanged, so the cap can never be
            // exceeded by a release/grant race.
            clearTimeout(next.timer);
            next.grant();
            return;
        }

        running -= 1;

    }

    /**
     * Runs `operation` under the gate. Admission is decided
     * synchronously on arrival — start now, queue, or shed —
     * so a flood cannot slip past the cap between awaits.
     */
    function run(operation) {

        if (running < maxConcurrent && queue.length === 0) {

            running += 1;
            peakRunning = Math.max(peakRunning, running);

            return (async () => {
                try {
                    const result = await operation();
                    completed += 1;
                    return result;
                } finally {
                    release();
                }
            })();

        }

        if (queue.length >= maxQueue) {

            shed += 1;
            return Promise.reject(
                new PasswordHashBusyError(retryAfterSeconds()));

        }

        return new Promise((resolve, reject) => {

            const waiter = { grant: null, timer: null };

            waiter.timer = setTimeout(() => {

                const index = queue.indexOf(waiter);
                if (index !== -1) {
                    queue.splice(index, 1);
                }
                shed += 1;
                reject(new PasswordHashBusyError(retryAfterSeconds()));

            }, waitTimeoutMs);

            waiter.grant = () => {

                peakRunning = Math.max(peakRunning, running);

                (async () => {
                    try {
                        const result = await operation();
                        completed += 1;
                        resolve(result);
                    } catch (error) {
                        reject(error);
                    } finally {
                        release();
                    }
                })();

            };

            queue.push(waiter);
            peakQueued = Math.max(peakQueued, queue.length);

        });

    }

    return {

        hash: (text, rounds) => run(() => hashImpl(text, rounds)),

        compare: (text, digest) => run(() => compareImpl(text, digest)),

        run,

        stats: () => ({
            running,
            queued: queue.length,
            peakRunning,
            peakQueued,
            completed,
            shed,
            maxConcurrent,
            maxQueue,
            waitTimeoutMs
        })

    };

}

/**
 * The one production gate. Login, register, password reset,
 * admin set-password and the Google/Facebook placeholder
 * hashes all share it, so the bound is on total password CPU
 * work in the process, not per route. (The offline dev seed
 * script and test fixtures hash outside request paths and do
 * not use it.)
 */
export const passwordHashGate = createPasswordHashGate();

export default passwordHashGate;
