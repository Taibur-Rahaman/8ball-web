// ============================================================
// CLUB CHALLENGE LIST (Wave 11, 2026-12-15)
// ============================================================
//
// GET /api/clubs/challenges: the open club-vs-club
// challenges visible to the requester's club, so ClubsView
// can show "challenges thrown at my club" on refresh instead
// of only in-session challenges + accept-by-id.
//
//   A. Service: own-club open listed (both directions),
//      other clubs' / accepted / played / expired /
//      cancelled / settled / private-shaped rows excluded,
//      no-club empty, bounded limit, picked public shape
//      (no user id, no fee, no wallet, no hidden point).
//   B. HTTP: auth required (401), list for the challenged
//      club, limit honoured, accept through the existing
//      accept route, then the accepted challenge leaves
//      the open list.
//
// Private friend challenges (Wave 6) live in
// ChallengeService, never in ClubService; section A also
// injects a private-shaped row into the club map to prove
// the second lock. No database, no money: dummy token
// secrets and a severed DB address in process env only.
//
// Run: node server/tests/ClubChallengeListTest.js

// Wave 11 merge fix (2026-12-15): sever the application
// database FIRST (ApplicationPoolSeveranceTest R1). This
// suite dynamically imports ClubService/clubs routes, which
// reach config/database.js, and creates no scratch
// database; the sever must precede every relative/dynamic
// import so the application pool can only ever be built
// against the severed address, never .env's DB_*.
import "./support/severApplicationDatabase.js";

process.env.ACCESS_TOKEN_SECRET = "wave11-dummy-access-secret";
process.env.REFRESH_TOKEN_SECRET = "wave11-dummy-refresh-secret";
process.env.DB_HOST = "127.0.0.1";
process.env.DB_PORT = "1";
process.env.DB_NAME = "8ball_no_database_selected";
process.env.DB_USER = "severed";
process.env.DB_PASSWORD = "severed";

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

console.log("\nCLUB CHALLENGE LIST (Wave 11)\n");

const { default: ClubService, CLUB_CHALLENGE_LIST_MAX } =
    await import("../services/ClubService.js");

const clubs = new ClubService({
    getAccount: async (userId) => ({
        username: userId, created_at: new Date(), matches_played: 99
    })
});

const a = clubs.createClub({ ownerId: "u1", name: "Rack Kings" }).club;
const b = clubs.createClub({ ownerId: "u2", name: "Cue Crew" }).club;
const c = clubs.createClub({ ownerId: "u3", name: "Spin Doctors" }).club;
const d = clubs.createClub({ ownerId: "u4", name: "Bank Shot" }).club;

// Open, thrown at B by A (incoming for B, outgoing for A).
const incoming = clubs.throwChallenge({
    fromClubId: a.id, toClubId: b.id, byUserId: "u1", format: "duel"
}).challenge;
// Open between two other clubs: invisible to A and B.
const others = clubs.throwChallenge({
    fromClubId: c.id, toClubId: d.id, byUserId: "u3", format: "duel"
}).challenge;
// Accepted (B -> C, accepted by C): no longer open.
const accepted = clubs.throwChallenge({
    fromClubId: b.id, toClubId: c.id, byUserId: "u2", format: "bracket"
}).challenge;
clubs.acceptChallenge(accepted.id, "u3");
// Played / settled (A -> C, accepted, result recorded).
const played = clubs.throwChallenge({
    fromClubId: a.id, toClubId: c.id, byUserId: "u1", format: "duel"
}).challenge;
clubs.acceptChallenge(played.id, "u3");
await clubs.recordChallengeResult(played.id, a.id);

// Rows the service itself never creates today, injected to
// prove the list filter: dead statuses, a private-shaped
// row (Wave 6 fields), and an open row carrying fields that
// must never be published.
const inject = (row) => clubs.challenges.set(row.id, {
    format: "duel", byUserId: "u1", winnerClubId: null,
    createdAt: new Date(), ...row
});
inject({ id: "x-expired", fromClubId: a.id, toClubId: b.id,
    status: "expired" });
inject({ id: "x-cancelled", fromClubId: b.id, toClubId: a.id,
    status: "cancelled" });
inject({ id: "x-settled", fromClubId: a.id, toClubId: b.id,
    status: "settled" });
inject({ id: "x-private", fromClubId: a.id, toClubId: b.id,
    status: "open", isPrivate: true, invitedUserId: "u2" });
inject({ id: "x-private-2", fromClubId: b.id, toClubId: a.id,
    status: "open", invited_user_id: "u1" });
inject({ id: "x-loaded", fromClubId: a.id, toClubId: d.id,
    status: "open", entryFee: 500, walletBalance: "WALLET-SENTINEL",
    hiddenPoint: "HIDDEN-SENTINEL", usdtBalance: "USDT-SENTINEL" });

section("A. service list");
{
    const forB = clubs.listOpenChallenges("u2");
    const idsB = forB.challenges.map((x) => x.id);
    check("A1 challenged club sees the open challenge thrown at it",
        forB.ok && idsB.includes(incoming.id), idsB.join());
    check("A2 other clubs' open challenge is not listed",
        !idsB.includes(others.id));
    check("A3 accepted and played challenges are not listed",
        !idsB.includes(accepted.id) && !idsB.includes(played.id));
    check("A4 expired / cancelled / settled are not listed",
        !idsB.includes("x-expired") && !idsB.includes("x-cancelled") &&
        !idsB.includes("x-settled"));
    check("A5 private-shaped rows are never listed (Wave 6 lock)",
        !idsB.includes("x-private") && !idsB.includes("x-private-2"));

    const forA = clubs.listOpenChallenges("u1");
    const idsA = forA.challenges.map((x) => x.id);
    check("A6 throwing club sees its own open challenges too",
        idsA.includes(incoming.id) && idsA.includes("x-loaded") &&
        !idsA.includes(others.id), idsA.join());

    const loaded = forA.challenges.find((x) => x.id === "x-loaded");

    // A7 flake fix (2026-12-17, full-suite run 46): the old
    // guard substring-scanned the whole JSON payload, so a
    // random club UUID whose hex happened to contain "fee"
    // (e.g. segment "4fee") tripped it with no fee field
    // present. Scan recursively instead: every field NAME
    // at any depth, plus every string VALUE (so a leaked
    // sentinel like "WALLET-SENTINEL" still trips) — except
    // UUID-shaped values, which are opaque ids whose hex
    // digits carry no field meaning. Intent unchanged: no
    // wallet / hidden / usdt / fee / balance field or value
    // may reach the public shape.
    const SENSITIVE = /wallet|hidden|usdt|fee|balance/i;
    const UUID_SHAPED =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const leaksSensitive = (value) => {
        if (Array.isArray(value)) return value.some(leaksSensitive);
        if (value && typeof value === "object") {
            return Object.entries(value).some(([key, inner]) =>
                SENSITIVE.test(key) || leaksSensitive(inner));
        }
        return typeof value === "string" &&
            !UUID_SHAPED.test(value) && SENSITIVE.test(value);
    };

    check("A7 public shape is picked: club ids + names, format, " +
        "status, no user id / fee / wallet / hidden point",
        loaded &&
        loaded.fromClubName === "Rack Kings" &&
        loaded.toClubName === "Bank Shot" &&
        !("byUserId" in loaded) && !("entryFee" in loaded) &&
        !leaksSensitive(forA.challenges),
        JSON.stringify(loaded));

    // Regression for the run-46 flake: the exact UUID that
    // tripped the old scan, plus fee-bearing hex in other
    // segments, must not trip the guard.
    check("A7b a UUID containing 'fee' hex does not trip A7",
        !leaksSensitive([{
            id: "4bb71b95-17d1-4fee-b078-3687d6829b1a",
            fromClubId: "fee0fee0-fee0-4fee-8fee-fee0fee0fee0",
            toClubId: "deadbeef-cafe-4fee-babe-0123456789ab",
            format: "duel", status: "open"
        }]));

    // Negative control: real sensitive fields/values, flat
    // or nested, still trip the guard.
    check("A7c a real fee/wallet/hidden field still trips A7",
        leaksSensitive([{ entryFee: 500 }]) &&
        leaksSensitive([{ meta: { hiddenPoint: 1 } }]) &&
        leaksSensitive([{ note: "WALLET-SENTINEL" }]) &&
        leaksSensitive([{ usdtBalance: "0" }]));

    check("A8 a player in no club (or unknown) gets an empty list",
        clubs.listOpenChallenges("u9").challenges.length === 0 &&
        clubs.listOpenChallenges("").challenges.length === 0 &&
        clubs.listOpenChallenges(null).challenges.length === 0);

    check("A9 limit is honoured and bounded by the list max",
        clubs.listOpenChallenges("u1", { limit: 1 })
            .challenges.length === 1 &&
        clubs.listOpenChallenges("u1", { limit: 999 }).limit ===
            CLUB_CHALLENGE_LIST_MAX &&
        clubs.listOpenChallenges("u1", { limit: "junk" }).limit ===
            CLUB_CHALLENGE_LIST_MAX &&
        CLUB_CHALLENGE_LIST_MAX === 50);

    // Newest first: backdate the incoming challenge and the
    // loaded row must sort ahead of it for A.
    clubs.challenges.get(incoming.id).createdAt =
        new Date(Date.now() - 60_000);
    const ordered = clubs.listOpenChallenges("u1")
        .challenges.map((x) => x.id);
    check("A10 newest first",
        ordered.indexOf("x-loaded") < ordered.indexOf(incoming.id),
        ordered.join());
}

section("B. HTTP route");
{
    const express = (await import("express")).default;
    const jwt = (await import("jsonwebtoken")).default;
    const { createClubsRouter } =
        await import("../routes/clubs.routes.js");
    const app = express();
    app.use(express.json());
    app.use("/api/clubs", createClubsRouter({ clubs }));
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

        const anon = await call("GET", "/api/clubs/challenges", null);
        check("B1 no token is 401 (auth required)",
            anon.status === 401 && anon.body.success === false);

        const bad = await fetch(`${base}/api/clubs/challenges`, {
            headers: { Authorization: "Bearer not-a-token" }
        });
        check("B2 a bad token is 401", bad.status === 401);

        const mine = await call("GET", "/api/clubs/challenges", "u2");
        check("B3 challenged club lists its open challenge " +
            "(not read as a club id)",
            mine.status === 200 && mine.body.success === true &&
            Array.isArray(mine.body.challenges) &&
            mine.body.challenges.some((x) => x.id === incoming.id) &&
            !mine.body.challenges.some((x) => x.id === others.id),
            JSON.stringify(mine.body).slice(0, 200));

        const limited = await call(
            "GET", "/api/clubs/challenges?limit=1", "u1");
        check("B4 ?limit= is honoured over HTTP",
            limited.status === 200 &&
            limited.body.challenges.length === 1 &&
            limited.body.limit === 1);

        const stranger = await call(
            "GET", "/api/clubs/challenges", "u9");
        check("B5 a player in no club lists nothing, not an error",
            stranger.status === 200 &&
            stranger.body.challenges.length === 0);

        const accept = await call(
            "POST", `/api/clubs/challenges/${incoming.id}/accept`, "u2");
        check("B6 accept reuses the existing accept route",
            accept.status === 200 && accept.body.success === true &&
            accept.body.challenge.status === "accepted");

        const after = await call("GET", "/api/clubs/challenges", "u2");
        check("B7 an accepted challenge leaves the open list",
            after.status === 200 &&
            !after.body.challenges.some((x) => x.id === incoming.id));
    } finally {
        server.close();
    }
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
