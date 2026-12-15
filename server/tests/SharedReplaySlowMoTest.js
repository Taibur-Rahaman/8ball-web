// ============================================================
// SHARED-REPLAY RECIPIENT READS + SLOW-MO CLIP (2026-12-15)
// ============================================================
//
// P1-4 server half:
//   * slowMotionLastShot now carries the last shot's clip
//     spec (or clip:null + clipError when no table was
//     recorded) so the client can animate slow-mo instead
//     of printing {factor, phases} as one text line.
//   * GET /share/:token/clip/:n and /share/:token/slowmo
//     give the link recipient the same clip player the
//     seated reads give a player - the token is the
//     audience proof. Unknown/expired/revoked stay one
//     REPLAY_NOT_FOUND (no oracle); every recipient read
//     spends from the resolve rate-limit bucket; no money
//     in any payload.
//
// In-memory service only: durable tokens/hydration are
// PersistentShareTokenTest / DurableReplayDetailTest's
// ground, and the recipient routes resolve through the
// same resolveShareTokenDurable they already pin.
//
// Run: node server/tests/SharedReplaySlowMoTest.js

// Wave 12 merge fix: sever application DB first (R1).
import "./support/severApplicationDatabase.js";

import { randomBytes } from "node:crypto";

process.env.ACCESS_TOKEN_SECRET =
    randomBytes(32).toString("hex");
process.env.REFRESH_TOKEN_SECRET =
    randomBytes(32).toString("hex");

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
function section(title) { console.log(`\n  -- ${title} --`); }

console.log("\nSHARED-REPLAY RECIPIENT READS + SLOW-MO CLIP\n");

const { default: ReplayService, SLOW_MO_FACTOR, SLOW_MO_PHASES } =
    await import("../services/ReplayService.js");

const ME = "11111111-1111-4111-8111-111111111111";
const OPP = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const MATCH = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const TABLE = {
    cue: { x: 0, z: -2 },
    balls: [
        { number: 3, x: 0, z: 1 },
        { number: 8, x: 0.5, z: 2 }
    ],
    targets: [3, 8], group: "SOLIDS", isBreak: false,
    eightOn: false, ballInHand: false, zone: "ANYWHERE"
};

const shot = (n, userId, extra = {}) => ({
    n, userId, dir: [0, 1], power: 0.5, spin: [0, 0],
    called: 8, first: 8, potted: n === 3 ? [8] : [],
    foul: false, scratch: false, reason: null, kept: true,
    over: n === 3, table: TABLE, at: 1700000000000 + n,
    ...extra
});

const moneyFree = (value) =>
    !/987654|entry|pot_|potAmount|wallet|balance|payout|stake|usdt|winner/i
        .test(JSON.stringify(value));

function seededService() {
    const service = new ReplayService();
    service.recordMatch(MATCH, {
        players: [
            { userId: ME, username: "PlayerOne" },
            { userId: OPP, username: "RahimRocks42" }
        ],
        shots: [
            shot(1, ME, { entryFee: 987654, wallet: "poison" }),
            shot(2, OPP),
            shot(3, ME)
        ]
    });
    return service;
}

// ============================================================
section("A. slow-mo carries its clip");
// ============================================================
{
    const service = seededService();
    const slow = service.slowMotionLastShot(MATCH);
    check("A1 factor + phases unchanged, clip now included",
        slow.ok && slow.shot.n === 3 &&
        slow.slowMoFactor === SLOW_MO_FACTOR &&
        slow.phases.join() === SLOW_MO_PHASES.join() &&
        slow.clip && slow.clip.shotNumber === 3 &&
        Array.isArray(slow.clip.frames) &&
        slow.clip.frames.length > 5 &&
        slow.clipError === null);
    check("A2 clip frames carry the phases to animate",
        slow.clip.frames[0].phase === "aim" &&
        slow.clip.frames[slow.clip.frames.length - 1].phase ===
            "settle" &&
        slow.clip.slowMoFactor === SLOW_MO_FACTOR);
    check("A3 no money anywhere in the slow-mo answer",
        moneyFree(slow));

    const bare = new ReplayService();
    bare.recordMatch(MATCH, {
        players: [{ userId: ME, username: "PlayerOne" }],
        shots: [shot(1, ME, { table: null })]
    });
    const noTable = bare.slowMotionLastShot(MATCH);
    check("A4 no recorded table: clip null, reason named",
        noTable.ok && noTable.clip === null &&
        noTable.clipError === "CLIP_TABLE_MISSING" &&
        noTable.slowMoFactor === SLOW_MO_FACTOR);
    check("A5 unknown match still REPLAY_NOT_FOUND",
        service.slowMotionLastShot("nope").error ===
            "REPLAY_NOT_FOUND");
}

// ============================================================
section("B. recipient HTTP reads");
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

{
    const service = seededService();
    await withServer(service, {}, async ({ get, post, del }) => {
        const mint = await post(`/api/replays/${MATCH}/share`, ME);
        const token = mint.body.token;
        check("B1 seated mint still works",
            mint.status === 200 && typeof token === "string");

        const shared = await get(
            `/api/replays/share/${token}`, STRANGER);
        check("B2 recipient resolves the replay, no money",
            shared.status === 200 &&
            shared.body.replay.matchId === MATCH &&
            moneyFree(shared.body));

        const clip = await get(
            `/api/replays/share/${token}/clip/2`, STRANGER);
        check("B3 recipient clip: frames for a non-seated holder",
            clip.status === 200 && clip.body.clip.shotNumber === 2 &&
            clip.body.clip.frames.length > 5 &&
            moneyFree(clip.body));

        const slow = await get(
            `/api/replays/share/${token}/slowmo`, STRANGER);
        check("B4 recipient slow-mo: factor, phases and clip",
            slow.status === 200 &&
            slow.body.slowMoFactor === SLOW_MO_FACTOR &&
            slow.body.phases.join() === SLOW_MO_PHASES.join() &&
            slow.body.clip && slow.body.clip.shotNumber === 3 &&
            moneyFree(slow.body));

        const seatedSlow = await get(
            `/api/replays/${MATCH}/slowmo`, ME);
        const strangerSlow = await get(
            `/api/replays/${MATCH}/slowmo`, STRANGER);
        check("B5 seated slow-mo gains clip; stranger still refused",
            seatedSlow.status === 200 &&
            seatedSlow.body.clip.shotNumber === 3 &&
            strangerSlow.body.error === "NOT_A_PLAYER");

        const bogus = "A".repeat(43);
        const badClip = await get(
            `/api/replays/share/${bogus}/clip/1`, STRANGER);
        const badSlow = await get(
            `/api/replays/share/${bogus}/slowmo`, STRANGER);
        const badShot = await get(
            `/api/replays/share/${token}/clip/99`, STRANGER);
        check("B6 unknown token / shot: same not-found family",
            badClip.body.error === "REPLAY_NOT_FOUND" &&
            badSlow.body.error === "REPLAY_NOT_FOUND" &&
            badShot.body.error === "CLIP_NOT_FOUND");

        const anonClip = await get(
            `/api/replays/share/${token}/clip/1`, null);
        const anonSlow = await get(
            `/api/replays/share/${token}/slowmo`, null);
        check("B7 recipient reads still need sign-in (401)",
            anonClip.status === 401 && anonSlow.status === 401);

        await del(`/api/replays/share/${token}`, ME);
        const afterRevoke = await get(
            `/api/replays/share/${token}/slowmo`, STRANGER);
        check("B8 revoked link kills clip/slow-mo too",
            afterRevoke.body.error === "REPLAY_NOT_FOUND");
    });
}

{
    // Every recipient read spends resolve budget.
    const service = seededService();
    await withServer(service, {
        shareResolveRateLimit: { max: 2, windowMs: 60 * 1000 }
    }, async ({ get, post }) => {
        const mint = await post(`/api/replays/${MATCH}/share`, ME);
        const token = mint.body.token;
        const first = await get(
            `/api/replays/share/${token}`, STRANGER);
        const second = await get(
            `/api/replays/share/${token}/clip/1`, STRANGER);
        const third = await get(
            `/api/replays/share/${token}/slowmo`, STRANGER);
        check("B9 clip/slow-mo share the resolve rate-limit bucket",
            first.status === 200 && second.status === 200 &&
            third.status === 429 &&
            third.body.error === "RATE_LIMITED" &&
            Boolean(third.headers.get("retry-after")));
    });
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
