// ============================================================
// LEVEL-BADGE BACKFILL — OPERATOR CLI (2026-12-15, §3)
// ============================================================
//
//   node scripts/backfill-level-badges.mjs
//
// Run once after migration 061 deploys: every existing
// player gets the milestone badges for the level they
// already hold (source BACKFILL), announced as a gift, not
// silent. Idempotent by UNIQUE(user_id, badge_id) - a second
// run grants nothing. The settlement hook also catches each
// player up on their next settled match, so this script is
// for shelves to be right immediately, not a correctness
// requirement. Prints the granted count as JSON.

import "dotenv/config";

import pool from "../server/config/database.js";
import BadgeService from "../server/services/BadgeService.js";

const result = await BadgeService.backfillLevelBadges(pool);

console.log(JSON.stringify(result, null, 2));

await pool.end();

process.exit(result.ok ? 0 : 1);
