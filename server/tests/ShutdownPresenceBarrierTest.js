// ============================================================
// GRACEFUL SHUTDOWN PRESENCE BARRIER - CP61
// ============================================================
//
// ---- THE RACE ----
//
// A socket 'disconnect' listener has nobody to await it, so
// server.js starts handleSocketDisconnect and does not wait for
// it. That handler writes match_players.left_at through
// recordPlayerLeft.
//
// performShutdown drained inFlightSettlements and then called
// pgPool.end(). Nothing drained the presence writes, so
// io.close() fired the disconnect handlers and the pool could
// close underneath their queries. The failure is swallowed and
// logged (handleDisconnect.js:186-196), so the only visible
// symptom was a left_at that was never written.
//
// ---- WHY A MISSING left_at IS NOT COSMETIC ----
//
// It is the ONLY column findAbandonedMatches discovers a
// departed player by, and findIdleTurnCandidates cannot see a
// match this process no longer holds. A PLAYING match whose
// left_at was never written is invisible to BOTH arms of the
// abandonment sweep and its escrows stay LOCKED - the state
// StrandedMatchTest characterizes.
//
// CP61 does not fix that gap. A crash still loses the write and
// durable recovery is a separate problem. It removes the case
// where an ORDERLY shutdown manufactured it.
//
// ---- WHAT THIS FILE PROVES, AND WHAT IT LEAVES ALONE ----
//
// Only the shutdown-specific property. The disconnect semantics
// themselves - who may be marked away, when the grace arms, that
// a stale duplicate socket marks nothing - are already proven by
// AbandonmentSocketIntegrationTest and PlayerPresenceTest, and
// are deliberately not duplicated here.
//
// Run: node server/tests/ShutdownPresenceBarrierTest.js
//   exit 0 = passed, 1 = failed, 2 = SKIPPED (no PostgreSQL)

import "dotenv/config";

import pg from "pg";
import { io as ioClient } from "socket.io-client";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    scratchDatabaseExists,
    originalDatabaseName,
    redirectProcessToScratch,
    disposableConnection,
    scratchConnectionProof,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const STAKE = 2_000_000;
const START_BALANCE = 10_000_000;

console.log("\nGRACEFUL SHUTDOWN PRESENCE BARRIER\n");

// ============================================================
// PRE-FLIGHT - before ANY application module is loaded
// ============================================================

// CP492: Tripwire A hands every suite the sentinel DB_NAME, so the
// production name comes from the canonical source instead. It is
// only ever compared against, never connected to.
const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}`);
    console.log("  Nothing was created. Nothing ran.\n");
    process.exit(2);
}

// CP534T: a read-only row-count census of the application database
// used to be taken here, through a pool opened with the
// application's own credentials. Production is a different server
// from the verified disposable one now; section 5 proves instead
// that this suite's connection landed on the scratch database.

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`SCRATCH DATABASE: ${scratch}`);
console.log("PRODUCTION DATABASE: REFUSED");

await createScratchDatabase(scratch);

// ---- THE VERIFICATION POOL IS THIS TEST'S OWN ----
//
// Deliberately NOT the application pool. performShutdown ends
// the application pool, and the whole point of section 2 is to
// read the database AFTER that has happened. A test that shared
// the pool could not observe its own subject.
let db = null;
let serverModule = null;
const sockets = [];

try {

    await migrateScratchDatabase(scratch);

    redirectProcessToScratch(scratch);

    // CP222. Eligibility now guards matchmaking:join; this suite
    // exercises the acceptance path, so it installs an approved
    // policy for its own process. See support/compliancePolicy.js.
    await (await import("./support/compliancePolicy.js"))
        .allowRealMoneyForTests();

    process.env.POOL_SERVER_NO_AUTOSTART = "1";

    serverModule = await import("../server.js");

    const AuthService =
        (await import("../services/AuthService.js")).default;

    db = new pg.Pool({
        ...disposableConnection(),
        database: scratch,
        connectionTimeoutMillis: 5000
    });

    // ========================================================
    section("0. isolation");
    // ========================================================

    {
        const where = await db.query(
            "SELECT current_database() AS db");

        check("0a this test's pool is on the scratch database",
            where.rows[0].db === scratch, where.rows[0].db);

        if (where.rows[0].db !== scratch) {
            throw new Error("REFUSING TO CONTINUE.");
        }

        const appPool =
            (await import("../config/database.js")).default;

        const appWhere = await appPool.query(
            "SELECT current_database() AS db");

        check("0b the APPLICATION's pool is on it too",
            appWhere.rows[0].db === scratch,
            `${appWhere.rows[0].db} - if this names ` +
            `"${productionName}" the redirect came too late`);

        if (appWhere.rows[0].db !== scratch) {
            throw new Error("REFUSING TO CONTINUE.");
        }
    }

    const harness = await serverModule.startServer({
        port: 0,
        startSweeps: false
    });

    const internals = serverModule.__testInternals();

    check("0c listening on an ephemeral port with sweeps off",
        harness.port > 0 && harness.port !== 3000,
        String(harness.port));

    const BASE = `http://127.0.0.1:${harness.port}`;

    // --------------------------------------------------------
    // helpers
    // --------------------------------------------------------

    async function makeUser(username) {
        const r = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [username, `${username}@t.invalid`]);
        const id = r.rows[0].id;
        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, START_BALANCE]);
        return { id, username };
    }

    function token(user) {
        return AuthService._signAccessToken({
            id: user.id, username: user.username
        });
    }

    const TRACKED = [
        "matchmaking:joined", "paidGame:started"
    ];

    function connect(user) {
        return new Promise((resolve, reject) => {
            const s = ioClient(BASE, {
                auth: { token: token(user) },
                transports: ["websocket"],
                reconnection: false,
                forceNew: true
            });
            sockets.push(s);
            s.seen = {};
            for (const ev of TRACKED) { s.seen[ev] = []; }
            s.onAny((name, ...args) => {
                if (s.seen[name]) { s.seen[name].push(args[0]); }
            });
            const t = setTimeout(
                () => reject(new Error("connect timeout")), 8000);
            s.on("connect", () => { clearTimeout(t); resolve(s); });
            s.on("connect_error", (e) => {
                clearTimeout(t); reject(e);
            });
        });
    }

    async function seen(s, event, n = 1, ms = 8000) {
        const deadline = Date.now() + ms;
        for (;;) {
            if (s.seen[event].length >= n) {
                return s.seen[event][n - 1];
            }
            if (Date.now() > deadline) { return null; }
            await new Promise((r) => setTimeout(r, 30));
        }
    }

    async function seatsOf(matchId) {
        const r = await db.query(
            `SELECT user_id, left_at FROM match_players
             WHERE match_id = $1 ORDER BY seat_number`, [matchId]);
        return r.rows;
    }

    // ========================================================
    section("1. a REAL PLAYING match with both players connected");
    // ========================================================

    const ua = await makeUser("barrier_a");
    const ub = await makeUser("barrier_b");

    const sa = await connect(ua);
    const sb = await connect(ub);

    sa.emit("matchmaking:join", { mode: "1V1", entryFee: STAKE });

    const joinedA = await seen(sa, "matchmaking:joined", 1);

    check("1a matchmaking seated player A",
        joinedA !== null && Boolean(joinedA.match));

    if (!joinedA || !joinedA.match) {
        throw new Error("SETUP FAILED: no match was created.");
    }

    const matchId = joinedA.match.id;

    sb.emit("matchmaking:join", { mode: "1V1", entryFee: STAKE });

    await seen(sb, "matchmaking:joined", 1);

    sa.emit("paidMatch:ready", { matchId });
    sb.emit("paidMatch:ready", { matchId });

    const startedA = await seen(sa, "paidGame:started", 1);
    const startedB = await seen(sb, "paidGame:started", 1);

    check("1b the match is live for both players",
        startedA !== null && startedB !== null);

    if (!startedA || !startedB) {
        throw new Error("SETUP FAILED: the match never started.");
    }

    check("1c both left_at are NULL before shutdown",
        (await seatsOf(matchId)).every((s) => s.left_at === null));

    check("1d no presence writes are outstanding yet",
        internals.presenceWritesInFlight() === 0,
        String(internals.presenceWritesInFlight()));

    // ========================================================
    section("2. shutdown closes the pool AFTER the writes land");
    // ========================================================
    //
    // closePool: true is the case that used to lose the writes.
    // The barrier must hold the pool open until the disconnect
    // handlers io.close() fires have finished persisting.

    const shutdownStarted = Date.now();

    await serverModule.stopServer({ closePool: true });

    const shutdownMs = Date.now() - shutdownStarted;

    check("2a shutdown completed and did not hang",
        shutdownMs < 30_000, `${shutdownMs}ms`);

    check("2b no presence write is left outstanding",
        internals.presenceWritesInFlight() === 0,
        String(internals.presenceWritesInFlight()));

    // THE ASSERTION. Read on this test's OWN pool, after the
    // application pool has been ended by the shutdown.
    const afterSeats = await seatsOf(matchId);

    check("2c BOTH left_at values are durable after shutdown",
        afterSeats.length === 2 &&
        afterSeats.every((s) => s.left_at !== null),
        JSON.stringify(afterSeats) +
        "  <- a NULL here means the pool closed before the " +
        "write landed, which is the CP61 race");

    // The corollary that makes it matter: with left_at written,
    // the match is now discoverable by the disconnect arm of the
    // sweep. This asserts the DATA, not the sweep - the sweep's
    // own behaviour is AbandonmentSocketIntegrationTest's job.
    check("2d the match is therefore discoverable by left_at",
        (await db.query(
            `SELECT COUNT(*)::int AS n
             FROM matches m
             JOIN match_players mp ON mp.match_id = m.id
             WHERE m.id = $1
             AND m.status = 'PLAYING'
             AND mp.left_at IS NOT NULL`,
            [matchId]
        )).rows[0].n > 0,
        "without this the match would be invisible to BOTH " +
        "sweep arms - see StrandedMatchTest");

    // ========================================================
    section("3. a shutdown with nothing outstanding does not hang");
    // ========================================================
    //
    // stopServer is idempotent - a second call joins the first
    // rather than re-running it - so this also proves the barrier
    // cannot deadlock on a repeat signal, which orchestrators
    // send routinely.

    const secondStarted = Date.now();

    await serverModule.stopServer({ closePool: true });

    const secondMs = Date.now() - secondStarted;

    check("3a a repeat shutdown returns promptly",
        secondMs < 5_000, `${secondMs}ms`);

    check("3b and leaves nothing outstanding",
        internals.presenceWritesInFlight() === 0);

    // ========================================================
    section("4. the barrier releases on failure too");
    // ========================================================
    //
    // Structural, and deliberately so. The property is that the
    // decrement is in a .finally() rather than a .then(), so a
    // presence write that REJECTS still releases the barrier. A
    // .then() would leave the counter stuck and the next
    // shutdown would wait out its full budget for a write that
    // had already failed.
    //
    // Asserted against source because injecting a failing write
    // would mean substituting recordPlayerLeft, and a barrier
    // proven only against a substitute is not proven.

    {
        const { readFile } = await import("node:fs/promises");

        const src = await readFile(
            new URL("../server.js", import.meta.url), "utf8");

        const decrementsInFinally =
            /\.finally\(\(\) => \{\s*inFlightPresenceWrites -= 1;/
                .test(src);

        check("4a the decrement is in a .finally(), not a .then()",
            decrementsInFinally,
            "a rejected presence write must still release the " +
            "barrier");

        check("4b the barrier is bounded, not an open wait",
            /Date\.now\(\) < deadline/.test(src) &&
            /presenceDrainMs/.test(src),
            "a wedged write must not hold the process past the " +
            "SIGKILL an orchestrator will follow up with");

        check("4c the barrier waits on the counter, not a sleep",
            /while \(\s*inFlightPresenceWrites > 0/.test(src),
            "an arbitrary sleep would be timing, not a barrier");
    }

    // ========================================================
    section("5. production was never reachable");
    // ========================================================

    {
        // CP534T: was a production row-count census. Production
        // is another server now; this proves where the run was.
        const proof = await scratchConnectionProof(db, scratch);

        check("5a the run stayed on the disposable scratch database",
            proof.ok, proof.problems.join("; "));

        check("5b the harness still refuses production",
            (() => {
                try {
                    assertNotProduction("pool_platform");
                    return false;
                } catch {
                    return true;
                }
            })());
    }

} finally {

    for (const s of sockets) {
        try { s.close(); } catch { /* already gone */ }
    }

    // stopServer already ran with closePool:true inside the test.
    // This is the path where the test threw BEFORE reaching it.
    if (serverModule) {
        try {
            await serverModule.stopServer({ closePool: true });
        } catch { /* already stopped, or never started */ }
    }

    if (db) {
        await db.end().catch(() => {});
    }

    const scratchCleanup = await cleanupScratchDatabase(scratch);

    const gone = scratchCleanup.dropped;

    check("6.1 the scratch database was dropped", gone);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
