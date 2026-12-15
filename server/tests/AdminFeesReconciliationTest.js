// AdminFeesReconciliationTest - REAL POSTGRES (Wave 7 audit).
//
// Wave 6 / migration 069 made challenge settlements write
// platform_fees rows (source_kind CHALLENGE, source_id =
// winner's escrow). This suite audits the READERS of those
// rows - GET /api/admin/fees, /overview, /matches - seeded
// with one row of every kind plus a zero-fee CHALLENGE row
// (King streak bonus) and affiliate rake_generated events
// whose shares sum to the CHALLENGE fee exactly:
//
//   1. byKind totals are correct per kind, CHALLENGE
//      included, human kindLabel beside the raw kind, and
//      totals = sum(byKind) = SUM(platform_fees) in SQL.
//   2. No double count: totals do NOT add affiliate rake
//      (rake = CHALLENGE fee here, so a double count would
//      read totals.fee + 400_000).
//   3. Window (daily) vs all-time (byKind/totals) scopes are
//      distinct: an old MATCH row is in totals, not window.
//   4. Recent CHALLENGE rows resolve source escrow ->
//      challengeId; MATCH rows keep challengeId null.
//   5. /overview fees include CHALLENGE; /matches exposes
//      challengeId with fee null (no per-table MATCH row,
//      no King-defence double count) while a paid 1V1 match
//      still shows its exact MATCH fee.
//
// Disposable scratch database via the existing harness;
// dropped in `finally`. No PostgreSQL reachable => exit 2,
// SKIPPED not PASS. Run: node server/tests/AdminFeesReconciliationTest.js

import "dotenv/config";
import express from "express";
import {
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    scratchDatabaseName,
    assertNotProduction,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
    if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
function section(t) { console.log(`\n  -- ${t} --`); }

console.log("\nADMIN FEES RECONCILIATION (Wave 7)\n");
const permission = await checkCreateDatabasePermission();
if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}\n  NO database assertion ran. SKIPPED, not PASS.\n`);
    process.exit(2);
}
const scratch = scratchDatabaseName();
assertNotProduction(scratch);
console.log(`  scratch database : ${scratch}\n`);
await createScratchDatabase(scratch);

let db = null;
let appPool = null;
let server = null;
try {
    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);
    const AuthService = (await import("../services/AuthService.js")).default;
    const { createAdminRouter } = await import("../routes/admin.routes.js");
    appPool = (await import("../config/database.js")).default;
    db = scratchPool(scratch);
    const one = async (sql, params) => (await db.query(sql, params)).rows[0];

    section("seed");
    const mkUser = async (name) => (await one(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'x') RETURNING id`,
        [name, `${name}@example.test`])).id;
    const admin = await mkUser("feesadmin");
    const winner = await mkUser("feeswinner");
    const loser = await mkUser("feesloser");
    const referrer = await mkUser("feesreferrer");
    await db.query(
        `INSERT INTO user_authorities (user_id, authority)
         VALUES ($1, 'PLATFORM_ADMIN')`, [admin]);

    const challenge = (await one(
        `INSERT INTO challenges (creator_id, category, tier, entry_fee, size, status, expires_at)
         VALUES ($1, 'KING', 'BRONZE', 2000000, 2, 'COMPLETED', now()) RETURNING id`,
        [winner])).id;
    const escrow = async (userId) => (await one(
        `INSERT INTO escrows (match_id, tournament_id, challenge_id, user_id, amount, status)
         VALUES (NULL, NULL, $1, $2, 2000000, 'SETTLED') RETURNING id`,
        [challenge, userId])).id;
    const winnerEscrow = await escrow(winner);
    const loserEscrow = await escrow(loser);
    // Second defence: fresh escrows, zero retained fee.
    const zeroEscrow = await escrow(winner).catch(() => null);
    // (challenge,user) unique may refuse a second SETTLED row
    // pre-053 shape; fall back to the loser escrow id is wrong,
    // so only seed the zero row when a distinct escrow exists.
    const match = (await one(
        `INSERT INTO matches (mode, entry_fee, pot_amount, status, winner_id, finished_at)
         VALUES ('1V1', 2000000, 4000000, 'FINISHED', $1, now()) RETURNING id`,
        [winner])).id;
    const challengeMatch = (await one(
        `INSERT INTO matches (mode, entry_fee, pot_amount, status, winner_id, challenge_id, finished_at)
         VALUES ('CHALLENGE', 0, 0, 'FINISHED', $1, $2, now()) RETURNING id`,
        [winner, challenge])).id;
    const tournamentId = (await one(`SELECT gen_random_uuid() AS id`)).id;

    const fee = (kind, sourceId, gross, feeUnits, bps, ageDays = 0) => db.query(
        `INSERT INTO platform_fees (source_kind, source_id, gross_units, fee_units, fee_bps, created_at)
         VALUES ($1, $2, $3, $4, $5, now() - ($6 || ' days')::interval)`,
        [kind, sourceId, gross, feeUnits, bps, String(ageDays)]);
    await fee("MATCH", match, 4_000_000, 400_000, 1000);
    await fee("TOURNAMENT", tournamentId, 1_000_000, 100_000, 1000);
    await fee("CHALLENGE", winnerEscrow, 4_000_000, 400_000, 1000);
    if (zeroEscrow) await fee("CHALLENGE", zeroEscrow, 4_000_000, 0, 0);
    // Old row: all-time only, outside a 30-day window.
    const oldMatch = (await one(
        `INSERT INTO matches (mode, entry_fee, pot_amount, status, finished_at)
         VALUES ('1V1', 1000000, 2000000, 'FINISHED', now()) RETURNING id`)).id;
    await fee("MATCH", oldMatch, 2_000_000, 200_000, 1000, 60);

    // Affiliate rake: shares of the CHALLENGE fee, summing to
    // it exactly (200k per escrow owner). Attribution only.
    for (const [referred, ref] of [[winner, winnerEscrow], [loser, loserEscrow]]) {
        await db.query(
            `INSERT INTO affiliate_events (referrer_user_id, referred_user_id, kind, amount_units, reference_id)
             VALUES ($1, $2, 'rake_generated', 200000, $3)`,
            [referrer, referred, ref]);
    }

    const app = express();
    app.use(express.json());
    app.use("/api/admin", createAdminRouter({ db }));
    server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
    const base = `http://127.0.0.1:${server.address().port}/api/admin`;
    const token = AuthService._signAccessToken({ id: admin, username: "feesadmin" });
    const call = async (p) => {
        const r = await fetch(base + p, { headers: { Authorization: `Bearer ${token}` } });
        return { status: r.status, body: await r.json().catch(() => ({})) };
    };

    section("A. /fees totals by kind");
    const f = await call("/fees?days=30");
    const byKind = Object.fromEntries((f.body.byKind || []).map((k) => [k.kind, k]));
    const sqlTotal = Number((await one(
        `SELECT COALESCE(SUM(fee_units),0)::bigint AS n FROM platform_fees`)).n);
    check("A1 200 with all three kinds", f.status === 200 &&
        ["CHALLENGE", "MATCH", "TOURNAMENT"].every((k) => byKind[k]),
        JSON.stringify(f.body).slice(0, 300));
    check("A2 CHALLENGE total = retained fees incl. zero row counted as settlement",
        byKind.CHALLENGE?.fee === 400_000 &&
        byKind.CHALLENGE?.gross === (zeroEscrow ? 8_000_000 : 4_000_000) &&
        byKind.CHALLENGE?.count === (zeroEscrow ? 2 : 1),
        JSON.stringify(byKind.CHALLENGE));
    check("A3 MATCH / TOURNAMENT totals exact (old MATCH in all-time)",
        byKind.MATCH?.fee === 600_000 && byKind.MATCH?.count === 2 &&
        byKind.TOURNAMENT?.fee === 100_000 && byKind.TOURNAMENT?.count === 1,
        JSON.stringify(f.body.byKind));
    check("A4 human labels beside raw kinds",
        byKind.CHALLENGE?.kindLabel === "Challenge" &&
        byKind.MATCH?.kindLabel === "Match" &&
        byKind.TOURNAMENT?.kindLabel === "Tournament");
    check("A5 totals = sum(byKind) = SQL SUM(platform_fees)",
        f.body.totals?.fee === sqlTotal && sqlTotal === 1_100_000 &&
        f.body.totals.fee === f.body.byKind.reduce((a, k) => a + k.fee, 0),
        `totals ${f.body.totals?.fee} sql ${sqlTotal}`);

    section("B. no double count with affiliate rake");
    const rake = Number((await one(
        `SELECT COALESCE(SUM(amount_units),0)::bigint AS n FROM affiliate_events
          WHERE kind = 'rake_generated'`)).n);
    check("B1 rake shares sum to the CHALLENGE fee (attribution)",
        rake === 400_000 && rake === byKind.CHALLENGE.fee, `rake ${rake}`);
    check("B2 fee totals do NOT add rake on top",
        f.body.totals.fee === 1_100_000 && f.body.totals.fee !== sqlTotal + rake);

    section("C. window vs all-time + recent source");
    check("C1 window excludes the 60-day-old MATCH row",
        f.body.window?.fee === 900_000 && f.body.window.fee < f.body.totals.fee &&
        f.body.window.fee === f.body.daily.reduce((a, d) => a + d.fee, 0),
        JSON.stringify(f.body.window));
    const recentChallenge = f.body.recent.find((r) => r.sourceId === winnerEscrow);
    const recentMatch = f.body.recent.find((r) => r.sourceId === match);
    check("C2 recent CHALLENGE resolves winner escrow -> challengeId, human label",
        recentChallenge?.kind === "CHALLENGE" &&
        recentChallenge?.kindLabel === "Challenge" &&
        recentChallenge?.challengeId === challenge,
        JSON.stringify(recentChallenge));
    check("C3 recent MATCH challengeId null, source is the match",
        recentMatch?.challengeId === null && recentMatch?.kindLabel === "Match");

    section("D. overview + matches readers");
    const o = await call("/overview");
    check("D1 overview fees include CHALLENGE (all-time total, settled count)",
        o.body.fees?.total === 1_100_000 &&
        o.body.fees?.settled === (zeroEscrow ? 5 : 4),
        JSON.stringify(o.body.fees));
    const m = await call("/matches?status=finished&limit=50");
    const cm = m.body.matches?.find((x) => x.id === challengeMatch);
    const pm = m.body.matches?.find((x) => x.id === match);
    check("D2 challenge table: challengeId exposed, fee null (not double-counted per table)",
        cm?.challengeId === challenge && cm?.fee === null, JSON.stringify(cm));
    check("D3 paid 1V1 table: exact MATCH fee, challengeId null",
        pm?.fee === 400_000 && pm?.challengeId === null, JSON.stringify(pm));
} finally {
    if (server) await new Promise((r) => server.close(r));
    if (db) await db.end().catch(() => {});
    if (appPool) await appPool.end().catch(() => {});
    await cleanupScratchDatabase(scratch);
}
console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
