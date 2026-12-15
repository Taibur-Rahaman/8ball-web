// ============================================================
// DRILLS PERSISTENCE (Wave 15, 2026-12-15)
// ============================================================
//
// The audit (P2) found DrillService holding active drills,
// the hidden-point feed and the batch-2 anti-farming limits
// in in-memory Maps: every restart reset the 250 Coins/day
// cap and the 60s cooldown, wiped the feed/history and lost
// any drill in progress. Migration 074 gives that state
// tables (drill_active, drill_completions; limits derived
// from completions) and DrillService reads/writes Postgres
// when wired with a pool (server.js).
//
//   A. start / complete / feed against real Postgres, same
//      shapes and error codes as the in-memory service,
//      cooldown + daily cap enforced, capped pass pays 0.
//   B. restart simulation: a brand-new DrillService on the
//      same database sees the feed (own records only), the
//      cooldown and the cap still bind, an active drill
//      survives and completes, double-start is refused
//      across instances, expired/invalid completions consume
//      the active row and write no completion/feed row.
//   C. bites proof: the in-memory-only service (no db)
//      demonstrably resets cap/cooldown/feed/active on a
//      simulated restart - the defect Wave 15 closes.
//   D. migration 074 idempotency + pre-074 behaviour: with
//      the tables dropped, calls throw (routes answer 503)
//      instead of silently falling back to memory.
//   S. source: server.js wires db: pgPool; the feed route
//      awaits feedRecordsFor; 074 is IF NOT EXISTS with no
//      INSERTs; no innerHTML.
//
// The DB section skips cleanly without a disposable
// database; the run then reports the skip, not a pass.
//
// Run: node server/tests/DrillPersistenceTest.js
//      npm test -- --filter=DrillPersistence

process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import {
    assertNotProduction,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchDatabaseName,
    scratchPool,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) =>
    fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

console.log("\nDRILLS PERSISTENCE (Wave 15)\n");

let dbError = null;
let pool = null;
let appPool = null;
// Wave 12 merge fix (ScratchIdentityGateTest G4): flag proves
// redirect before finally imports config/database.js.
let redirected = false;

{
    const permission = await checkCreateDatabasePermission();

    if (!permission.ok) {
        console.log(`\n  DB section SKIPPED - ${permission.reason}\n`);
        console.log(
            "  NOTE: the DB section did not run - no disposable " +
            "database was available. The Postgres claims (cap, " +
            "cooldown, feed and active drills survive a " +
            "restart) are NOT verified by this run.\n");
        process.exit(2);
    }
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);
console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED");

await createScratchDatabase(scratch);

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);
    redirected = true;

    const { default: DrillService } =
        await import("../services/DrillService.js");

    pool = await scratchPool(scratch);

    let seq = 0;
    const makeUser = async () => {
        seq += 1;
        const { rows } = await pool.query(
            `INSERT INTO users (username, email, password_hash,
                                matches_played, created_at)
             VALUES ($1, $2, 'x', 99, now() - interval '30 days')
             RETURNING id`,
            [`drillpersist${seq}`,
                `drillpersist${seq}@example.invalid`]);
        return rows[0].id;
    };

    // Fake Coins ledger: records grants, can refuse one.
    const grants = [];
    let refuseNextGrant = false;
    const coins = {
        async grant(userId, amount, reason, referenceId) {
            if (refuseNextGrant) {
                refuseNextGrant = false;
                return { ok: false, error: "REFUSED" };
            }
            grants.push({ userId, amount, reason, referenceId });
            const balance = grants
                .filter((g) => g.userId === userId)
                .reduce((sum, g) => sum + g.amount, 0);
            return { ok: true, balance };
        }
    };
    const paidTo = (userId) => grants
        .filter((g) => g.userId === userId)
        .reduce((sum, g) => sum + g.amount, 0);

    // One injected clock for every DB-backed instance, so a
    // "restart" is a new service over the same DB and time.
    let now = Date.UTC(2026, 11, 15, 12, 0, 0);
    const fed = [];
    const makeService = (extra = {}) => new DrillService({
        coins,
        db: pool,
        now: () => now,
        onFeedRecord: (record) => fed.push(record),
        ...extra
    });

    const PASSING = { attempts: 10, pots: 8, keptTurn: 6 };

    const passOnce = async (svc, userId) => {
        const started = await svc.start(userId, "long-pot");
        if (!started.ok) {
            return { started, done: null };
        }
        const done = await svc.complete(
            started.drill.drillId, userId, PASSING);
        return { started, done };
    };

    const a = await makeUser();
    const b = await makeUser();

    const drills = makeService();

    // ========================================================
    section("A. start/complete/feed/cooldown/cap on Postgres");

    const started = await drills.start(a, "long-pot");
    check("A1 a drill starts, exact shape, 2 minutes",
        started.ok &&
        Object.keys(started.drill).sort().join(",") ===
            "drillId,endsAt,kind,startedAt,userId" &&
        started.drill.userId === a &&
        started.drill.kind === "long-pot" &&
        started.drill.endsAt - started.drill.startedAt === 120_000);
    check("A2 a second start is DRILL_ALREADY_ACTIVE",
        (await drills.start(a, "break")).error ===
            "DRILL_ALREADY_ACTIVE");
    check("A3 an unknown drill kind is UNKNOWN_DRILL",
        (await drills.start(b, "trick")).error === "UNKNOWN_DRILL");
    check("A4 a non-uuid player is INVALID_PLAYER, not a pg error",
        (await drills.start("u1", "break")).error ===
            "INVALID_PLAYER");
    check("A5 a uuid with no users row is INVALID_PLAYER (FK)",
        (await drills.start(randomUUID(), "break")).error ===
            "INVALID_PLAYER");

    const done = await drills.complete(
        started.drill.drillId, a, PASSING);
    check("A6 a passing drill scores, passes and pays 50",
        done.ok && done.passed && done.score === 78 &&
        done.rewardCoins === 50 && done.balance === 50 &&
        done.dailyCapReached === false &&
        done.subScores.pot === 80 &&
        done.subScores.control === 75 &&
        done.subScores.safety === null &&
        done.subScores.break === null);

    const feedA = await drills.feedRecordsFor(a);
    check("A7 the feed record persists, exact shape, no extras",
        feedA.length === 1 &&
        Object.keys(feedA[0]).sort().join(",") ===
            "at,attempts,drill,durationMs,kind,passed,pots," +
            "safeties,score,subScores,userId" &&
        feedA[0].userId === a && feedA[0].kind === "drill" &&
        feedA[0].drill === "long-pot" && feedA[0].score === 78 &&
        feedA[0].passed === true && feedA[0].attempts === 10 &&
        feedA[0].pots === 8 && feedA[0].safeties === 0 &&
        feedA[0].at === new Date(now).toISOString() &&
        !("rewardCoins" in feedA[0]) &&
        !("hiddenPoint" in feedA[0]));
    check("A8 feedRecordsFor is own-records only",
        (await drills.feedRecordsFor(b)).length === 0 &&
        (await drills.feedRecordsFor("u1")).length === 0);
    check("A9 the onFeedRecord consumer fired with the record",
        fed.length === 1 && fed[0].userId === a &&
        fed[0].score === 78);

    const tooSoon = await drills.start(a, "long-pot");
    check("A10 an immediate restart is DRILL_COOLDOWN with a wait",
        tooSoon.ok === false &&
        tooSoon.error === "DRILL_COOLDOWN" &&
        tooSoon.retryAfterMs > 0 && tooSoon.retryAfterMs <= 60_000);

    // Four more passes: 5 x 50 = the 250/day cap exactly.
    let capLoopOk = true;
    for (let i = 0; i < 4; i += 1) {
        now += 60_000;
        const round = await passOnce(drills, a);
        capLoopOk = capLoopOk && round.done &&
            round.done.ok && round.done.rewardCoins === 50;
    }
    check("A11 passes 2-5 pay up to the 250 cap", capLoopOk &&
        paidTo(a) === 250);

    now += 60_000;
    const capped = await passOnce(drills, a);
    check("A12 the 6th pass is capped: scores, feeds, pays 0",
        capped.done.ok && capped.done.passed &&
        capped.done.rewardCoins === 0 &&
        capped.done.dailyCapReached === true &&
        paidTo(a) === 250 &&
        (await drills.feedRecordsFor(a)).length === 6);

    // A second player's history, for the own-only restart read.
    now += 60_000;
    const bStarted = await drills.start(b, "safety");
    const bDone = await drills.complete(bStarted.drill.drillId, b,
        { attempts: 10, safeties: 8, successful: 8 });
    check("A13 a safety drill scores and pays for player B",
        bDone.ok && bDone.passed && bDone.score === 80 &&
        bDone.rewardCoins === 50 &&
        bDone.subScores.safety === 80);

    // ========================================================
    section("B. restart simulation (new service, same DB)");

    const restarted = makeService();

    const feedAfter = await restarted.feedRecordsFor(a);
    check("B1 feed history survives the restart, own records only",
        feedAfter.length === 6 &&
        feedAfter.every((r) => r.userId === a) &&
        (await restarted.feedRecordsFor(b)).length === 1 &&
        (await restarted.feedRecords()).length === 7);

    now += 60_000;
    const cappedAfter = await passOnce(restarted, a);
    check("B2 the daily cap still binds after the restart",
        cappedAfter.done.ok && cappedAfter.done.passed &&
        cappedAfter.done.rewardCoins === 0 &&
        cappedAfter.done.dailyCapReached === true &&
        paidTo(a) === 250);

    const c = await makeUser();
    const cRound = await passOnce(restarted, c);
    const restarted2 = makeService();
    const cTooSoon = await restarted2.start(c, "long-pot");
    check("B3 the cooldown still binds after the restart",
        cRound.done.ok &&
        cTooSoon.error === "DRILL_COOLDOWN" &&
        cTooSoon.retryAfterMs > 0);

    const d = await makeUser();
    const dStarted = await restarted.start(d, "long-pot");
    check("B4 double-start refused across instances",
        dStarted.ok &&
        (await restarted2.start(d, "break")).error ===
            "DRILL_ALREADY_ACTIVE");
    const dDone = await restarted2.complete(
        dStarted.drill.drillId, d, PASSING);
    check("B5 an active drill survives the restart and completes",
        dDone.ok && dDone.passed && dDone.rewardCoins === 50);

    const e = await makeUser();
    const eStarted = await restarted.start(e, "break");
    now = eStarted.drill.endsAt + 10_001;
    const eFreed = await restarted2.start(e, "safety");
    check("B6 an expired active row is cleaned on start",
        eStarted.ok && eFreed.ok &&
        eFreed.drill.drillId !== eStarted.drill.drillId &&
        (await restarted2.complete(
            eStarted.drill.drillId, e, PASSING)).error ===
            "DRILL_NOT_FOUND");
    await restarted2.complete(eFreed.drill.drillId, e,
        { attempts: 10, safeties: 0, successful: 0 });

    const f = await makeUser();
    const fStarted = await restarted.start(f, "long-pot");
    const fInvalid = await restarted.complete(
        fStarted.drill.drillId, f, { attempts: 61, pots: 0 });
    const fRows = await pool.query(
        `SELECT count(*)::int AS n FROM drill_completions
          WHERE user_id = $1`, [f]);
    check("B7 invalid results consume the drill, write no row/feed",
        fInvalid.error === "INVALID_RESULTS" &&
        fRows.rows[0].n === 0 &&
        (await restarted.feedRecordsFor(f)).length === 0 &&
        (await restarted.complete(
            fStarted.drill.drillId, f, PASSING)).error ===
            "DRILL_NOT_FOUND");
    check("B8 an invalid completion starts no cooldown",
        (await restarted.start(f, "long-pot")).ok === true);

    const g = await makeUser();
    const gStarted = await restarted.start(g, "long-pot");
    now = gStarted.drill.endsAt + 10_001;
    const gExpired = await restarted.complete(
        gStarted.drill.drillId, g, PASSING);
    const gRows = await pool.query(
        `SELECT count(*)::int AS n FROM drill_completions
          WHERE user_id = $1`, [g]);
    check("B9 an expired completion consumes, writes no row/feed",
        gExpired.error === "DRILL_EXPIRED" &&
        gRows.rows[0].n === 0 &&
        (await restarted.feedRecordsFor(g)).length === 0 &&
        (await restarted.complete(
            gStarted.drill.drillId, g, PASSING)).error ===
            "DRILL_NOT_FOUND" &&
        (await restarted.start(g, "long-pot")).ok === true);

    const h = await makeUser();
    const i = await makeUser();
    const hStarted = await restarted.start(h, "long-pot");
    check("B10 another player's drill is NOT_YOUR_DRILL, unconsumed",
        (await restarted.complete(
            hStarted.drill.drillId, i, PASSING)).error ===
            "NOT_YOUR_DRILL" &&
        (await restarted.complete(
            hStarted.drill.drillId, h, PASSING)).ok === true);

    const j = await makeUser();
    const jStarted = await restarted.start(j, "long-pot");
    const jDone = await restarted.complete(jStarted.drill.drillId, j,
        { attempts: 2, pots: 2, keptTurn: 2 });
    check("B11 below min attempts scores and feeds, cannot pass/pay",
        jDone.ok && jDone.score === 100 && jDone.passed === false &&
        jDone.rewardCoins === 0 &&
        (await restarted.feedRecordsFor(j)).length === 1);

    const k = await makeUser();
    refuseNextGrant = true;
    const kRound = await passOnce(restarted, k);
    const kRow = await pool.query(
        `SELECT reward_coins FROM drill_completions
          WHERE user_id = $1 ORDER BY completed_at DESC LIMIT 1`,
        [k]);
    now += 60_000;
    const kSecond = await passOnce(restarted, k);
    check("B12 a refused grant un-counts the recorded reward",
        kRound.done.ok && kRound.done.rewardCoins === 0 &&
        kRow.rows[0].reward_coins === 0 &&
        kSecond.done.rewardCoins === 50 && paidTo(k) === 50);

    const l = await makeUser();
    const throwing = makeService({
        onFeedRecord: () => { throw new Error("consumer down"); }
    });
    const lRound = await passOnce(throwing, l);
    check("B13 a throwing feed consumer cannot fail the drill",
        lRound.done.ok && lRound.done.rewardCoins === 50 &&
        (await restarted.feedRecordsFor(l)).length === 1);

    // The cap is per UTC day: tomorrow it pays again.
    now = Date.UTC(2026, 11, 16, 0, 1, 0);
    const nextDay = await passOnce(restarted, a);
    check("B14 the cap resets on the next UTC day, not on restart",
        nextDay.done.ok && nextDay.done.rewardCoins === 50 &&
        nextDay.done.dailyCapReached === false &&
        paidTo(a) === 300);

    // ========================================================
    section("C. bites proof: in-memory-only resets on restart");

    let mNow = Date.UTC(2026, 11, 15, 12, 0, 0);
    const mGrants = [];
    const mCoins = {
        async grant(userId, amount) {
            mGrants.push(amount);
            return {
                ok: true,
                balance: mGrants.reduce((s, v) => s + v, 0)
            };
        }
    };
    const memory = new DrillService({
        coins: mCoins, now: () => mNow
    });
    let mPaid = 0;
    for (let n = 0; n < 5; n += 1) {
        const s = memory.start("u1", "long-pot");
        const r = await memory.complete(s.drill.drillId, "u1", PASSING);
        mPaid += r.rewardCoins;
        mNow += 60_000;
    }
    const mCappedStart = memory.start("u1", "long-pot");
    const mCapped = await memory.complete(
        mCappedStart.drill.drillId, "u1", PASSING);
    const mActive = memory.start("u2", "break");

    // Simulated restart of the OLD shape: a fresh instance.
    const memoryRestarted = new DrillService({
        coins: mCoins, now: () => mNow
    });
    const mAfterStart = memoryRestarted.start("u1", "long-pot");
    const mAfter = mAfterStart.ok
        ? await memoryRestarted.complete(
            mAfterStart.drill.drillId, "u1", PASSING)
        : null;
    check("C1 in-memory: cap + cooldown reset on restart (the bug)",
        mPaid === 250 && mCapped.dailyCapReached === true &&
        mCapped.rewardCoins === 0 &&
        mAfterStart.ok === true &&
        mAfter !== null && mAfter.rewardCoins === 50);
    check("C2 in-memory: feed and active drill are lost on restart",
        memory.feedRecords().length === 6 &&
        memoryRestarted.feedRecords().length === 1 &&
        (await memoryRestarted.complete(
            mActive.drill.drillId, "u2", PASSING)).error ===
            "DRILL_NOT_FOUND");

    // ========================================================
    section("D. migration 074 idempotency + pre-074 fail-closed");

    const migration = read(
        "database/migrations/074_drills_persistence.sql");
    await pool.query(migration);
    await pool.query(migration);
    check("D1 re-running 074 twice is a no-op, rows intact",
        (await restarted.feedRecordsFor(a)).length === 8);

    await pool.query(
        `DROP TABLE drill_completions, drill_active CASCADE`);

    let startThrew = null;
    try {
        await restarted.start(a, "long-pot");
    } catch (error) {
        startThrew = error;
    }
    check("D2 pre-074 start throws (route 503), no memory fallback",
        Boolean(startThrew) && startThrew.code === "42P01");

    let feedThrew = null;
    try {
        await restarted.feedRecordsFor(a);
    } catch (error) {
        feedThrew = error;
    }
    check("D3 pre-074 feed throws, not an empty lie",
        Boolean(feedThrew) && feedThrew.code === "42P01");

    await pool.query(migration);
    check("D4 applying 074 restores service (empty, honest)",
        (await restarted.feedRecordsFor(a)).length === 0 &&
        (await restarted.start(a, "long-pot")).ok === true);

    // ========================================================
    section("S. source pins");

    const server = read("server/server.js");
    const route = read("server/routes/drills.routes.js");
    const service = read("server/services/DrillService.js");
    check("S1 server.js wires the pool into DrillService",
        /const drillService = new DrillService\(\{[\s\S]*?db: pgPool,/
            .test(server));
    check("S2 the stale drills-in-memory comment is gone",
        !server.includes("drills keep their own stores"));
    check("S3 the feed route awaits feedRecordsFor",
        route.includes(
            "feed: await drills.feedRecordsFor(req.userId)"));
    check("S4 074 creates both tables IF NOT EXISTS, no INSERTs",
        (migration.match(/CREATE TABLE IF NOT EXISTS/g) || [])
            .length === 2 &&
        migration.includes("drill_completions") &&
        migration.includes("drill_active") &&
        !/^\s*INSERT\s/im.test(migration));
    check("S5 one-active-per-player is a database constraint",
        migration.includes(
            "CONSTRAINT drill_active_one_per_player") &&
        migration.includes("UNIQUE (user_id)"));
    check("S6 limits are derived, no limits table",
        migration.includes("DERIVED from") &&
        !migration.includes("drill_limits") &&
        service.includes("sum(reward_coins)"));
    check("S7 no innerHTML in the service or the route",
        !service.includes("innerHTML") &&
        !route.includes("innerHTML"));

} catch (error) {
    dbError = error;
} finally {
    try { if (pool) await pool.end(); } catch { /* closed */ }
    if (redirected) {
        appPool = (await import("../config/database.js")).default;
    }
    try { if (appPool) await appPool.end(); } catch { /* closed */ }
    await cleanupScratchDatabase(scratch);
}

if (dbError) {
    failed += 1;
    console.log(`\n  FATAL  ${dbError.message}`);
    console.log(dbError.stack);
}

console.log(`\nDRILLS PERSISTENCE: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
