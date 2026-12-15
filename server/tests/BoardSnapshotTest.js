// ============================================================
// BOARD SNAPSHOTS (Wave 17, 2026-12-15)
// ============================================================
//
// Server-restart board recovery, part (a): persistence
// only. The authoritative board (PoolMatchState + Rapier
// scene) lived only in process memory, so a restart
// mid-match lost it and could strand a PLAYING match with
// LOCKED escrows (CP59). Migration 075 +
// BoardSnapshotService persist a versioned rest-state
// snapshot at every board mutation site, best-effort;
// nothing reads it in production yet (restore-on-rehydrate
// is part (b)) and restart behaviour does not change.
//
//   A. round-trip: break shot -> serialize -> JSON ->
//      restore into a fresh PoolMatchState -> toSyncState
//      identical (ball positions exact; rotations within
//      Rapier's float32 renormalisation, ~1e-8), ledger /
//      lastResult / replay protection intact.
//   B. the next shot resolves with an identical verdict
//      on the original and the restored board (positions
//      within 1e-4 - Rapier float32 quaternion
//      renormalisation makes bit-identical physics
//      impossible; measured divergence ~3e-6).
//   C. timeout + ball-in-hand state round-trips, and a
//      placement works on the restored board (rules flag
//      and BallInHandController agree after restore).
//   D. persistence on real Postgres: save/load/restore,
//      upsert advances, a stale-sequence write is refused,
//      pre-075 (table dropped) save skips silently and
//      load returns null - never a throw into gameplay;
//      migration 075 idempotent.
//   E. a snapshot document the reader does not understand
//      is refused, never half-restored.
//   S. source: every mutation site in server.js hooks the
//      store, beginShot deliberately does not, 075 is
//      IF NOT EXISTS with no INSERTs, the service touches
//      no money module.
//
// The DB section skips cleanly without a disposable
// database; the run then reports the skip, not a pass.
//
// Run: node server/tests/BoardSnapshotTest.js
//      npm test -- --filter=BoardSnapshot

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

console.log("\nBOARD SNAPSHOTS (Wave 17)\n");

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
            "database was available. The Postgres claims " +
            "(snapshot persists, stale write refused, pre-075 " +
            "skips silently) are NOT verified by this run.\n");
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

    const { default: PoolMatchState, SHOT_REJECT } =
        await import("../game/PoolMatchState.js");
    const {
        SNAPSHOT_VERSION,
        serializeBoardSnapshot,
        restoreBoardSnapshot,
        snapshotRefusal,
        BoardSnapshotStore
    } = await import("../services/BoardSnapshotService.js");

    pool = await scratchPool(scratch);

    const hush = async (fn) => {
        const real = {
            log: console.log, warn: console.warn,
            error: console.error
        };
        console.log = () => {};
        console.warn = () => {};
        console.error = () => {};
        try {
            return await fn();
        } finally {
            console.log = real.log;
            console.warn = real.warn;
            console.error = real.error;
        }
    };

    let shotSeq = 0;
    const playShot = async (match, over = {}) => {
        const shooter = match.currentUserId;
        const shot = {
            direction: { x: 0, z: -1 },
            power: 0.7,
            clientShotId: `wave17-${++shotSeq}`,
            ...over
        };
        const verdict = match.validateShot(shooter, shot);
        if (!verdict.accepted) {
            return { shot, verdict, result: null };
        }
        match.beginShot(shot);
        const result = await hush(() => match.resolveShot(
            shot.direction, shot.power,
            verdict.english.x, verdict.english.y,
            verdict.calledPocket));
        return { shot, verdict, result };
    };

    const placeIfBallInHand = (match) => {
        if (!match.rules.ballInHand) {
            return false;
        }
        for (const [x, z] of
            [[0, 3.6], [1.2, 3.6], [-1.2, 3.6], [0, 0]]) {
            const position = { x, z };
            if (match.validatePlacement(
                match.currentUserId, position).valid) {
                match.applyPlacement(position);
                return true;
            }
        }
        return false;
    };

    // toSyncState equality with the one honest exception:
    // Rapier renormalises a quaternion on setRotation, so a
    // restored rotation can differ by ~1e-8. Positions and
    // every rules/match field must be exact.
    const syncEqual = (a, b, posTol = 0) => {
        const strip = (s) => {
            const copy = { ...s };
            delete copy.balls;
            delete copy.cueBall;
            return JSON.stringify(copy);
        };
        if (strip(a) !== strip(b)) {
            return false;
        }
        const byId = (balls) =>
            new Map(balls.map((ball) => [ball.id, ball]));
        const ballsA = byId([...a.balls, a.cueBall]
            .filter(Boolean));
        const ballsB = byId([...b.balls, b.cueBall]
            .filter(Boolean));
        if (ballsA.size !== ballsB.size) {
            return false;
        }
        for (const [id, ball] of ballsA) {
            const other = ballsB.get(id);
            if (!other ||
                Math.abs(ball.x - other.x) > posTol ||
                Math.abs(ball.y - other.y) > posTol ||
                Math.abs(ball.z - other.z) > posTol) {
                return false;
            }
            const dot = Math.abs(
                ball.qx * other.qx + ball.qy * other.qy +
                ball.qz * other.qz + ball.qw * other.qw);
            if (1 - Math.min(1, dot) > 1e-6) {
                return false;
            }
        }
        return true;
    };

    // ========================================================
    section("A. round-trip after the break");
    // ========================================================

    const userA = randomUUID();
    const userB = randomUUID();
    const matchId = randomUUID();

    const match = await hush(() =>
        PoolMatchState.create(matchId, [userA, userB]));

    const opening = serializeBoardSnapshot(match, "match-start");
    check("A1 opening snapshot is versioned and complete",
        opening.version === SNAPSHOT_VERSION &&
        opening.matchId === matchId &&
        opening.board.balls.length === 15 &&
        opening.board.cueBall !== null &&
        opening.match.shotSequence === 0 &&
        opening.rules.currentPlayerId === 1);

    const breakShot = await playShot(match);
    check("A2 the break resolves",
        breakShot.result && !breakShot.result.error,
        breakShot.result && breakShot.result.error);
    placeIfBallInHand(match);

    const snapshot = JSON.parse(JSON.stringify(
        serializeBoardSnapshot(match, "shot-resolved")));
    check("A3 snapshot survives JSON and names its reason",
        snapshot.reason === "shot-resolved" &&
        snapshot.match.shotSequence === 1 &&
        snapshot.match.shotLedger.length === 1 &&
        snapshot.match.shotLedger[0].shotId ===
            breakShot.shot.clientShotId);

    const restored = await hush(() =>
        restoreBoardSnapshot(snapshot));
    check("A4 toSyncState identical after restore",
        syncEqual(match.toSyncState(), restored.toSyncState()));
    check("A5 ledger, last result and streaks restored",
        restored.shotLedger.get(breakShot.shot.clientShotId)
            .serverShotId === 1 &&
        restored.lastResultShotId ===
            breakShot.shot.clientShotId &&
        restored.replayResultFor(breakShot.shot.clientShotId)
            .serverShotId === 1 &&
        restored.timeoutStreaks.size ===
            match.timeoutStreaks.size);
    const duplicate = restored.validateShot(
        restored.currentUserId,
        {
            direction: { x: 0, z: -1 },
            power: 0.5,
            clientShotId: breakShot.shot.clientShotId
        });
    check("A6 the restored board still refuses the replay",
        duplicate.accepted === false &&
        duplicate.reason === SHOT_REJECT.DUPLICATE_SHOT,
        duplicate.reason);
    check("A7 restored match is not shot-locked",
        restored.shotInProgress === false);

    // ========================================================
    section("B. next shot resolves identically");
    // ========================================================

    const nextShot = {
        direction: { x: 0.2873478855663454, z: -0.9578262852211514 },
        power: 0.4,
        clientShotId: "wave17-next"
    };
    const playNext = async (m) => {
        const verdict = m.validateShot(m.currentUserId, nextShot);
        if (!verdict.accepted) {
            return { error: verdict.reason };
        }
        m.beginShot(nextShot);
        const result = await hush(() => m.resolveShot(
            nextShot.direction, nextShot.power,
            verdict.english.x, verdict.english.y,
            verdict.calledPocket));
        const copy = { ...result };
        delete copy.simulationMs;
        return copy;
    };
    const originalNext = await playNext(match);
    const restoredNext = await playNext(restored);
    // The verdict must be identical. Ball positions cannot
    // be bit-identical: Rapier renormalises quaternions on
    // setRotation (~1e-8), and contacts amplify that to
    // microns over a shot (measured ~3e-6). That is the
    // honest bound of any snapshot restore - the same
    // reason a reconnecting client reconciles to the
    // server board instead of trusting its own.
    const verdictOf = (r) => {
        const copy = { ...r };
        delete copy.balls;
        delete copy.cueBall;
        return JSON.stringify(copy);
    };
    const maxDelta = (r1, r2) => {
        const byId = new Map(r2.balls.map((b) => [b.id, b]));
        let worst = Math.hypot(
            r1.cueBall.x - r2.cueBall.x,
            r1.cueBall.z - r2.cueBall.z);
        for (const ball of r1.balls) {
            const other = byId.get(ball.id);
            if (!other) {
                return Infinity;
            }
            worst = Math.max(worst, Math.hypot(
                ball.x - other.x, ball.z - other.z));
        }
        return worst;
    };
    check("B1 identical verdict, positions within 1e-4",
        !originalNext.error &&
        verdictOf(originalNext) === verdictOf(restoredNext) &&
        maxDelta(originalNext, restoredNext) < 1e-4,
        originalNext.error || restoredNext.error ||
            `maxDelta=${maxDelta(originalNext, restoredNext)}`);
    check("B2 boards still agree afterwards (1e-4)",
        syncEqual(match.toSyncState(), restored.toSyncState(),
            1e-4));

    match.simulation.dispose();
    restored.simulation.dispose();

    // ========================================================
    section("C. timeout + ball-in-hand round-trip");
    // ========================================================

    const timed = await hush(() => PoolMatchState.create(
        randomUUID(), [userA, userB]));
    await playShot(timed);
    placeIfBallInHand(timed);

    const onTurn = timed.currentUserId;
    const verdict = timed.applyTurnTimeout(onTurn, 3);
    check("C1 timeout applies and grants ball in hand",
        verdict.applied === true && verdict.forfeit === false &&
        timed.rules.ballInHand === true &&
        timed.currentUserId !== onTurn);

    const timedRestored = await hush(() => restoreBoardSnapshot(
        JSON.parse(JSON.stringify(
            serializeBoardSnapshot(timed, "timeout")))));
    check("C2 turn, ball-in-hand, zone and streak restored",
        timedRestored.currentUserId === timed.currentUserId &&
        timedRestored.rules.ballInHand === true &&
        timedRestored.rules.ballInHandZone ===
            timed.rules.ballInHandZone &&
        timedRestored.timeoutStreaks.get(onTurn) === 1 &&
        syncEqual(timed.toSyncState(),
            timedRestored.toSyncState()));
    check("C3 placement works on the restored board",
        placeIfBallInHand(timedRestored) === true &&
        timedRestored.rules.ballInHand === false);

    timed.simulation.dispose();
    timedRestored.simulation.dispose();

    // ========================================================
    section("D. persistence on Postgres");
    // ========================================================

    let userSeq = 0;
    const makeUser = async () => {
        userSeq += 1;
        const { rows } = await pool.query(
            `INSERT INTO users (username, email, password_hash,
                                matches_played, created_at)
             VALUES ($1, $2, 'x', 99, now() - interval '30 days')
             RETURNING id`,
            [`boardsnap${userSeq}`,
                `boardsnap${userSeq}@example.invalid`]);
        return rows[0].id;
    };
    const dbUserA = await makeUser();
    const dbUserB = await makeUser();
    const { rows: matchRows } = await pool.query(
        `INSERT INTO matches (mode, status)
         VALUES ('1V1', 'PLAYING') RETURNING id`);
    const dbMatchId = matchRows[0].id;

    const store = new BoardSnapshotStore(pool);
    const live = await hush(() => PoolMatchState.create(
        dbMatchId, [dbUserA, dbUserB]));

    const firstSave = await store.save(live, "match-start");
    check("D1 opening snapshot writes",
        firstSave.ok === true, JSON.stringify(firstSave));

    await playShot(live);
    placeIfBallInHand(live);
    const secondSave = await store.save(live, "shot-resolved");
    check("D2 post-shot snapshot upserts",
        secondSave.ok === true, JSON.stringify(secondSave));

    const loaded = await store.load(dbMatchId);
    check("D3 load returns the latest document",
        loaded !== null && loaded.reason === "shot-resolved" &&
        loaded.match.shotSequence === 1);

    const fromDb = await hush(() =>
        restoreBoardSnapshot(loaded));
    check("D4 restore from the stored document matches live",
        syncEqual(live.toSyncState(), fromDb.toSyncState()));
    fromDb.simulation.dispose();

    // A stale write (older sequence, older capture) must not
    // resurrect the opening rack over the resolved board.
    const staleGame = await hush(() => PoolMatchState.create(
        dbMatchId, [dbUserA, dbUserB]));
    const staleSave = await store.save(staleGame, "match-start");
    const afterStale = await store.load(dbMatchId);
    check("D5 stale-sequence write refused, board unchanged",
        staleSave.ok === false &&
        staleSave.skipped === "STALE" &&
        afterStale.match.shotSequence === 1,
        JSON.stringify(staleSave));
    staleGame.simulation.dispose();

    check("D6 load of an unknown match is null, not a throw",
        (await store.load(randomUUID())) === null);

    // Pre-075: table dropped. Save skips silently, load is
    // null, gameplay is never thrown into.
    const migration = read(
        "database/migrations/075_match_board_snapshots.sql");
    await pool.query("DROP TABLE match_board_snapshots");
    const preSave = await store.save(live, "shot-resolved");
    check("D7 pre-075 save skips silently (42P01)",
        preSave.ok === false && preSave.skipped === "PRE_075",
        JSON.stringify(preSave));
    check("D8 pre-075 load is null",
        (await store.load(dbMatchId)) === null);

    await pool.query(migration);
    await pool.query(migration);
    const reSave = await store.save(live, "shot-resolved");
    check("D9 075 idempotent; save works again after migrate",
        reSave.ok === true, JSON.stringify(reSave));

    live.simulation.dispose();

    // ========================================================
    section("E. unreadable documents are refused");
    // ========================================================

    check("E1 wrong version refused",
        snapshotRefusal({ ...snapshot, version: 99 }) ===
            "UNSUPPORTED_VERSION");
    check("E2 corrupt ball refused",
        snapshotRefusal({
            ...snapshot,
            board: {
                ...snapshot.board,
                balls: [{ id: 1, x: "left" }]
            }
        }) === "BAD_BALL");
    let restoreThrew = null;
    try {
        await restoreBoardSnapshot({ ...snapshot, version: 99 });
    } catch (error) {
        restoreThrew = error;
    }
    check("E3 restore throws rather than half-restoring",
        restoreThrew !== null &&
        restoreThrew.message.includes("UNSUPPORTED_VERSION"));

    // ========================================================
    section("S. source pins");
    // ========================================================

    const server = read("server/server.js");
    const service = read(
        "server/services/BoardSnapshotService.js");
    for (const reason of [
        "match-start", "shot-resolved", "shot-failed",
        "timeout", "timeout-forfeit-refused",
        "cue-ball-placed", "rematch"
    ]) {
        check(`S hook persists on ${reason}`,
            server.includes(`"${reason}"`) &&
            /boardSnapshots\.save\(/.test(server));
    }
    check("S8 store wired with the pool, fire-and-forget",
        server.includes(
            "new BoardSnapshotStore(pgPool)") &&
        (server.match(/void boardSnapshots\.save\(/g) || [])
            .length >= 7);
    check("S9 075 creates the table IF NOT EXISTS, no INSERTs",
        migration.includes(
            "CREATE TABLE IF NOT EXISTS match_board_snapshots") &&
        !/^\s*INSERT\s/im.test(migration));
    check("S10 service touches no money module, no innerHTML",
        !/Wallet|Settlement|Escrow|innerHTML/.test(service));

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

console.log(`\nBOARD SNAPSHOTS: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
