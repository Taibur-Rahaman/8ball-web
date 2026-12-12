// ============================================================
// CRASH-STRANDED PAID MATCH - RECOVERY (CP59 -> CP63)
// ============================================================
//
// ---- WHAT THIS FILE USED TO SAY, AND WHY IT CHANGED ----
//
// CP59 wrote this file to characterize a P0 defect. It asserted
// that a stale PLAYING match whose board had been lost was
// recovered by NOTHING - status stayed PLAYING, escrows stayed
// LOCKED, and real stakes were stuck with no path back. It
// passed, and it passed because the platform was broken.
//
// CP63 fixed that. Those assertions are now inverted on purpose:
// the same fixture must be VOIDED and REFUNDED. Nine assertions
// flipped, and every one was flipped deliberately rather than
// edited until the suite went green.
//
// ---- THE STATE BEING RECOVERED ----
//
//     matches.status        = 'PLAYING'
//     match_players.left_at = NULL, NULL
//     last_activity_at      = old, but NOT NULL
//     poolGames             = absent (the process died)
//     escrows               = LOCKED
//
// A non-graceful stop - SIGKILL, OOM, an uncaught exception,
// power loss - runs no socket 'disconnect' handler, so no left_at
// is written; and poolGames is never rebuilt at boot. That put
// the match beyond BOTH pre-CP63 arms: findAbandonedMatches
// requires left_at IS NOT NULL, findIdleTurnCandidates requires a
// live in-memory board.
//
// ---- WHY RECOVERY ONLY REFUNDS ----
//
// Nothing durable survives the crash that could name a winner.
// currentPlayerId, the board and the shot state are all
// process-local. So the money answer is the conservative one:
// both stakes back, winner_id left NULL. Sections 2 and 7 assert
// that no winner is ever invented.
//
// ---- WHAT IS AND IS NOT SIMULATED ----
//
// Every match here is created through the REAL matchmaking and
// paidMatch:ready path over REAL sockets, so real escrows are
// locked by the real service. Three things are forced, each
// through a seam that already existed:
//
//   internals.poolGames.delete(matchId)
//        losing process-local state IS what a crash does
//   UPDATE ... last_activity_at
//        ages a row instead of sleeping for half an hour
//   svc.bootedAt = 0
//        clears the 120s boot grace without waiting for it
//
// The races in sections 9-12 are driven by ORDERING rather than
// by luck: discovery is run, the world is changed underneath it,
// and then reconciliation is run. That is the same sequence a
// real race produces, made deterministic.
//
// Run: node server/tests/StrandedMatchTest.js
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

/** One STARTER entry fee, a real production stake. */
const STAKE = 2_000_000;

const START_BALANCE = 10_000_000;

/**
 * Fixture ages, in minutes, against the PRODUCTION threshold.
 *
 * STRANDED_MATCH_TIMEOUT_MS is 30 minutes and is NOT overridden
 * here - the point is to exercise the constant that will actually
 * run in production, not a convenient one.
 *
 * 29 and 31 rather than 30: see section 4 for why the exact
 * boundary cannot be asserted deterministically.
 */
const RECENT_MINUTES = 29;
const STALE_MINUTES = 31;

console.log("\nCRASH-STRANDED PAID MATCH RECOVERY\n");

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
// from the verified disposable one now; section 11 proves instead
// that this suite's connection landed on the scratch database.

const scratch = scratchDatabaseName();
// CP534X.33: true from the line after the redirect - see the finally.
let redirected = false;

assertNotProduction(scratch);

console.log(`SCRATCH DATABASE: ${scratch}`);
console.log("PRODUCTION DATABASE: REFUSED");

await createScratchDatabase(scratch);

let db = null;
let harness = null;
let internals = null;
const sockets = [];

try {

    await migrateScratchDatabase(scratch);

    // ---- THE REDIRECT, then and only then the imports ----
    redirectProcessToScratch(scratch);
    redirected = true;

    // CP222. Eligibility now guards matchmaking:join; this suite
    // exercises the acceptance path, so it installs an approved
    // policy for its own process. See support/compliancePolicy.js.
    await (await import("./support/compliancePolicy.js"))
        .allowRealMoneyForTests();

    process.env.POOL_SERVER_NO_AUTOSTART = "1";

    const serverModule = await import("../server.js");

    const AuthService =
        (await import("../services/AuthService.js")).default;

    const MatchSettlementService =
        (await import("../services/MatchSettlementService.js"))
            .default;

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
            throw new Error(
                "REFUSING TO CONTINUE: current_database() is " +
                `"${where.rows[0].db}".`
            );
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

    // startSweeps:false - no unscoped sweep may ever run here.
    // Every sweep in this file is the scoped, test-only entry
    // point, invoked explicitly against ids this test created.
    harness = await serverModule.startServer({
        port: 0,
        startSweeps: false
    });

    internals = serverModule.__testInternals();

    check("0c listening on an ephemeral port with sweeps off",
        harness.port > 0 && harness.port !== 3000,
        String(harness.port));

    const BASE = `http://127.0.0.1:${harness.port}`;

    const svc = internals.matchAbandonment;

    // Clear the 120s boot grace without waiting for it.
    svc.bootedAt = 0;

    check("0d the boot grace is cleared",
        svc.bootGraceElapsed() === true);

    check("0e the production stranded threshold is 30 minutes",
        svc.strandedTimeoutMs === 30 * 60 * 1000,
        `${svc.strandedTimeoutMs}ms - fixtures below are aged ` +
        "against this exact constant, not an injected one");

    // --------------------------------------------------------
    // helpers
    // --------------------------------------------------------

    let userSeq = 0;

    async function makeUser() {
        userSeq += 1;
        const username = `strand_u${userSeq}`;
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

    const TRACKED = ["matchmaking:joined", "paidGame:started"];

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

    async function walletOf(userId) {
        const r = await db.query(
            `SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [userId]);
        return {
            available: String(r.rows[0].available_balance),
            locked: String(r.rows[0].locked_balance)
        };
    }

    async function matchRow(matchId) {
        const r = await db.query(
            `SELECT status, winner_id, finished_at,
                    started_at, last_activity_at
             FROM matches WHERE id = $1`, [matchId]);
        return r.rows[0];
    }

    async function escrowsOf(matchId) {
        const r = await db.query(
            `SELECT user_id, status FROM escrows
             WHERE match_id = $1 ORDER BY user_id`, [matchId]);
        return r.rows;
    }

    async function seatsOf(matchId) {
        const r = await db.query(
            `SELECT user_id, left_at FROM match_players
             WHERE match_id = $1 ORDER BY seat_number`, [matchId]);
        return r.rows;
    }

    async function ledgerOf(matchId) {
        const r = await db.query(
            `SELECT type, COUNT(*)::int AS n
             FROM wallet_transactions
             WHERE reference_id = $1
             AND type IN ('MATCH_WIN','MATCH_LOSS','MATCH_REFUND')
             GROUP BY type`, [matchId]);

        const out = {
            MATCH_WIN: 0, MATCH_LOSS: 0, MATCH_REFUND: 0
        };

        for (const row of r.rows) { out[row.type] = row.n; }

        return out;
    }

    /**
     * A REAL paid PLAYING match whose board has been lost.
     *
     * Sequential by necessity: every match here uses the same
     * entry fee, and the matchmaking queue is keyed on
     * (mode, entry_fee). Two pairs in flight at once would match
     * INTO each other. Each pair is fully seated and started
     * before the next begins.
     *
     * ---- ORDER MATTERS: poolGames FIRST, THEN ageing ----
     *
     * The board is dropped before anything else touches the row.
     * That is not tidiness: handleSocketDisconnect derives the
     * matches it marks from poolGames, so once the entry is gone
     * a closing socket writes NO left_at - which is precisely
     * what a crash looks like, and what keeps `left_at IS NULL`
     * true for the rest of the run.
     */
    async function makeStrandedMatch(ageMinutes) {

        const ua = await makeUser();
        const ub = await makeUser();

        const sa = await connect(ua);
        const sb = await connect(ub);

        sa.emit("matchmaking:join", {
            mode: "1V1", entryFee: STAKE });

        const joined = await seen(sa, "matchmaking:joined", 1);

        if (!joined || !joined.match) {
            throw new Error("SETUP FAILED: no match was created.");
        }

        const matchId = joined.match.id;

        sb.emit("matchmaking:join", {
            mode: "1V1", entryFee: STAKE });

        await seen(sb, "matchmaking:joined", 1);

        sa.emit("paidMatch:ready", { matchId });
        sb.emit("paidMatch:ready", { matchId });

        const startedA = await seen(sa, "paidGame:started", 1);
        const startedB = await seen(sb, "paidGame:started", 1);

        if (!startedA || !startedB) {
            throw new Error(
                "SETUP FAILED: the match never started.");
        }

        // ---- THE CRASH ----
        internals.poolGames.delete(matchId);

        if (ageMinutes !== null) {
            await db.query(
                `UPDATE matches
                 SET last_activity_at =
                     NOW() - ($2 || ' minutes')::interval
                 WHERE id = $1`,
                [matchId, String(ageMinutes)]
            );
        }

        return { matchId, ua, ub, sa, sb };
    }

    // ========================================================
    section("1. a REAL stranded match is DISCOVERED and VOIDED");
    // ========================================================
    //
    // The CP59 fixture, unchanged. What changed is the verdict.

    const m1 = await makeStrandedMatch(STALE_MINUTES);

    const before1A = await walletOf(m1.ua.id);
    const before1B = await walletOf(m1.ub.id);

    check("1a the match is PLAYING before recovery",
        (await matchRow(m1.matchId)).status === "PLAYING");

    check("1b BOTH left_at are NULL - nobody disconnected",
        (await seatsOf(m1.matchId))
            .every((s) => s.left_at === null));

    check("1c both stakes are held in LOCKED escrows",
        (await escrowsOf(m1.matchId))
            .every((e) => e.status === "LOCKED"));

    check("1d the process is NOT holding the board",
        internals.poolGames.has(m1.matchId) === false);

    check("1e each stake is locked, not available",
        before1A.locked === String(STAKE) &&
        before1B.locked === String(STAKE));

    // ---- DISCOVERY, from the database alone ----
    const found1 = await svc.findStrandedMatches([m1.matchId]);

    check("1f findStrandedMatches DISCOVERS it with no poolGames",
        found1.length === 1 && found1[0] === m1.matchId,
        JSON.stringify(found1));

    // ---- and the other two arms still must not ----
    check("1g findAbandonedMatches still does NOT see it",
        (await svc.findAbandonedMatches([m1.matchId])).length === 0,
        "it requires left_at IS NOT NULL - the arms are disjoint");

    check("1h findIdleTurnCandidates still does NOT see it",
        (await svc.findIdleTurnCandidates([m1.matchId]))
            .length === 0,
        "it requires a live in-memory board");

    const sweep1 =
        await svc.__reapOnlyTheseMatchIdsForTests([m1.matchId]);

    check("1i the sweep examined it",
        sweep1.examined >= 1, JSON.stringify(sweep1));

    check("1j exactly one STRANDED_VOID outcome",
        sweep1.outcomes.filter(
            (o) => o.reason === "STRANDED_VOID").length === 1,
        JSON.stringify(sweep1.outcomes));

    check("1k summary.stranded counted it",
        sweep1.stranded === 1, JSON.stringify(sweep1));

    check("1l and it is also counted as voided money",
        sweep1.voided === 1, JSON.stringify(sweep1));

    check("1m nothing was SETTLED",
        sweep1.settled === 0, JSON.stringify(sweep1));

    // ========================================================
    section("2. the money, and the absence of a winner");
    // ========================================================

    const after1 = await matchRow(m1.matchId);

    check("2a the match is CANCELLED",
        after1.status === "CANCELLED", after1.status);

    check("2b NO winner was invented",
        after1.winner_id === null, String(after1.winner_id));

    check("2c finished_at was populated",
        after1.finished_at !== null);

    check("2d both escrows are REFUNDED",
        (await escrowsOf(m1.matchId))
            .every((e) => e.status === "REFUNDED"),
        JSON.stringify(await escrowsOf(m1.matchId)));

    const ledger1 = await ledgerOf(m1.matchId);

    check("2e exactly two MATCH_REFUND rows",
        ledger1.MATCH_REFUND === 2, JSON.stringify(ledger1));

    check("2f zero MATCH_WIN - recovery never pays a winner",
        ledger1.MATCH_WIN === 0, JSON.stringify(ledger1));

    check("2g zero MATCH_LOSS - recovery never records a loser",
        ledger1.MATCH_LOSS === 0, JSON.stringify(ledger1));

    const after1A = await walletOf(m1.ua.id);
    const after1B = await walletOf(m1.ub.id);

    check("2h player A got EXACTLY their stake back",
        after1A.available ===
            String(Number(before1A.available) + STAKE),
        `${before1A.available} -> ${after1A.available}`);

    check("2i player B got EXACTLY their stake back",
        after1B.available ===
            String(Number(before1B.available) + STAKE),
        `${before1B.available} -> ${after1B.available}`);

    check("2j no money remains locked for either player",
        after1A.locked === "0" && after1B.locked === "0",
        `A=${after1A.locked} B=${after1B.locked}`);

    // Ranking/XP is written INSIDE the settlement transaction
    // (RankingService, via MatchSettlementService). A void never
    // enters it, so the proof that no progression was awarded is
    // that no settlement ledger row exists at all - 2f and 2g.
    check("2k no settlement ledger row exists, so no ranking/XP",
        ledger1.MATCH_WIN === 0 && ledger1.MATCH_LOSS === 0,
        "progression is written inside settleMatch, which a " +
        "void never calls");

    // ========================================================
    section("3. a RECENT match is never recovered");
    // ========================================================
    //
    // The most important negative in the file. A false positive
    // here would void a live game.

    const m3 = await makeStrandedMatch(RECENT_MINUTES);

    const before3A = await walletOf(m3.ua.id);

    check("3a 29 minutes is NOT a stranded candidate",
        (await svc.findStrandedMatches([m3.matchId])).length === 0,
        "the production threshold is 30 minutes");

    const sweep3 =
        await svc.__reapOnlyTheseMatchIdsForTests([m3.matchId]);

    check("3b the sweep voided nothing",
        (sweep3.stranded || 0) === 0 && sweep3.voided === 0,
        JSON.stringify(sweep3));

    check("3c the match is STILL PLAYING",
        (await matchRow(m3.matchId)).status === "PLAYING");

    check("3d both escrows are STILL LOCKED",
        (await escrowsOf(m3.matchId))
            .every((e) => e.status === "LOCKED"));

    check("3e no refund row was written",
        (await ledgerOf(m3.matchId)).MATCH_REFUND === 0);

    check("3f the wallet is untouched",
        JSON.stringify(await walletOf(m3.ua.id)) ===
            JSON.stringify(before3A));

    // ========================================================
    section("4. the threshold boundary");
    // ========================================================
    //
    // ---- WHY EXACT 30:00.000 IS NOT ASSERTED ----
    //
    // The predicate is
    //     last_activity_at < NOW() - staleMs
    // and NOW() advances between the UPDATE that sets the
    // timestamp and the SELECT that tests it. A row written at
    // exactly NOW() - 30min is therefore ALREADY over the line by
    // the time any query reads it - by however many microseconds
    // elapsed. Asserting "exactly 30 minutes is not eligible"
    // would be asserting that those microseconds do not exist.
    //
    // So the boundary is characterized from BOTH sides with a
    // margin far larger than any plausible elapsed time, which is
    // deterministic. Reported rather than weakened, as required.

    const m4 = await makeStrandedMatch(null);

    // One second INSIDE the window: 29:59.
    await db.query(
        `UPDATE matches
         SET last_activity_at =
             NOW() - INTERVAL '30 minutes' + INTERVAL '1 second'
         WHERE id = $1`,
        [m4.matchId]
    );

    check("4a one second inside the window is NOT eligible",
        (await svc.findStrandedMatches([m4.matchId])).length === 0,
        "29:59 must not be recovered");

    // One second OUTSIDE: 30:01.
    await db.query(
        `UPDATE matches
         SET last_activity_at =
             NOW() - INTERVAL '30 minutes' - INTERVAL '1 second'
         WHERE id = $1`,
        [m4.matchId]
    );

    check("4b one second outside the window IS eligible",
        (await svc.findStrandedMatches([m4.matchId])).length === 1,
        "30:01 must be recovered");

    // ========================================================
    section("5. NULL last_activity_at is never recovered");
    // ========================================================
    //
    // A legacy row that predates the column has no recorded
    // activity. It must NOT be aged from started_at: a
    // legitimate long match is old too, and started_at cannot
    // tell the two apart.

    const m5 = await makeStrandedMatch(null);

    await db.query(
        `UPDATE matches
         SET last_activity_at = NULL,
             started_at = NOW() - INTERVAL '10 hours'
         WHERE id = $1`,
        [m5.matchId]
    );

    check("5a the fixture really has NULL activity and an " +
        "ANCIENT started_at",
        (await matchRow(m5.matchId)).last_activity_at === null);

    check("5b it is NOT a stranded candidate",
        (await svc.findStrandedMatches([m5.matchId])).length === 0,
        "started_at must never be used as a fallback");

    await svc.__reapOnlyTheseMatchIdsForTests([m5.matchId]);

    check("5c it is STILL PLAYING",
        (await matchRow(m5.matchId)).status === "PLAYING");

    check("5d its escrows are STILL LOCKED",
        (await escrowsOf(m5.matchId))
            .every((e) => e.status === "LOCKED"));

    check("5e no refund was written",
        (await ledgerOf(m5.matchId)).MATCH_REFUND === 0);

    // ========================================================
    section("6. terminal matches are never candidates");
    // ========================================================

    const m6 = await makeStrandedMatch(STALE_MINUTES);

    await db.query(
        `UPDATE matches SET status = 'FINISHED',
                            winner_id = $2,
                            finished_at = NOW()
         WHERE id = $1`,
        [m6.matchId, m6.ua.id]
    );

    check("6a a FINISHED match is not a stranded candidate",
        (await svc.findStrandedMatches([m6.matchId])).length === 0);

    const m6b = await makeStrandedMatch(STALE_MINUTES);

    await db.query(
        `UPDATE matches SET status = 'CANCELLED',
                            finished_at = NOW()
         WHERE id = $1`,
        [m6b.matchId]
    );

    check("6b a CANCELLED match is not a stranded candidate",
        (await svc.findStrandedMatches([m6b.matchId]))
            .length === 0);

    // ---- ALREADY_VOIDED, NOT "NOT_STRANDED" ----
    //
    // The distinction is the point. NOT_STRANDED would mean the
    // precondition failed - it did not. This match really was
    // stranded and really was recovered; this caller simply was
    // not the one who did it. voidMatch answers ok:true with
    // refundedCount 0, and the service must not read that as a
    // second recovery.
    const r6b = await svc.reconcileStrandedMatch(m6b.matchId);

    check("6c a second recovery attempt reports ALREADY_VOIDED",
        r6b.reason === "ALREADY_VOIDED", JSON.stringify(r6b));

    check("6d the already-cancelled match got no second refund",
        (await ledgerOf(m6b.matchId)).MATCH_REFUND === 0);

    // ========================================================
    section("7. a departed player belongs to the OTHER arm");
    // ========================================================

    const m7 = await makeStrandedMatch(STALE_MINUTES);

    await db.query(
        `UPDATE match_players SET left_at = NOW()
         WHERE match_id = $1 AND user_id = $2`,
        [m7.matchId, m7.ua.id]
    );

    check("7a a stale match with ONE left_at is NOT stranded",
        (await svc.findStrandedMatches([m7.matchId])).length === 0,
        "it belongs to the disconnect/forfeit machinery, which " +
        "can name a winner where this arm cannot");

    check("7b and reconciling it directly refuses",
        (await svc.reconcileStrandedMatch(m7.matchId))
            .reason === "NOT_STRANDED");

    check("7c no refund was written by the stranded arm",
        (await ledgerOf(m7.matchId)).MATCH_REFUND === 0);

    check("7d the escrows are still LOCKED for the other arm",
        (await escrowsOf(m7.matchId))
            .every((e) => e.status === "LOCKED"));

    // ========================================================
    section("8. two concurrent recovery workers");
    // ========================================================

    const m8 = await makeStrandedMatch(STALE_MINUTES);

    const before8A = await walletOf(m8.ua.id);
    const before8B = await walletOf(m8.ub.id);

    // ---- COUNT THE TERMINAL NOTIFICATION ----
    //
    // The duplicate-void bug was invisible in the money and
    // visible only here: a second worker that reported a fresh
    // void also fired onMatchVoided again, emitting a second
    // terminal event for one match. Counted by wrapping the
    // production callback and restoring it afterwards, so no
    // other section is affected.
    const realOnVoided = svc.onMatchVoided;
    let voidNotifications = 0;

    svc.onMatchVoided = (...args) => {
        voidNotifications += 1;
        return realOnVoided
            ? realOnVoided.apply(svc, args)
            : undefined;
    };

    let r8a;
    let r8b;

    try {

        // Genuinely concurrent. The match row lock is what
        // serialises them; there is no coordination in the
        // service.
        [r8a, r8b] = await Promise.all([
            svc.reconcileStrandedMatch(m8.matchId),
            svc.reconcileStrandedMatch(m8.matchId)
        ]);

    } finally {

        svc.onMatchVoided = realOnVoided;

    }

    const wins8 = [r8a, r8b].filter(
        (r) => r.reason === "STRANDED_VOID").length;

    check("8a exactly ONE worker performed the void",
        wins8 === 1,
        `${JSON.stringify(r8a)} / ${JSON.stringify(r8b)}`);

    check("8b the loser reported ALREADY_VOIDED, not a second void",
        [r8a, r8b].filter(
            (r) => r.reason === "ALREADY_VOIDED").length === 1,
        `${JSON.stringify(r8a)} / ${JSON.stringify(r8b)}`);

    check("8b2 the terminal notification fired exactly ONCE",
        voidNotifications === 1,
        `${voidNotifications} - a duplicate would tell the room a ` +
        "match ended twice");

    check("8c exactly TWO refund rows - no double refund",
        (await ledgerOf(m8.matchId)).MATCH_REFUND === 2);

    check("8d the match is terminal",
        (await matchRow(m8.matchId)).status === "CANCELLED");

    check("8e both escrows REFUNDED exactly once",
        (await escrowsOf(m8.matchId))
            .every((e) => e.status === "REFUNDED"));

    check("8f each player got exactly ONE stake back",
        (await walletOf(m8.ua.id)).available ===
            String(Number(before8A.available) + STAKE) &&
        (await walletOf(m8.ub.id)).available ===
            String(Number(before8B.available) + STAKE));

    // ========================================================
    section("9. settlement vs stranded recovery");
    // ========================================================

    // ---- 9a-9d: settlement wins ----
    const m9 = await makeStrandedMatch(STALE_MINUTES);

    await MatchSettlementService.settleMatch(
        m9.matchId, m9.ua.id);

    const r9 = await svc.reconcileStrandedMatch(m9.matchId);

    check("9a once settled, recovery refuses",
        r9.reason === "NOT_STRANDED", JSON.stringify(r9));

    const ledger9 = await ledgerOf(m9.matchId);

    check("9b the settlement stands: one WIN, one LOSS",
        ledger9.MATCH_WIN === 1 && ledger9.MATCH_LOSS === 1,
        JSON.stringify(ledger9));

    check("9c and NO refund was layered on top",
        ledger9.MATCH_REFUND === 0, JSON.stringify(ledger9));

    check("9d the match stayed FINISHED with its winner",
        (await matchRow(m9.matchId)).status === "FINISHED" &&
        (await matchRow(m9.matchId)).winner_id === m9.ua.id);

    // ---- 9e-9h: recovery wins ----
    const m9b = await makeStrandedMatch(STALE_MINUTES);

    const r9b = await svc.reconcileStrandedMatch(m9b.matchId);

    check("9e recovery voided it first",
        r9b.reason === "STRANDED_VOID", JSON.stringify(r9b));

    let settleRefused = false;

    try {
        const out = await MatchSettlementService.settleMatch(
            m9b.matchId, m9b.ua.id);
        settleRefused = !out || out.ok === false;
    } catch {
        // Throwing is the documented refusal for a non-PLAYING
        // match; either shape counts as refused.
        settleRefused = true;
    }

    check("9f settlement afterwards cannot pay",
        settleRefused === true);

    const ledger9b = await ledgerOf(m9b.matchId);

    check("9g exactly two refunds and no WIN/LOSS",
        ledger9b.MATCH_REFUND === 2 &&
        ledger9b.MATCH_WIN === 0 &&
        ledger9b.MATCH_LOSS === 0,
        JSON.stringify(ledger9b));

    check("9h the match stayed CANCELLED with no winner",
        (await matchRow(m9b.matchId)).status === "CANCELLED" &&
        (await matchRow(m9b.matchId)).winner_id === null);

    // ========================================================
    section("10. discovery is a HINT, not authority");
    // ========================================================
    //
    // The two cases where the world changes between the
    // unlocked discovery query and the locked re-read. Driven by
    // ordering, which is what a real race produces anyway.

    // ---- 10a-10c: a player disconnects after discovery ----
    const m10 = await makeStrandedMatch(STALE_MINUTES);

    check("10a discovery sees it as stranded",
        (await svc.findStrandedMatches([m10.matchId]))
            .length === 1);

    // ...and NOW a socket drops, exactly as it might have done
    // one millisecond after the sweep's SELECT returned.
    await db.query(
        `UPDATE match_players SET left_at = NOW()
         WHERE match_id = $1 AND user_id = $2`,
        [m10.matchId, m10.ub.id]
    );

    const r10 = await svc.reconcileStrandedMatch(m10.matchId);

    check("10b the LOCKED re-read refuses it",
        r10.reason === "NOT_STRANDED", JSON.stringify(r10));

    check("10c no refund came from the stranded arm",
        (await ledgerOf(m10.matchId)).MATCH_REFUND === 0);

    // ---- 10d-10f: activity advances after discovery ----
    const m10b = await makeStrandedMatch(STALE_MINUTES);

    check("10d discovery sees it as stranded",
        (await svc.findStrandedMatches([m10b.matchId]))
            .length === 1);

    // A shot resolved. recordMatchActivity would do exactly this.
    await db.query(
        `UPDATE matches SET last_activity_at = NOW()
         WHERE id = $1`,
        [m10b.matchId]
    );

    const r10b = await svc.reconcileStrandedMatch(m10b.matchId);

    check("10e the LOCKED re-read refuses it",
        r10b.reason === "NOT_STRANDED", JSON.stringify(r10b));

    check("10f the match is untouched and still PLAYING",
        (await matchRow(m10b.matchId)).status === "PLAYING" &&
        (await ledgerOf(m10b.matchId)).MATCH_REFUND === 0);

    check("10g and its escrows are still LOCKED",
        (await escrowsOf(m10b.matchId))
            .every((e) => e.status === "LOCKED"));

    // ========================================================
    section("11. production was never reachable");
    // ========================================================

    {
        // CP534T: was a production row-count census. Production
        // is another server now; this proves where the run was.
        const proof = await scratchConnectionProof(db, scratch);

        check("11a the run stayed on the disposable scratch database",
            proof.ok, proof.problems.join("; "));

        check("11b the harness still refuses production",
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

    if (harness) {
        try {
            await (await import("../server.js"))
                .stopServer({ closePool: false });
        } catch { /* already stopped */ }
    }

    if (db) {
        await db.end().catch(() => {});
    }

    // CP534X.33: only once redirected. Before the redirect - a failed
    // create or migrate, or a server-identity refusal - importing
    // config/database.js here would BUILD the application pool from the
    // inherited DB_* (.env's server and role) just to end it.
    if (redirected) {
        try {
            const appPool =
                (await import("../config/database.js")).default;
            await appPool.end().catch(() => {});
        } catch { /* never imported */ }
    }

    const scratchCleanup = await cleanupScratchDatabase(scratch);

    const gone = scratchCleanup.dropped;

    check("12.1 the scratch database was dropped", gone);

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
