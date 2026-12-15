// ============================================================
// DURABLE REPLAY LIST (2026-12-15, Wave 5)
// ============================================================
//
// The own-matches list was bounded by the in-memory
// ReplayService store (MAX_REPLAYS 200, lost on restart).
// Now GET /api/replays/mine pages match_shot_records joined
// to matches for the caller's own seats:
//
//   A. Fake-db shaping: clamps, SQL hygiene (no money column
//      selected), shots read only to rate the own best shot
//      and never returned, non-UUID caller pages empty.
//   B. No-database fallback pages the in-memory summaries in
//      the identical envelope; listForUser is unchanged.
//   C. HTTP: ?limit=&offset= and ?page=&pageSize= paging;
//      seated-only detail / best-clip unchanged, stranger
//      refused, anon 401.
//   D. Real PostgreSQL (disposable scratch harness): 206 own
//      recorded matches list newest-first past the old 200
//      cap, own-seat only, no-record matches excluded, best
//      shot from stored shots, no money/shot dump. No new
//      index: idx_match_players_user (002) + primary keys.
//
// With no disposable PostgreSQL opted in, D is SKIPPED and
// the process exits 2 - SKIPPED, not PASS (A-C still run).
//
// Run: node server/tests/DurableReplayListTest.js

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

process.env.ACCESS_TOKEN_SECRET = "test-access-secret-durable-replays";
process.env.REFRESH_TOKEN_SECRET = "test-refresh-secret-durable-replays";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

console.log("\nDURABLE REPLAY LIST\n");

const ME = "11111111-1111-4111-8111-111111111111";
const OPP = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const MATCH_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MATCH_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const TABLE = {
    cue: { x: 0, z: -2 },
    balls: [
        { number: 3, x: 0, z: 1 },
        { number: 5, x: 1, z: 2 }
    ],
    targets: [3, 5], group: "SOLIDS", isBreak: false,
    eightOn: false, ballInHand: false, zone: "ANYWHERE"
};

const shot = (n, userId, extra = {}) => ({
    n, userId, dir: [0, 1], power: 0.5, spin: [0, 0],
    called: 5, first: 3, potted: [3], foul: false,
    scratch: false, reason: null, kept: true, over: false,
    table: TABLE, at: n, ...extra
});

const permission = await checkCreateDatabasePermission();

// Wave 5 merge (ScratchIdentityGateTest G2): the scratch
// redirect must precede every application import below, so
// the disposable database is created, migrated and
// redirected to here, before sections A-C import the
// service/routes; section D then reuses it. On the
// no-opt-in path the sever + rejecting stand-in take its
// place, exactly as before.
let scratch = null;
let db = null;
if (permission.ok) {
    scratch = scratchDatabaseName();
    assertNotProduction(scratch);
    await createScratchDatabase(scratch);
}
// Wave 6 merge (ScratchCleanupAndSweepTest F2): everything
// after creation runs inside this try, so the finally below
// cleans the scratch database on every path - including a
// migration failure - not only on the happy path.
try {
if (permission.ok) {
    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);
    db = scratchPool(scratch);
} else {
    // No disposable server: sever DB_* before any application
    // import can build a pool from .env. A-C run; D is
    // skipped, exit 2.
    await import("./support/severApplicationDatabase.js");
    await import("./support/injectRejectingDatabase.js");
}

const { default: ReplayService } =
    await import("../services/ReplayService.js");

// ============================================================
// A. FAKE-DB SHAPING
// ============================================================

section("A. durable list shaping (fake db)");
{
    const calls = [];
    const rows = [
        {
            match_id: MATCH_A,
            recorded_at: new Date("2026-12-14T10:00:00Z"),
            shot_count: 3,
            // JSONB as a string, as some drivers hand it back.
            shots: JSON.stringify([
                shot(1, OPP), shot(2, ME),
                shot(3, ME, { foul: true, potted: [] })
            ]),
            players: JSON.stringify([
                { userId: ME, username: "Me" },
                { userId: OPP, username: null }
            ])
        },
        {
            match_id: MATCH_B,
            recorded_at: "2026-12-13T10:00:00.000Z",
            shot_count: 1,
            shots: [shot(1, OPP)],
            players: [
                { userId: OPP, username: "Opp" },
                { userId: ME, username: "Me" }
            ]
        }
    ];
    const fakeDb = {
        async query(sql, params) {
            calls.push({ sql, params });
            if (/COUNT\(\*\)/.test(sql)) {
                return { rows: [{ total: 3 }] };
            }
            return { rows };
        }
    };
    const service = new ReplayService({ db: fakeDb });

    const page = await service.listMine(ME, { limit: 999, offset: -5 });
    check("A1 limit/offset are clamped (50 / 0)",
        page.limit === 50 && page.offset === 0 &&
        calls[1].params[1] === 50 && calls[1].params[2] === 0,
        JSON.stringify(calls.map((c) => c.params)));
    check("A2 envelope: total, hasMore, nextOffset",
        page.total === 3 && page.hasMore === true &&
        page.nextOffset === 2);
    check("A3 summaries only - no shots, no table, no money",
        page.replays.every((r) => !("shots" in r)) &&
        !/table|stake|wallet|balance|payout|usdt|entry|pot_|hidden/i
            .test(JSON.stringify(page.replays)),
        JSON.stringify(page.replays));
    check("A4 own best shot rated from stored shots, not the opponent's",
        page.replays[0].bestShot &&
        page.replays[0].bestShot.shotNumber === 2 &&
        page.replays[0].bestShot.score > 0 &&
        page.replays[1].bestShot === null,
        JSON.stringify(page.replays.map((r) => r.bestShot)));
    check("A5 players keep seat order; missing username is null",
        page.replays[0].players.map((p) => p.username).join() ===
            "Me," &&
        page.replays[0].recordedAt === "2026-12-14T10:00:00.000Z" &&
        page.replays[0].shotCount === 3);
    const sql = calls.map((c) => c.sql).join("\n");
    check("A6 SQL reads shot records for the caller's own seat only",
        /FROM match_shot_records/.test(sql) &&
        /JOIN matches/.test(sql) &&
        /match_players own/.test(sql) &&
        /own\.user_id = \$1/.test(sql) &&
        /ORDER BY COALESCE\(m\.finished_at, r\.created_at\) DESC/
            .test(sql));
    check("A7 SQL never selects a money column",
        !/entry_fee|pot_amount|winner_id|balance|wallet/i.test(sql));

    const before = calls.length;
    const nobody = await service.listMine("not-a-uuid", {});
    const empty = await service.listMine("", {});
    check("A8 non-UUID / empty caller pages empty without querying",
        nobody.replays.length === 0 && nobody.total === 0 &&
        empty.replays.length === 0 && calls.length === before);

    const beyond = await service.listMine(ME, { limit: 20, offset: 3 });
    check("A9 offset at/past the end is an empty page with the total",
        beyond.replays.length === 0 && beyond.total === 3 &&
        beyond.hasMore === false && beyond.nextOffset === null);
}

// ============================================================
// B. IN-MEMORY FALLBACK
// ============================================================

section("B. no-database fallback");
{
    const service = new ReplayService();
    for (let i = 1; i <= 3; i += 1) {
        service.recordMatch(`m-${i}`, {
            players: [{ userId: "u1", username: "A" },
                { userId: "u2", username: "B" }],
            shots: [shot(1, "u1")]
        });
    }
    service.recordMatch("m-strangers", {
        players: [{ userId: "u8", username: "X" }],
        shots: [shot(1, "u8")]
    });

    const page1 = await service.listMine("u1", { limit: 2, offset: 0 });
    const page2 = await service.listMine("u1",
        { limit: 2, offset: page1.nextOffset });
    check("B1 fallback pages newest-first in the same envelope",
        page1.replays.map((r) => r.matchId).join() === "m-3,m-2" &&
        page1.total === 3 && page1.hasMore === true &&
        page2.replays.map((r) => r.matchId).join() === "m-1" &&
        page2.hasMore === false && page2.nextOffset === null);
    check("B2 listForUser behaviour is unchanged",
        service.listForUser("u1").length === 3 &&
        service.listForUser("u1", 1).length === 1 &&
        service.listForUser("nobody").length === 0);
}

// ============================================================
// C. HTTP
// ============================================================

section("C. HTTP routes");
{
    const calls = [];
    const fakeDb = {
        async query(sql, params) {
            calls.push({ sql, params });
            if (/COUNT\(\*\)/.test(sql)) {
                return { rows: [{ total: 3 }] };
            }
            return { rows: [{
                match_id: MATCH_A,
                recorded_at: new Date("2026-12-14T10:00:00Z"),
                shot_count: 2,
                shots: [shot(1, OPP), shot(2, ME)],
                players: [
                    { userId: ME, username: "Me" },
                    { userId: OPP, username: "Opp" }
                ]
            }] };
        }
    };
    const service = new ReplayService({ db: fakeDb });
    // Detail/clip still read the in-memory store, seated-only.
    service.recordMatch("m-memory", {
        players: [{ userId: ME, username: "Me" },
            { userId: OPP, username: "Opp" }],
        shots: [shot(1, OPP), shot(2, ME)]
    });

    const express = (await import("express")).default;
    const jwt = (await import("jsonwebtoken")).default;
    const { createReplaysRouter } =
        await import("../routes/replays.routes.js");
    const app = express();
    app.use(express.json());
    app.use("/api/replays", createReplaysRouter({ replays: service }));
    const server = app.listen(0);
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const tokenFor = (sub) => jwt.sign(
            { sub, username: sub },
            process.env.ACCESS_TOKEN_SECRET,
            { expiresIn: "5m", issuer: "8ball-platform" });
        const get = async (path, sub) => {
            const res = await fetch(base + path, {
                headers: sub
                    ? { Authorization: `Bearer ${tokenFor(sub)}` }
                    : {}
            });
            return { status: res.status, body: await res.json() };
        };

        const mine = await get("/api/replays/mine?limit=1&offset=1", ME);
        check("C1 /mine?limit=&offset= pages the durable list",
            mine.status === 200 && mine.body.success === true &&
            mine.body.replays[0].matchId === MATCH_A &&
            mine.body.total === 3 && mine.body.limit === 1 &&
            mine.body.offset === 1 && mine.body.nextOffset === 2 &&
            calls.at(-1).params.join() === `${ME},1,1`,
            JSON.stringify(mine.body));

        const paged = await get("/api/replays/mine?page=2&pageSize=2", ME);
        check("C2 ?page=&pageSize= is the same page in other words",
            paged.status === 200 && paged.body.limit === 2 &&
            paged.body.offset === 2 &&
            calls.at(-1).params.join() === `${ME},2,2`);

        const detail = await get("/api/replays/m-memory", ME);
        const strangerDetail =
            await get("/api/replays/m-memory", STRANGER);
        check("C3 seated-only detail unchanged",
            detail.status === 200 &&
            detail.body.replay.shots.length === 2 &&
            strangerDetail.status === 400 &&
            strangerDetail.body.error === "NOT_A_PLAYER");

        const clip = await get("/api/replays/m-memory/best-clip", ME);
        const strangerClip =
            await get("/api/replays/m-memory/best-clip", STRANGER);
        check("C4 seated-only best clip unchanged",
            clip.status === 200 && clip.body.shotNumber === 2 &&
            clip.body.clip.frames.length > 10 &&
            strangerClip.status === 400 &&
            strangerClip.body.error === "NOT_A_PLAYER");

        const anon = await get("/api/replays/mine", null);
        check("C5 no token is 401", anon.status === 401);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
}

// ============================================================
// D. REAL POSTGRESQL
// ============================================================

if (!permission.ok) {
    // No process.exit here: it would skip the outer finally
    // cleanup (ScratchCleanupAndSweepTest F2). The final
    // exit below reports 2 for this skipped section.
    console.log(`\n  SKIPPED (D) - ${permission.reason}`);
    console.log("  NO database assertion in section D ran. " +
        "This is SKIPPED, not PASS.\n");
} else {

section("D. real PostgreSQL (disposable scratch)");
console.log(`  scratch database : ${scratch}`);

try {

    const makeUser = async (username) => {
        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [username, `${username}@test.invalid`]);
        return created.rows[0].id;
    };
    const me = await makeUser("durable_me");
    const opp = await makeUser("durable_opp");
    const stranger = await makeUser("durable_stranger");

    const base = Date.parse("2026-12-01T00:00:00Z");
    const insertMatch = async ({
        players, status = "FINISHED", finishedAt, shots,
        recordAt = null, entryFee = 12345
    }) => {
        const match = await db.query(
            `INSERT INTO matches
                 (mode, entry_fee, pot_amount, status, winner_id,
                  finished_at)
             VALUES ('1V1', $1, $2, $3, $4, $5) RETURNING id`,
            [entryFee, entryFee * 2, status, players[1] || null,
                finishedAt]);
        const matchId = match.rows[0].id;
        for (let i = 0; i < players.length; i += 1) {
            await db.query(
                `INSERT INTO match_players
                     (match_id, user_id, seat_number, status)
                 VALUES ($1, $2, $3, 'LOSER')`,
                [matchId, players[i], i + 1]);
        }
        if (shots) {
            await db.query(
                `INSERT INTO match_shot_records
                     (match_id, shot_count, shots, stats, created_at)
                 VALUES ($1, $2, $3::jsonb, '{}'::jsonb,
                         COALESCE($4::timestamptz, now()))`,
                [matchId, shots.length, JSON.stringify(shots),
                    recordAt]);
        }
        return matchId;
    };

    // 205 own finished matches - past the old in-memory cap.
    let newestId = null;
    let oldestId = null;
    for (let i = 1; i <= 205; i += 1) {
        const detailed = i === 205;
        const id = await insertMatch({
            players: [me, opp],
            finishedAt: new Date(base + i * 60000).toISOString(),
            shots: detailed
                ? [shot(1, opp), shot(2, me),
                    shot(3, me, { foul: true, potted: [] })]
                : [shot(1, me, { table: null })]
        });
        if (i === 1) oldestId = id;
        if (detailed) newestId = id;
    }
    // Newer still, but none of these may list for me except the
    // cancelled own match (recorded at teardown, never
    // finished - ordered by its record time, oldest here).
    await insertMatch({
        players: [stranger, opp],
        finishedAt: new Date(base + 10 * 86400000).toISOString(),
        shots: [shot(1, stranger)]
    });
    await insertMatch({
        players: [me, opp],
        finishedAt: new Date(base + 9 * 86400000).toISOString(),
        shots: null
    });
    const cancelledId = await insertMatch({
        players: [me, opp],
        status: "CANCELLED",
        finishedAt: null,
        shots: [shot(1, me, { table: null })],
        recordAt: new Date(base - 86400000).toISOString()
    });

    const service = new ReplayService({ db });

    const page1 = await service.listMine(me, { limit: 20, offset: 0 });
    check("D1 total outgrows the old 200 in-memory cap",
        page1.total === 206 && page1.replays.length === 20 &&
        page1.hasMore === true && page1.nextOffset === 20,
        `total=${page1.total}`);
    check("D2 newest first; stranger + no-record matches excluded",
        page1.replays[0].matchId === newestId &&
        page1.replays[0].players.map((p) => p.username).join() ===
            "durable_me,durable_opp" &&
        page1.replays[0].shotCount === 3);
    check("D3 own best shot from the stored shots",
        page1.replays[0].bestShot &&
        page1.replays[0].bestShot.shotNumber === 2 &&
        page1.replays[0].bestShot.score > 0,
        JSON.stringify(page1.replays[0].bestShot));
    check("D4 no money, no shot dump anywhere in the page",
        !/12345|24690|entry|pot_|shots|table|winner/i
            .test(JSON.stringify(page1.replays)),
        JSON.stringify(page1.replays[0]));

    const tail = await service.listMine(me, { limit: 20, offset: 200 });
    check("D5 last page: oldest finished, then the cancelled match",
        tail.replays.length === 6 &&
        tail.replays[4].matchId === oldestId &&
        tail.replays[5].matchId === cancelledId &&
        tail.hasMore === false && tail.nextOffset === null,
        tail.replays.map((r) => r.matchId).join());

    const beyond = await service.listMine(me, { limit: 20, offset: 206 });
    const strangerPage = await service.listMine(stranger, {});
    check("D6 past-the-end page empty; stranger sees only their own",
        beyond.replays.length === 0 && beyond.total === 206 &&
        strangerPage.total === 1 &&
        strangerPage.replays[0].players[0].username ===
            "durable_stranger");

    const index = await db.query(
        `SELECT indexname FROM pg_indexes
         WHERE indexname = 'idx_match_players_user'`);
    check("D7 own-seat index already exists (no migration needed)",
        index.rows.length === 1);
} finally {
    if (db) {
        await db.end().catch(() => {});
    }
}
}
} finally {
    if (scratch) {
        await cleanupScratchDatabase(scratch);
    }
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? (permission.ok ? 0 : 2) : 1);
