// ============================================================
// SERVER ENGLISH AUTHORITY
// ============================================================
//
// CP30 Phase 2B: does a validated cue-tip offset actually reach
// the server's own physics, and nothing else?
//
// ---- WHAT THIS IS GUARDING ----
// English travelled a long way before it did anything. The
// adapter has put englishX/englishY on the wire since it was
// written; the shot handler dropped them; beginShot() broadcast
// hard-coded zeroes; the simulation never set them. Phase 2A
// started validating them. None of that made a draw shot draw.
//
// So the assertions here are about PROPAGATION, and they are
// deliberately end-to-end: a real PoolMatchState, holding a real
// ServerPoolSimulation, holding the real GameplayScene the
// browser renders with. Setting englishX on a test controller and
// calling executeShot() would pass while every link in the chain
// was still broken, which is exactly the bug being fixed - so
// nothing here does that.
//
// ---- WHAT IS DELIBERATELY NOT ASSERTED ----
// Not the spin NUMBERS. CueStrikeTest owns the strike model and
// checks |omega|/|v| against the closed form at 1e-9. Repeating
// those figures here would give two places to update and one of
// them would rot. What matters at this layer is that the value
// arrives, arrives intact, points the way the geometry requires,
// and does not survive into the next shot.
//
// ---- THE ONE THING THAT MUST NEVER APPEAR ----
// A raw angular velocity from the network. A tip offset is
// bounded by the ball's own geometry; omega is not. K asserts its
// absence so it cannot be added quietly.
//
// Run: node server/tests/ServerEnglishAuthorityTest.js

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

import * as THREE from "three";

import PoolMatchState, {
    SHOT_REJECT
} from "../game/PoolMatchState.js";

import GameplayScene
    from "../../src/game3d/gameplay/GameplayScene.js";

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

const f = (n, d = 4) => (Number.isFinite(n) ? n.toFixed(d) : "n/a");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(HERE, "..");
const REPO_ROOT = path.resolve(SERVER_DIR, "..");

const A = "eng-user-a";
const B = "eng-user-b";

/** Straight up the table, so the side tangent is +x. */
const ALONG_Z = { x: 0, z: 1 };

const SHOT_POWER = 0.35;

let shotSeq = 0;

/** A well-formed shot; english is added by the caller. */
function shotInput(englishX, englishY) {

    shotSeq += 1;

    const input = {
        direction: { x: ALONG_Z.x, z: ALONG_Z.z },
        power: SHOT_POWER,
        clientShotId: `eng-${shotSeq}`
    };

    if (englishX !== undefined) {
        input.englishX = englishX;
    }

    if (englishY !== undefined) {
        input.englishY = englishY;
    }

    return input;

}

/**
 * Records the cue ball's state at the instant the strike lands.
 *
 * The launch state is gone by the time resolveShot() returns -
 * the shot has been simulated to rest. This wraps the REAL
 * ShotController3D.executeShot and snapshots immediately after
 * it, so what is captured is the production strike's own output,
 * not a reconstruction of it. Nothing is stubbed: the original
 * still runs and still owns the result.
 */
function recordLaunches(gameplay) {

    const shot = gameplay.shot;
    const cue = gameplay.rack.cueBall;

    const original = shot.executeShot.bind(shot);

    const launches = [];

    shot.executeShot = function instrumented() {

        // What the controller HELD when it fired - the value that
        // actually reached the strike, whatever put it there.
        const heldX = shot.englishX;
        const heldY = shot.englishY;

        const record = original();

        if (record) {
            launches.push({
                heldX,
                heldY,
                recordX: record.englishX,
                recordY: record.englishY,
                speed: record.speed,
                v: { ...cue.getVelocity() },
                w: { ...cue.getAngularVelocity() }
            });
        }

        return record;

    };

    return launches;

}

/** A live match with a real Rapier simulation, seats [A, B]. */
async function makeMatch(id) {
    return hush(() => PoolMatchState.create(id, [A, B]));
}

/**
 * The FULL authoritative path for one shot:
 * validateShot -> beginShot -> resolveShot -> simulation.
 *
 * Returns the pieces each section needs to assert on. Nothing
 * skips a step, so a break anywhere in the chain shows up here.
 *
 * ---- WHY IT SHOOTS AS whoever's TURN IT IS ----
 * A legal shot that pots nothing passes the turn, so the sections
 * below that take two shots in a row would otherwise get
 * NOT_YOUR_TURN on the second and quietly test nothing. The
 * shooter is read from the match rather than fixed, so the turn
 * order stays the real one; a ball in hand is resolved the same
 * way a client would, because a shot is illegal until it is.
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
        clientShotId: input.clientShotId
    });

    const result = await hush(() => match.resolveShot(
        input.direction,
        input.power,
        verdict.english.x,
        verdict.english.y
    ));

    return { verdict, accepted, result };

}

real.log("\nSERVER ENGLISH AUTHORITY\n");

// ============================================================
section("A. centre shot - the behaviour that must not change");
// ============================================================

{
    const match = await makeMatch("eng-centre");
    const launches = recordLaunches(match.simulation.gameplay);

    // Explicit zeroes, and english omitted entirely: the two ways
    // a centre-ball shot reaches the server. Absent has meant
    // centre-ball since before english was validated, and a client
    // built before the field existed still sends nothing.
    const explicit = await playThrough(match, shotInput(0, 0));
    const absent = await playThrough(
        match, shotInput(undefined, undefined));

    check("A1 an explicit centre-ball shot is accepted",
        explicit.verdict.accepted === true,
        String(explicit.verdict.reason));

    check("A2 a shot with no english fields is accepted",
        absent.verdict.accepted === true,
        String(absent.verdict.reason));

    check("A3 both launch with exactly zero spin",
        launches.length === 2 &&
        launches.every((l) =>
            l.w.x === 0 && l.w.y === 0 && l.w.z === 0),
        JSON.stringify(launches.map((l) => l.w)));

    check("A4 and both still launch with real speed",
        launches.every((l) => l.speed > 0 &&
            Math.hypot(l.v.x, l.v.z) > 0),
        launches.map((l) => f(l.speed, 3)).join(" "));

    check("A5 absent english is resolved to centre, not passed on",
        absent.verdict.english.x === 0 &&
        absent.verdict.english.y === 0);

    match.simulation.dispose();
}

// ============================================================
section("B/C/D/E. the offset reaches the strike, with its sign");
// ============================================================
//
// Signs only, against the mapping CueStrike derives from the
// geometry - not magnitudes, which CueStrikeTest owns. For a ball
// sent along +z the rolling sense is +x, so:
//
//   tip HIGH  -> omega about +x, with the roll   -> follow
//   tip LOW   -> omega about -x, against it      -> draw
//   tip RIGHT -> omega about -y                  -> side
//
// A model that produced plausible numbers on the wrong axis would
// fail every one of these.

{
    const match = await makeMatch("eng-signs");
    const launches = recordLaunches(match.simulation.gameplay);

    const draw = await playThrough(match, shotInput(0, -1));
    const follow = await playThrough(match, shotInput(0, 1));
    const right = await playThrough(match, shotInput(1, 0));
    const left = await playThrough(match, shotInput(-1, 0));

    const [lDraw, lFollow, lRight, lLeft] = launches;

    real.log(
        `\n    draw    w=(${f(lDraw.w.x, 2)}, ${f(lDraw.w.y, 2)}` +
        `, ${f(lDraw.w.z, 2)})\n` +
        `    follow  w=(${f(lFollow.w.x, 2)}, ` +
        `${f(lFollow.w.y, 2)}, ${f(lFollow.w.z, 2)})\n` +
        `    right   w=(${f(lRight.w.x, 2)}, ` +
        `${f(lRight.w.y, 2)}, ${f(lRight.w.z, 2)})\n` +
        `    left    w=(${f(lLeft.w.x, 2)}, ` +
        `${f(lLeft.w.y, 2)}, ${f(lLeft.w.z, 2)})`
    );

    check("B1 DRAW reached the controller as it was validated",
        lDraw.heldY === -1 && lDraw.heldX === 0 &&
        lDraw.recordY === -1,
        `held=(${lDraw.heldX}, ${lDraw.heldY})`);

    check("B2 DRAW launches with backspin - omega about -x",
        lDraw.w.x < 0 && lDraw.v.z > 0,
        `wx ${f(lDraw.w.x, 2)}, vz ${f(lDraw.v.z, 2)}`);

    check("B3 DRAW puts no spin on the vertical axis",
        Math.abs(lDraw.w.y) < 1e-9, `wy ${lDraw.w.y}`);

    check("C1 FOLLOW reached the controller as it was validated",
        lFollow.heldY === 1 && lFollow.heldX === 0);

    check("C2 FOLLOW launches with topspin - omega about +x",
        lFollow.w.x > 0, `wx ${f(lFollow.w.x, 2)}`);

    check("C3 draw and follow are OPPOSITE, not merely different",
        lFollow.w.x === -lDraw.w.x && lDraw.w.x !== 0,
        `${f(lFollow.w.x, 4)} vs ${f(lDraw.w.x, 4)}`);

    check("D1 SIDE reached the controller as it was validated",
        lRight.heldX === 1 && lRight.heldY === 0);

    check("D2 a RIGHT tip spins about -y",
        lRight.w.y < 0, `wy ${f(lRight.w.y, 2)}`);

    check("D3 side english puts no spin on the rolling axis",
        Math.abs(lRight.w.x) < 1e-9 &&
        Math.abs(lRight.w.z) < 1e-9,
        `(${lRight.w.x}, ${lRight.w.z})`);

    check("E1 left and right are exactly mirrored",
        lLeft.w.y === -lRight.w.y && lRight.w.y !== 0,
        `${f(lLeft.w.y, 4)} vs ${f(lRight.w.y, 4)}`);

    check("E2 and neither disturbs the other axes",
        Math.abs(lLeft.w.x) < 1e-9 && Math.abs(lLeft.w.z) < 1e-9);

    // The four shots are the same stroke apart from the tip, so
    // any difference in pace would mean english had leaked into
    // the power path.
    check("E3 the tip offset changed no launch SPEED",
        launches.every((l) =>
            Math.abs(l.speed - launches[0].speed) < 1e-12),
        launches.map((l) => f(l.speed, 6)).join(" "));

    match.simulation.dispose();
}

// ============================================================
section("F/G. end-to-end propagation and the broadcast");
// ============================================================

{
    const match = await makeMatch("eng-e2e");
    const launches = recordLaunches(match.simulation.gameplay);

    const input = shotInput(0.6, 0.8);
    const played = await playThrough(match, input);

    check("F1 the shot was accepted and simulated",
        played.verdict.accepted === true &&
        played.result && !played.result.error,
        played.result ? String(played.result.error) : "no result");

    check("F2 the validated english reached the controller intact",
        launches.length === 1 &&
        launches[0].heldX === 0.6 && launches[0].heldY === 0.8,
        `held=(${launches[0].heldX}, ${launches[0].heldY})`);

    check("F3 no re-normalisation happened on the way through",
        launches[0].heldX === input.englishX &&
        launches[0].heldY === input.englishY,
        "an in-disc value must arrive byte-identical");

    check("F4 and it produced real spin on both expected axes",
        launches[0].w.x > 0 && launches[0].w.y < 0,
        `w=(${f(launches[0].w.x, 2)}, ${f(launches[0].w.y, 2)})`);

    check("G1 the BROADCAST carries the validated english",
        played.accepted.englishX === 0.6 &&
        played.accepted.englishY === 0.8,
        `broadcast=(${played.accepted.englishX}, ` +
        `${played.accepted.englishY})`);

    check("G2 the broadcast is no longer hard-coded to zero",
        played.accepted.englishX !== 0 ||
        played.accepted.englishY !== 0);

    check("G3 the broadcast still carries direction and power",
        played.accepted.power === SHOT_POWER &&
        played.accepted.direction.z === 1);

    // What both clients replay from must be what the server
    // simulated, or the two browsers draw a shot the server never
    // ran.
    check("G4 broadcast english === the english simulated",
        played.accepted.englishX === launches[0].heldX &&
        played.accepted.englishY === launches[0].heldY);

    match.simulation.dispose();
}

// ============================================================
section("H. propagation created no bypass around validation");
// ============================================================

{
    const match = await makeMatch("eng-invalid");
    const launches = recordLaunches(match.simulation.gameplay);

    const hostile = [
        ["H1 far outside the disc", 50, 0],
        ["H2 diagonally outside the disc", 0.8, 0.8],
        ["H3 NaN", NaN, 0],
        ["H4 Infinity", 0, Infinity]
    ];

    for (const [label, ex, ey] of hostile) {

        const verdict = match.validateShot(
            match.currentUserId, shotInput(ex, ey));

        check(`${label} is still rejected`,
            verdict.accepted === false &&
            verdict.reason === SHOT_REJECT.INVALID_ENGLISH,
            JSON.stringify(verdict));

        check(`${label} carries no english to use`,
            verdict.english === undefined,
            "a rejected shot must not hand back a usable value");

    }

    check("H5 nothing hostile was ever simulated",
        launches.length === 0,
        `${launches.length} launches`);

    match.simulation.dispose();
}

// ============================================================
section("I. english does not leak between shots");
// ============================================================
//
// The defect this closes: one GameplayScene serves a whole match,
// and ShotController3D used to keep englishX/englishY across
// reset(). A player who drew once would have kept drawing, and
// the SERVER would have simulated it - an authoritative outcome
// determined by a previous stroke.
//
// Driven through the real lifecycle rather than read from the
// source, because the fix only counts if a second real shot
// actually starts clean.

{
    const match = await makeMatch("eng-leak-a");
    const launches = recordLaunches(match.simulation.gameplay);

    await playThrough(match, shotInput(0, -1));   // draw
    await playThrough(match, shotInput(0, 0));    // then centre

    const [first, second] = launches;

    check("I1 shot 1 drew",
        first.heldY === -1 && first.w.x < 0,
        `wx ${f(first.w.x, 2)}`);

    check("I2 shot 2 held NO english from shot 1",
        second.heldX === 0 && second.heldY === 0,
        `held=(${second.heldX}, ${second.heldY})`);

    check("I3 shot 2 launched with exactly zero spin",
        second.w.x === 0 && second.w.y === 0 && second.w.z === 0,
        `w=(${second.w.x}, ${second.w.y}, ${second.w.z})`);

    match.simulation.dispose();
}

{
    // The reverse order - a clean shot must not stop the next one
    // getting its english, which a too-eager fix would break.
    const match = await makeMatch("eng-leak-b");
    const launches = recordLaunches(match.simulation.gameplay);

    await playThrough(match, shotInput(0, 0));    // centre
    await playThrough(match, shotInput(0, 1));    // then follow

    const [first, second] = launches;

    check("I4 shot 1 was centre-ball",
        first.w.x === 0 && first.w.y === 0 && first.w.z === 0);

    check("I5 shot 2 still received its follow",
        second.heldY === 1 && second.w.x > 0,
        `wx ${f(second.w.x, 2)}`);

    match.simulation.dispose();
}

{
    // And the controller itself is clean once re-armed, which is
    // the state the NEXT shot is set up from.
    const match = await makeMatch("eng-leak-c");

    await playThrough(match, shotInput(-1, 0));

    const shot = match.simulation.gameplay.shot;

    check("I6 the controller re-arms to centre-ball",
        shot.englishX === 0 && shot.englishY === 0,
        `(${shot.englishX}, ${shot.englishY})`);

    check("I7 reset() also still clears the fire lock and power",
        shot.hasFired === false && shot.power === 0,
        "the existing reset contract must survive the fix");

    match.simulation.dispose();
}

// ============================================================
section("J. deterministic replay");
// ============================================================

{
    const signatures = [];

    for (const id of ["eng-det-1", "eng-det-2"]) {

        const match = await makeMatch(id);
        const launches = recordLaunches(match.simulation.gameplay);

        // Same input both times, including the shot id, so the
        // only thing that could differ is the physics.
        await playThrough(match, {
            direction: { x: ALONG_Z.x, z: ALONG_Z.z },
            power: SHOT_POWER,
            englishX: 0.6,
            englishY: -0.8,
            clientShotId: "eng-det-fixed"
        });

        const l = launches[0];

        signatures.push([
            l.v.x, l.v.z, l.w.x, l.w.y, l.w.z
        ].map((n) => n.toFixed(12)).join(","));

        match.simulation.dispose();

    }

    check("J1 the same accepted shot replays identically",
        signatures[0] === signatures[1],
        `${signatures[0]}  vs  ${signatures[1]}`);

    check("J2 and the replayed launch was not trivially zero",
        !/^0\.0+,0\.0+,0\.0+,0\.0+,0\.0+$/.test(signatures[0]),
        signatures[0]);
}

// ============================================================
section("K. no raw angular velocity anywhere in the protocol");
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

    const files = [
        ["server.js", path.join(SERVER_DIR, "server.js")],
        ["PoolMatchState.js",
            path.join(SERVER_DIR, "game", "PoolMatchState.js")],
        ["ServerPoolSimulation.js",
            path.join(SERVER_DIR, "game",
                "ServerPoolSimulation.js")],
        ["PoolNetworkAdapter.js",
            path.join(REPO_ROOT, "src", "game3d", "network",
                "PoolNetworkAdapter.js")]
    ];

    const forbidden =
        /\b(omega|angularVelocity|angVel|spinX|spinY|spinZ)\b/i;

    for (const [label, file] of files) {

        const code = strip(await readFile(file, "utf8"));

        check(`K1 ${label} accepts no raw angular velocity`,
            !forbidden.test(code),
            "spin must be derived from the tip offset, never sent");

    }

    // The strike model must stay the ONE place a tip offset
    // becomes spin. A second copy on the server is how client and
    // server start disagreeing about a draw shot.
    const simCode = await readFile(
        path.join(SERVER_DIR, "game", "ServerPoolSimulation.js"),
        "utf8");

    check("K2 the server does not import CueStrike directly",
        !/from\s+["'][^"']*CueStrike/.test(simCode),
        "it must go through ShotController3D, as GameplayScene does");

    check("K3 nor does it compute a strike of its own",
        !/setAngularVelocity/.test(simCode));

    // ---- WAS: "both sendShot calls send zero english" ----
    //
    // True while the tip-offset UI did not exist, and obsolete the
    // moment it did (CP30 Phase 3B). The property worth keeping is
    // not the zero - it is that the outgoing payload carries the
    // CONTROLLER'S offset and not something invented at the call
    // site, so what the player selected is what the server
    // validates. A literal is now the failure, not the contract.
    const sceneCode = await readFile(
        path.join(REPO_ROOT, "src", "game3d", "gameplay",
            "GameplayScene.js"), "utf8");

    const outgoing = [...sceneCode.matchAll(
        /sendShot\(\{[\s\S]*?\}\)/g)];

    check("K4 both outgoing sendShot calls exist",
        outgoing.length === 2,
        `${outgoing.length} call sites`);

    check("K5 both send the CONTROLLER's english, not a literal",
        outgoing.every((m) =>
            /englishX:\s*this\.shot\.englishX/.test(m[0]) &&
            /englishY:\s*this\.shot\.englishY/.test(m[0])),
        "the payload must carry what the player selected");

    check("K6 neither hard-codes an english value any more",
        outgoing.every((m) =>
            !/english[XY]:\s*-?[0-9]/.test(m[0])),
        "a literal here would silently discard the tip offset");

    // The security property is unchanged and still asserted: a tip
    // offset may leave the client, an angular velocity may not.
    check("K7 no outgoing shot carries a raw angular velocity",
        outgoing.every((m) =>
            !/\b(omega|angularVelocity|angVel|spin[XYZ])\b/i
                .test(m[0])),
        "spin is derived by CueStrike, never transmitted");
}

// ============================================================
section("L. client and server agree on the same broadcast");
// ============================================================
//
// Both sides run ShotController3D over CueStrike - one
// implementation, reached two ways. This drives the CLIENT class
// with the payload the SERVER broadcast and requires the launch
// states to match, which is the property that stops two browsers
// replaying a shot the server never simulated.

{
    const match = await makeMatch("eng-agree");
    const serverLaunches = recordLaunches(match.simulation.gameplay);

    const played = await playThrough(match, shotInput(0, -1));

    const broadcast = played.accepted;

    // A fresh client-side scene, driven from the broadcast.
    const client = await hush(
        () => GameplayScene.create({ scene: new THREE.Scene() }));

    const clientLaunches = recordLaunches(client);

    client.aim.direction
        .set(broadcast.direction.x, 0, broadcast.direction.z)
        .normalize();

    client.shot.englishX = broadcast.englishX;
    client.shot.englishY = broadcast.englishY;

    await hush(() => client.takeShotInstant(broadcast.power));

    const s = serverLaunches[0];
    const c = clientLaunches[0];

    real.log(
        `\n    server w=(${f(s.w.x, 4)}, ${f(s.w.y, 4)}, ` +
        `${f(s.w.z, 4)})\n` +
        `    client w=(${f(c.w.x, 4)}, ${f(c.w.y, 4)}, ` +
        `${f(c.w.z, 4)})`
    );

    check("L1 the client received the server's english",
        c.heldX === broadcast.englishX &&
        c.heldY === broadcast.englishY);

    check("L2 both sides launch the same angular velocity",
        c.w.x === s.w.x && c.w.y === s.w.y && c.w.z === s.w.z,
        `(${c.w.x}, ${c.w.y}, ${c.w.z}) vs ` +
        `(${s.w.x}, ${s.w.y}, ${s.w.z})`);

    check("L3 and the same linear velocity",
        c.v.x === s.v.x && c.v.z === s.v.z);

    check("L4 on a shot that actually had spin to disagree about",
        s.w.x !== 0, `wx ${f(s.w.x, 4)}`);

    client.dispose();
    match.simulation.dispose();
}

real.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
