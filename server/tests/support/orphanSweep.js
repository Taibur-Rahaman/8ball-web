// ============================================================
// ORPHANED SCRATCH DATABASE SWEEP (CP534V)
// ============================================================
//
// A suite that is killed outright - SIGKILL, a runner timeout, a
// watchdog - never reaches its finally, and the CP534V exit listener
// cannot run async code to drop anything. Those databases are
// removed here, and only here, by an explicitly invoked operation:
//
//   node scripts/sweep-scratch-databases.mjs           (dry run)
//   ALLOW_SCRATCH_ORPHAN_DROP=1 \
//     node scripts/sweep-scratch-databases.mjs --drop  (destructive)
//
// ---- WHAT HAS TO HOLD FIRST ----
//   1. the CP534S opt-in and TEST_DB_* are valid - the sweep's only
//      connection details; DB_* and .env's server are never used
//   2. a FRESH identity check of the disposable server passes
//   3. the listing itself runs on a connection that re-checks that
//      identity before it reads pg_database
//   4. destructive mode needs BOTH --drop and
//      ALLOW_SCRATCH_ORPHAN_DROP=1; either alone is a dry run or a
//      refusal, never a drop
//   5. immediately before dropping, the server's identity is checked
//      AGAIN, and every individual drop checks it once more on its
//      own connection (dropScratchDatabase)
//
// ---- WHAT IS ELIGIBLE ----
// Only names matching the exact scratch policy
// 8ball_integration_<pid>_<timestamp>, never a template, never a
// production name, never one with open connections, and never one
// younger than minAgeMs (default one hour): a young scratch database
// may belong to a run that is still going.
//
// ---- EXIT STATUS ----
//   0  nothing is left: no candidates, or every candidate dropped
//   2  candidates remain - a dry run, or databases skipped as busy,
//      young or otherwise ineligible
//   1  refused, or any drop failed
//
// Never prints a connection value.

import {
    FORBIDDEN_DATABASE_NAMES,
    disposableDatabaseConfig,
    dropScratchDatabase,
    isScratchDatabaseName,
    listDisposableServerDatabases,
    originalDatabaseName,
    verifyDisposableServer
} from "./scratchDatabase.js";

export const SWEEP_DROP_OPT_IN = "ALLOW_SCRATCH_ORPHAN_DROP";
export const SWEEP_DROP_FLAG = "--drop";
export const DEFAULT_MIN_AGE_MS = 60 * 60 * 1000;

const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

const firstLine = (error) =>
    String((error && error.message) || error).split("\n")[0];

/**
 * Sorts every database the server listed into what may be dropped,
 * what is skipped (and why), and what is not a scratch database at
 * all. Pure.
 */
export function classifyScratchDatabases(rows, {
    now,
    minAgeMs = DEFAULT_MIN_AGE_MS,
    forbiddenNames = []
} = {}) {

    const forbidden = new Set(forbiddenNames
        .filter((n) => typeof n === "string" && n.trim() !== "")
        .map((n) => n.trim().toLowerCase()));

    const eligible = [];
    const skipped = [];
    const ignored = [];

    for (const row of rows) {

        const name = row && row.name;

        if (!isScratchDatabaseName(name) || row.is_template === true) {
            ignored.push(String(name));
            continue;
        }

        if (forbidden.has(name.toLowerCase())) {
            skipped.push({ name, reason: "a configured production name" });
            continue;
        }

        const createdAt = Number(name.split("_").pop());

        if (!Number.isFinite(createdAt) || createdAt > now + FUTURE_TOLERANCE_MS) {
            skipped.push({ name, reason: "its timestamp is in the future" });
            continue;
        }

        if (now - createdAt < minAgeMs) {
            skipped.push({
                name,
                reason: "younger than the minimum age - it may belong " +
                    "to a run still in progress"
            });
            continue;
        }

        if (Number(row.connections) > 0) {
            skipped.push({
                name,
                reason: `${row.connections} open connection(s)`
            });
            continue;
        }

        eligible.push(name);

    }

    return { eligible, skipped, ignored };

}

/**
 * @returns {Promise<{exitCode: 0|1|2, mode: string, dropped: string[],
 *          failed: Array<{name, error}>, skipped: Array, eligible: string[],
 *          refused?: string}>}
 */
export async function sweepOrphanedScratchDatabases({
    env = process.env,
    argv = [],
    now = Date.now(),
    minAgeMs = DEFAULT_MIN_AGE_MS,
    log = console.log,
    databaseConfig = (e) => disposableDatabaseConfig(e),
    verifyServer = (e) => verifyDisposableServer(e),
    listDatabases = (e) => listDisposableServerDatabases(e),
    dropDatabase = (name, e) => dropScratchDatabase(name, e)
} = {}) {

    const refuse = (reason) => {
        log(`  SWEEP REFUSED: ${reason}`);
        return { exitCode: 1, mode: "refused", refused: reason,
            dropped: [], failed: [], skipped: [], eligible: [] };
    };

    const wantsDrop = argv.includes(SWEEP_DROP_FLAG);
    const dropAllowed = env[SWEEP_DROP_OPT_IN] === "1";

    if (wantsDrop && !dropAllowed) {
        return refuse(`${SWEEP_DROP_FLAG} needs ${SWEEP_DROP_OPT_IN}=1 ` +
            "as a second, explicit opt-in");
    }

    try {
        databaseConfig(env);
    } catch (error) {
        return refuse(firstLine(error));
    }

    const first = await Promise.resolve(verifyServer(env))
        .catch((error) => ({ ok: false, problems: [firstLine(error)] }));

    if (!first || first.ok !== true) {
        return refuse("the disposable server's identity was not " +
            "established: " + ((first && first.problems) || []).join("; "));
    }

    let rows;

    try {
        rows = await listDatabases(env);
    } catch (error) {
        return refuse(`listing failed: ${firstLine(error)}`);
    }

    const { eligible, skipped } = classifyScratchDatabases(rows, {
        now,
        minAgeMs,
        forbiddenNames: [...FORBIDDEN_DATABASE_NAMES, originalDatabaseName()]
    });

    for (const s of skipped) {
        log(`  SKIPPED  ${s.name}  (${s.reason})`);
    }

    const destructive = wantsDrop && dropAllowed;

    if (!destructive) {
        for (const name of eligible) {
            log(`  WOULD DROP  ${name}`);
        }
        log(`\n  dry run: ${eligible.length} eligible, ${skipped.length} ` +
            "skipped, nothing dropped" +
            (eligible.length ? ` - re-run with ${SWEEP_DROP_OPT_IN}=1 and ` +
                `${SWEEP_DROP_FLAG} to drop them` : ""));
        return {
            exitCode: eligible.length + skipped.length > 0 ? 2 : 0,
            mode: "dry-run", dropped: [], failed: [], skipped, eligible
        };
    }

    // Revalidated immediately before anything is dropped.
    const again = await Promise.resolve(verifyServer(env))
        .catch((error) => ({ ok: false, problems: [firstLine(error)] }));

    if (!again || again.ok !== true) {
        return refuse("the server's identity changed or could not be " +
            "re-established before dropping: " +
            ((again && again.problems) || []).join("; "));
    }

    const dropped = [];
    const failed = [];

    for (const name of eligible) {
        try {
            // dropScratchDatabase re-checks the name AND the server's
            // identity on its own connection, then verifies the drop.
            await dropDatabase(name, env);
            dropped.push(name);
            log(`  DROPPED  ${name}`);
        } catch (error) {
            failed.push({ name, error: firstLine(error) });
            log(`  FAILED   ${name}  (${firstLine(error)})`);
        }
    }

    log(`\n  sweep: ${dropped.length} dropped, ${failed.length} failed, ` +
        `${skipped.length} skipped`);

    return {
        exitCode: failed.length > 0 ? 1 : (skipped.length > 0 ? 2 : 0),
        mode: "drop", dropped, failed, skipped, eligible
    };

}
