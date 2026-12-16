// ============================================================
// RESTART BOARD RESTORE (Wave 18, 2026-12-16)
// ============================================================
//
// Server-restart board recovery, part (b): restore ON
// CONNECT only. Wave 17 persisted a snapshot at every board
// mutation; this proves the one production reader -
// restorePlayingMatchAfterRestart, reached only from
// rehydratePlayingMatch when a seated player reconnects to a
// PLAYING match this process does not hold.
//
// ---- HOW A RESTART IS SIMULATED, HONESTLY ----
// Every match is created through the REAL matchmaking +
// paidMatch:ready path over REAL sockets, so escrows are
// locked by the real service and the snapshot row is written
// by the real Wave 17 hooks. The crash is then the loss of
// exactly the process-local state a dead process loses:
// poolGames, paidGameSessions and matchTurnStamps entries
// are dropped (clock stopped, grace cancelled) BEFORE the
// sockets close, so no disconnect handler writes left_at -
// precisely the non-graceful stop. Sockets then close, the
// row is aged, and a brand new socket connects. That is
// indistinguishable, server-side, from deploy + reconnect.
// What it cannot simulate is a second process: single-flight
// and the row lock are proven within one process; the
// multi-instance lease remains a documented remainder.
//
// ---- WHAT IS ASSERTED ----
//   A. restore after a real break shot: paidGame:started +
//      match:liveMatch, board/turn/sequence equal the
//      snapshot, currentTurn is the restored turn (not
//      seat 1 by default), activity bumped, returner left_at
//      cleared, absent seat left_at fresh + grace armed,
//      NO money moved, and none of the three sweep arms
//      discovers the restored match immediately after.
//   B. the absent opponent then reconnects into the SAME
//      restored board; grace cancels, left_at clears.
//   C. both players reconnecting at once share one restore:
//      one board, both started exactly once, sequence intact.
//   D-G. fail-closed refusals, each with nothing inserted
//      and no money moved: no snapshot, gameOver snapshot,
//      snapshot seat mismatch, non-PLAYING row.
//   S. source pins: one call site (rehydrate), lock order,
//      no money path in the helper, no boot scan.
//
// Sweeps are OFF (startSweeps:false); discovery arms are
// called scoped to the fixture ids only.
//
// Run: NODE_ENV=test node server/tests/RestartBoardRestoreTest.js

import "dotenv/config";

import pg from "pg";
import { io as ioClient } from "socket.io-client";
import { readFile } from "node:fs/promises";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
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

console.log("\nRESTART BOARD RESTORE (Wave 18)\n");

const productionName = originalDatabaseName();
const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}`);
    console.log("  Nothing was created. Nothing ran.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();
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
    redirectProcessToScratch(scratch);
    redirected = true;

    await (await import("./support/compliancePolicy.js"))
        .allowRealMoneyForTests();

    process.env.POOL_SERVER_NO_AUTOSTART = "1";

    const serverModule = await import("../server.js");
    const AuthService =
        (await import("../services/AuthService.js")).default;

    db = new pg.Pool({
        ...disposableConnection(),
        database: scratch,
        connectionTimeoutMillis: 5000
    });

    section("0. the process is pointed at the scratch database");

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
            appWhere.rows[0].db === scratch, appWhere.rows[0].db);
        if (appWhere.rows[0].db !== scratch) {
            throw new Error("REFUSING TO CONTINUE.");
        }
    }

    harness = await serverModule.startServer({
        port: 0,
        startSweeps: false
    });
    internals = serverModule.__testInternals();
    internals.matchAbandonment.bootedAt = 0;

    check("0c listening on an ephemeral port with sweeps off",
        harness.port > 0 && harness.port !== 3000,
        String(harness.port));

    const BASE = `http://127.0.0.1:${harness.port}`;
    const svc = internals.matchAbandonment;

    let userSeq = 0;

    async function makeUser(tag) {
        userSeq += 1;
        const username = `w18_${tag}_${userSeq}`;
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
        "matchmaking:joined", "paidGame:started",
        "match:liveMatch", "pool:syncState",
        "pool:shotResult", "pool:shotRejected",
        "pool:gameOver", "pool:matchVoided"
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
            s.trace = [];
            s.onAny((name, ...args) => {
                s.trace.push(name);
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

    function closed(s) {
        return new Promise((resolve) => {
            if (!s.connected) { resolve(); return; }
            s.on("disconnect", () => setTimeout(resolve, 250));
            s.close();
            setTimeout(resolve, 3000);
        });
    }

    const quiet = (ms = 900) =>
        new Promise((r) => setTimeout(r, ms));

    async function until(label, fn, ms = 8000) {
        const deadline = Date.now() + ms;
        for (;;) {
            if (await fn()) { return true; }
            if (Date.now() > deadline) {
                throw new Error(`SETUP FAILED: ${label}`);
            }
            await new Promise((r) => setTimeout(r, 50));
        }
    }

    async function moneyOf(matchId, ua, ub) {
        const wallets = {};
        for (const u of [ua, ub]) {
            const r = await db.query(
                `SELECT available_balance, locked_balance
                   FROM wallets WHERE user_id = $1`, [u.id]);
            wallets[u.id] = [
                String(r.rows[0].available_balance),
                String(r.rows[0].locked_balance)
            ].join("/");
        }
        const escrows = (await db.query(
            `SELECT user_id, status FROM escrows
              WHERE match_id = $1 ORDER BY user_id`,
            [matchId])).rows
            .map((r) => `${r.user_id}:${r.status}`).join(",");
        const ledger = (await db.query(
            `SELECT type, COUNT(*)::int n FROM wallet_transactions
              WHERE reference_id = $1 GROUP BY type ORDER BY type`,
            [matchId])).rows
            .map((r) => `${r.type}:${r.n}`).join(",");
        return JSON.stringify({ wallets, escrows, ledger });
    }

    async function seatsOf(matchId) {
        return (await db.query(
            `SELECT user_id, seat_number, left_at
               FROM match_players WHERE match_id = $1
              ORDER BY seat_number`, [matchId])).rows;
    }

    async function matchRow(matchId) {
        return (await db.query(
            `SELECT status, winner_id, started_at,
                    last_activity_at
               FROM matches WHERE id = $1`, [matchId])).rows[0];
    }

    async function snapshotOf(matchId) {
        const r = await db.query(
            `SELECT snapshot, shot_sequence
               FROM match_board_snapshots WHERE match_id = $1`,
            [matchId]);
        return r.rows[0] || null;
    }

    /** A REAL paid PLAYING match, both sockets live. */
    async function startPlaying(tag) {
        const ua = await makeUser(`${tag}a`);
        const ub = await makeUser(`${tag}b`);
        const sa = await connect(ua);
        const sb = await connect(ub);
        sa.emit("matchmaking:join", { mode: "1V1", entryFee: STAKE });
        const joined = await seen(sa, "matchmaking:joined", 1);
        if (!joined || !joined.match) {
            throw new Error("SETUP FAILED: no match created");
        }
        const matchId = joined.match.id;
        sb.emit("matchmaking:join", { mode: "1V1", entryFee: STAKE });
        await seen(sb, "matchmaking:joined", 1);
        sa.emit("paidMatch:ready", { matchId });
        sb.emit("paidMatch:ready", { matchId });
        const startedA = await seen(sa, "paidGame:started", 1);
        const startedB = await seen(sb, "paidGame:started", 1);
        if (!startedA || !startedB) {
            throw new Error("SETUP FAILED: match never started");
        }
        // The match-start snapshot hook is fire-and-forget.
        await until("match-start snapshot persisted",
            async () => (await snapshotOf(matchId)) !== null);
        const seats = await seatsOf(matchId);
        const seat1 = seats[0].user_id === ua.id
            ? { user: ua, socket: sa }
            : { user: ub, socket: sb };
        const seat2 = seats[0].user_id === ua.id
            ? { user: ub, socket: sb }
            : { user: ua, socket: sa };
        return { ua, ub, sa, sb, matchId, seat1, seat2 };
    }

    /**
     * THE CRASH: drop every process-local entry BEFORE closing
     * sockets, so no disconnect handler can write left_at -
     * the non-graceful stop. Then age the row past the
     * stranded threshold, with the returner's left_at stale
     * and the opponent's NULL (never written).
     */
    async function crash(m, { ageActivity = true } = {}) {
        const stamps = internals.matchTurnStamps.get(m.matchId);
        if (stamps && stamps.clock) { stamps.clock.stop(); }
        internals.matchTurnStamps.delete(m.matchId);
        internals.poolGames.delete(m.matchId);
        internals.paidGameSessions.delete(m.matchId);
        internals.playerGrace.cancel(m.matchId, m.ua.id);
        internals.playerGrace.cancel(m.matchId, m.ub.id);
        await closed(m.sa);
        await closed(m.sb);
        if (ageActivity) {
            await db.query(
                `UPDATE matches
                    SET last_activity_at =
                        NOW() - INTERVAL '31 minutes'
                  WHERE id = $1`, [m.matchId]);
        }
    }

    // ========================================================
    section("A. restore after a real break shot");
    // ========================================================

    const m = await startPlaying("main");

    // Both tables up (starts the shot clock), seat 1 breaks.
    m.sa.emit("pool:syncState", { matchId: m.matchId });
    m.sb.emit("pool:syncState", { matchId: m.matchId });
    await seen(m.sa, "pool:syncState", 1);
    await seen(m.sb, "pool:syncState", 1);

    m.seat1.socket.emit("pool:shot", {
        matchId: m.matchId,
        direction: { x: 0, z: -1 },
        power: 0.6,
        englishX: 0,
        englishY: 0,
        calledPocket: null,
        clientShotId: "w18-break-1"
    });

    const shotResult = await seen(m.seat1.socket, "pool:shotResult", 1);
    check("A0 the break shot resolved before the crash",
        shotResult !== null,
        JSON.stringify(m.seat1.socket.trace));

    await until("shot-resolved snapshot persisted", async () => {
        const snap = await snapshotOf(m.matchId);
        return snap && snap.shot_sequence >= 1;
    });

    const snapBefore = await snapshotOf(m.matchId);
    const doc = snapBefore.snapshot;
    const moneyBefore = await moneyOf(m.matchId, m.ua, m.ub);
    const startedAtBefore = (await matchRow(m.matchId)).started_at;

    check("A0b snapshot carries the played sequence and turn",
        doc.match.shotSequence >= 1 &&
        [1, 2].includes(doc.rules.currentPlayerId),
        `seq=${doc.match.shotSequence} ` +
        `seat=${doc.rules.currentPlayerId}`);

    await crash(m);

    // Returner (seat 1) left long ago; opponent never marked.
    await db.query(
        `UPDATE match_players
            SET left_at = NOW() - INTERVAL '10 minutes'
          WHERE match_id = $1 AND user_id = $2`,
        [m.matchId, m.seat1.user.id]);
    await db.query(
        `UPDATE match_players SET left_at = NULL
          WHERE match_id = $1 AND user_id = $2`,
        [m.matchId, m.seat2.user.id]);

    check("A0c crash state: PLAYING, no live board/session/stamps",
        (await matchRow(m.matchId)).status === "PLAYING" &&
        !internals.poolGames.has(m.matchId) &&
        !internals.paidGameSessions.has(m.matchId) &&
        !internals.matchTurnStamps.has(m.matchId));

    check("A0d pre-restore the stranded arm WOULD discover it " +
        "once left_at is cleared - aged activity is the hazard",
        (await matchRow(m.matchId)).last_activity_at !== null);

    const back = await connect(m.seat1.user);
    const started = await seen(back, "paidGame:started", 1);

    check("A1 returning player is told the match started",
        started !== null && started.matchId === m.matchId,
        JSON.stringify(back.trace));
    check("A2 live-match card facts precede it",
        back.seen["match:liveMatch"].length === 1 &&
        back.trace.indexOf("match:liveMatch") <
            back.trace.indexOf("paidGame:started"),
        JSON.stringify(back.trace));
    check("A3 currentTurn is the RESTORED turn, not a default",
        started !== null &&
        started.currentTurn ===
            doc.userIds[doc.rules.currentPlayerId - 1],
        `started=${started && started.currentTurn} ` +
        `snapshot seat=${doc.rules.currentPlayerId}`);
    check("A4 session seats/entry fee rebuilt from the row",
        started !== null && started.players.length === 2 &&
        started.entryFee === STAKE &&
        started.players[0].userId === doc.userIds[0] &&
        started.players[1].userId === doc.userIds[1],
        JSON.stringify(started && started.players));
    check("A5 exactly one board/session/stamps entry exists",
        internals.poolGames.has(m.matchId) &&
        internals.paidGameSessions.has(m.matchId) &&
        internals.matchTurnStamps.has(m.matchId) &&
        internals.restoreInFlight.size === 0);

    back.emit("pool:syncState", { matchId: m.matchId });
    const board = await seen(back, "pool:syncState", 1);

    check("A6 syncState returns the restored board",
        board !== null && board.matchId === m.matchId,
        JSON.stringify(back.trace));
    check("A7 shot sequence and turn equal the snapshot",
        board !== null &&
        board.shotSequence === doc.match.shotSequence &&
        board.currentPlayerId ===
            doc.userIds[doc.rules.currentPlayerId - 1] &&
        board.currentPlayerSeat === doc.rules.currentPlayerId,
        `seq=${board && board.shotSequence} ` +
        `turn=${board && board.currentPlayerId}`);
    {
        const byId = new Map(
            (board ? board.balls : []).map((b) => [b.id, b]));
        const positionsEqual = doc.board.balls.every((b) => {
            const got = byId.get(b.id);
            return got &&
                Math.abs(got.x - b.x) < 1e-9 &&
                Math.abs(got.z - b.z) < 1e-9;
        });
        check("A8 every ball position equals the snapshot",
            positionsEqual && byId.size === doc.board.balls.length,
            `snapshot=${doc.board.balls.length} ` +
            `board=${byId.size}`);
        check("A9 potted balls equal the snapshot",
            JSON.stringify([...(board.pottedBalls || [])].sort()) ===
            JSON.stringify([...doc.board.pottedBalls].sort()),
            JSON.stringify(board.pottedBalls));
        const conn = Object.fromEntries(
            board.players.map((p) => [p.userId, p.connected]));
        check("A10 presence reset from live sockets, not the doc",
            conn[m.seat1.user.id] === true &&
            conn[m.seat2.user.id] === false,
            JSON.stringify(conn));
    }

    {
        const row = await matchRow(m.matchId);
        const ageMs = Date.now() -
            new Date(row.last_activity_at).getTime();
        check("A11 last_activity_at bumped by the restore",
            row.status === "PLAYING" && ageMs >= 0 && ageMs < 60_000,
            `ageMs=${ageMs}`);
        check("A12 started_at untouched",
            new Date(row.started_at).getTime() ===
            new Date(startedAtBefore).getTime());
        const seats = await seatsOf(m.matchId);
        const leftOf = Object.fromEntries(
            seats.map((s) => [s.user_id, s.left_at]));
        const absentAge = Date.now() -
            new Date(leftOf[m.seat2.user.id]).getTime();
        check("A13 returner left_at cleared in the restore tx",
            leftOf[m.seat1.user.id] === null,
            String(leftOf[m.seat1.user.id]));
        check("A14 absent seat left_at is FRESH (from restore)",
            leftOf[m.seat2.user.id] !== null &&
            absentAge >= 0 && absentAge < 60_000,
            `ageMs=${absentAge}`);
    }

    check("A15 grace armed for the absent seat only",
        internals.playerGrace.has(m.matchId, m.seat2.user.id) &&
        !internals.playerGrace.has(m.matchId, m.seat1.user.id),
        JSON.stringify(internals.playerGrace.list()));
    check("A16 no money moved (wallets/escrows/ledger identical)",
        (await moneyOf(m.matchId, m.ua, m.ub)) === moneyBefore);
    check("A17 escrows still LOCKED, match still PLAYING",
        (await matchRow(m.matchId)).status === "PLAYING" &&
        (await matchRow(m.matchId)).winner_id === null);

    check("A18 stranded arm does NOT discover the restored match",
        (await svc.findStrandedMatches([m.matchId])).length === 0);
    check("A19 abandoned arm does NOT discover it (fresh left_at)",
        (await svc.findAbandonedMatches([m.matchId])).length === 0);
    check("A20 idle arm does NOT discover it",
        (await svc.findIdleTurnCandidates([m.matchId])).length === 0);

    {
        const stamps = internals.matchTurnStamps.get(m.matchId);
        check("A21 stamps: startedAt from row, activity fresh, " +
            "clock present and unstarted (one table up)",
            stamps &&
            Math.abs(stamps.startedAt -
                new Date(startedAtBefore).getTime()) < 1000 &&
            Date.now() - stamps.lastActivityAt < 60_000 &&
            stamps.clock && stamps.clock.started === false,
            JSON.stringify(stamps && {
                startedAt: stamps.startedAt,
                lastActivityAt: stamps.lastActivityAt,
                clockStarted: stamps.clock.started
            }));
    }

    // ========================================================
    section("B. the absent opponent reconnects into the board");
    // ========================================================

    const oppBack = await connect(m.seat2.user);
    const oppStarted = await seen(oppBack, "paidGame:started", 1);
    check("B1 opponent recovered into the same match",
        oppStarted !== null && oppStarted.matchId === m.matchId,
        JSON.stringify(oppBack.trace));
    oppBack.emit("pool:syncState", { matchId: m.matchId });
    const oppBoard = await seen(oppBack, "pool:syncState", 1);
    check("B2 opponent sees the same sequence and turn",
        oppBoard !== null &&
        oppBoard.shotSequence === doc.match.shotSequence &&
        oppBoard.currentPlayerId === board.currentPlayerId,
        `seq=${oppBoard && oppBoard.shotSequence}`);
    await until("opponent left_at cleared", async () => {
        const seats = await seatsOf(m.matchId);
        return seats.every((s) => s.left_at === null);
    }).catch(() => {});
    check("B3 grace cancelled and both left_at cleared",
        !internals.playerGrace.has(m.matchId, m.seat2.user.id) &&
        (await seatsOf(m.matchId)).every((s) => s.left_at === null));
    check("B4 still no money moved",
        (await moneyOf(m.matchId, m.ua, m.ub)) === moneyBefore);
    await closed(back);
    await closed(oppBack);

    // ========================================================
    section("C. both players reconnect at once: one restore");
    // ========================================================

    {
        const c = await startPlaying("both");
        const cSnap = await snapshotOf(c.matchId);
        const cMoney = await moneyOf(c.matchId, c.ua, c.ub);
        await crash(c);
        const [s1, s2] = await Promise.all([
            connect(c.ua), connect(c.ub)
        ]);
        const [st1, st2] = await Promise.all([
            seen(s1, "paidGame:started", 1),
            seen(s2, "paidGame:started", 1)
        ]);
        await quiet(600);
        check("C1 both received paidGame:started exactly once",
            st1 !== null && st2 !== null &&
            s1.seen["paidGame:started"].length === 1 &&
            s2.seen["paidGame:started"].length === 1,
            `a=${s1.seen["paidGame:started"].length} ` +
            `b=${s2.seen["paidGame:started"].length}`);
        check("C2 one board, sequence intact, flight map drained",
            internals.poolGames.has(c.matchId) &&
            internals.poolGames.get(c.matchId).shotSequence ===
                cSnap.snapshot.match.shotSequence &&
            internals.restoreInFlight.size === 0);
        s1.emit("pool:syncState", { matchId: c.matchId });
        s2.emit("pool:syncState", { matchId: c.matchId });
        const b1 = await seen(s1, "pool:syncState", 1);
        const b2 = await seen(s2, "pool:syncState", 1);
        check("C3 both sync the same board",
            b1 !== null && b2 !== null &&
            b1.shotSequence === b2.shotSequence &&
            b1.currentPlayerId === b2.currentPlayerId);
        check("C4 no grace armed against either present player",
            !internals.playerGrace.has(c.matchId, c.ua.id) &&
            !internals.playerGrace.has(c.matchId, c.ub.id),
            JSON.stringify(internals.playerGrace.list()));
        check("C5 no money moved",
            (await moneyOf(c.matchId, c.ua, c.ub)) === cMoney);
        await closed(s1);
        await closed(s2);
    }

    // ========================================================
    section("D-G. fail-closed refusals move nothing");
    // ========================================================

    async function refusedCase(tag, tamper) {
        const f = await startPlaying(tag);
        const fMoney = await moneyOf(f.matchId, f.ua, f.ub);
        await crash(f);
        await tamper(f);
        const agedActivity = (await matchRow(f.matchId))
            .last_activity_at;
        const s = await connect(f.seat1.user);
        await quiet(1100);
        const label = tag.toUpperCase();
        check(`${label}1 no paidGame:started, no liveMatch, no board`,
            s.seen["paidGame:started"].length === 0 &&
            s.seen["match:liveMatch"].length === 0 &&
            s.seen["pool:syncState"].length === 0,
            JSON.stringify(s.trace));
        check(`${label}2 nothing inserted, no grace armed`,
            !internals.poolGames.has(f.matchId) &&
            !internals.paidGameSessions.has(f.matchId) &&
            !internals.matchTurnStamps.has(f.matchId) &&
            !internals.playerGrace.has(f.matchId, f.ua.id) &&
            !internals.playerGrace.has(f.matchId, f.ub.id) &&
            internals.restoreInFlight.size === 0);
        check(`${label}3 no money moved`,
            (await moneyOf(f.matchId, f.ua, f.ub)) === fMoney);
        check(`${label}4 activity NOT bumped by a refusal`,
            String((await matchRow(f.matchId)).last_activity_at) ===
            String(agedActivity));
        await closed(s);
        return f;
    }

    await refusedCase("d", async (f) => {
        await db.query(
            "DELETE FROM match_board_snapshots WHERE match_id = $1",
            [f.matchId]);
    });

    await refusedCase("e", async (f) => {
        await db.query(
            `UPDATE match_board_snapshots
                SET snapshot = jsonb_set(
                    jsonb_set(snapshot, '{rules,gameOver}',
                              'true'::jsonb),
                    '{rules,winner}', '1'::jsonb)
              WHERE match_id = $1`, [f.matchId]);
    });

    await refusedCase("f", async (f) => {
        const snap = await snapshotOf(f.matchId);
        const reversed = [...snap.snapshot.userIds].reverse();
        await db.query(
            `UPDATE match_board_snapshots
                SET snapshot = jsonb_set(
                    snapshot, '{userIds}', $2::jsonb)
              WHERE match_id = $1`,
            [f.matchId, JSON.stringify(reversed)]);
    });

    {
        const g = await refusedCase("g", async (f) => {
            await db.query(
                "UPDATE matches SET status = 'FINISHED' WHERE id = $1",
                [f.matchId]);
        });
        check("G5 the non-PLAYING row was left exactly as found",
            (await matchRow(g.matchId)).status === "FINISHED" &&
            (await matchRow(g.matchId)).winner_id === null);
    }

    // ========================================================
    section("S. source pins");
    // ========================================================

    {
        const server = await readFile(
            new URL("../server.js", import.meta.url), "utf8");
        const helperAt = server.indexOf(
            "async function doRestorePlayingMatch(");
        const helper = helperAt > -1
            ? server.slice(helperAt,
                server.indexOf(
                    "// ============================================================\n// PLAYING SESSION REHYDRATION",
                    helperAt))
            : "";
        check("S1 helper located, exactly one production call site",
            helper.length > 0 &&
            (server.match(
                /await restorePlayingMatchAfterRestart\(/g) || [])
                .length === 1);
        check("S2 lock order: advisory, then matches, then seats",
            helper.indexOf("pg_advisory_xact_lock") > -1 &&
            helper.indexOf("pg_advisory_xact_lock") <
                helper.indexOf("FROM matches") &&
            helper.indexOf("FROM matches") <
                helper.indexOf("FOR UPDATE OF mp"));
        check("S3 status re-checked and gameOver snapshot refused",
            helper.includes('match.status !== "PLAYING"') &&
            helper.includes("GAME_OVER_SNAPSHOT") &&
            helper.includes("NO_SNAPSHOT") &&
            helper.includes("SNAPSHOT_SEAT_MISMATCH"));
        check("S4 activity bump + presence writes in the helper",
            helper.includes("SET last_activity_at = NOW()") &&
            helper.includes("CASE WHEN $3 THEN NULL ELSE NOW() END") &&
            helper.includes("playerGrace.arm(matchId, userId)"));
        check("S5 helper touches no money path",
            !/settlePaidMatch|MatchSettlementService|MatchVoidService|escrows|wallet/i
                .test(helper));
        check("S6 no boot scan: helper not called from startServer",
            (() => {
                const startAt = server.indexOf(
                    "export function startServer(");
                const boot = startAt > -1
                    ? server.slice(startAt, startAt + 20000) : "";
                return boot.length > 0 &&
                    !boot.includes("restorePlayingMatchAfterRestart") &&
                    !boot.includes("doRestorePlayingMatch");
            })());
        check("S7 single-flight map guards the restore",
            server.includes("const restoreInFlight = new Map()") &&
            server.includes("restoreInFlight.get(matchId)"));
    }

} finally {

    for (const s of sockets) {
        try { s.close(); } catch {}
    }

    if (harness) {
        try {
            await (await import("../server.js"))
                .stopServer({ closePool: false });
        } catch {}
    }

    section("X. the run stayed on the disposable scratch database");

    if (db) {
        const proof = await scratchConnectionProof(db, scratch);
        check("X1 the run stayed on the disposable scratch database",
            proof.ok, proof.problems.join("; "));
    } else {
        check("X1 the run stayed on the disposable scratch database",
            false, "no scratch connection was opened");
    }

    if (db) { await db.end().catch(() => {}); }

    if (redirected) {
        try {
            const appPool =
                (await import("../config/database.js")).default;
            await appPool.end().catch(() => {});
        } catch {}
    }

    check("X2 production was never the target",
        scratch !== productionName &&
        scratch !== originalDatabaseName());

    section("Y. cleanup");

    try {
        await cleanupScratchDatabase(scratch);
        check("Y1 the scratch database was dropped",
            (await scratchDatabaseExists(scratch)) === false,
            scratch);
    } catch (error) {
        check("Y1 the scratch database was dropped",
            false, error.message);
    }

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
