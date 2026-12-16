// ============================================================
// SHOT CLOCK - REAL SOCKET.IO INTEGRATION
// ============================================================
//
// The shot clock end to end: real server.js, real socket.io
// clients, real PostgreSQL, real settlement. The clock is
// shortened to 2 seconds through the test-only
// POOL_TURN_TIMEOUT_MS seam so a run of five timeouts takes
// seconds, not minutes; everything else is production code.
//
//   1. the break waits for both tables: a shot before the second
//      table is refused, and the countdown starts only when both
//      players have asked for the board;
//   2. a timeout on the break hands the break to the opponent;
//   3. timeouts are counted per player, and pass the turn;
//   4. the third in a row by one player settles the match for the
//      opponent - through the real settlement service;
//   5. after a real shot, the next player's clock allows for the
//      replay, and a timeout gives the opponent ball in hand.
//
// ---- DATABASE SAFETY ----
// Same discipline as PlaySocketIntegrationTest: a disposable
// scratch database, created and migrated BEFORE server.js is
// imported, dropped at the end.
//
// Run: node server/tests/ShotClockSocketIntegrationTest.js

import "dotenv/config";
import pg from "pg";
import { io as ioClient } from "socket.io-client";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    originalDatabaseName,
    redirectProcessToScratch,
    disposableConnection,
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
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const CLOCK_MS = 2_000;
const GRACE_MS = 1_500;
const STAKE = 2_000_000;
const START_BALANCE = 10_000_000;

console.log("\nSHOT CLOCK - REAL SOCKET.IO\n");

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  SKIPPED - ${permission.reason}`);
    console.log("  Nothing was created. Nothing ran.\n");
    process.exit(2);
}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

await createScratchDatabase(scratch);

let harness = null;
let db = null;
const sockets = [];

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);

    await (await import("./support/compliancePolicy.js"))
        .allowRealMoneyForTests();

    // Read by server.js at import - set first.
    process.env.POOL_TURN_TIMEOUT_MS = String(CLOCK_MS);
    process.env.POOL_SERVER_NO_AUTOSTART = "1";

    const serverModule = await import("../server.js");
    const AuthService =
        (await import("../services/AuthService.js")).default;

    db = new pg.Pool({
        ...disposableConnection(),
        database: scratch,
        connectionTimeoutMillis: 5000
    });

    harness = await serverModule.startServer({
        port: 0, startSweeps: false
    });

    const BASE = `http://127.0.0.1:${harness.port}`;

    check("0.1 on the scratch database, ephemeral port",
        harness.port > 0 && scratch !== productionName);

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

    const token = (u) => AuthService._signAccessToken({
        id: u.id, username: u.username
    });

    const EVENTS = [
        "matchmaking:joined", "paidMatch:update", "paidGame:started",
        "pool:shotAccepted", "pool:shotRejected", "pool:shotResult",
        "pool:turnChanged", "pool:syncState", "pool:gameOver",
        // quick chat (2026-12-08)
        "pool:emote",
        // watching a friend's match (2026-12-08; §9 count/list)
        "spectate:joined", "spectate:refused", "spectate:watchers",
        "spectate:live"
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
            s.seen = Object.fromEntries(EVENTS.map((e) => [e, []]));
            for (const ev of EVENTS) {
                s.on(ev, (p) => s.seen[ev].push({ at: Date.now(), p }));
            }
            const t = setTimeout(
                () => reject(new Error("connect timeout")), 8000);
            s.on("connect", () => { clearTimeout(t); resolve(s); });
            s.on("connect_error", (e) => { clearTimeout(t); reject(e); });
        });
    }

    async function until(label, fn, ms = 10_000) {
        const deadline = Date.now() + ms;
        for (;;) {
            let ok = false;
            try { ok = await fn(); } catch { ok = false; }
            if (ok) return true;
            if (Date.now() > deadline) {
                throw new Error(`timed out waiting for ${label}`);
            }
            await new Promise((r) => setTimeout(r, 25));
        }
    }

    const quiet = (ms) => new Promise((r) => setTimeout(r, ms));

    // A fresh turn's remaining time, as sent: the whole window,
    // less the millisecond or two the server spent between arming
    // the turn and building the message (more under a loaded run).
    const fullWindow = (p) => {
        const left = p.turnDeadline - p.serverNow;
        return left <= CLOCK_MS && left > CLOCK_MS - 250;
    };

    const timeouts = (s) => s.seen["pool:syncState"]
        .filter((e) => e.p && e.p.timeout)
        .map((e) => e.p);

    const wallet = async (u) => (await db.query(
        `SELECT available_balance::bigint a, locked_balance::bigint l
         FROM wallets WHERE user_id=$1`, [u])).rows[0];

    async function pair(prefix) {
        const a = await makeUser(`${prefix}_a`);
        const b = await makeUser(`${prefix}_b`);
        const sa = await connect(a);
        const sb = await connect(b);
        sa.emit("matchmaking:join", { mode: "1V1", entryFee: STAKE });
        await until("A joined", () => sa.seen["matchmaking:joined"].length >= 1);
        sb.emit("matchmaking:join", { mode: "1V1", entryFee: STAKE });
        await until("B joined", () => sb.seen["matchmaking:joined"].length >= 1);
        const matchId = sa.seen["matchmaking:joined"][0].p.match.id;
        sa.emit("paidMatch:ready", { matchId });
        sb.emit("paidMatch:ready", { matchId });
        await until("started", () =>
            sa.seen["paidGame:started"].length >= 1 &&
            sb.seen["paidGame:started"].length >= 1);
        return { a, b, sa, sb, matchId };
    }

    let shotNo = 0;
    const breakShot = (matchId) => ({
        matchId,
        direction: { x: 0, z: -1 },
        power: 0.6,
        englishX: 0,
        englishY: 0,
        calledPocket: null,
        clientShotId: `clock-it-${++shotNo}`
    });

    // ========================================================
    section("1. the break waits for both tables");
    // ========================================================

    const m1 = await pair("clk1");
    const { a, b, sa, sb, matchId } = m1;

    {
        const early = breakShot(matchId);
        sa.emit("pool:shot", early);

        await until("early shot answered", () =>
            sa.seen["pool:shotRejected"].length >= 1 ||
            sa.seen["pool:shotAccepted"].length >= 1);

        check("1.1 a break sent before the opponent's table is up is "
            + "refused: WAITING_FOR_OPPONENT",
            sa.seen["pool:shotAccepted"].length === 0 &&
            sa.seen["pool:shotRejected"][0].p.reason ===
                "WAITING_FOR_OPPONENT",
            JSON.stringify(sa.seen["pool:shotRejected"].map((e) => e.p)));

        sa.emit("pool:syncState", { matchId });

        await until("A's board", () => sa.seen["pool:syncState"].length >= 1);

        const first = sa.seen["pool:syncState"][0].p;

        check("1.2 one table up: the board, with an explicit null "
            + "deadline - no countdown yet",
            first.turnDeadline === null && first.turnPhase === null &&
            Object.prototype.hasOwnProperty.call(first, "turnDeadline"),
            JSON.stringify({ d: first.turnDeadline, ph: first.turnPhase }));

        await quiet(400);

        check("1.3 and the clock does not start on its own",
            sa.seen["pool:turnChanged"].length === 0 &&
            sb.seen["pool:turnChanged"].length === 0);

        sb.emit("pool:syncState", { matchId });

        await until("clock start", () =>
            sa.seen["pool:turnChanged"].length >= 1 &&
            sb.seen["pool:turnChanged"].length >= 1);

        const tc = sa.seen["pool:turnChanged"][0].p;

        check("1.4 the second table starts the clock for both, with "
            + "the shot clock's window",
            tc.turnWindowMs === CLOCK_MS &&
            fullWindow(tc) &&
            tc.turnPhase === "NORMAL_TURN" &&
            tc.currentPlayerId === a.id,
            JSON.stringify(tc));

        const bSync = sb.seen["pool:syncState"][0].p;

        check("1.5 the second player's own board already carries it",
            bSync.turnDeadline === tc.turnDeadline);
    }

    // ========================================================
    section("2. a timeout on the break: the opponent breaks");
    // ========================================================
    {
        await until("first timeout", () => timeouts(sb).length >= 1,
            CLOCK_MS + GRACE_MS + 3_000);

        const t1 = timeouts(sb)[0];
        const startedAt = sa.seen["pool:turnChanged"][0].at;
        const firedAt = sb.seen["pool:syncState"]
            .find((e) => e.p && e.p.timeout).at;

        check("2.1 it fires after the window plus the grace, not before",
            firedAt - startedAt >= CLOCK_MS + GRACE_MS - 50,
            `${firedAt - startedAt}ms`);

        check("2.2 A ran out of time on the break: B breaks, no ball "
            + "in hand",
            t1.timeout.userId === a.id && t1.timeout.streak === 1 &&
            t1.timeout.breakPassed === true &&
            t1.timeout.forfeit === false &&
            t1.currentPlayerId === b.id && t1.ballInHand === false &&
            t1.gameState === "BREAK",
            JSON.stringify(t1.timeout));

        check("2.3 with a fresh deadline for B",
            fullWindow(t1),
            String(t1.turnDeadline - t1.serverNow));

        const late = breakShot(matchId);
        const rejectedBefore = sa.seen["pool:shotRejected"].length;
        sa.emit("pool:shot", late);

        await until("late shot answered", () =>
            sa.seen["pool:shotRejected"].length > rejectedBefore);

        check("2.4 A's shot after the timeout is refused: not A's turn",
            sa.seen["pool:shotRejected"].at(-1).p.reason === "NOT_YOUR_TURN",
            JSON.stringify(sa.seen["pool:shotRejected"].at(-1).p));
    }

    // ========================================================
    section("3. counted per player, passing the turn");
    // ========================================================
    {
        await until("four timeouts", () => timeouts(sa).length >= 4,
            3 * (CLOCK_MS + GRACE_MS) + 5_000);

        const run = timeouts(sa).slice(0, 4).map((p) => p.timeout);

        check("3.1 A, B, A, B - each a foul, streaks 1, 1, 2, 2",
            run.map((t) => `${t.userId === a.id ? "A" : "B"}${t.streak}`)
                .join(",") === "A1,B1,A2,B2" &&
            run.every((t) => t.forfeit === false),
            JSON.stringify(run));

        const row = (await db.query(
            "SELECT status FROM matches WHERE id=$1", [matchId])).rows[0];

        check("3.2 the match is still being played", row.status === "PLAYING");
    }

    // ========================================================
    section("4. the third in a row loses");
    // ========================================================
    {
        const before = await wallet(b.id);

        await until("settled game over", () =>
            sb.seen["pool:gameOver"].some((e) => e.p.settled === true),
            CLOCK_MS + GRACE_MS + 8_000);

        const fifth = timeouts(sb)[4];

        check("4.1 A's third timeout is announced as a forfeit",
            fifth && fifth.timeout.userId === a.id &&
            fifth.timeout.streak === 3 && fifth.timeout.forfeit === true,
            JSON.stringify(fifth && fifth.timeout));

        const over = sb.seen["pool:gameOver"].find((e) => e.p.settled).p;

        check("4.2 the match is settled for B",
            over.winnerId === b.id && over.status === "SETTLED",
            JSON.stringify(over));

        const row = (await db.query(
            "SELECT status, winner_id FROM matches WHERE id=$1",
            [matchId])).rows[0];

        check("4.3 the database agrees", row.status === "FINISHED" &&
            row.winner_id === b.id, JSON.stringify(row));

        const after = await wallet(b.id);

        check("4.4 B was paid: more than their own stake came back",
            Number(after.a) - Number(before.a) > STAKE &&
            Number(after.l) === 0,
            `${before.a}/${before.l} -> ${after.a}/${after.l}`);

        const escrows = (await db.query(
            "SELECT status FROM escrows WHERE match_id=$1",
            [matchId])).rows.map((r) => r.status);

        check("4.5 both escrows SETTLED, exactly once",
            escrows.length === 2 && escrows.every((s) => s === "SETTLED"),
            JSON.stringify(escrows));

        await quiet(CLOCK_MS + GRACE_MS + 500);

        check("4.6 and the clock is gone with the match - nothing more "
            + "arrives",
            timeouts(sb).length === 5 &&
            sb.seen["pool:gameOver"].filter((e) => e.p.settled).length === 1);
    }

    // ========================================================
    section("5. after a real shot: replay time, then ball in hand");
    // ========================================================
    {
        const m2 = await pair("clk2");

        m2.sa.emit("pool:syncState", { matchId: m2.matchId });
        m2.sb.emit("pool:syncState", { matchId: m2.matchId });

        await until("clock 2", () => m2.sa.seen["pool:turnChanged"].length >= 1);

        m2.sa.emit("pool:shot", breakShot(m2.matchId));

        await until("break resolved", () =>
            m2.sa.seen["pool:shotResult"].length >= 1 &&
            m2.sa.seen["pool:turnChanged"].length >= 2);

        const result = m2.sa.seen["pool:shotResult"][0].p;
        const tc = m2.sa.seen["pool:turnChanged"][1].p;
        const window = tc.turnDeadline - tc.serverNow;

        check("5.1 the next turn's deadline allows for watching the "
            + "shot: window = 2s + replay time",
            window > CLOCK_MS && window <= CLOCK_MS + 15_000 &&
            tc.turnWindowMs === CLOCK_MS,
            `steps=${result.simulationSteps} window=${window}`);

        const shooterKeeps = tc.currentPlayerId === m2.a.id;

        if (!shooterKeeps && !result.ballInHand) {

            await until("timeout after break", () =>
                timeouts(m2.sa).length >= 1, window + GRACE_MS + 3_000);

            const t = timeouts(m2.sa)[0];

            check("5.2 a timeout after the break is a foul: A gets ball "
                + "in hand anywhere",
                t.timeout.userId === m2.b.id &&
                t.timeout.breakPassed === false &&
                t.currentPlayerId === m2.a.id &&
                t.ballInHand === true &&
                t.ballInHandZone === "ANYWHERE",
                JSON.stringify({ t: t.timeout, bih: t.ballInHand,
                    zone: t.ballInHandZone }));

        } else {

            check("5.2 (break left A at the table or gave ball in hand - "
                + "the foul case is covered in ShotClockTest E6)", true);

        }

        // ====================================================
        section("5b. quick chat between the two seats");
        // ====================================================
        //
        // 2026-12-08. Six fixed phrases, by id. The server relays
        // the id and the VERIFIED sender to the table, drops
        // anything that is not on the list, and allows one phrase
        // per player every three seconds.
        {
            const emotes = (s) => s.seen["pool:emote"].map((e) => e.p);

            m2.sa.emit("pool:emote", {
                matchId: m2.matchId, id: "gl",
                userId: m2.b.id, text: "<b>anything</b>"
            });

            await until("emote relayed", () =>
                emotes(m2.sa).length >= 1 && emotes(m2.sb).length >= 1, 5_000);

            check("5b.1 a phrase reaches both players at the table",
                emotes(m2.sa).length === 1 && emotes(m2.sb).length === 1);

            check("5b.2 it carries match, real sender, id and watcher:false - nothing else",
                JSON.stringify(Object.keys(emotes(m2.sb)[0]).sort()) === '["id","matchId","userId","watcher"]' &&
                emotes(m2.sb)[0].watcher === false &&
                emotes(m2.sb)[0].userId === m2.a.id && emotes(m2.sb)[0].id === "gl" &&
                emotes(m2.sb)[0].matchId === m2.matchId,
                JSON.stringify(emotes(m2.sb)[0]));

            m2.sa.emit("pool:emote", { matchId: m2.matchId, id: "nice" });   // inside the cooldown
            m2.sb.emit("pool:emote", { matchId: m2.matchId, id: "you are bad" });
            m2.sb.emit("pool:emote", { matchId: m2.matchId, id: { $ne: 1 } });
            m2.sb.emit("pool:emote", { matchId: "00000000-0000-4000-8000-000000000000", id: "gg" });
            m2.sb.emit("pool:emote", null);

            await new Promise((res) => setTimeout(res, 500));

            check("5b.3 a second phrase inside three seconds, an id off the list, "
                + "another match and a malformed message are all dropped",
                emotes(m2.sa).length === 1 && emotes(m2.sb).length === 1,
                `${emotes(m2.sa).length} ${emotes(m2.sb).length}`);

            m2.sb.emit("pool:emote", { matchId: m2.matchId, id: "thanks" });

            await until("B's phrase relayed", () => emotes(m2.sa).length >= 2, 5_000);

            check("5b.4 the other seat can answer straight away - the limit is per player",
                emotes(m2.sa)[1].userId === m2.b.id && emotes(m2.sa)[1].id === "thanks");

            check("5b.5 chat moved no turn and resolved no shot",
                m2.sa.seen["pool:shotResult"].length === 1 &&
                m2.sa.seen["pool:gameOver"].length === 0);
        }

        // ====================================================
        section("5c. a friend watches; emote-only, counted, nothing else");
        // ====================================================
        //
        // 2026-12-08. W is A's accepted friend; S is nobody's. W is
        // admitted to the watcher room (Wave 5; the match room
        // before) and hears what the players hear, live while
        // the broadcast delay is OFF. Every way W could try to
        // act is refused or dropped,
        // and the match's clock, turn and seats never notice W.
        let watcherSocket = null;

        {
            const w = await makeUser("clk2_w");
            const stranger = await makeUser("clk2_s");

            await db.query(
                `INSERT INTO friendships (requester_id, addressee_id, status, accepted_at)
                 VALUES ($1, $2, 'ACCEPTED', now())`, [w.id, m2.a.id]);
            // a request that was never answered is not a friendship
            await db.query(
                `INSERT INTO friendships (requester_id, addressee_id, status)
                 VALUES ($1, $2, 'PENDING')`, [stranger.id, m2.b.id]);

            const sw = await connect(w);
            const ss = await connect(stranger);
            watcherSocket = sw;

            const turnsBefore = m2.sa.seen["pool:turnChanged"].length;
            const syncBefore = m2.sa.seen["pool:syncState"].length;

            ss.emit("spectate:join", { userId: m2.a.id });
            ss.emit("spectate:join", { userId: m2.b.id });
            m2.sa.emit("spectate:join", { userId: m2.b.id });
            sw.emit("spectate:join", { userId: w.id });

            await until("refusals", () =>
                ss.seen["spectate:refused"].length >= 2 &&
                m2.sa.seen["spectate:refused"].length >= 1 &&
                sw.seen["spectate:refused"].length >= 1, 8_000);

            check("5c.1 a stranger is refused; so is someone whose request was never accepted",
                ss.seen["spectate:refused"].every((e) => e.p.reason === "NOT_FRIENDS") &&
                ss.seen["spectate:joined"].length === 0,
                JSON.stringify(ss.seen["spectate:refused"].map((e) => e.p)));

            check("5c.2 a player with a live match of their own cannot watch one",
                m2.sa.seen["spectate:refused"][0].p.reason === "IN_A_MATCH");

            check("5c.3 nobody watches themselves",
                sw.seen["spectate:refused"][0].p.reason === "INVALID_PLAYER");

            // the stranger asks for the board anyway
            ss.emit("pool:syncState", { matchId: m2.matchId });
            await until("stranger refused the board", () =>
                ss.seen["pool:shotRejected"].some((e) => e.p.reason === "NOT_A_PLAYER"), 5_000);

            check("5c.4 and a stranger is not sent the board",
                ss.seen["pool:syncState"].length === 0);

            sw.emit("spectate:join", { userId: m2.a.id });

            await until("watching", () => sw.seen["spectate:joined"].length >= 1, 8_000);

            const joined = sw.seen["spectate:joined"][0].p;

            check("5c.5 A's friend is admitted to A's match",
                joined.matchId === m2.matchId && joined.players.length === 2);

            // RE-BASELINED 2026-12-15 (Wave 4 badge chips): seats
            // also carry accountType + partnerBadge (partial
            // disclosure, plan §8); ordinary seats must read
            // player / null - no chip for unmarked accounts.
            // Wave 7: + featuredBadge (slot-1 badge beside the
            // masked seat; null with no shelf). Still no
            // socket id, stake or balance.
            check("5c.6 each seat is a name and a look: no socket id, no stake, no balance",
                joined.players.every((seat) =>
                    JSON.stringify(Object.keys(seat).sort()) ===
                    '["accountType","avatar","cueSkin","featuredBadge","partnerBadge","rating","seatNumber","userId","username"]' &&
                    seat.accountType === "player" &&
                    seat.partnerBadge === null &&
                    seat.featuredBadge === null) &&
                !/entryFee|stake|balance|socketId/i.test(JSON.stringify(joined)),
                JSON.stringify(joined));

            sw.emit("pool:syncState", { matchId: m2.matchId });

            await until("watcher has the board", () =>
                sw.seen["pool:syncState"].length >= 1, 5_000);

            check("5c.7 the watcher is sent the board",
                Array.isArray(sw.seen["pool:syncState"][0].p.balls) ||
                typeof sw.seen["pool:syncState"][0].p === "object");

            check("5c.7b both seats masked for the watcher; count and delay-off stated (§9)",
                joined.players.every(
                    (seat) => seat.username.endsWith("###")) &&
                joined.watcherCount === 1 &&
                joined.broadcastDelaySeconds === 0,
                JSON.stringify(joined));

            // The public strip lists high-stake only: this 2 USDT
            // match must not appear on a stranger's list.
            ss.emit("spectate:list");
            await until("live list", () =>
                ss.seen["spectate:live"].length >= 1, 8_000);
            check("5c.7c spectate:list never lists a below-floor match",
                ss.seen["spectate:live"][0].p.matches.every(
                    (m) => m.matchId !== m2.matchId &&
                        m.entryFeeUnits >= 100_000_000));

            // everything a watcher could try
            sw.emit("pool:shot", breakShot(m2.matchId));
            sw.emit("pool:cueBallPlaced", { matchId: m2.matchId, position: { x: 0, z: 2 } });
            sw.emit("pool:forfeit", { matchId: m2.matchId });
            sw.emit("pool:emote", { matchId: m2.matchId, id: "gg" });
            sw.emit("pool:rematch", { matchId: m2.matchId });

            await quiet(900);

            check("5c.8 a watcher's shot/placement/forfeit/rematch change nothing; the emote is relayed flagged (§9)",
                m2.sa.seen["pool:shotResult"].length === 1 &&
                m2.sa.seen["pool:gameOver"].length === 0 &&
                m2.sa.seen["pool:emote"].length === 3 &&
                m2.sa.seen["pool:emote"][2].p.watcher === true &&
                // Wave 5 re-baseline: a watcher's emote carries
                // NO user id - the count says how many watch,
                // never who.
                m2.sa.seen["pool:emote"][2].p.userId === null &&
                sw.seen["pool:shotResult"].length === 0,
                JSON.stringify({
                    results: m2.sa.seen["pool:shotResult"].length,
                    over: m2.sa.seen["pool:gameOver"].length,
                    emotes: m2.sa.seen["pool:emote"].length
                }));

            check("5c.9 the players are told a count (§9), nothing else: no new turn, no re-sync",
                m2.sa.seen["pool:turnChanged"].length === turnsBefore &&
                m2.sa.seen["pool:syncState"].length === syncBefore &&
                m2.sa.seen["spectate:watchers"].some(
                    (e) => e.p.matchId === m2.matchId && e.p.count === 1),
                `${m2.sa.seen["pool:turnChanged"].length}/${turnsBefore} ` +
                `${m2.sa.seen["pool:syncState"].length}/${syncBefore}`);

            const row = (await db.query(
                "SELECT status FROM matches WHERE id = $1", [m2.matchId])).rows[0];

            check("5c.10 the match is still being played", row.status === "PLAYING");

            // Leave and rejoin the same live match (§9).
            sw.emit("spectate:leave");
            await until("count back to zero", () =>
                m2.sa.seen["spectate:watchers"].some(
                    (e) => e.p.matchId === m2.matchId && e.p.count === 0),
                8_000);
            sw.emit("spectate:join", { userId: m2.a.id });
            await until("rejoined", () =>
                sw.seen["spectate:joined"].length >= 2, 8_000);
            check("5c.10b leave drops the count; rejoining the same match works",
                sw.seen["spectate:joined"][1].p.matchId === m2.matchId &&
                sw.seen["spectate:joined"][1].p.watcherCount === 1);
        }


        // ====================================================
        section("5d. broadcast delay ON: the watcher is behind (Wave 5)");
        // ====================================================
        //
        // A paid match created while the config says 3s: the
        // watcher joins the watcher room, is told the delay,
        // is handed the delayed board, and hears the shot,
        // the count and the result only after the delay -
        // while the seated players hear everything now. The
        // stored config key needs the CHECK-widening
        // migration, so the delay is armed through the
        // test-only internals before the match is created
        // (the delay is fixed at session creation) and reset
        // to OFF immediately after.
        {
            const internals = serverModule.__testInternals();
            internals.setSpectateBroadcastDelayConfig(
                { seconds: 3 });
            const m3 = await pair("clk3");
            internals.setSpectateBroadcastDelayConfig(null);

            const w3 = await makeUser("clk3_w");
            await db.query(
                `INSERT INTO friendships (requester_id, addressee_id, status, accepted_at)
                 VALUES ($1, $2, 'ACCEPTED', now())`, [w3.id, m3.a.id]);
            const sw3 = await connect(w3);

            m3.sa.emit("pool:syncState", { matchId: m3.matchId });
            m3.sb.emit("pool:syncState", { matchId: m3.matchId });
            // 2026-12-17: publish-time anchors for 5d.2/5d.5
            // (see the dated note at 5d.2). The watcher count
            // is published when the watcher joins.
            const joinAt = Date.now();
            sw3.emit("spectate:join", { userId: m3.a.id });
            await until("delayed watcher joined", () =>
                sw3.seen["spectate:joined"].length >= 1, 8_000);

            const joined3 = sw3.seen["spectate:joined"][0].p;
            check("5d.1 joined states the 3s delay honestly",
                joined3.broadcastDelaySeconds === 3 &&
                joined3.matchId === m3.matchId,
                JSON.stringify(joined3));

            sw3.emit("pool:syncState", { matchId: m3.matchId });
            const emoteAt = Date.now();
            m3.sa.emit("pool:emote", { matchId: m3.matchId, id: "gl" });
            const shotAt = Date.now();
            m3.sa.emit("pool:shot", breakShot(m3.matchId));
            await until("seated shot resolved", () =>
                m3.sa.seen["pool:shotResult"].length >= 1, 8_000);

            await quiet(1_200);
            // 2026-12-17 re-anchor (test timing only, delay
            // guarantee NOT loosened): this check used to
            // assert zero watcher events at this moment, but
            // the moment is unanchored - it is 1.2s after the
            // SEATED shotResult, while the emote and the
            // watcher count were published earlier (at
            // emote/join time) under the same 3s delay. On a
            // slower CPU, break-shot resolution + 1.2s exceeds
            // 3s from emote/count publish, so those two arrive
            // legitimately delayed before the check (observed
            // twice: {shot:0, emote:1, count:1} - the shot,
            // published later, was still withheld, proving
            // the delay itself works). The check now asserts
            // what the delay actually guarantees, anchored to
            // each event's publish time exactly like 5d.4:
            // anything the watcher has heard arrived at least
            // 2.4s after it was published (3s delay minus the
            // same 600ms slack 5d.3/5d.4/5d.7 allow). An
            // event leaking materially before the 3s delay
            // still fails here, and 5d.5 re-asserts the
            // emote/count lags after arrival so the guarantee
            // is never vacuous.
            const lagOf = (events, publishedAt) =>
                events.length === 0 ? null : events[0].at - publishedAt;
            const shotLag = lagOf(sw3.seen["pool:shotResult"], shotAt);
            const emoteLag = lagOf(sw3.seen["pool:emote"], emoteAt);
            const countLag = lagOf(sw3.seen["spectate:watchers"], joinAt);
            check("5d.2 the watcher has heard nothing live: no shot, no emote, no count before the delay",
                (shotLag === null || shotLag >= 2_400) &&
                (emoteLag === null || emoteLag >= 2_400) &&
                (countLag === null || countLag >= 2_400),
                JSON.stringify({ shotLag, emoteLag, countLag }));

            await until("delayed board arrives", () =>
                sw3.seen["pool:syncState"].length >= 1, 8_000);
            const board3 = sw3.seen["pool:syncState"][0];
            check("5d.3 the join board is the delayed snapshot, not the live table",
                board3.at - board3.p.serverNow >= 2_400,
                `board age ${board3.at - board3.p.serverNow}ms`);

            await until("delayed shot arrives", () =>
                sw3.seen["pool:shotResult"].length >= 1, 8_000);
            check("5d.4 the shot crosses only after the delay",
                sw3.seen["pool:shotResult"][0].at - shotAt >= 2_400,
                `shot lag ${sw3.seen["pool:shotResult"][0].at - shotAt}ms`);
            await until("delayed count arrives", () =>
                sw3.seen["spectate:watchers"].some(
                    (e) => e.p.count === 1), 8_000);
            // 2026-12-17: lags asserted here too, after
            // arrival is guaranteed, so the 5d.2 anchoring
            // can never pass vacuously for emote/count.
            check("5d.5 the watcher count is delayed with everything else",
                sw3.seen["pool:emote"].length >= 1 &&
                sw3.seen["pool:emote"][0].at - emoteAt >= 2_400 &&
                sw3.seen["spectate:watchers"]
                    .find((e) => e.p.count === 1).at - joinAt >= 2_400,
                `emote lag ${sw3.seen["pool:emote"][0].at - emoteAt}ms ` +
                `count lag ${sw3.seen["spectate:watchers"]
                    .find((e) => e.p.count === 1).at - joinAt}ms`);

            const forfeitAt = Date.now();
            m3.sb.emit("pool:forfeit", { matchId: m3.matchId });
            await until("seated result now", () =>
                m3.sa.seen["pool:gameOver"].some(
                    (e) => e.p.settled === true), 15_000);
            await quiet(1_200);
            check("5d.6 the result does not leak early to the watcher",
                sw3.seen["pool:gameOver"].length === 0);
            await until("delayed result arrives", () =>
                sw3.seen["pool:gameOver"].some(
                    (e) => e.p.settled === true), 10_000);
            const over3 = sw3.seen["pool:gameOver"]
                .find((e) => e.p.settled === true);
            check("5d.7 the delayed result arrives, winner only, no money",
                over3.at - forfeitAt >= 2_400 &&
                over3.p.winnerId === m3.a.id &&
                !/totalPot|winnerPayout|platformFee|progression/
                    .test(JSON.stringify(over3.p)),
                JSON.stringify(over3.p));
        }

        // ====================================================
        section("6. the shot record and a report, on the real schema");
        // ====================================================
        //
        // 2026-12-08 (fair play). The same match: one real shot has
        // been resolved by the server. B gives the match up, the
        // board leaves memory, and the server's account of that
        // shot must be in match_shot_records. Then B reports the
        // match, and the row must name A - the other seat - whoever
        // the report claimed to be about.
        {
            const { default: FairPlayService } =
                await import("../services/FairPlayService.js");

            m2.sb.emit("pool:forfeit", { matchId: m2.matchId });

            await until("forfeit settled", () =>
                m2.sa.seen["pool:gameOver"].length >= 1, 15_000);

            let record = null;

            for (let i = 0; i < 40 && !record; i += 1) {
                const r = await db.query(
                    "SELECT shot_count, shots, stats FROM match_shot_records WHERE match_id = $1",
                    [m2.matchId]);
                record = r.rows[0] || null;
                if (!record) await new Promise((res) => setTimeout(res, 100));
            }

            check("5c.11 the watcher saw the match end, as the players did",
                watcherSocket !== null &&
                (await until("watcher saw it end", () =>
                    watcherSocket.seen["pool:gameOver"].length >= 1, 8_000)));

            // Wave 5: the settled payload the SEATED client got
            // carries the pot; the watcher's copy never does.
            const watcherOver =
                watcherSocket.seen["pool:gameOver"]
                    .map((e) => e.p)
                    .find((p) => p.settled === true);
            check("5c.11b the watcher's result carries no money (Wave 5)",
                Boolean(watcherOver) &&
                watcherOver.winnerId === m2.a.id &&
                !/totalPot|winnerStake|loserStake|winnerPayout|platformFee|progression/
                    .test(JSON.stringify(watcherOver)),
                JSON.stringify(watcherOver));

            check("6.1 the match's shots were written when its board left memory",
                record !== null && record.shot_count >= 1,
                JSON.stringify(record && record.shot_count));

            const first = record ? record.shots[0] : null;

            check("6.2 the first entry is A's break, as the server judged it",
                first !== null && first.n === 1 && first.userId === m2.a.id &&
                Array.isArray(first.dir) && Number.isFinite(first.power) &&
                Array.isArray(first.potted) && typeof first.foul === "boolean",
                JSON.stringify(first));

            check("6.3 and the totals count it for A",
                record !== null && record.stats[m2.a.id] &&
                record.stats[m2.a.id].shots >= 1,
                JSON.stringify(record && record.stats));

            const reported = await FairPlayService.report(
                db, m2.b.id, m2.matchId,
                { reason: "CHEATING", reported: m2.b.id, userId: m2.b.id });

            const rows = (await db.query(
                "SELECT reporter_id, reported_id, reason, status FROM match_reports WHERE match_id = $1",
                [m2.matchId])).rows;

            check("6.4 B's report is stored against A, the other seat",
                reported.ok === true && rows.length === 1 &&
                rows[0].reporter_id === m2.b.id &&
                rows[0].reported_id === m2.a.id &&
                rows[0].reason === "CHEATING" && rows[0].status === "OPEN",
                JSON.stringify({ reported, rows }));

            const again = await FairPlayService.report(
                db, m2.b.id, m2.matchId, { reason: "STALLING" });

            const count = (await db.query(
                "SELECT count(*)::int AS n FROM match_reports WHERE match_id = $1",
                [m2.matchId])).rows[0].n;

            check("6.5 a second report on the same match is the same report",
                again.ok === true && again.already === true && count === 1);

            const stranger = await FairPlayService.report(
                db, "99999999-9999-4999-8999-999999999999", m2.matchId,
                { reason: "OTHER" });

            check("6.6 someone who was not seated cannot report it",
                stranger.ok === false && stranger.error === "MATCH_NOT_FOUND");

            const review = await FairPlayService.listForReview(db);

            check("6.7 staff see the report, with its shot record available",
                review.reports.length === 1 &&
                review.reports[0].has_shots === true &&
                review.reports[0].reported_id === m2.a.id);

            const shots = await FairPlayService.getShotRecord(db, m2.matchId);
            const marked = await FairPlayService.markReviewed(
                db, "report", review.reports[0].id);

            check("6.8 the record reads back, and a report can be marked reviewed once",
                shots.ok === true && shots.record.shot_count === record.shot_count &&
                marked.changed === 1 &&
                (await FairPlayService.markReviewed(
                    db, "report", review.reports[0].id)).changed === 0);
        }
    }

} catch (error) {

    failed += 1;
    console.log(`  FAIL  unexpected error: ${error.stack || error.message}`);

} finally {

    for (const s of sockets) {
        try { s.disconnect(); } catch { /* gone */ }
    }

    if (harness) {
        await harness.close({ closePool: true }).catch(() => {});
    }

    if (db) {
        await db.end().catch(() => {});
    }

    await new Promise((r) => setTimeout(r, 300));

    try {
        const cleanup = await cleanupScratchDatabase(scratch);
        check("Z the scratch database was dropped", cleanup.dropped);
    } catch (error) {
        console.error(`CLEANUP FAILED: ${error.message} - drop "${scratch}" by hand`);
    }

}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
