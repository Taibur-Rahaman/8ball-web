// ============================================================
// SIM WORKER SCAFFOLD TEST - defect sweep 2026-12-15 item 6
// ============================================================
//
// The server simulation steps synchronously on the event
// loop. This suite proves the smallest safe step towards
// offloading it - a flag-gated worker-per-simulation scaffold
// (server/game/simWorker/) that is NOT wired into
// PoolMatchState or server.js - and pins the properties a
// future wiring change will rely on:
//
//   A. the flag is fail-closed: only exactly "true" enables,
//      and the factory refuses to spawn while it is off;
//   B. nothing in production imports the scaffold yet, so
//      the in-process simulation remains the only live path;
//   C. determinism: the same stateful shot sequence run
//      in-process and in the worker produces byte-identical
//      canonical outcomes (result + authoritative state,
//      positions at 9 decimal places) - moving threads must
//      not move a single ball;
//   D. state affinity: the worker's second shot sees the
//      first shot's table, and rulesState/snapshot mirror the
//      in-process simulation after the same sequence;
//   E. the point of the exercise: the main thread's timers
//      keep firing while the worker simulates a break, where
//      the in-process call blocks them for its whole duration;
//   F. failure is loud: requests before create, unknown
//      request types, timeouts and use-after-dispose all
//      reject with the cause, and one rejected request does
//      not poison the next.
//
// Run: node server/tests/SimWorkerScaffoldTest.js

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

import ServerPoolSimulation from "../game/ServerPoolSimulation.js";
import {
    SIM_WORKER_FLAG,
    simWorkerEnabled,
    createSimWorker
} from "../game/simWorker/SimWorkerClient.js";

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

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

// The same stateful script scripts/physics-digest.mjs pins
// PHYSICS-SIM with: a full-power break, then shots that only
// mean anything against the table the previous shot left,
// including english. If the worker lost or reordered state,
// shots 2-4 would diverge even if the break matched.
const SHOT_SCRIPT = Object.freeze([
    { direction: { x: 0, z: 1 }, power: 1.0, englishX: 0, englishY: 0 },
    { direction: { x: 0, z: -1 }, power: 0.18, englishX: 0, englishY: 0 },
    { direction: { x: 0.35, z: 0.94 }, power: 0.55, englishX: 0.6, englishY: 0 },
    { direction: { x: 1, z: 0.1 }, power: 0.75, englishX: 0, englishY: -0.5 }
]);

// Canonical form: sorted keys, numbers at 9 decimal places,
// stats.milliseconds excluded (wall clock is the one field
// that legitimately differs between threads).
function canonical(value) {

    if (typeof value === "number") {
        return Number.isInteger(value)
            ? String(value)
            : value.toFixed(9);
    }

    if (Array.isArray(value)) {
        return "[" + value.map(canonical).join(",") + "]";
    }

    if (value && typeof value === "object") {
        return "{" + Object.keys(value).sort()
            .filter((key) => key !== "milliseconds")
            .map((key) => JSON.stringify(key) + ":" +
                canonical(value[key]))
            .join(",") + "}";
    }

    return JSON.stringify(value);

}

function digestOf(outcomes) {
    return createHash("sha256")
        .update(outcomes.map(canonical).join("\n"))
        .digest("hex");
}

async function rejectsWith(fn, pattern) {
    try {
        await fn();
        return false;
    } catch (error) {
        return pattern.test(error.message);
    }
}

real.log("\nSIM WORKER SCAFFOLD\n");

// ------------------------------------------------------------
section("A. the flag is fail-closed");

check("A1 unset means off",
    simWorkerEnabled({}) === false);
check("A2 exactly \"true\" enables",
    simWorkerEnabled({ [SIM_WORKER_FLAG]: "true" }) === true);
check("A3 synonyms do not enable",
    ["1", "TRUE", "True", "yes", "on", " true", ""].every(
        (v) => simWorkerEnabled({ [SIM_WORKER_FLAG]: v }) === false));
check("A4 factory refuses to spawn while off",
    await rejectsWith(
        () => createSimWorker({ env: {} }),
        /sim worker is disabled/));

// ------------------------------------------------------------
section("B. unwired: production does not import the scaffold");

{
    const offenders = [];

    async function walk(dir) {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== "tests" &&
                    entry.name !== "simWorker" &&
                    entry.name !== "node_modules") {
                    await walk(full);
                }
            } else if (entry.name.endsWith(".js")) {
                const source = await readFile(full, "utf8");
                if (/SimWorkerClient|simWorkerEntry/.test(source)) {
                    offenders.push(path.relative(ROOT, full));
                }
            }
        }
    }

    await walk(path.join(ROOT, "server"));
    await walk(path.join(ROOT, "src"));

    check("B1 no production file imports the sim worker",
        offenders.length === 0, offenders.join(", "));
}

// ------------------------------------------------------------
section("C/D. determinism and state affinity");

const inProcess = await hush(() => ServerPoolSimulation.create());
const worker = createSimWorker({ force: true });

try {

    check("F1 executeShot before create rejects with the cause",
        await rejectsWith(
            () => worker.executeShot({ x: 0, z: 1 }, 0.5),
            /no simulation yet/));

    await hush(() => worker.create());

    check("F2 a second create is refused (one worker, one sim)",
        await rejectsWith(
            () => worker.create(),
            /already owns a simulation/));

    check("F3 unknown request type rejects, chain survives",
        await rejectsWith(
            () => worker._request("noSuchRequest"),
            /unknown sim worker request type/) &&
        (await worker.ping()).pong === true);

    const localOutcomes = [];
    const workerOutcomes = [];

    for (const shot of SHOT_SCRIPT) {

        localOutcomes.push(await hush(() => inProcess.executeShot(
            shot.direction, shot.power,
            shot.englishX, shot.englishY, null)));

        workerOutcomes.push(await hush(() => worker.executeShot(
            shot.direction, shot.power,
            shot.englishX, shot.englishY, null)));

    }

    check("C1 every scripted shot was accepted on both paths",
        localOutcomes.every((o) => o.accepted) &&
        workerOutcomes.every((o) => o.accepted));

    const localDigest = digestOf(localOutcomes);
    const workerDigest = digestOf(workerOutcomes);

    check("C2 worker outcomes are byte-identical to in-process",
        localDigest === workerDigest,
        `local=${localDigest.slice(0, 16)} ` +
        `worker=${workerDigest.slice(0, 16)}`);

    real.log(`       digest ${localDigest.slice(0, 16)}... ` +
        `steps ${localOutcomes.map((o) => o.stats.steps).join("/")}`);

    check("D1 snapshot mirrors the in-process table",
        canonical(await worker.snapshot()) ===
        canonical(inProcess.snapshot()));

    const workerRules = await worker.rulesState();

    check("D2 rulesState mirrors turn/groups/potted state",
        workerRules.currentPlayerId ===
            inProcess.rules.currentPlayerId &&
        canonical(workerRules.pottedBalls) ===
            canonical([...inProcess.rules.pottedBalls]) &&
        canonical(workerRules.players) === canonical(
            inProcess.rules.players.map(
                (p) => ({ id: p.id, group: p.group }))));

    // --------------------------------------------------------
    section("E. the main thread stays responsive");

    // Fresh tables so both paths simulate the same break.
    await hush(() => worker.reset());
    await hush(() => inProcess.reset());

    let localTicks = 0;
    const localTimer = setInterval(() => { localTicks += 1; }, 5);
    const localBreak = await hush(() => inProcess.executeShot(
        { x: 0, z: 1 }, 1.0, 0, 0, null));
    clearInterval(localTimer);

    let workerTicks = 0;
    const workerTimer = setInterval(() => { workerTicks += 1; }, 5);
    const workerBreak = await hush(() => worker.executeShot(
        { x: 0, z: 1 }, 1.0, 0, 0, null));
    clearInterval(workerTimer);

    check("E1 in-process break blocks timers for its duration",
        localTicks === 0, `ticks=${localTicks}`);

    check("E2 worker break lets timers fire throughout",
        workerTicks >= 3, `ticks=${workerTicks}`);

    check("E3 both breaks still agree exactly",
        canonical(localBreak) === canonical(workerBreak));

    real.log(`       break wall time: in-process ` +
        `${localBreak.stats.milliseconds}ms, worker ` +
        `${workerBreak.stats.milliseconds}ms, ` +
        `timer ticks ${localTicks} vs ${workerTicks}`);

} finally {
    await worker.dispose();
    inProcess.dispose();
}

check("F4 use after dispose rejects instead of hanging",
    await rejectsWith(() => worker.ping(), /disposed/));

// ------------------------------------------------------------
section("F. timeout is fatal and attributed");

{
    // 5ms cannot cover Rapier init plus scene construction,
    // so the create request itself times out: the handle must
    // die with the cause named, and stay dead.
    const impatient = createSimWorker({
        force: true, timeoutMs: 5
    });

    check("F5 a wedged request rejects naming the timeout",
        await rejectsWith(
            () => hush(() => impatient.create()),
            /exceeded 5ms/));

    check("F6 the handle stays dead after a timeout",
        await rejectsWith(
            () => impatient.ping(), /exceeded 5ms/));

    await impatient.dispose();
}

real.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
