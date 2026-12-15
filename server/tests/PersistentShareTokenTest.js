// ============================================================
// PERSISTENT REPLAY SHARE TOKENS (2026-12-15, Wave 6)
// ============================================================
//
// Share tokens were an in-memory Map: a link died on restart,
// never expired and could not be revoked. Now minting stores
// only the token's SHA-256 hash (replay_share_tokens,
// migration 068) with a 30-day expiry; resolving looks the
// hash up and re-hydrates the replay from match_shot_records;
// a seated player can revoke one link or every live link for
// the match. Mint/resolve are rate-limited per user; revoke
// is not. The shared payload never carries money.
//
//   A. Fake-db service: seated-only mint, hash-only storage,
//      SQL hygiene, resolve after a simulated restart
//      (fresh service, empty memory), expiry, revoke (minter
//      / seated opponent / stranger), revoke-all, malformed
//      token never queries, FK + no-database memory fallback
//      with the same expiry/revoke shape, outage propagates.
//   B. HTTP: mint/resolve/revoke shapes, stranger-with-link
//      resolves, stranger mint refused, anon 401, mint and
//      resolve rate limits answer 429 + Retry-After while
//      revoke stays unlimited, no money in any payload.
//   C. Real PostgreSQL (disposable scratch harness): the
//      migrated 068 table, hash-only row, ~30-day expiry, a
//      fresh service over the same database resolving a link
//      minted before the "restart", opponent revoke, expiry
//      refusal, revoke-all, CHECK constraints, idempotent
//      re-apply of the migration file, money absent.
//
// With no disposable PostgreSQL opted in, C is SKIPPED and
// the process exits 2 - SKIPPED, not PASS (A-B still run).
//
// Run: node server/tests/PersistentShareTokenTest.js

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

process.env.ACCESS_TOKEN_SECRET = "persistent-share-test-access";
process.env.REFRESH_TOKEN_SECRET = "persistent-share-test-refresh";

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

console.log("\nPERSISTENT REPLAY SHARE TOKENS\n");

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
    table: TABLE, at: 1700000000000 + n, ...extra
});

const storedShots = (me, opp) => [
    shot(1, me, { entryFee: 987654, wallet: "poison" }),
    shot(2, opp, { potted: [5], first: 5 })
];

const moneyFree = (value) =>
    !/987654|1975308|entry|pot_|potAmount|wallet|balance|payout|stake|usdt|winner/i
        .test(JSON.stringify(value));

const sha256 = (token) =>
    createHash("sha256").update(token, "utf8").digest("hex");

const permission = await checkCreateDatabasePermission();

// Wave 6 merge (ScratchIdentityGateTest G2 +
// ScratchCleanupAndSweepTest F2): the scratch database is
// created, migrated and redirected to BEFORE any application
// import below (sections A-B import the service/routes), and
// everything after creation runs inside this try so the
// finally cleans up on every path. Section C reuses it. On
// the no-opt-in path the sever + rejecting stand-in take its
// place, exactly as before.
let scratch = null;
let db = null;
if (permission.ok) {
    scratch = scratchDatabaseName();
    assertNotProduction(scratch);
    await createScratchDatabase(scratch);
}
try {
if (permission.ok) {
    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);
    db = scratchPool(scratch);
} else {
    await import("./support/severApplicationDatabase.js");
    await import("./support/injectRejectingDatabase.js");
}

const { default: ReplayService, SHARE_TOKEN_TTL_MS } =
    await import("../services/ReplayService.js");

/**
 * A fake pool: the ensureReplay read from a map, plus the
 * replay_share_tokens table with expiry/revoke/seat rules
 * emulated from the SQL's own predicates.
 */
function fakeShareDb(rowsByMatch, seatsByMatch) {
    const calls = [];
    const tokens = new Map();
    return {
        calls,
        tokens,
        async query(sql, params) {
            calls.push({ sql, params });
            if (/INSERT INTO replay_share_tokens/.test(sql)) {
                tokens.set(params[0], {
                    match_id: params[1],
                    created_by: params[2],
                    expires_at: params[3],
                    revoked_at: null
                });
                return { rows: [], rowCount: 1 };
            }
            if (/UPDATE replay_share_tokens t/.test(sql)) {
                const link = tokens.get(params[0]);
                const seated = link &&
                    (seatsByMatch[link.match_id] || [])
                        .includes(params[1]);
                if (link && !link.revoked_at &&
                        link.expires_at > params[2] &&
                        (link.created_by === params[1] || seated)) {
                    link.revoked_at = params[2];
                    return {
                        rows: [{ match_id: link.match_id }],
                        rowCount: 1
                    };
                }
                return { rows: [], rowCount: 0 };
            }
            if (/UPDATE replay_share_tokens/.test(sql)) {
                let rowCount = 0;
                for (const link of tokens.values()) {
                    if (link.match_id === params[0] &&
                            !link.revoked_at &&
                            link.expires_at > params[1]) {
                        link.revoked_at = params[1];
                        rowCount += 1;
                    }
                }
                return { rows: [], rowCount };
            }
            if (/FROM replay_share_tokens/.test(sql)) {
                const link = tokens.get(params[0]);
                const live = link && !link.revoked_at &&
                    link.expires_at > params[1];
                return {
                    rows: live ? [{ match_id: link.match_id }] : []
                };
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
        { userId: me, username: "Me" },
        { userId: opp, username: "Opp" }
    ])
});

const seats = { [MATCH_A]: [ME, OPP], [MATCH_B]: [ME, OPP] };

// ============================================================
// A. FAKE-DB SERVICE
// ============================================================

section("A. persistent tokens (fake db)");
{
    let nowMs = Date.parse("2026-12-15T00:00:00Z");
    const now = () => nowMs;
    const db = fakeShareDb(
        { [MATCH_A]: rowFor(MATCH_A), [MATCH_B]: rowFor(MATCH_B) },
        seats);
    const service = new ReplayService({ db, now });
    await service.ensureReplay(MATCH_A);

    const strangerMint = await service.mintShareToken(
        MATCH_A, STRANGER);
    const missingMint = await service.mintShareToken(
        MATCH_B, ME);
    check("A1 mint is seated-only; unloaded match not found",
        strangerMint.error === "NOT_A_PLAYER" &&
        missingMint.error === "REPLAY_NOT_FOUND" &&
        db.tokens.size === 0);

    const minted = await service.mintShareToken(MATCH_A, ME);
    check("A2 seated mint: 43-char token, persistent, 30d expiry",
        minted.ok && minted.persistent === true &&
        /^[A-Za-z0-9_-]{43}$/.test(minted.token) &&
        Date.parse(minted.expiresAt) - nowMs ===
            SHARE_TOKEN_TTL_MS &&
        SHARE_TOKEN_TTL_MS === 30 * 24 * 60 * 60 * 1000,
        JSON.stringify(minted));

    const stored = [...db.tokens.entries()];
    check("A3 only the SHA-256 hash is stored, never the token",
        stored.length === 1 &&
        stored[0][0] === sha256(minted.token) &&
        /^[0-9a-f]{64}$/.test(stored[0][0]) &&
        !JSON.stringify(stored).includes(minted.token) &&
        stored[0][1].created_by === ME);

    const sql = db.calls.map((c) => c.sql).join("\n");
    check("A4 token SQL selects no money column",
        /INSERT INTO replay_share_tokens/.test(sql) &&
        !/entry_fee|pot_amount|winner_id|balance|wallet/i
            .test(sql));

    // The restart: a fresh service, empty memory, same table.
    const restarted = new ReplayService({ db, now });
    const resolved = await restarted.resolveShareTokenDurable(
        minted.token);
    check("A5 link resolves after restart, replay re-hydrated",
        resolved && resolved.matchId === MATCH_A &&
        resolved.shotCount === 2 &&
        resolved.players.map((p) => p.username).join() ===
            "Me,Opp" &&
        moneyFree(resolved),
        JSON.stringify(resolved).slice(0, 200));

    const beforeBad = db.calls.length;
    check("A6 malformed / unknown tokens resolve to null",
        await restarted.resolveShareTokenDurable("bogus") ===
            null &&
        await restarted.resolveShareTokenDurable("") === null &&
        await restarted.resolveShareTokenDurable(
            "A".repeat(43)) === null &&
        db.calls.length === beforeBad + 1,
        `queries=${db.calls.length - beforeBad}`);

    // Expiry: past the death date the link is unknown.
    nowMs += SHARE_TOKEN_TTL_MS + 1000;
    check("A7 an expired link no longer resolves or revokes",
        await restarted.resolveShareTokenDurable(minted.token) ===
            null &&
        (await restarted.revokeShareToken(minted.token, ME))
            .error === "SHARE_NOT_FOUND");
    nowMs -= SHARE_TOKEN_TTL_MS + 1000;

    // Revoke: stranger learns nothing, seated opponent can.
    const strangerRevoke = await restarted.revokeShareToken(
        minted.token, STRANGER);
    check("A8 a stranger cannot revoke (SHARE_NOT_FOUND)",
        strangerRevoke.error === "SHARE_NOT_FOUND" &&
        await restarted.resolveShareTokenDurable(minted.token) !==
            null);
    const oppRevoke = await restarted.revokeShareToken(
        minted.token, OPP);
    check("A9 a seated opponent can revoke; link then dead",
        oppRevoke.ok && oppRevoke.revoked === 1 &&
        await restarted.resolveShareTokenDurable(minted.token) ===
            null &&
        (await restarted.revokeShareToken(minted.token, ME))
            .error === "SHARE_NOT_FOUND");

    // Revoke-all for the match.
    const one = await service.mintShareToken(MATCH_A, ME);
    const two = await service.mintShareToken(MATCH_A, OPP);
    const strangerAll = await service
        .revokeShareTokensForMatch(MATCH_A, STRANGER);
    const all = await service.revokeShareTokensForMatch(
        MATCH_A, ME);
    check("A10 revoke-all is seated-only and kills every link",
        strangerAll.error === "NOT_A_PLAYER" &&
        all.ok && all.revoked === 2 &&
        await restarted.resolveShareTokenDurable(one.token) ===
            null &&
        await restarted.resolveShareTokenDurable(two.token) ===
            null &&
        (await service.revokeShareTokensForMatch(MATCH_A, ME))
            .revoked === 0);
}

section("A2. memory fallback + outage");
{
    let nowMs = Date.parse("2026-12-15T00:00:00Z");
    const memoryOnly = new ReplayService({ now: () => nowMs });
    memoryOnly.recordMatch("m1", {
        players: [{ userId: ME, username: "Me" }],
        shots: [shot(1, ME)]
    });
    const minted = await memoryOnly.mintShareToken("m1", ME);
    check("A11 no database: memory link, persistent:false",
        minted.ok && minted.persistent === false &&
        (await memoryOnly.resolveShareTokenDurable(minted.token))
            .matchId === "m1");
    nowMs += SHARE_TOKEN_TTL_MS + 1000;
    check("A12 memory links expire too",
        await memoryOnly.resolveShareTokenDurable(minted.token) ===
            null);
    nowMs -= SHARE_TOKEN_TTL_MS + 1000;
    const again = await memoryOnly.mintShareToken("m1", ME);
    check("A13 memory links revoke (minter only here)",
        (await memoryOnly.revokeShareToken(again.token, STRANGER))
            .error === "SHARE_NOT_FOUND" &&
        (await memoryOnly.revokeShareToken(again.token, ME)).ok &&
        await memoryOnly.resolveShareTokenDurable(again.token) ===
            null);

    // FK violation (match/user row absent) falls back, other
    // database errors propagate - never a silent memory link
    // pretending to be persistent, never NOT_FOUND.
    const fkDb = {
        async query() {
            const error = new Error("fk");
            error.code = "23503";
            throw error;
        }
    };
    const fkService = new ReplayService({ db: fkDb });
    fkService.recordMatch(MATCH_A, {
        players: [{ userId: ME, username: "Me" }],
        shots: [shot(1, ME)]
    });
    const fkMint = await fkService.mintShareToken(MATCH_A, ME);
    check("A14 FK violation falls back to a memory link",
        fkMint.ok && fkMint.persistent === false &&
        (await fkService.resolveShareTokenDurable(fkMint.token))
            .matchId === MATCH_A);

    const down = new ReplayService({
        db: {
            async query() {
                throw new Error("connection refused");
            }
        }
    });
    down.recordMatch(MATCH_A, {
        players: [{ userId: ME, username: "Me" }],
        shots: [shot(1, ME)]
    });
    let mintThrew = false;
    let resolveThrew = false;
    try {
        await down.mintShareToken(MATCH_A, ME);
    } catch {
        mintThrew = true;
    }
    try {
        await down.resolveShareTokenDurable("A".repeat(43));
    } catch {
        resolveThrew = true;
    }
    check("A15 a database outage propagates (route 503)",
        mintThrew && resolveThrew);
}

// ============================================================
// B. HTTP
// ============================================================

const express = (await import("express")).default;
const jwt = (await import("jsonwebtoken")).default;
const { createReplaysRouter } =
    await import("../routes/replays.routes.js");

async function withServer(service, routerOptions, run) {
    const app = express();
    app.use(express.json());
    app.use("/api/replays",
        createReplaysRouter({ replays: service, ...routerOptions }));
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
            return {
                status: res.status,
                headers: res.headers,
                body: await res.json()
            };
        };
        await run({
            get: (path, sub) => call("GET", path, sub),
            post: (path, sub) => call("POST", path, sub),
            del: (path, sub) => call("DELETE", path, sub)
        });
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
}

section("B. HTTP mint / resolve / revoke");
{
    const db = fakeShareDb({ [MATCH_A]: rowFor(MATCH_A) }, seats);
    const service = new ReplayService({ db });

    await withServer(service, {}, async ({ get, post, del }) => {
        const mintStranger = await post(
            `/api/replays/${MATCH_A}/share`, STRANGER);
        const mint = await post(`/api/replays/${MATCH_A}/share`, ME);
        check("B1 mint seated-only, persistent + expiry in reply",
            mintStranger.body.error === "NOT_A_PLAYER" &&
            mint.status === 200 && mint.body.persistent === true &&
            typeof mint.body.expiresAt === "string" &&
            /^[A-Za-z0-9_-]{43}$/.test(mint.body.token) &&
            moneyFree(mint.body),
            JSON.stringify(mint.body));

        const shared = await get(
            `/api/replays/share/${mint.body.token}`, STRANGER);
        check("B2 anyone signed in with the link resolves, no money",
            shared.status === 200 &&
            shared.body.replay.matchId === MATCH_A &&
            shared.body.replay.shotCount === 2 &&
            moneyFree(shared.body));

        const revokeStranger = await del(
            `/api/replays/share/${mint.body.token}`, STRANGER);
        const revoke = await del(
            `/api/replays/share/${mint.body.token}`, ME);
        const after = await get(
            `/api/replays/share/${mint.body.token}`, STRANGER);
        check("B3 revoke one: stranger refused, minter kills it",
            revokeStranger.body.error === "SHARE_NOT_FOUND" &&
            revoke.status === 200 && revoke.body.revoked === 1 &&
            after.status === 400 &&
            after.body.error === "REPLAY_NOT_FOUND");

        const second = await post(
            `/api/replays/${MATCH_A}/share`, OPP);
        const stopStranger = await del(
            `/api/replays/${MATCH_A}/share`, STRANGER);
        const stop = await del(`/api/replays/${MATCH_A}/share`, ME);
        const afterStop = await get(
            `/api/replays/share/${second.body.token}`, STRANGER);
        check("B4 stop-sharing revokes all, seated-only",
            stopStranger.body.error === "NOT_A_PLAYER" &&
            stop.status === 200 && stop.body.revoked === 1 &&
            afterStop.body.error === "REPLAY_NOT_FOUND");

        const anonMint = await post(
            `/api/replays/${MATCH_A}/share`, null);
        const anonResolve = await get(
            `/api/replays/share/${second.body.token}`, null);
        const anonRevoke = await del(
            `/api/replays/${MATCH_A}/share`, null);
        check("B5 no token is 401 on mint / resolve / revoke",
            anonMint.status === 401 && anonResolve.status === 401 &&
            anonRevoke.status === 401);
    });
}

section("B2. HTTP rate limits");
{
    const db = fakeShareDb({ [MATCH_A]: rowFor(MATCH_A) }, seats);
    const service = new ReplayService({ db });
    let nowMs = Date.parse("2026-12-15T00:00:00Z");

    await withServer(service, {
        shareMintRateLimit: { max: 2, windowMs: 60 * 1000 },
        shareResolveRateLimit: { max: 3, windowMs: 60 * 1000 },
        now: () => nowMs
    }, async ({ get, post, del }) => {
        const first = await post(`/api/replays/${MATCH_A}/share`, ME);
        await post(`/api/replays/${MATCH_A}/share`, ME);
        const third = await post(`/api/replays/${MATCH_A}/share`, ME);
        const otherUser = await post(
            `/api/replays/${MATCH_A}/share`, OPP);
        check("B6 mint limit: 429 + Retry-After, per user",
            first.status === 200 && third.status === 429 &&
            third.body.error === "RATE_LIMITED" &&
            Number(third.headers.get("retry-after")) >= 1 &&
            third.body.retryAfterSeconds >= 1 &&
            otherUser.status === 200,
            JSON.stringify(third.body));

        // Revoke is never limited, even mid mint-limit.
        const revoke = await del(
            `/api/replays/share/${first.body.token}`, ME);
        check("B7 revoke stays available while mint-limited",
            revoke.status === 200 && revoke.body.revoked === 1);

        const path = `/api/replays/share/${otherUser.body.token}`;
        const resolves = [];
        for (let i = 0; i < 4; i += 1) {
            resolves.push(await get(path, STRANGER));
        }
        check("B8 resolve limit: 4th in window is 429",
            resolves.slice(0, 3).every((r) => r.status === 200) &&
            resolves[3].status === 429 &&
            resolves[3].body.error === "RATE_LIMITED");

        nowMs += 61 * 1000;
        const afterWindow = await post(
            `/api/replays/${MATCH_A}/share`, ME);
        const resolveAfter = await get(path, STRANGER);
        check("B9 both windows roll over",
            afterWindow.status === 200 &&
            resolveAfter.status === 200);
    });
}

// ============================================================
// C. REAL POSTGRESQL
// ============================================================

if (!permission.ok) {
    // No process.exit here: it would skip the outer finally
    // cleanup (ScratchCleanupAndSweepTest F2). The final
    // exit below reports 2 for this skipped section.
    console.log(`\n  SKIPPED (C) - ${permission.reason}`);
    console.log("  NO database assertion in section C ran. " +
        "This is SKIPPED, not PASS.\n");
} else {

section("C. real PostgreSQL (disposable scratch)");
console.log(`  scratch database : ${scratch}`);

try {

    const makeUser = async (username) => {
        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [username, `${username}@test.invalid`]);
        return created.rows[0].id;
    };
    const me = await makeUser("share_me");
    const opp = await makeUser("share_opp");
    const stranger = await makeUser("share_stranger");

    const match = await db.query(
        `INSERT INTO matches
             (mode, entry_fee, pot_amount, status, winner_id,
              finished_at)
         VALUES ('1V1', 987654, 1975308, 'FINISHED', $1,
                 '2026-12-14T10:00:00Z')
         RETURNING id`,
        [opp]);
    const matchId = match.rows[0].id;
    for (const [index, userId] of [me, opp].entries()) {
        await db.query(
            `INSERT INTO match_players
                 (match_id, user_id, seat_number, status)
             VALUES ($1, $2, $3, 'LOSER')`,
            [matchId, userId, index + 1]);
    }
    const shots = storedShots(me, opp);
    await db.query(
        `INSERT INTO match_shot_records
             (match_id, shot_count, shots, stats)
         VALUES ($1, $2, $3::jsonb, '{}'::jsonb)`,
        [matchId, shots.length, JSON.stringify(shots)]);

    const service = new ReplayService({ db });
    const bodies = [];

    await withServer(service, {}, async ({ get, post, del }) => {
        const mintStranger = await post(
            `/api/replays/${matchId}/share`, stranger);
        const mint = await post(`/api/replays/${matchId}/share`, me);
        bodies.push(mint.body);
        check("C1 mint seated-only over real rows, persistent",
            mintStranger.body.error === "NOT_A_PLAYER" &&
            mint.status === 200 && mint.body.persistent === true,
            JSON.stringify(mint.body));

        const rows = await db.query(
            `SELECT token_hash, match_id, created_by, created_at,
                    expires_at, revoked_at
             FROM replay_share_tokens`);
        const row = rows.rows[0];
        const lifeMs = new Date(row.expires_at) -
            new Date(row.created_at);
        check("C2 row holds hash only, ~30-day life, minter named",
            rows.rows.length === 1 &&
            row.token_hash === sha256(mint.body.token) &&
            row.token_hash !== mint.body.token &&
            row.match_id === matchId && row.created_by === me &&
            row.revoked_at === null &&
            Math.abs(lifeMs - SHARE_TOKEN_TTL_MS) < 5000,
            JSON.stringify(row));

        // The restart: fresh service, empty memory, same DB.
        const restarted = new ReplayService({ db });
        await withServer(restarted, {}, async (api) => {
            const shared = await api.get(
                `/api/replays/share/${mint.body.token}`, stranger);
            bodies.push(shared.body);
            check("C3 link minted pre-restart resolves post-restart",
                shared.status === 200 &&
                shared.body.replay.matchId === matchId &&
                shared.body.replay.shotCount === 2 &&
                shared.body.replay.players
                    .map((p) => p.username).join() ===
                    "share_me,share_opp",
                JSON.stringify(shared.body).slice(0, 200));

            const revoke = await api.del(
                `/api/replays/share/${mint.body.token}`, opp);
            const after = await api.get(
                `/api/replays/share/${mint.body.token}`, stranger);
            check("C4 seated opponent revokes; link then 400",
                revoke.status === 200 && revoke.body.revoked === 1 &&
                after.status === 400 &&
                after.body.error === "REPLAY_NOT_FOUND");
        });

        // Expiry: age the next link past its death date.
        const second = await post(`/api/replays/${matchId}/share`, me);
        await db.query(
            `UPDATE replay_share_tokens
             SET created_at = now() - interval '31 days',
                 expires_at = now() - interval '1 day'
             WHERE token_hash = $1`,
            [sha256(second.body.token)]);
        const expired = await get(
            `/api/replays/share/${second.body.token}`, stranger);
        check("C5 an expired link answers REPLAY_NOT_FOUND",
            expired.status === 400 &&
            expired.body.error === "REPLAY_NOT_FOUND");

        const third = await post(`/api/replays/${matchId}/share`, me);
        const fourth = await post(
            `/api/replays/${matchId}/share`, opp);
        const stop = await del(`/api/replays/${matchId}/share`, me);
        const afterStop = await get(
            `/api/replays/share/${third.body.token}`, stranger);
        const afterStop2 = await get(
            `/api/replays/share/${fourth.body.token}`, stranger);
        check("C6 stop-sharing revokes every live link (2)",
            stop.status === 200 && stop.body.revoked === 2 &&
            afterStop.body.error === "REPLAY_NOT_FOUND" &&
            afterStop2.body.error === "REPLAY_NOT_FOUND");

        check("C7 no money value in any payload",
            bodies.every(moneyFree),
            JSON.stringify(bodies).slice(0, 300));
    });

    // Schema guards + idempotent migration file.
    let badHashRefused = false;
    let badExpiryRefused = false;
    try {
        await db.query(
            `INSERT INTO replay_share_tokens
                 (token_hash, match_id, created_by, expires_at)
             VALUES ('not-a-hash', $1, $2, now() + interval '1 day')`,
            [matchId, me]);
    } catch {
        badHashRefused = true;
    }
    try {
        await db.query(
            `INSERT INTO replay_share_tokens
                 (token_hash, match_id, created_by, created_at,
                  expires_at)
             VALUES ($1, $2, $3, now(), now() - interval '1 day')`,
            ["a".repeat(64), matchId, me]);
    } catch {
        badExpiryRefused = true;
    }
    const migrationPath = path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        "..", "..", "database", "migrations",
        "068_replay_share_tokens.sql");
    await db.query(fs.readFileSync(migrationPath, "utf8"));
    check("C8 CHECKs refuse bad hash/expiry; 068 re-applies clean",
        badHashRefused && badExpiryRefused);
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
