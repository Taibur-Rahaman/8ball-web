// ============================================================
// CALLED POCKET AUTHORITY
// ============================================================
//
// CP31 Phase 4: the nominated pocket becomes authoritative.
//
// ---- WHAT THIS IS GUARDING ----
// A called pocket decides a GAME, not a trajectory. If a stale
// nomination survived into the next shot, or a client's raw
// payload reached the rules without passing validation, or the
// two browsers replayed different calls, the result would be a
// disputed win in a match played for money.
//
// So the assertions here are about PROPAGATION and ISOLATION,
// end to end: a real PoolMatchState holding a real
// ServerPoolSimulation holding the real GameplayScene the
// browser renders with. Setting rules.currentShot.calledPocket
// directly would pass while every link was broken, which is
// exactly the bug being guarded against - so nothing here does
// that.
//
// ---- THE ONE THING THE CLIENT NEVER DECIDES ----
// Where the 8 ACTUALLY went. The client names a pocket; the
// pocket sensor inside the server's own physics reports what
// happened; GameRules compares them. Section H asserts the
// actual side comes from physics, and M/N assert no client value
// can substitute for it.
//
// Run: node server/tests/CalledPocketAuthorityTest.js

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

import PoolMatchState, {
    SHOT_REJECT
} from "../game/PoolMatchState.js";

let passed = 0;
let failed = 0;

const real = {
    log: console.log, warn: console.warn, error: console.error
};

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        real.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        real.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    real.log(`\n  -- ${t} --`);
}

async function hush(fn) {
    console.log = () => {};
    console.warn = () => {};
    console.error = () => {};
    try {
        return await fn();
    } finally {
        console.log = real.log;
        console.warn = real.warn;
        console.error = real.error;
    }
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(HERE, "..");
const REPO_ROOT = path.resolve(SERVER_DIR, "..");

const A = "call-user-a";
const B = "call-user-b";

const ALONG_Z = { x: 0, z: 1 };

let shotSeq = 0;

function shotInput(calledPocket, englishY = 0) {

    shotSeq += 1;

    const input = {
        direction: { x: ALONG_Z.x, z: ALONG_Z.z },
        power: 0.35,
        englishY,
        clientShotId: `call-${shotSeq}`
    };

    if (calledPocket !== undefined) {
        input.calledPocket = calledPocket;
    }

    return input;

}

/** Records what the CONTROLLER held when the strike fired. */
function recordLaunches(gameplay) {

    const shot = gameplay.shot;
    const cue = gameplay.rack.cueBall;

    const original = shot.executeShot.bind(shot);

    const launches = [];

    shot.executeShot = function instrumented() {

        const heldCall = shot.calledPocket;
        const heldX = shot.englishX;
        const heldY = shot.englishY;

        const record = original();

        if (record) {
            launches.push({
                heldCall,
                heldX,
                heldY,
                recordCall: record.calledPocket,
                v: { ...cue.getVelocity() },
                w: { ...cue.getAngularVelocity() }
            });
        }

        return record;

    };

    return launches;

}

async function makeMatch(id) {
    return hush(() => PoolMatchState.create(id, [A, B]));
}

/**
 * The FULL authoritative path for one shot, exactly as
 * server.js drives it: validate, then use ONLY the canonical
 * verdict for everything downstream.
 */
async function playThrough(match, input) {

    if (match.rules.ballInHand) {
        await hush(() => match.applyPlacement({ x: 0, z: -3.2 }));
    }

    const verdict = match.validateShot(match.currentUserId, input);

    if (!verdict.accepted) {
        return { verdict, accepted: null, result: null };
    }

    const accepted = match.beginShot({
        direction: input.direction,
        power: input.power,
        englishX: verdict.english.x,
        englishY: verdict.english.y,
        calledPocket: verdict.calledPocket,
        clientShotId: input.clientShotId
    });

    const result = await hush(() => match.resolveShot(
        input.direction,
        input.power,
        verdict.english.x,
        verdict.english.y,
        verdict.calledPocket
    ));

    return { verdict, accepted, result };

}

real.log("\nCALLED POCKET AUTHORITY\n");

// ============================================================
section("A/B/C/D. every call survives to the rules");
// ============================================================

{
    const match = await makeMatch("call-null");
    const launches = recordLaunches(match.simulation.gameplay);

    const omitted = await playThrough(match, shotInput(undefined));
    const explicit = await playThrough(match, shotInput(null));

    check("A1 an omitted call is accepted as no call",
        omitted.verdict.accepted === true &&
        omitted.verdict.calledPocket === null,
        JSON.stringify(omitted.verdict.calledPocket));

    check("A2 an explicit null is accepted as no call",
        explicit.verdict.accepted === true &&
        explicit.verdict.calledPocket === null);

    check("A3 both reach the controller as null, not undefined",
        launches.length === 2 &&
        launches.every((l) => l.heldCall === null),
        JSON.stringify(launches.map((l) => l.heldCall)));

    check("A4 and the strike record carries null too",
        launches.every((l) => l.recordCall === null));

    match.simulation.dispose();
}

{
    // B/C/D: every one of the six, end to end.
    const seen = [];
    let allCorrect = true;

    for (let p = 0; p <= 5; p += 1) {

        const match = await makeMatch(`call-p${p}`);
        const launches = recordLaunches(match.simulation.gameplay);

        const played = await playThrough(match, shotInput(p));

        const ok =
            played.verdict.calledPocket === p &&
            launches.length === 1 &&
            launches[0].heldCall === p &&
            match.simulation.gameplay.rules.lastResult
                .calledPocket === p;

        seen.push(`${p}:${ok ? "ok" : "FAIL"}`);

        if (!ok) {
            allCorrect = false;
        }

        match.simulation.dispose();

    }

    check("B1/C1/D1 all six pockets survive validate -> begin -> " +
        "resolve -> simulation -> GameRules",
        allCorrect, seen.join(" "));
}

// ============================================================
section("E. malformed calls never reach the rules");
// ============================================================

{
    const match = await makeMatch("call-bad");
    const launches = recordLaunches(match.simulation.gameplay);

    const hostile = [
        ["E1 out of range", 6],
        ["E2 negative", -1],
        ["E3 decimal", 3.5],
        ["E4 NaN", NaN],
        ["E5 Infinity", Infinity],
        ["E6 numeric string", "3"],
        ["E7 boolean", true],
        ["E8 object", { pocket: 3 }],
        ["E9 array", [3]]
    ];

    for (const [label, value] of hostile) {

        const verdict = match.validateShot(
            match.currentUserId, shotInput(value));

        check(`${label} is refused with INVALID_CALL`,
            verdict.accepted === false &&
            verdict.reason === SHOT_REJECT.INVALID_CALL,
            JSON.stringify(verdict));

    }

    check("E10 and not one of them was simulated",
        launches.length === 0, `${launches.length} launches`);

    match.simulation.dispose();
}

// ============================================================
section("F/G. the call changes nothing about the strike");
// ============================================================

{
    const withCall = await makeMatch("call-strike-a");
    const withoutCall = await makeMatch("call-strike-b");

    const a = recordLaunches(withCall.simulation.gameplay);
    const b = recordLaunches(withoutCall.simulation.gameplay);

    // Same shot, same english, one names a pocket and one does
    // not. A nomination is not a physical quantity and must not
    // touch the launch state.
    await playThrough(withCall, shotInput(4, -1));
    await playThrough(withoutCall, shotInput(undefined, -1));

    check("F1 draw english still reached the strike",
        a[0].heldY === -1 && b[0].heldY === -1 &&
        a[0].w.x < 0 && b[0].w.x < 0,
        `wx ${a[0].w.x} / ${b[0].w.x}`);

    check("F2 and is identical with and without a call",
        a[0].w.x === b[0].w.x && a[0].w.y === b[0].w.y &&
        a[0].w.z === b[0].w.z,
        `(${a[0].w.x}) vs (${b[0].w.x})`);

    check("G1 the call did not alter the linear velocity",
        a[0].v.x === b[0].v.x && a[0].v.z === b[0].v.z,
        `(${a[0].v.x}, ${a[0].v.z}) vs ` +
        `(${b[0].v.x}, ${b[0].v.z})`);

    check("G2 the two shots differ ONLY in the nomination",
        a[0].heldCall === 4 && b[0].heldCall === null);

    withCall.simulation.dispose();
    withoutCall.simulation.dispose();
}

// ============================================================
section("H. the ACTUAL pocket still comes from physics");
// ============================================================

{
    const match = await makeMatch("call-actual");

    // A break, which pots what it pots. Whatever goes down, its
    // pocket must have been recorded by the sensor that fired -
    // nothing in the payload can name it.
    const played = await playThrough(match, shotInput(2));

    const shot = match.simulation.gameplay.rules.lastResult;

    check("H1 the shot resolved authoritatively",
        played.result && !played.result.error,
        played.result ? String(played.result.error) : "no result");

    check("H2 the result carries a per-ball pocket map",
        shot.pocketedIn && typeof shot.pocketedIn === "object",
        JSON.stringify(shot.pocketedIn));

    // Every ball that went down has an index, and every index is
    // one of the six. Derived from the map, never asserted as a
    // literal outcome - a break's pots are not deterministic
    // enough to name.
    const potted = shot.pocketedBalls;

    const allIndexed = potted.every((n) =>
        Number.isInteger(shot.pocketedIn[n]) &&
        shot.pocketedIn[n] >= 0 &&
        shot.pocketedIn[n] <= 5);

    check("H3 every potted ball carries a real pocket index",
        allIndexed,
        `potted=${JSON.stringify(potted)} ` +
        `in=${JSON.stringify(shot.pocketedIn)}`);

    check("H4 the nomination did not become the actual pocket",
        shot.calledPocket === 2,
        "the call is recorded separately from what happened");

    match.simulation.dispose();
}

// ============================================================
section("I/J. the authoritative broadcast");
// ============================================================

{
    const match = await makeMatch("call-broadcast");

    const played = await playThrough(match, shotInput(5));

    check("I1 the broadcast carries the canonical call",
        played.accepted.calledPocket === 5,
        JSON.stringify(played.accepted.calledPocket));

    check("I2 alongside the existing english and direction",
        played.accepted.englishX === 0 &&
        played.accepted.direction.z === 1);

    // The broadcast is one object, emitted to the room, so both
    // clients receive the SAME value by construction. Asserted as
    // the property that matters: it is present and canonical, and
    // equals what the simulation used.
    check("J1 shooter and opponent receive one identical value",
        played.accepted.calledPocket ===
        match.simulation.gameplay.rules.lastResult.calledPocket,
        "the broadcast and the simulation must agree");

    match.simulation.dispose();
}

{
    // A shot with NO call must still broadcast the field, or the
    // clients would keep rendering the previous nomination.
    const match = await makeMatch("call-broadcast-null");

    const played = await playThrough(match, shotInput(undefined));

    check("J2 a shot with no call still broadcasts the field",
        "calledPocket" in played.accepted &&
        played.accepted.calledPocket === null,
        JSON.stringify(played.accepted.calledPocket));

    match.simulation.dispose();
}

// ============================================================
section("K/L. no nomination survives its own shot");
// ============================================================
//
// The leak this phase must not introduce. A stale english bends
// a trajectory; a stale CALL decides a game.

{
    const match = await makeMatch("call-leak-a");
    const launches = recordLaunches(match.simulation.gameplay);

    await playThrough(match, shotInput(3));
    await playThrough(match, shotInput(undefined));

    const [first, second] = launches;

    check("K1 shot 1 was called at pocket 3",
        first.heldCall === 3, String(first.heldCall));

    check("K2 shot 2 held NO nomination from shot 1",
        second.heldCall === null, String(second.heldCall));

    check("K3 and the controller is clean afterwards",
        match.simulation.gameplay.shot.calledPocket === null);

    match.simulation.dispose();
}

{
    // pocket 3 -> pocket 0. Zero is the value a naive `|| null`
    // would swallow, so it is the one worth driving.
    const match = await makeMatch("call-leak-b");
    const launches = recordLaunches(match.simulation.gameplay);

    await playThrough(match, shotInput(3));
    await playThrough(match, shotInput(0));

    check("L1 a later call of pocket 0 is exactly 0, not null",
        launches[1].heldCall === 0 &&
        launches[1].heldCall !== null,
        String(launches[1].heldCall));

    check("L2 and it replaced, rather than accumulated on, the " +
        "previous call",
        launches[0].heldCall === 3 && launches[1].heldCall === 0);

    match.simulation.dispose();
}

{
    // null after non-null, read from the rules rather than the
    // controller, so the whole chain is covered.
    const match = await makeMatch("call-leak-c");

    await playThrough(match, shotInput(1));

    const first =
        match.simulation.gameplay.rules.lastResult.calledPocket;

    await playThrough(match, shotInput(null));

    const second =
        match.simulation.gameplay.rules.lastResult.calledPocket;

    check("L3 the rules saw 1 then null across two shots",
        first === 1 && second === null,
        `${first} then ${second}`);
}

// ============================================================
section("M/N. authority boundaries, at source level");
// ============================================================

{
    const strip = (src) => src
        .split("\n")
        .filter((l) => {
            const t = l.trim();
            return !(t.startsWith("//") || t.startsWith("*") ||
                t.startsWith("/*"));
        })
        .join("\n");

    const serverCode = strip(
        await readFile(path.join(SERVER_DIR, "server.js"), "utf8"));

    const simCode = strip(await readFile(
        path.join(SERVER_DIR, "game", "ServerPoolSimulation.js"),
        "utf8"));

    const stateCode = strip(await readFile(
        path.join(SERVER_DIR, "game", "PoolMatchState.js"), "utf8"));

    // ---- NO SPIN IS COMPUTED SERVER-SIDE ----
    //
    // The server owns the simulation but not the strike model.
    // CueStrike is reached through ShotController3D, exactly as
    // in the browser, so there is one implementation.
    for (const [label, code] of [
        ["M1 server.js", serverCode],
        ["M2 ServerPoolSimulation.js", simCode],
        ["M3 PoolMatchState.js", stateCode]
    ]) {

        check(`${label} computes no angular velocity`,
            !/\b(omega|angularVelocity|angVel|spin[XYZ])\b/i
                .test(code),
            "spin is derived by CueStrike, never here");

    }

    check("M4 the simulation does not import CueStrike directly",
        !/from\s+["'][^"']*CueStrike/.test(simCode),
        "it must go through ShotController3D");

    // ---- THE CANONICAL VALUE, NOT THE RAW REQUEST ----
    //
    // The whole point of validation is that nothing downstream
    // reads `data` again. A behavioural test cannot see the
    // difference when the value happens to be legal, so this is
    // asserted at source.
    check("N1 the handler destructures the verdict, not the " +
        "payload, after validation",
        /const\s*\{\s*english\s*,\s*calledPocket\s*\}\s*=\s*check/
            .test(serverCode),
        "downstream must use check.*, never data.*");

    check("N2 beginShot receives a calledPocket",
        /beginShot\(\{[^}]*calledPocket/s.test(serverCode));

    check("N3 resolveShot receives a calledPocket",
        /resolveShot\([^)]*calledPocket/s.test(serverCode));

    check("N4 no data.calledPocket is read after validation",
        !/data\.calledPocket/.test(serverCode),
        "the raw payload must not be re-read");

    // The client applies the authoritative call for replay, but
    // the verdict is reached on the server. Asserted as an
    // absence of any 8-ball decision in the network layer.
    const sceneCode = strip(await readFile(
        path.join(REPO_ROOT, "src", "game3d", "gameplay",
            "GameplayScene.js"), "utf8"));

    check("N5 the client applies the authoritative call",
        /setCalledPocket\(payload\.calledPocket/.test(sceneCode),
        "both browsers must replay the same nomination");

    check("N6 but decides no 8-ball outcome itself",
        !/_resolveEightBall|EIGHT_BALL_WRONG_POCKET/.test(sceneCode),
        "the verdict belongs to the server's GameRules");
}

real.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
