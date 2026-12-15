// ============================================================
// DURABLE REPLAY DETAIL (2026-12-15, Wave 5 follow-up)
// ============================================================
//
// The durable list (DurableReplayListTest) could name a
// pre-restart match whose WATCH / BEST SHOT CLIP / coach
// still answered REPLAY_NOT_FOUND, because detail read only
// the in-memory store. Now ensureReplay() loads the stored
// shots (pre-shot tables included) from match_shot_records
// on a memory miss, seats from match_players, and caches
// the replay - detail / clip / slow-mo / share / coach run
// unchanged on top:
//
//   A. Fake-db shaping: hydration, allowlist sanitising of
//      stored shots/tables/players (no money field can ride
//      in), SQL hygiene, non-UUID never queries, no-database
//      stays memory-only, memory hit never queries (fast
//      path), refresh keeps the cached copy when no stored
//      record exists, cache cap holds, share re-hydrates
//      after eviction.
//   (Wave 6: B7/B8 mint+resolve go through the persistent
//   hashed-token path; the fake pool emulates that table.
//   C1's mint is a non-UUID in-memory match, so it stays a
//   memory-only link and the zero-query pin still holds.)
//   B. HTTP after a simulated restart (empty memory, stored
//      record only): detail / slow-mo / clip / best-clip /
//      share mint+resolve / coach for a seated player;
//      NOT_A_PLAYER for a stranger on every one;
//      REPLAY_NOT_FOUND only when no record exists; anon 401.
//   C. HTTP fast path + seat refresh: a seated memory hit
//      answers with zero database queries; a memory copy
//      whose players do not seat the caller is refreshed
//      from the stored seats; with no stored record the
//      in-memory NOT_A_PLAYER stands.
//   D. Real PostgreSQL (disposable scratch harness): fresh
//      service over a migrated database - every read above
//      against real rows, money values absent from every
//      payload, cancelled match readable by its record time,
//      no-record match REPLAY_NOT_FOUND.
//
// With no disposable PostgreSQL opted in, D is SKIPPED and
// the process exits 2 - SKIPPED, not PASS (A-C still run).
//
// Run: node server/tests/DurableReplayDetailTest.js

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

process.env.ACCESS_TOKEN_SECRET = "test-access-secret-durable-detail";
process.env.REFRESH_TOKEN_SECRET = "test-refresh-secret-durable-detail";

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

console.log("\nDURABLE REPLAY DETAIL\n");

const ME = "11111111-1111-4111-8111-111111111111";
const OPP = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const MATCH_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MATCH_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MATCH_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MATCH_UNKNOWN = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

// The coach table Workstream5Test proves the solver lines up
// on; the clip table DurableReplayListTest rates a best shot
// from.
const COACH_TABLE = {
    cue: { x: -0.6708, z: 1.3416 },
    balls: [
        { number: 1, x: 0, z: 0 },
        { number: 2, x: -1.5, z: 2.0 },
        { number: 8, x: 1.8, z: -3.0 }
    ],
    targets: [1, 2], group: "NONE", isBreak: false,
    eightOn: false, ballInHand: false, zone: "ANYWHERE"
};

const CLIP_TABLE = {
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
    table: CLIP_TABLE, at: 1700000000000 + n, ...extra
});

// One stored match: two own misses for the coach, one own
// pot for the best clip, one opponent pot. The poisoned
// fields must never reach a payload.
const storedShots = (me, opp) => [
    shot(1, me, {
        potted: [], first: 1, called: null, kept: false,
        table: COACH_TABLE
    }),
    shot(2, me, { entryFee: 987654, wallet: "poison" }),
    shot(3, opp, { potted: [5], first: 5 }),
    shot(4, me, {
        potted: [], first: 1, called: null, kept: false,
        table: { ...COACH_TABLE, potAmount: 1975308 }
    })
];

const moneyFree = (value) =>
    !/987654|1975308|entry|pot_|potAmount|wallet|balance|payout|stake|usdt|winner/i
        .test(JSON.stringify(value));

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

/**
 * A fake pool answering the ensureReplay read from a map,
 * plus the Wave 6 share-token table (hash -> match, expiry
 * and revoke honoured) so B7/B8 mint and resolve through
 * the persistent path exactly as production does.
 */
function fakeDetailDb(rowsByMatch) {
    const calls = [];
    const shareTokens = new Map();
    return {
        calls,
        shareTokens,
        async query(sql, params) {
            calls.push({ sql, params });
            if (/INSERT INTO replay_share_tokens/.test(sql)) {
                shareTokens.set(params[0], {
                    match_id: params[1],
                    created_by: params[2],
                    expires_at: params[3],
                    revoked_at: null
                });
                return { rows: [], rowCount: 1 };
            }
            if (/FROM replay_share_tokens/.test(sql)) {
                const link = shareTokens.get(params[0]);
                const live = link && !link.revoked_at &&
                    link.expires_at > params[1];
                return {
                    rows: live ? [{ match_id: link.match_id }] : []
                };
            }
            if (/UPDATE replay_share_tokens/.test(sql)) {
                let rowCount = 0;
                for (const link of shareTokens.values()) {
                    if (link.match_id === params[0] &&
                            !link.revoked_at &&
                            link.expires_at > params[1]) {
                        link.revoked_at = params[1];
                        rowCount += 1;
                    }
                }
                return { rows: [], rowCount };
            }
            const row = rowsByMatch[params[0]];
            return { rows: row ? [row] : [] };
        }
    };
}

const rowFor = (matchId, me = ME, opp = OPP) => ({
    match_id: matchId,
    recorded_at: new Date("2026-12-14T10:00:00Z"),
    shots: JSON.stringify(storedShots(me, opp)),
    players: JSON.stringify([
        { userId: me, username: "Me", balance: 987654 },
        { userId: opp, username: null }
    ])
});

// ============================================================
// A. FAKE-DB SHAPING
// ============================================================

section("A. durable detail shaping (fake db)");
{
    const db = fakeDetailDb({ [MATCH_A]: rowFor(MATCH_A) });
    const service = new ReplayService({ db });

    check("A1 memory alone does not hold a pre-restart match",
        service.getReplay(MATCH_A) === null);

    const replay = await service.ensureReplay(MATCH_A);
    check("A2 ensureReplay hydrates shots, seats, recordedAt",
        replay && replay.matchId === MATCH_A &&
        replay.shotCount === 4 &&
        replay.shots.map((s) => s.n).join() === "1,2,3,4" &&
        replay.shots[1].table.balls.length === 2 &&
        replay.players.map((p) => p.username).join() === "Me," &&
        replay.recordedAt === "2026-12-14T10:00:00.000Z",
        JSON.stringify(replay && replay.players));
    check("A3 stored poison fields are stripped, no money out",
        moneyFree(replay), JSON.stringify(replay.shots[1]));

    const sql = db.calls.map((c) => c.sql).join("\n");
    check("A4 SQL reads the one stored record with its seats",
        /FROM match_shot_records/.test(sql) &&
        /JOIN matches/.test(sql) &&
        /match_players mp/.test(sql) &&
        /WHERE r\.match_id = \$1/.test(sql) &&
        db.calls[0].params.join() === MATCH_A);
    check("A5 SQL never selects a money column",
        !/entry_fee|pot_amount|winner_id|balance|wallet/i.test(sql));

    const before = db.calls.length;
    const again = await service.ensureReplay(MATCH_A);
    check("A6 a memory hit is the fast path - no query",
        again.shotCount === 4 && db.calls.length === before);

    check("A7 clip / best-clip / slow-mo run on the hydrated copy",
        service.clipForShot(MATCH_A, 2).ok === true &&
        service.bestClipFor(MATCH_A, ME).shotNumber === 2 &&
        service.slowMotionLastShot(MATCH_A).shot.n === 4 &&
        moneyFree(service.bestClipFor(MATCH_A, ME)));

    const shared = service.shareReplay(MATCH_A);
    service.replays.delete(MATCH_A);
    const resolved = await service.resolveShareTokenDurable(
        shared.token);
    check("A8 a share re-hydrates after cache eviction",
        shared.ok && resolved && resolved.matchId === MATCH_A &&
        resolved.shotCount === 4);
    check("A9 an unknown token resolves to null",
        await service.resolveShareTokenDurable("bogus") === null &&
        await service.resolveShareTokenDurable("") === null);

    const beforeUnknown = db.calls.length;
    check("A10 unknown UUID is null; non-UUID never queries",
        await service.ensureReplay(MATCH_UNKNOWN) === null &&
        await service.ensureReplay("not-a-uuid") === null &&
        await service.ensureReplay("") === null &&
        db.calls.length === beforeUnknown + 1);

    // Malformed stored entries are dropped or re-bounded,
    // never passed through.
    const messy = new ReplayService({
        db: fakeDetailDb({
            [MATCH_B]: {
                match_id: MATCH_B,
                recorded_at: "2026-12-13T10:00:00.000Z",
                shots: [
                    null,
                    { n: "2", userId: ME },
                    shot(3, ME, {
                        dir: "evil", power: "lots",
                        potted: [3, "x", 99],
                        table: { cue: { x: "a", z: 0 }, balls: [] }
                    }),
                    shot(1, OPP)
                ],
                players: "not json"
            }
        })
    });
    const cleaned = await messy.ensureReplay(MATCH_B);
    check("A11 malformed stored shots are dropped / re-bounded",
        cleaned.shotCount === 2 &&
        cleaned.shots.map((s) => s.n).join() === "1,3" &&
        cleaned.shots[1].dir === null &&
        cleaned.shots[1].power === null &&
        cleaned.shots[1].table === null &&
        cleaned.players.length === 0,
        JSON.stringify(cleaned.shots));

    const memoryOnly = new ReplayService();
    memoryOnly.recordMatch("m1", {
        players: [{ userId: ME, username: "Me" }],
        shots: [shot(1, ME)]
    });
    check("A12 without a database ensureReplay is memory-only",
        (await memoryOnly.ensureReplay("m1")).shotCount === 1 &&
        await memoryOnly.ensureReplay(MATCH_A) === null);

    // Refresh with no stored record keeps the cached copy, so
    // the guard can still answer NOT_A_PLAYER.
    const refreshDb = fakeDetailDb({});
    const refreshed = new ReplayService({ db: refreshDb });
    refreshed.recordMatch(MATCH_C, {
        players: [{ userId: OPP, username: "Opp" }],
        shots: [shot(1, OPP)]
    });
    const kept = await refreshed.ensureReplay(
        MATCH_C, { refresh: true });
    check("A13 refresh without a record keeps the cached copy",
        kept && kept.players[0].userId === OPP &&
        refreshDb.calls.length === 1);

    // The cache cap holds across hydration.
    const capped = new ReplayService({
        db: fakeDetailDb({ [MATCH_A]: rowFor(MATCH_A) })
    });
    for (let i = 0; i < 200; i += 1) {
        capped.recordMatch(`m-${i}`, {
            players: [{ userId: ME, username: "Me" }],
            shots: [shot(1, ME)]
        });
    }
    await capped.ensureReplay(MATCH_A);
    check("A14 hydration respects the MAX_REPLAYS cap",
        capped.replays.size === 200 &&
        capped.getReplay(MATCH_A) !== null &&
        capped.getReplay("m-0") === null);
}

// ============================================================
// B + C. HTTP
// ============================================================

const express = (await import("express")).default;
const jwt = (await import("jsonwebtoken")).default;
const { createReplaysRouter, createCoachRouter } =
    await import("../routes/replays.routes.js");

async function withServer(service, run) {
    const app = express();
    app.use(express.json());
    app.use("/api/replays", createReplaysRouter({ replays: service }));
    app.use("/api/coach", createCoachRouter({ replays: service }));
    const server = app.listen(0);
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const tokenFor = (sub) => jwt.sign(
            { sub, username: sub },
            process.env.ACCESS_TOKEN_SECRET,
            { expiresIn: "5m", issuer: "8ball-platform" });
        const call = async (method, path, sub) => {
            const res = await fetch(base + path, {
                method,
                headers: sub
                    ? { Authorization: `Bearer ${tokenFor(sub)}` }
                    : {}
            });
            return { status: res.status, body: await res.json() };
        };
        await run({
            get: (path, sub) => call("GET", path, sub),
            post: (path, sub) => call("POST", path, sub)
        });
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
}

section("B. HTTP after a simulated restart (stored record only)");
{
    const db = fakeDetailDb({ [MATCH_A]: rowFor(MATCH_A) });
    const service = new ReplayService({ db });

    await withServer(service, async ({ get, post }) => {
        const detail = await get(`/api/replays/${MATCH_A}`, ME);
        check("B1 seated detail works after restart, no money",
            detail.status === 200 && detail.body.success === true &&
            detail.body.replay.shotCount === 4 &&
            detail.body.replay.shots[1].table.balls.length === 2 &&
            detail.body.replay.players[0].username === "Me" &&
            moneyFree(detail.body),
            JSON.stringify(detail.body).slice(0, 200));

        const stranger = await get(`/api/replays/${MATCH_A}`, STRANGER);
        check("B2 stranger detail is NOT_A_PLAYER, not NOT_FOUND",
            stranger.status === 400 &&
            stranger.body.error === "NOT_A_PLAYER");

        const slow = await get(`/api/replays/${MATCH_A}/slowmo`, ME);
        const slowStranger =
            await get(`/api/replays/${MATCH_A}/slowmo`, STRANGER);
        check("B3 slow-mo works seated, refused for a stranger",
            slow.status === 200 && slow.body.shot.n === 4 &&
            slow.body.slowMoFactor === 0.25 &&
            slowStranger.body.error === "NOT_A_PLAYER");

        const clip = await get(`/api/replays/${MATCH_A}/clip/2`, ME);
        const clipStranger =
            await get(`/api/replays/${MATCH_A}/clip/2`, STRANGER);
        const clipMissing =
            await get(`/api/replays/${MATCH_A}/clip/99`, ME);
        check("B4 clip works seated; stranger / missing shot refused",
            clip.status === 200 && clip.body.clip.frames.length > 10 &&
            moneyFree(clip.body) &&
            clipStranger.body.error === "NOT_A_PLAYER" &&
            clipMissing.body.error === "CLIP_NOT_FOUND");

        const best = await get(`/api/replays/${MATCH_A}/best-clip`, ME);
        const bestStranger =
            await get(`/api/replays/${MATCH_A}/best-clip`, STRANGER);
        check("B5 best-shot clip works seated, refused for a stranger",
            best.status === 200 && best.body.shotNumber === 2 &&
            best.body.clip.isBest === true && moneyFree(best.body) &&
            bestStranger.body.error === "NOT_A_PLAYER");

        const coach = await get(`/api/coach/${MATCH_A}`, ME);
        const coachStranger = await get(`/api/coach/${MATCH_A}`, STRANGER);
        check("B6 coach works seated, refused for a stranger",
            coach.status === 200 && coach.body.missed === 2 &&
            coach.body.shots.length >= 1 &&
            coach.body.shots.every((s) =>
                Number.isFinite(s.ghost.x)) &&
            moneyFree(coach.body) &&
            coachStranger.status === 400 &&
            coachStranger.body.error === "NOT_A_PLAYER",
            JSON.stringify(coach.body).slice(0, 200));

        const mint = await post(`/api/replays/${MATCH_A}/share`, ME);
        const mintStranger =
            await post(`/api/replays/${MATCH_A}/share`, STRANGER);
        check("B7 share mints seated, refused for a stranger",
            mint.status === 200 && typeof mint.body.token === "string" &&
            mintStranger.body.error === "NOT_A_PLAYER");

        const shared = await get(
            `/api/replays/share/${mint.body.token}`, STRANGER);
        check("B8 anyone with the link resolves it, no money",
            shared.status === 200 &&
            shared.body.replay.matchId === MATCH_A &&
            shared.body.replay.shotCount === 4 &&
            moneyFree(shared.body));

        const beforeBad = db.calls.length;
        const unknown = await get(`/api/replays/${MATCH_UNKNOWN}`, ME);
        const unknownCoach = await get(`/api/coach/${MATCH_UNKNOWN}`, ME);
        const badId = await get("/api/replays/not-a-uuid", ME);
        check("B9 no record is REPLAY_NOT_FOUND; bad id never queries",
            unknown.status === 400 &&
            unknown.body.error === "REPLAY_NOT_FOUND" &&
            unknownCoach.body.error === "REPLAY_NOT_FOUND" &&
            badId.body.error === "REPLAY_NOT_FOUND" &&
            db.calls.length === beforeBad + 2,
            `unknown=${unknown.status}/${unknown.body.error} ` +
            `coach=${unknownCoach.status}/${unknownCoach.body.error} ` +
            `bad=${badId.status}/${badId.body.error} ` +
            `queries=${db.calls.length - beforeBad}`);

        const anon = await get(`/api/replays/${MATCH_A}`, null);
        const anonCoach = await get(`/api/coach/${MATCH_A}`, null);
        check("B10 no token is 401 on detail and coach",
            anon.status === 401 && anonCoach.status === 401);
    });
}

section("C. HTTP fast path + seat refresh");
{
    const db = fakeDetailDb({ [MATCH_B]: rowFor(MATCH_B) });
    const service = new ReplayService({ db });
    // In memory with its players, as teardown recorded it.
    service.recordMatch("m-memory", {
        players: [{ userId: ME, username: "Me" },
            { userId: OPP, username: "Opp" }],
        shots: storedShots(ME, OPP)
    });
    // In memory with NO players (session already left at
    // teardown); the stored seats must seat the caller.
    service.recordMatch(MATCH_B, {
        players: [],
        shots: storedShots(ME, OPP)
    });
    // In memory, caller not seated, no stored record: the
    // in-memory NOT_A_PLAYER stands.
    service.recordMatch(MATCH_C, {
        players: [{ userId: OPP, username: "Opp" }],
        shots: [shot(1, OPP)]
    });

    await withServer(service, async ({ get, post }) => {
        const detail = await get("/api/replays/m-memory", ME);
        const clip = await get("/api/replays/m-memory/best-clip", ME);
        const slow = await get("/api/replays/m-memory/slowmo", ME);
        const coach = await get("/api/coach/m-memory", ME);
        const mint = await post("/api/replays/m-memory/share", ME);
        check("C1 seated memory hit answers with zero queries",
            detail.status === 200 && clip.status === 200 &&
            slow.status === 200 && coach.status === 200 &&
            mint.status === 200 && db.calls.length === 0,
            `queries=${db.calls.length}`);

        const refreshed = await get(`/api/replays/${MATCH_B}`, ME);
        check("C2 empty memory players refresh from stored seats",
            refreshed.status === 200 &&
            refreshed.body.replay.players
                .map((p) => p.userId).join() === `${ME},${OPP}` &&
            db.calls.length === 1);

        const stranger = await get(`/api/replays/${MATCH_B}`, STRANGER);
        check("C3 stranger still NOT_A_PLAYER after refresh",
            stranger.status === 400 &&
            stranger.body.error === "NOT_A_PLAYER");

        const unseated = await get(`/api/replays/${MATCH_C}`, ME);
        check("C4 no stored record keeps in-memory NOT_A_PLAYER",
            unseated.status === 400 &&
            unseated.body.error === "NOT_A_PLAYER");
    });
}

section("C2. database outage is 503, never NOT_FOUND");
{
    const down = new ReplayService({
        db: {
            async query() {
                throw new Error("connection refused");
            }
        }
    });

    await withServer(down, async ({ get }) => {
        const detail = await get(`/api/replays/${MATCH_A}`, ME);
        const coach = await get(`/api/coach/${MATCH_A}`, ME);
        check("C5 a database error answers 503 UNAVAILABLE",
            detail.status === 503 &&
            detail.body.error === "UNAVAILABLE" &&
            coach.status === 503 &&
            coach.body.error === "UNAVAILABLE");
    });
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
    const me = await makeUser("detail_me");
    const opp = await makeUser("detail_opp");
    const stranger = await makeUser("detail_stranger");

    const insertMatch = async ({
        players, status = "FINISHED", finishedAt, shots,
        recordAt = null
    }) => {
        const match = await db.query(
            `INSERT INTO matches
                 (mode, entry_fee, pot_amount, status, winner_id,
                  finished_at)
             VALUES ('1V1', 987654, 1975308, $1, $2, $3)
             RETURNING id`,
            [status, players[1] || null, finishedAt]);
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

    const finishedAt = "2026-12-14T10:00:00.000Z";
    const matchId = await insertMatch({
        players: [me, opp],
        finishedAt,
        shots: storedShots(me, opp)
    });
    const cancelledId = await insertMatch({
        players: [me, opp],
        status: "CANCELLED",
        finishedAt: null,
        shots: [shot(1, me)],
        recordAt: "2026-12-13T09:00:00.000Z"
    });
    const noRecordId = await insertMatch({
        players: [me, opp],
        finishedAt,
        shots: null
    });

    // A fresh service over the database: the restart.
    const service = new ReplayService({ db });

    await withServer(service, async ({ get, post }) => {
        const bodies = [];

        const detail = await get(`/api/replays/${matchId}`, me);
        bodies.push(detail.body);
        check("D1 seated detail from real rows after restart",
            detail.status === 200 &&
            detail.body.replay.shotCount === 4 &&
            detail.body.replay.recordedAt === finishedAt &&
            detail.body.replay.players
                .map((p) => p.username).join() ===
                "detail_me,detail_opp" &&
            detail.body.replay.shots[1].table.balls.length === 2,
            JSON.stringify(detail.body).slice(0, 200));

        const strangerDetail = await get(`/api/replays/${matchId}`, stranger);
        const slow = await get(`/api/replays/${matchId}/slowmo`, me);
        const clip = await get(`/api/replays/${matchId}/clip/2`, me);
        const best = await get(`/api/replays/${matchId}/best-clip`, me);
        const coach = await get(`/api/coach/${matchId}`, me);
        const coachStranger = await get(`/api/coach/${matchId}`, stranger);
        bodies.push(slow.body, clip.body, best.body, coach.body);
        check("D2 slow-mo / clip / best-clip / coach from stored shots",
            slow.status === 200 && slow.body.shot.n === 4 &&
            clip.status === 200 && clip.body.clip.frames.length > 10 &&
            best.status === 200 && best.body.shotNumber === 2 &&
            coach.status === 200 && coach.body.missed === 2 &&
            coach.body.shots.length >= 1);
        check("D3 stranger is NOT_A_PLAYER on detail and coach",
            strangerDetail.body.error === "NOT_A_PLAYER" &&
            coachStranger.body.error === "NOT_A_PLAYER");

        const mint = await post(`/api/replays/${matchId}/share`, me);
        const mintStranger =
            await post(`/api/replays/${matchId}/share`, stranger);
        const shared = await get(
            `/api/replays/share/${mint.body.token}`, stranger);
        bodies.push(shared.body);
        check("D4 share mints seated and resolves for a stranger",
            mint.status === 200 &&
            mintStranger.body.error === "NOT_A_PLAYER" &&
            shared.status === 200 &&
            shared.body.replay.matchId === matchId);

        const cancelled = await get(`/api/replays/${cancelledId}`, me);
        bodies.push(cancelled.body);
        check("D5 cancelled match reads by its record time",
            cancelled.status === 200 &&
            cancelled.body.replay.recordedAt ===
                "2026-12-13T09:00:00.000Z" &&
            cancelled.body.replay.shotCount === 1);

        const noRecord = await get(`/api/replays/${noRecordId}`, me);
        check("D6 a match with no shot record is REPLAY_NOT_FOUND",
            noRecord.status === 400 &&
            noRecord.body.error === "REPLAY_NOT_FOUND");

        check("D7 no money value in any payload",
            bodies.every(moneyFree),
            JSON.stringify(bodies).slice(0, 300));
    });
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
