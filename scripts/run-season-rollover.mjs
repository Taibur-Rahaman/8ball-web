// ============================================================
// SEASON ROLLOVER — OPERATOR CLI (2026-12-13, Step 3)
// ============================================================
//
//   node scripts/run-season-rollover.mjs [YYYY-MM]
//
// Rolls over one finished season: tier Coins once per player,
// tier cue skin (7 days, best-effort), visible rating back to
// 1000, hidden point untouched.
//
// With no argument it rolls over the most recently finished
// season (last month). A season that has not ended yet is
// refused. A second run for the same season pays nothing extra
// (the SEASON coin_transactions row is the record).
//
// This is the invocation path until the scheduler is wired:
// either this script on a VM cron (monthly, on the 1st), or
// startSeasonRolloverScheduler() from the server boot. It
// prints the job result as JSON and exits 0 on success, 1 on
// refusal or failure. It never touches the live site, DNS or
// Cloudflare — it only talks to the database in .env.

import "dotenv/config";

import pool from "../server/config/database.js";
import {
    runSeasonRollover, previousSeasonId
} from "../server/jobs/SeasonRolloverJob.js";

const arg = process.argv[2] || null;

const seasonId = arg || previousSeasonId();

const result = await runSeasonRollover(pool, { seasonId });

console.log(JSON.stringify(result, null, 2));

await pool.end();

process.exit(result.ok ? 0 : 1);
