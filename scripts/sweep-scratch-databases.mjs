// ============================================================
// SWEEP ORPHANED SCRATCH DATABASES (CP534V)
// ============================================================
//
// Lists - and, only when told twice, drops - the
// 8ball_integration_<pid>_<timestamp> databases that test runs
// killed outright left behind, on the VERIFIED disposable server.
// All of the rules live in server/tests/support/orphanSweep.js.
//
//   node scripts/sweep-scratch-databases.mjs
//       dry run: what would be dropped, and what is skipped and why
//
//   ALLOW_SCRATCH_ORPHAN_DROP=1 node scripts/sweep-scratch-databases.mjs --drop
//       drops the eligible ones
//
// Requires the disposable-database opt-in and TEST_DB_* from the
// invoking shell (CP534S). It deliberately does not load .env: the
// application's DB_* are never this script's business.
//
// Exit: 0 nothing left behind, 2 candidates remain, 1 refused/failed.

import { sweepOrphanedScratchDatabases } from
    "../server/tests/support/orphanSweep.js";

console.log("\nSCRATCH DATABASE ORPHAN SWEEP\n");

const result = await sweepOrphanedScratchDatabases({
    argv: process.argv.slice(2)
});

process.exit(result.exitCode);
