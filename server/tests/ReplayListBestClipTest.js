// ============================================================
// REPLAY LIST + BEST-SHOT CLIP (2026-12-15, live-sweep fix)
// ============================================================
//
// Replays were match-id-entry only, and the clip player had
// no best-shot entry. Now:
//   A. ReplayService.listForUser: own matches only, newest
//      first, summaries with own best shot, no shot dump.
//   B. bestShotFor/bestClipFor: own highest-rated shot (the
//      prize's deriveShotDifficulty + rateShot), clip frames
//      from the existing BestShotClip, honest NO_BEST_SHOT.
//   C. HTTP: GET /api/replays/mine (not read as a match id),
//      GET /api/replays/:matchId/best-clip seated-only.
//
// No database. Dummy token secrets in process env only.
// Run: node server/tests/ReplayListBestClipTest.js

import "./support/severApplicationDatabase.js";

process.env.ACCESS_TOKEN_SECRET = "test-access-secret-replay-list";
process.env.REFRESH_TOKEN_SECRET = "test-refresh-secret-replay-list";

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

console.log("\nREPLAY LIST + BEST-SHOT CLIP\n");

const { default: ReplayService } =
    await import("../services/ReplayService.js");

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

const replays = new ReplayService();
replays.recordMatch("m-old", {
    players: [{ userId: "u1", username: "A" },
        { userId: "u2", username: "B" }],
    shots: [shot(1, "u1"), shot(2, "u2")]
});
replays.recordMatch("m-new", {
    players: [{ userId: "u1", username: "A" },
        { userId: "u3", username: "C" }],
    // u1's easy short pot (shot 1: cue next to ball, straight)
    // vs u1's long pot (shot 3, the TABLE geometry); u3's shot
    // must never be picked as u1's best.
    shots: [
        shot(1, "u1", {
            called: 5, first: 3, potted: [3],
            table: { ...TABLE, cue: { x: 2.2, z: 4.2 },
                balls: [{ number: 3, x: 2.3, z: 4.5 }] }
        }),
        shot(2, "u3"),
        shot(3, "u1")
    ]
});
replays.recordMatch("m-strangers", {
    players: [{ userId: "u8", username: "X" },
        { userId: "u9", username: "Y" }],
    shots: [shot(1, "u8")]
});

section("A. own-matches list");
{
    const mine = replays.listForUser("u1");
    check("A1 only matches the caller sat in",
        mine.map((r) => r.matchId).join() === "m-new,m-old",
        mine.map((r) => r.matchId).join());
    check("A2 newest first, with players + shot count",
        mine[0].players.map((p) => p.username).join() === "A,C" &&
        mine[0].shotCount === 3 &&
        typeof mine[0].recordedAt === "string");
    check("A3 summaries carry no shot dump and no money",
        mine.every((r) => !("shots" in r)) &&
        !/stake|wallet|balance|payout|usdt|hidden/i
            .test(JSON.stringify(mine)));
    check("A4 summary names the caller's own best shot",
        mine[0].bestShot && mine[0].bestShot.shotNumber === 3 &&
        mine[0].bestShot.score > 0,
        JSON.stringify(mine[0].bestShot));
    check("A5 a stranger's list is empty; no user, no list",
        replays.listForUser("nobody").length === 0 &&
        replays.listForUser("").length === 0 &&
        replays.listForUser(null).length === 0);
    check("A6 limit is honoured and capped",
        replays.listForUser("u1", 1).length === 1 &&
        replays.listForUser("u1", 999).length === 2);
}

section("B. best shot + best clip");
{
    const best = replays.bestShotFor("m-new", "u1");
    check("B1 own highest-rated shot wins, not the opponent's",
        best && best.shotNumber === 3 && best.score > 0,
        JSON.stringify(best));
    check("B2 unknown match / no own shots -> null",
        replays.bestShotFor("nope", "u1") === null &&
        replays.bestShotFor("m-strangers", "u1") === null);
    const clip = replays.bestClipFor("m-new", "u1");
    check("B3 best clip carries the existing clip frames",
        clip.ok && clip.shotNumber === 3 &&
        clip.clip.isBest === true &&
        clip.clip.score === clip.score &&
        Array.isArray(clip.clip.frames) &&
        clip.clip.frames.length > 10);
    check("B4 no rated own shot -> honest NO_BEST_SHOT",
        replays.bestClipFor("m-strangers", "u1").error ===
            "NO_BEST_SHOT" &&
        replays.bestClipFor("nope", "u1").error ===
            "REPLAY_NOT_FOUND");
    const foulOnly = new ReplayService();
    foulOnly.recordMatch("m-foul", {
        players: [{ userId: "u1", username: "A" }],
        shots: [shot(1, "u1", { foul: true, potted: [] })]
    });
    check("B5 a foul is never the best shot",
        foulOnly.bestShotFor("m-foul", "u1") === null);
}

section("C. HTTP routes");
{
    const express = (await import("express")).default;
    const jwt = (await import("jsonwebtoken")).default;
    const { createReplaysRouter } =
        await import("../routes/replays.routes.js");
    const app = express();
    app.use(express.json());
    app.use("/api/replays", createReplaysRouter({ replays }));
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
        const mine = await get("/api/replays/mine", "u1");
        check("C1 /mine lists own matches (not a match id)",
            mine.status === 200 && mine.body.success === true &&
            mine.body.replays.map((r) => r.matchId).join() ===
                "m-new,m-old");
        const best = await get("/api/replays/m-new/best-clip", "u1");
        check("C2 seated player fetches the best-shot clip",
            best.status === 200 && best.body.success === true &&
            best.body.shotNumber === 3 &&
            best.body.clip.frames.length > 10);
        const stranger =
            await get("/api/replays/m-new/best-clip", "u9");
        check("C3 non-seated player refused the best clip",
            stranger.status === 400 &&
            stranger.body.error === "NOT_A_PLAYER");
        const anon = await get("/api/replays/mine", null);
        check("C4 no token is 401", anon.status === 401);
        const unknown =
            await get("/api/replays/nope/best-clip", "u1");
        check("C5 unknown match refused",
            unknown.status === 400 &&
            unknown.body.error === "REPLAY_NOT_FOUND");
    } finally {
        server.close();
    }
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
