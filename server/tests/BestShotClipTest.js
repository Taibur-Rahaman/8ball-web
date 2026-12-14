// ============================================================
// BEST-SHOT CLIP RENDERING (2026-12-14, plan §12 remainder)
// ============================================================
//
// BestShotService used to store only a clip REFERENCE and say
// no clip was rendered. BestShotClip now builds the
// deterministic frame spec from the recorded shot, the replay
// route serves it to seated players, and ReplaysView plays it.
//
// ---- THE CLAIMS UNDER TEST ----
//   A. Pure spec: deterministic, phased frames from the
//      recorded pre-shot table; recorded next-table endpoints
//      when present, synthesised (and labelled) otherwise;
//      potted balls drop at the pocket; no table -> explicit
//      CLIP_TABLE_MISSING, never a fabricated table.
//   B. Allowlist: no user id, money, or hidden-point field can
//      appear, whatever the recorded shot carries.
//   C. ReplayService.clipForShot + the real HTTP route:
//      seated player gets the clip, stranger refused, no
//      token 401, unknown shot/match refused.
//   D. BestShotService prize clip reference carries the clip
//      path (old matchId/shotNumber fields kept).
//   E. ReplaysView player: loadClip renders frames, stepping
//      moves the frame, adversarial payload fields not shown.
//
// No database. Dummy token secrets in process env only.
// Run: node server/tests/BestShotClipTest.js

// 2026-12-14 (full-suite run 11, ApplicationPoolSeveranceTest R1):
// SEVER THE APPLICATION DATABASE FIRST. This suite dynamically
// imports services/routes whose closure reaches
// server/config/database.js and creates no scratch database, so
// without the sever its application pool was built from .env's
// DB_* - which the runner hands every suite. No current path
// queries it; severed, a future one fails locally instead of
// reaching that server.
import "./support/severApplicationDatabase.js";

process.env.ACCESS_TOKEN_SECRET = "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET = "test-dummy-refresh-123";

import fs from "node:fs";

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

console.log("\nBEST-SHOT CLIP RENDERING\n");

const {
    buildShotClip, clipReference, CLIP_PHASES, CLIP_FPS
} = await import("../services/BestShotClip.js");
const { default: ReplayService } =
    await import("../services/ReplayService.js");
const { default: BestShotService } =
    await import("../services/BestShotService.js");

const TABLE = {
    cue: { x: 0, z: -2 },
    balls: [
        { number: 3, x: 0, z: 1 },
        { number: 5, x: 1, z: 2 }
    ],
    targets: [3, 5], group: "SOLIDS", isBreak: false,
    eightOn: false, ballInHand: false, zone: "ANYWHERE"
};

const SHOT = {
    n: 7, userId: "u1", dir: [0, 1], power: 0.5, spin: [0, 0],
    called: 5, first: 3, potted: [3], foul: false, scratch: false,
    reason: null, kept: true, over: false, table: TABLE, at: 1,
    // Adversarial: must never reach the clip spec.
    hiddenPoint: 424242, stakeUnits: 999000000, wallet: "WALLET-X"
};

const NEXT = {
    n: 8, userId: "u1", dir: [0, 1], power: 0.4, spin: [0, 0],
    called: null, first: 5, potted: [], foul: false,
    reason: null, kept: false, over: false, at: 2,
    table: {
        ...TABLE,
        cue: { x: 0.4, z: 0.5 },
        balls: [{ number: 5, x: 1.2, z: 2.4 }]
    }
};

section("A. pure clip spec");
{
    const a = buildShotClip({ matchId: "m1", shot: SHOT, nextShot: NEXT, score: 82 });
    const b = buildShotClip({ matchId: "m1", shot: SHOT, nextShot: NEXT, score: 82 });
    check("A1 clip builds from the recorded shot",
        a.ok && a.clip.kind === "shot-clip" && a.clip.shotNumber === 7 &&
        a.clip.score === 82);
    check("A2 deterministic: same record, identical spec",
        JSON.stringify(a.clip) === JSON.stringify(b.clip));
    check("A3 fidelity is recorded-next-table when a next table exists",
        a.clip.fidelity === "recorded-next-table");
    check("A4 phases are the five slow-mo phases, covering the timeline",
        a.clip.phases.map((p) => p.phase).join() === CLIP_PHASES.join() &&
        a.clip.phases[0].startMs === 0 &&
        a.clip.phases[4].endMs === a.clip.durationMs);
    const frames = a.clip.frames;
    check("A5 frames span 0..durationMs at the stated fps",
        frames[0].tMs === 0 &&
        frames[frames.length - 1].tMs === a.clip.durationMs &&
        a.clip.fps === CLIP_FPS &&
        frames.length === Math.round(a.clip.durationMs / 1000 * CLIP_FPS) + 1);
    check("A6 first frame is the recorded pre-shot table",
        frames[0].cue.x === 0 && frames[0].cue.z === -2 &&
        frames[0].balls.length === 2 &&
        frames[0].balls[0].x === 0 && frames[0].balls[0].z === 1);
    const last = frames[frames.length - 1];
    check("A7 last frame: cue + surviving ball at recorded next-table spots",
        last.cue.x === 0.4 && last.cue.z === 0.5 &&
        last.balls.find((x) => x.number === 5).x === 1.2 &&
        last.balls.find((x) => x.number === 5).visible === true);
    check("A8 potted ball ends at the called pocket and drops",
        (() => {
            const three = last.balls.find((x) => x.number === 3);
            return three.x === 2.4 && three.z === 4.8 &&
                three.visible === false;
        })());
    check("A9 cue does not move during aim; balls wait for contact",
        frames.filter((f) => f.phase === "aim")
            .every((f) => f.cue.z === -2) &&
        frames.filter((f) => f.phase === "travel")
            .every((f) => f.balls[1].x === 1));

    const synth = buildShotClip({ matchId: "m1", shot: SHOT });
    check("A10 no next shot: synthesised endpoints, labelled as such",
        synth.ok && synth.clip.fidelity === "synthesised-endpoints" &&
        synth.clip.interpolation === "eased-endpoints");
    const synthLast = synth.clip.frames[synth.clip.frames.length - 1];
    check("A11 synthesised: cue travels to first contact, others stay",
        synthLast.cue.z > 0.7 && synthLast.cue.z < 1 &&
        synthLast.balls.find((x) => x.number === 5).x === 1 &&
        synthLast.balls.find((x) => x.number === 3).visible === false);

    check("A12 no recorded table: explicit refusal, no fabrication",
        buildShotClip({ matchId: "m1", shot: { ...SHOT, table: null } })
            .error === "CLIP_TABLE_MISSING" &&
        buildShotClip({ matchId: "", shot: SHOT }).ok === false &&
        buildShotClip({}).ok === false);
}

section("B. allowlist output");
{
    const { clip } = buildShotClip({ matchId: "m1", shot: SHOT, nextShot: NEXT });
    const text = JSON.stringify(clip);
    check("B1 no user id, money, or hidden-point field in the spec",
        !/userId|hidden|stake|wallet|balance|payout|usdt/i.test(text) &&
        !text.includes("424242") && !text.includes("WALLET-X"));
    const src = fs.readFileSync(
        new URL("../services/BestShotClip.js", import.meta.url), "utf8");
    check("B2 renderer imports no wallet/skill/money module",
        !/Wallet|SkillPoint|TemporarySkin|payments/i.test(
            src.replace(/\/\/[^\n]*/g, "")));
}

section("C. ReplayService + real HTTP route");
{
    const replays = new ReplayService();
    replays.recordMatch("m1", {
        players: [{ userId: "u1", username: "A" },
            { userId: "u2", username: "B" }],
        shots: [SHOT, NEXT]
    });
    const got = replays.clipForShot("m1", 7);
    check("C1 clipForShot renders shot 7 with next-table fidelity",
        got.ok && got.clip.shotNumber === 7 &&
        got.clip.fidelity === "recorded-next-table");
    check("C2 unknown match / shot refused",
        replays.clipForShot("nope", 7).error === "REPLAY_NOT_FOUND" &&
        replays.clipForShot("m1", 99).error === "CLIP_NOT_FOUND");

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
        const seated = await get("/api/replays/m1/clip/7", "u1");
        check("C3 seated player fetches the clip over HTTP",
            seated.status === 200 && seated.body.success === true &&
            seated.body.clip.frames.length > 10);
        const stranger = await get("/api/replays/m1/clip/7", "u9");
        check("C4 non-seated player refused",
            stranger.status === 400 &&
            stranger.body.error === "NOT_A_PLAYER");
        const anon = await get("/api/replays/m1/clip/7", null);
        check("C5 no token is 401", anon.status === 401);
        const bad = await get("/api/replays/m1/clip/abc", "u1");
        check("C6 non-numeric shot number refused",
            bad.status === 400 && bad.body.error === "CLIP_NOT_FOUND");
    } finally {
        server.close();
    }
}

section("D. best-shot prize clip reference");
{
    const ref = clipReference("m1", 7);
    check("D1 reference keeps matchId/shotNumber and adds the clip path",
        ref.matchId === "m1" && ref.shotNumber === 7 &&
        ref.path === "/api/replays/m1/clip/7" &&
        ref.kind === "shot-clip");
    check("D2 unknown shot number: path null, never a broken URL",
        clipReference("m1", null).path === null);

    const userId = "123e4567-e89b-42d3-a456-426614174000";
    const db = {
        query: async () => ({
            rows: [{
                match_id: "m1", shot_number: 7, score: 82,
                skin_id: "midnight", stake_lost_units: 5000000,
                expires_at: new Date("2026-12-17T00:00:00Z"),
                created_at: new Date("2026-12-14T00:00:00Z")
            }]
        })
    };
    const latest = await BestShotService.latest(db, userId);
    check("D3 latest prize carries the renderable clip reference",
        latest.ok && latest.prize.clip.path === "/api/replays/m1/clip/7" &&
        latest.prize.clip.shotNumber === 7);
}

section("E. ReplaysView clip player");
{
    const { default: ReplaysView, ballPositionPercent, clipFrameText } =
        await import("../../src/game3d/ui/ReplaysView.js");
    const { makeDocument, allText } = await import(
        "../../src/game3d/ui/tests/ProgressionUiTestSupport.js");

    check("E1 table percent mapping clamps to the cloth",
        ballPositionPercent(0, 0).left === 50 &&
        ballPositionPercent(0, 0).top === 50 &&
        ballPositionPercent(99, -99).left === 100 &&
        ballPositionPercent(99, -99).top === 0);

    const { clip } = buildShotClip({ matchId: "m1", shot: SHOT, nextShot: NEXT });
    const client = {
        async getReplay() {
            return { ok: true, replay: {
                matchId: "m1",
                players: [{ userId: "u1", username: "A" }],
                shots: [{ n: 7, userId: "u1", potted: [3] }],
                recordedAt: "2026-12-14T00:00:00Z"
            } };
        },
        async getShotClip(matchId, shotNumber) {
            this.clipCall = `${matchId}:${shotNumber}`;
            return { ok: true,
                clip: { ...clip, hiddenPoint: "HIDDEN-SENTINEL-999",
                    stakeUnits: "STAKE-SENTINEL-888" } };
        }
    };
    const view = new ReplaysView({
        ws5Client: client, document: makeDocument()
    });
    await view.load("m1");
    await view.loadClip();
    check("E2 loadClip fetches the selected shot's clip and renders it",
        client.clipCall === "m1:7" &&
        allText(view.element).includes("SHOT CLIP") &&
        allText(view.element).includes("frame 1 of"));
    check("E3 adversarial payload fields are never rendered",
        !allText(view.element).includes("HIDDEN-SENTINEL-999") &&
        !allText(view.element).includes("STAKE-SENTINEL-888"));
    view.stepClipFrame(1);
    check("E4 stepping advances the frame caption",
        view.clipFrame === 1 &&
        allText(view.element).includes("frame 2 of") &&
        clipFrameText(clip, 1).includes("frame 2 of"));
    view.stepClipFrame(9999);
    check("E5 stepping clamps at the last frame",
        view.clipFrame === clip.frames.length - 1);
    const clientSrc = fs.readFileSync(
        new URL("../../src/network/Ws5Client.js", import.meta.url), "utf8");
    // Re-baselined 14 Dec 2026 (live-check defect fix): the
    // /api prefix was stripped from Ws5Client paths because
    // API_BASE already ends in /api (the double-prefix 404);
    // the route reached is unchanged.
    check("E6 Ws5Client exposes getShotClip on the clip route",
        /getShotClip: \(matchId, shotNumber\) =>\s*request\(`\/replays\/\$\{matchId\}\/clip\/\$\{shotNumber\}`\)/
            .test(clientSrc));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
