// ============================================================
// A SCRATCH DATABASE FOR A SUITE'S "LIVE" SECTION (CP534T)
// ============================================================
//
// The tournament suites used to run their live-database section
// through config/database.js - the APPLICATION pool, pointed at
// whatever DB_* and .env said. That is how a suite run directly
// with `node` reached the real database.
//
// This replaces it: the live section gets a scratch database on the
// verified disposable server, through the guarded harness, or it
// gets nothing.
//
//   - permission not ok (no opt-in, no TEST_DB_*, server identity
//     wrong, server down)  -> null; the suite reports SKIPPED
//   - anything failing AFTER that (create, migrate, connect) ->
//     cleaned up and RETHROWN, so the suite fails loudly rather
//     than turning a broken harness into a skip
//
// close() ends the pool and drops the database; call it from a
// finally. Never prints a connection value.

import {
    assertNotProduction,
    checkCreateDatabasePermission,
    cleanupScratchDatabase,
    createScratchDatabase,
    migrateScratchDatabase,
    scratchDatabaseName,
    scratchPool
} from "./scratchDatabase.js";

/**
 * @param {(line: string) => void} [log]
 * @returns {Promise<null | {db: object, scratch: string,
 *          close: () => Promise<void>}>}
 */
export async function openLiveScratch(log = console.log) {

    const permission = await checkCreateDatabasePermission();

    if (!permission.ok) {
        log(`\n  SKIPPED - ${permission.reason}`);
        return null;
    }

    const scratch = scratchDatabaseName();

    assertNotProduction(scratch);

    let db = null;
    let closed = false;

    const close = async () => {

        if (closed) return;
        closed = true;

        if (db) {
            await db.end().catch(() => {});
        }

        // CP534V.1: the one authoritative cleanup path - verified,
        // never throws, reports "dropped" only when it was.
        return cleanupScratchDatabase(scratch, { log });

    };

    try {
        await createScratchDatabase(scratch);
        await migrateScratchDatabase(scratch);
        db = scratchPool(scratch);
        await db.query("SELECT 1");
    } catch (error) {
        await close();
        throw error;
    }

    return { db, scratch, close };

}
