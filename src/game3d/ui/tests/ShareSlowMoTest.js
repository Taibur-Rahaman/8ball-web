// ============================================================
// SHARE-LINK RECIPIENT + SLOW-MO PLAYBACK (2026-12-15, P1-4)
// ============================================================
//
// Two audit findings, one suite:
//   * Share links: getSharedReplay had zero callers and the
//     minted link was the raw API path, so a recipient could
//     not watch in the UI. Now the link is a page link
//     (#replay-share=<token>), ReplaysView has a recipient
//     mode (masked names, no seated-only actions, honest
//     expired/revoked/503/signed-out states), and the
//     recipient's clip/slow-mo reads go through the token.
//   * Slow-mo: the API returned {factor, phases} and the UI
//     printed one text line. Now the answer carries the
//     last shot's clip spec and the clip player animates it
//     at factor speed with play/pause/step and a phase
//     readout.
//
//   A. shareLink parsing (bare / page / query / legacy API).
//   B. Recipient flow: valid, expired-or-revoked-or-unknown,
//      503 pre-migration, signed-out + retry, rate-limited,
//      malformed paste; masked names; no money; no
//      seated-only buttons; recipient clip via token.
//   C. Slow-mo playback wiring: factor-speed interval,
//      phase advance, pause, step, resume; older-server
//      clip fallback; no-table honesty; normal clip speed
//      restored afterwards.
//   D. Source pins: main3d boot deep link, lazy delegate,
//      Ws5Client recipient reads, share link shape.
//
// Run: node src/game3d/ui/tests/ShareSlowMoTest.js

import fs from "node:fs";

import ReplaysView, { sharedReplayProblem }
    from "../ReplaysView.js";
import {
    parseShareToken, readShareTokenFromHash, shareLinkFor
} from "../shareLink.js";
import { makeDocument, allText }
    from "./ProgressionUiTestSupport.js";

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
function section(t) { console.log(`\n  -- ${t} --`); }

function buttons(root) {
    const found = [];
    const walk = (node) => {
        if (node.tagName === "BUTTON") found.push(node);
        for (const child of node.children || []) walk(child);
    };
    walk(root);
    return found;
}
const buttonNamed = (root, text) => buttons(root).find(
    (b) => String(b.textContent).includes(text));
const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

console.log("\nSHARE-LINK RECIPIENT + SLOW-MO PLAYBACK\n");

const TOKEN = "Ab3-_xY9".repeat(5) + "Ab3"; // 43 chars
const PHASES = ["aim", "strike", "travel", "contact", "settle"];

const CLIP = {
    kind: "shot-clip", shotNumber: 3, fps: 12,
    durationMs: 2400, slowMoFactor: 0.25,
    fidelity: "synthesised-endpoints",
    phases: PHASES.map((phase, i) => ({
        phase, startMs: i * 480, endMs: (i + 1) * 480
    })),
    frames: PHASES.map((phase, i) => ({
        tMs: i * 480, phase,
        cue: { x: i * 0.2, z: -2 + i * 0.5, visible: true },
        balls: [{ number: 8, x: 0, z: 1 + i * 0.4, visible: i < 4 }]
    }))
};

const REPLAY = {
    matchId: "m-shared",
    players: [
        { userId: "u-1", username: "PlayerOne" },
        { userId: "u-2", username: "RahimRocks42" }
    ],
    shots: [
        { n: 1, userId: "u-1", potted: [2], foul: false, over: false },
        { n: 2, userId: "u-2", potted: [], foul: true, over: false },
        { n: 3, userId: "u-1", potted: [8], foul: false, over: true }
    ],
    shotCount: 3,
    recordedAt: "2026-12-15T10:02:00.000Z",
    // Adversarial: must never render.
    stakeUnits: "STAKE-SENTINEL-111",
    payoutUnits: "PAYOUT-SENTINEL-222"
};

function fakeTimers() {
    const timers = [];
    return {
        timers,
        setIntervalFn(fn, ms) {
            const t = { fn, ms, cleared: false };
            timers.push(t);
            return t;
        },
        clearIntervalFn(t) { if (t) t.cleared = true; }
    };
}

function makeClient(overrides = {}) {
    const calls = [];
    return {
        calls,
        async getMyReplays() {
            calls.push("getMyReplays");
            return { ok: true, replays: [], total: 0, nextOffset: null };
        },
        async getReplay(matchId) {
            calls.push(`getReplay:${matchId}`);
            return { ok: true, replay: REPLAY };
        },
        async getSharedReplay(token) {
            calls.push(`getSharedReplay:${token}`);
            return overrides.getSharedReplay !== undefined
                ? overrides.getSharedReplay
                : { ok: true, replay: REPLAY };
        },
        async getSharedShotClip(token, n) {
            calls.push(`getSharedShotClip:${token}:${n}`);
            return overrides.getSharedShotClip !== undefined
                ? overrides.getSharedShotClip
                : { ok: true, clip: CLIP };
        },
        async getSharedSlowMo(token) {
            calls.push(`getSharedSlowMo:${token}`);
            return overrides.getSharedSlowMo !== undefined
                ? overrides.getSharedSlowMo
                : { ok: true, shot: REPLAY.shots[2],
                    slowMoFactor: 0.25, phases: PHASES, clip: CLIP };
        },
        async getSlowMoLastShot(matchId) {
            calls.push(`getSlowMo:${matchId}`);
            return overrides.getSlowMoLastShot !== undefined
                ? overrides.getSlowMoLastShot
                : { ok: true, shot: REPLAY.shots[2],
                    slowMoFactor: 0.25, phases: PHASES, clip: CLIP };
        },
        async getShotClip(matchId, n) {
            calls.push(`getShotClip:${matchId}:${n}`);
            return overrides.getShotClip !== undefined
                ? overrides.getShotClip
                : { ok: true, clip: CLIP };
        }
    };
}

const makeView = (client, timers = fakeTimers()) => new ReplaysView({
    ws5Client: client, document: makeDocument(),
    setIntervalFn: timers.setIntervalFn,
    clearIntervalFn: timers.clearIntervalFn
});

// ============================================================
section("A. share-link parsing");
// ============================================================
check("A1 fixture token is the minted shape (43 base64url)",
    TOKEN.length === 43 && /^[A-Za-z0-9_-]{43}$/.test(TOKEN));
check("A2 bare token, page link, query link, legacy API link",
    parseShareToken(TOKEN) === TOKEN &&
    parseShareToken(`https://x.example/#replay-share=${TOKEN}`) === TOKEN &&
    parseShareToken(`https://x.example/?replay-share=${TOKEN}`) === TOKEN &&
    parseShareToken(`https://x.example/api/replays/share/${TOKEN}`) === TOKEN &&
    parseShareToken(`  ${TOKEN}  `) === TOKEN);
check("A3 junk and short tokens parse to null",
    parseShareToken("") === null &&
    parseShareToken("hello") === null &&
    parseShareToken("#replay-share=short") === null &&
    parseShareToken(null) === null &&
    parseShareToken(42) === null);
check("A4 boot fragment is exact; minted link is a page link",
    readShareTokenFromHash(`#replay-share=${TOKEN}`) === TOKEN &&
    readShareTokenFromHash(`#replay-share=${TOKEN}&x=1`) === null &&
    readShareTokenFromHash("#reset=" + TOKEN) === null &&
    shareLinkFor(TOKEN, "https://x.example") ===
        `https://x.example/#replay-share=${TOKEN}`);

// ============================================================
section("B. recipient flow");
// ============================================================
{
    const client = makeClient();
    const view = makeView(client);
    const result = await view.loadShared(
        `https://x.example/#replay-share=${TOKEN}`);
    const text = allText(view.element);
    check("B1 a valid link consumes the token and watches",
        result.ok === true &&
        client.calls.includes(`getSharedReplay:${TOKEN}`) &&
        text.includes("SHARED REPLAY") &&
        text.includes("3 shots") &&
        text.includes("Shot 3"));
    check("B2 both names masked, full names and ids absent",
        text.includes("Pla### vs Rah###") &&
        !text.includes("PlayerOne") &&
        !text.includes("RahimRocks42") &&
        !text.includes("u-1"));
    check("B3 no money rendered from an adversarial payload",
        !text.includes("STAKE-SENTINEL-111") &&
        !text.includes("PAYOUT-SENTINEL-222"));
    check("B4 seated-only actions are not offered",
        !buttonNamed(view.element, "SHARE REPLAY") &&
        !buttonNamed(view.element, "SHOT COACH") &&
        !buttonNamed(view.element, "BEST SHOT CLIP") &&
        Boolean(buttonNamed(view.element, "PLAY SHOT CLIP")) &&
        Boolean(buttonNamed(view.element, "SLOW-MO LAST SHOT")) &&
        Boolean(buttonNamed(view.element, "MY REPLAYS")));
    check("B5 own list / match-id entry hidden in recipient mode",
        !text.includes("YOUR MATCHES") &&
        !text.includes("WATCH A MATCH"));

    await view.loadClip();
    check("B6 recipient clip reads through the token",
        client.calls.includes(`getSharedShotClip:${TOKEN}:1`) &&
        allText(view.element).includes("SHOT CLIP"));

    const exited = await view.exitShared();
    check("B7 MY REPLAYS leaves recipient mode for the own list",
        exited.ok === true && view.sharedMode === false &&
        allText(view.element).includes("YOUR MATCHES"));
}

for (const [label, failure, needle] of [
    ["expired/revoked/unknown (one honest line)",
        { ok: false, status: 400, reason: "REPLAY_NOT_FOUND" },
        "expired, been revoked"],
    ["503 pre-migration",
        { ok: false, status: 503, reason: "UNAVAILABLE" },
        "not available on the server yet"],
    ["signed-out",
        { ok: false, status: 401, reason: "UNAUTHENTICATED" },
        "Sign in first"],
    ["rate-limited",
        { ok: false, status: 429, reason: "RATE_LIMITED" },
        "Too many share-link tries"]
]) {
    const view = makeView(makeClient({ getSharedReplay: failure }));
    const result = await view.loadShared(TOKEN);
    const text = allText(view.element);
    check(`B8 ${label}: honest state, token kept for retry`,
        result.ok === false && text.includes(needle) &&
        view.sharedToken === TOKEN &&
        Boolean(buttonNamed(view.element, "TRY AGAIN")) &&
        !text.includes("PlayerOne"));
}

{
    // Signed-out then signed-in: TRY AGAIN re-resolves.
    let attempt = 0;
    const client = makeClient();
    client.getSharedReplay = async () => {
        attempt += 1;
        return attempt === 1
            ? { ok: false, status: 401, reason: "UNAUTHENTICATED" }
            : { ok: true, replay: REPLAY };
    };
    const view = makeView(client);
    await view.loadShared(TOKEN);
    const retry = await view.loadShared(view.sharedToken);
    check("B9 retry after sign-in watches the replay",
        retry.ok === true &&
        allText(view.element).includes("Pla### vs Rah###"));

    const bad = makeView(makeClient());
    const badResult = await bad.loadShared("not a link");
    check("B10 a malformed paste never calls the server",
        badResult.ok === false &&
        badResult.reason === "SHARE_LINK_INVALID" &&
        allText(bad.element).includes("not a share link"));

    check("B11 problem mapper never claims to know expiry vs revoke",
        sharedReplayProblem({ reason: "REPLAY_NOT_FOUND" })
            .includes("may have expired, been revoked") &&
        sharedReplayProblem({ status: 503 }).includes("503"));
}

// ============================================================
section("C. slow-mo playback");
// ============================================================
{
    const timers = fakeTimers();
    const client = makeClient();
    const view = makeView(client, timers);
    await view.load("m-shared");
    const result = await view.slowMoLastShot();
    const text = allText(view.element);
    check("C1 slow-mo loads the clip and starts playing it",
        result.ok === true && result.playing === true &&
        client.calls.includes("getSlowMo:m-shared") &&
        view.clipMode === "slowmo" && view.clipSpeed === 0.25 &&
        timers.timers.length === 1 &&
        text.includes("SLOW-MO CLIP") &&
        text.includes("PAUSE SLOW-MO"));
    check("C2 frame interval is stretched by the factor",
        timers.timers[0].ms === Math.round(1000 / (12 * 0.25)),
        `ms=${timers.timers[0].ms}`);
    check("C3 phase readout names the current phase",
        text.includes("[aim]") && text.includes("now: aim"));

    timers.timers[0].fn();
    timers.timers[0].fn();
    const advanced = allText(view.element);
    check("C4 ticks advance frames and phases",
        view.clipFrame === 2 &&
        advanced.includes("[travel]") &&
        advanced.includes("now: travel") &&
        advanced.includes("frame 3 of 5"));

    view.toggleClipPlay();
    check("C5 pause stops the timer and offers play",
        timers.timers[0].cleared === true &&
        allText(view.element).includes("PLAY SLOW-MO"));

    view.stepClipFrame(1);
    check("C6 step moves one frame while paused",
        view.clipFrame === 3 &&
        allText(view.element).includes("now: contact"));
    view.stepClipFrame(-1);
    check("C7 step back works too", view.clipFrame === 2);

    view.toggleClipPlay();
    check("C8 resume re-arms at factor speed",
        timers.timers.length === 2 &&
        timers.timers[1].ms === Math.round(1000 / (12 * 0.25)));

    // Run to the end: last tick stops playback.
    view.clipFrame = CLIP.frames.length - 1;
    timers.timers[1].fn();
    check("C9 playback stops at the last frame",
        timers.timers[1].cleared === true);

    await view.loadClip();
    check("C10 a normal shot clip restores 1x speed",
        view.clipMode === "clip" && view.clipSpeed === 1);
}

{
    // Older server: slow-mo answer has no clip; fetch it.
    const client = makeClient({
        getSlowMoLastShot: { ok: true, shot: REPLAY.shots[2],
            slowMoFactor: 0.25, phases: PHASES }
    });
    const view = makeView(client);
    await view.load("m-shared");
    const result = await view.slowMoLastShot();
    check("C11 clip-less slow-mo answer falls back to shot clip",
        result.playing === true &&
        client.calls.includes("getShotClip:m-shared:3") &&
        view.clipMode === "slowmo");
}

{
    // No recorded table: honest, nothing fabricated.
    const client = makeClient({
        getSlowMoLastShot: { ok: true, shot: REPLAY.shots[2],
            slowMoFactor: 0.25, phases: PHASES,
            clip: null, clipError: "CLIP_TABLE_MISSING" }
    });
    const view = makeView(client);
    await view.load("m-shared");
    const result = await view.slowMoLastShot();
    check("C12 no-table slow-mo animates nothing and says so",
        result.playing === false && view.clip === null &&
        allText(view.element).includes("0.25× speed"));
}

{
    // Recipient slow-mo reads through the token.
    const client = makeClient();
    const view = makeView(client);
    await view.loadShared(TOKEN);
    const result = await view.slowMoLastShot();
    check("C13 recipient slow-mo plays via the token read",
        result.playing === true &&
        client.calls.includes(`getSharedSlowMo:${TOKEN}`) &&
        view.clipSpeed === 0.25);
}

// ============================================================
section("D. source pins");
// ============================================================
{
    const main3d = read("../../main3d.js");
    const lazy = read("../lazyView.js");
    const ws5 = read("../../../network/Ws5Client.js");
    const view = read("../ReplaysView.js");
    check("D1 boot deep link: parse, wipe, open recipient view",
        main3d.includes("readShareTokenFromHash") &&
        main3d.includes("replaysView.loadShared(shareToken)") &&
        lazy.includes('loadShared: delegate("loadShared")'));
    check("D2 Ws5Client recipient reads exist and encode",
        ws5.includes("getSharedReplay") &&
        ws5.includes("getSharedShotClip") &&
        ws5.includes("getSharedSlowMo") &&
        ws5.includes("encodeURIComponent(token)"));
    check("D3 getSharedReplay finally has a caller",
        view.includes("this.ws5Client.getSharedReplay(token)"));
    check("D4 minted link is no longer the raw API path",
        !view.includes("/api/replays/share/${token}"));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
