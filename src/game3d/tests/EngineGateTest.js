import { readFile } from "node:fs/promises";
import { createEngineGate } from "../engineGate.js";

// ============================================================
// ENGINE GATE (Wave 9) - sign-in must not download the engine
// ============================================================
//
// boot() used to start three/Rapier (~1.3 MB gzip) immediately,
// in parallel with the sign-in form. The gate defers that to
// lobby-idle or first need. These checks pin the timing rules
// behaviourally (injected start/idle) and the main3d wiring
// structurally, the same split BundleSplitTest uses: a future
// "just start it in boot again" must fail here, not silently
// put the physics engine back on the sign-in screen.
//
// Run: node src/game3d/tests/EngineGateTest.js

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

console.log("\nENGINE GATE\n");

// A gate whose idle callback the test fires by hand.
function harness({ canStart = () => true, fail = false } = {}) {
    let starts = 0;
    let idleRun = null;
    const gate = createEngineGate({
        start: async () => {
            starts += 1;
            if (fail) throw new Error("chunk failed");
        },
        canStart,
        scheduleIdle: (run) => { idleRun = run; }
    });
    return {
        gate,
        starts: () => starts,
        fireIdle: () => { const run = idleRun; idleRun = null; if (run) run(); },
        idleQueued: () => idleRun !== null
    };
}

section("A. nothing starts until the lobby or a need");

{
    const h = harness();
    check("A1 a fresh gate has not started", !h.gate.started);
    check("A2 schedule() queues idle, starts nothing yet",
        h.gate.schedule() === true && h.idleQueued() &&
        h.starts() === 0 && !h.gate.started);
    check("A3 a second schedule() while queued is a no-op",
        h.gate.schedule() === false);
    h.fireIdle();
    await h.gate.ready;
    check("A4 idle fire starts the engine exactly once",
        h.starts() === 1 && h.gate.started);
    check("A5 schedule() after start is a no-op",
        h.gate.schedule() === false && h.starts() === 1);
}

section("B. ensure() is immediate, shared and single");

{
    const h = harness();
    const a = h.gate.ensure();
    const b = h.gate.ensure();
    check("B1 concurrent ensure() shares one promise", a === b);
    await a;
    check("B2 ensure() started the engine once", h.starts() === 1);
    await h.gate.ensure();
    check("B3 ensure() after ready starts nothing new",
        h.starts() === 1);
}

{
    // A need arriving while an idle start is queued must not
    // double-start when the idle callback later fires.
    const h = harness();
    h.gate.schedule();
    await h.gate.ensure();
    h.fireIdle();
    await h.gate.ready;
    check("B4 ensure() before idle fire still starts once",
        h.starts() === 1);
}

section("C. a scheduled start never lands on sign-in");

{
    let signedIn = true;
    const h = harness({ canStart: () => signedIn });
    h.gate.schedule();
    signedIn = false; // signed back out before idle fired
    h.fireIdle();
    check("C1 idle fire while signed out starts nothing",
        h.starts() === 0 && !h.gate.started);
    check("C2 the skip is not latched - next lobby reschedules",
        h.gate.schedule() === true);
    signedIn = true;
    h.fireIdle();
    await h.gate.ready;
    check("C3 rescheduled idle start then runs", h.starts() === 1);
}

section("D. failure resolves, never rejects the waiters");

{
    const h = harness({ fail: true });
    let rejected = false;
    await h.gate.ensure().catch(() => { rejected = true; });
    check("D1 a failed start resolves ensure() either way",
        !rejected && h.starts() === 1);
    check("D2 a failed start is not retried behind the waiters",
        h.gate.schedule() === false);
}

section("E. main3d wiring: boot does not start, entries ensure");

const read = (relative) => readFile(
    new URL(relative, import.meta.url), "utf8");
const mainSrc = (await read("../main3d.js"))
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
const bootSrc = mainSrc.slice(
    mainSrc.indexOf("async function boot()"));

{
    check("E1 boot() never calls startEngine directly",
        !/startEngine\(container\)/.test(bootSrc),
        "boot starting the engine puts it back on sign-in");
    check("E2 boot() records the container for the gate",
        /engineContainer = container;/.test(bootSrc));
    check("E3 the gate is the only startEngine caller",
        (mainSrc.match(/startEngine\(/g) || []).length === 2 &&
        /start: \(\) => startEngine\(engineContainer\)/.test(mainSrc),
        "definition + gate, nothing else");
    check("E4 showing the lobby schedules the idle start",
        /if \(name === VIEW\.LOBBY\) \{[\s\S]{0,300}engineGate\.schedule\(\);/
            .test(mainSrc));
    check("E5 the scheduled start re-checks sign-in at fire time",
        /canStart: \(\) => !viewState \|\|\s*viewState\.getCurrentView\(\) !== VIEW\.LOGIN/
            .test(mainSrc));
    check("E6 practice waits on ensureEngine with a loading line",
        /lobbyView\.setStatus\("Setting up the table…"\)[\s\S]{0,200}await ensureEngine\(\);/
            .test(mainSrc));
    check("E7 a bot fill waits on ensureEngine, never refuses cold",
        /async function startBotMatch[\s\S]{0,1600}await ensureEngine\(\);/
            .test(mainSrc));
    check("E8 a network match arrival parks AND triggers the engine",
        /pendingMatchId = matchId;[\s\S]{0,120}ensureEngine\(\);/
            .test(mainSrc));
    check("E9 PLAY ensures the engine before matchmaking",
        /lobbyView\.onPlay = \(entryFee, tier\) => \{[\s\S]{0,400}ensureEngine\(\);[\s\S]{0,400}shell\.startMatchmaking/
            .test(mainSrc));
    check("E10 watch taps wait once instead of refusing cold",
        /requestWatch\(friend, true\)/.test(mainSrc) &&
        /requestWatchMatch\(match, true\)/.test(mainSrc));
    check("E11 sign-in path itself never ensures the engine",
        !/loginView[\s\S]{0,200}ensureEngine/.test(
            mainSrc.slice(mainSrc.indexOf("const loginView"),
                mainSrc.indexOf("const loginView") + 400)));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
