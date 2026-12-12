// ============================================================
// ORDERED SUITE TEARDOWN THAT CANNOT STOP HALFWAY (CP534X.3F)
// ============================================================
//
// A suite's finally has several things to close - sockets, a
// server, its own pool, the APPLICATION pool - before the scratch
// database is dropped. Written as a plain sequence, the first step
// that throws skips every step after it, including the drop, and
// replaces the error that sent the suite into its finally.
//
// runTeardownSteps() runs every step, in order, whatever the
// earlier ones did. A failure is reported by name and recorded; it
// never throws, so the remaining steps - above all the drop, which
// should be the LAST step - always get their turn.
//
// ---- WHY THE APPLICATION POOL MUST BE ENDED BEFORE THE DROP ----
// dropScratchDatabase() terminates every backend still connected
// to the scratch database (pg_terminate_backend) so DROP DATABASE
// can proceed. An application pool left open at that point has its
// idle clients killed under it, and config/database.js reports each
// one as "Unexpected PostgreSQL pool error ... 57P01". Ending the
// pool first, through its own end(), leaves nothing to terminate.
// CP534X.3 saw exactly two such errors from TurnTimeoutTest.

/**
 * @param {Array<{name: string, run: () => any}>} steps - in order
 * @param {object} [options]
 * @param {(line: string) => void} [options.log]
 * @returns {Promise<Array<{name: string, ok: boolean, error?: Error}>>}
 */
export async function runTeardownSteps(steps, { log = console.log } = {}) {

    const results = [];

    for (const { name, run } of steps) {
        try {
            await run();
            results.push({ name, ok: true });
        } catch (error) {
            results.push({ name, ok: false, error });
            log(`  TEARDOWN: "${name}" failed - ` +
                String((error && error.message) || error).split("\n")[0]);
        }
    }

    return results;

}

/**
 * Ends a pg.Pool unless it is absent or already ended. Uses the
 * pool's own end() - never a backend termination - so its clients
 * close cleanly instead of being killed by the drop.
 *
 * @param {object|null} pool
 */
export async function endPool(pool) {
    if (pool && pool.ended !== true && pool.ending !== true) {
        await pool.end();
    }
}

// ---- CP534X.15: A FAILURE BEFORE THE MAIN TRY ----
//
// Between creating the scratch database and entering its main try, a
// suite builds its pools one at a time, and any step may fail - or
// find PostgreSQL unreachable and skip. Whatever was built by then
// must be ended before the drop, exactly as in the main finally, and
// a step that fails must be reported, not swallowed.
//
// Pools are passed as GETTERS, read when their step runs, so a pool
// whose construction never happened (still null) is skipped by
// endPool rather than special-cased by every caller.
//
// The drop is the caller's cleanupScratchDatabase - the one
// authoritative path, which proves the server is the disposable one
// before it terminates or drops anything, so this adds no new way to
// reach a database. It never throws; a result that is not a verified
// drop is turned into a failed, reported step here.

/**
 * @param {object} options
 * @param {Array<[string, () => object|null]>} options.pools - label and
 *        getter, in closing order
 * @param {() => Promise<{dropped: boolean, error?: Error}>} options.drop
 * @param {(line: string) => void} [options.log]
 * @returns {Promise<{ok: boolean, results: Array<{name: string, ok: boolean,
 *          error?: Error}>}>} - never rejects
 */
export async function bootstrapCleanup({ pools = [], drop, log = console.log }) {

    const results = await runTeardownSteps([
        ...pools.map(([label, get]) => ({
            name: `end ${label}`,
            run: () => endPool(get())
        })),
        {
            name: "drop the scratch database",
            run: async () => {
                const outcome = await drop();
                if (!outcome || outcome.dropped !== true) {
                    throw (outcome && outcome.error) ||
                        new Error("the scratch database was not dropped");
                }
            }
        }
    ], { log });

    return { ok: results.every((step) => step.ok), results };

}
