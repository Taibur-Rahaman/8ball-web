// Run: node server/tests/ChildShutdownLifecycleTest.js
//
// ============================================================
// CP534X.30: GRACEFUL CHILD SHUTDOWN, PROVED OFFLINE
// ============================================================
//
// stopChild() sends SIGKILL: a child's own shutdown - the server's
// stopServer({ closePool: true }) - never runs, and on Windows
// child.kill("SIGTERM") is no different. shutdownChild() asks over the
// child's private IPC channel instead (gracefulShutdownPreload.js emits
// SIGTERM in-process, so the application's OWN handler runs), waits a
// bounded time, and only then falls back to a bounded SIGKILL.
//
// Real child processes throughout; the production entry itself in P,
// on the CP534X.26C in-process stand-in database. No PostgreSQL, no
// external host, loopback only.

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
    GRACEFUL_STDIO,
    poolClosedAtExit,
    readShutdownRecord,
    reserveEphemeralPort,
    shutdownChild,
    stopChild,
    waitForChildListening,
    withGracefulShutdown
} from "./support/childServer.js";
import {
    createEvidenceDir,
    judgeNetworkEvidence,
    readNetworkEvidence,
    removeEvidenceDir,
    summariseNetworkEvidence,
    withNetworkEvidence
} from "./support/networkEvidence.js";
import { SEVERED_CONNECTION } from "./support/disposableDatabase.js";
import { maskSource } from "./support/scratchLifecycleAudit.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const INJECT = pathToFileURL(path.join(HERE, "support", "injectRejectingDatabase.js")).href;
const DATABASE_URL = pathToFileURL(path.join(ROOT, "server", "config", "database.js")).href;

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }
}

const section = (title) => console.log(`\n  -- ${title} --`);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

console.log("\nCHILD SHUTDOWN LIFECYCLE - CP534X.30\n");

const SCRIPTS = fs.mkdtempSync(path.join(os.tmpdir(), "8ball-shutdown-children-"));
const scripts = {
    // A well-behaved child: an HTTP server, a timer, a connection, and
    // the APPLICATION's database module (the stand-in, injected) - its
    // SIGTERM handler closes all of them, so it exits by itself.
    "graceful.mjs": `import http from "node:http";
import net from "node:net";
const pool = (await import(process.argv[2])).default;
const server = http.createServer(() => {}).listen(0, "127.0.0.1");
const timer = setInterval(() => {}, 1000);
const port = Number(process.argv[3]);
if (port) await new Promise((r) => { const s = net.connect({ host: "127.0.0.1", port }); s.on("connect", () => s.end()); s.on("close", r); s.on("error", r); });
process.on("SIGTERM", async () => {
    clearInterval(timer);
    await new Promise((r) => server.close(r));
    await pool.end();
    process.exitCode = 0;
});
console.log("READY");
`,
    // Ignores the request: its handler does nothing, its timer runs on.
    "stubborn.mjs": `const timer = setInterval(() => {}, 1000);
process.on("SIGTERM", () => { /* refuses to stop */ });
console.log("READY");
`,
    // Installs no handler at all.
    "nohandler.mjs": `setInterval(() => {}, 1000);\nconsole.log("READY");\n`,
    // Its cleanup FAILS: it still exits, but with code 1.
    "failing.mjs": `const timer = setInterval(() => {}, 1000);
process.on("SIGTERM", async () => {
    clearInterval(timer);
    try { throw new Error("cleanup failed"); }
    catch { process.exitCode = 1; }
});
console.log("READY");
`,
    "quick.mjs": `process.exit(0);\n`,
    // Starts two grandchildren - one ordinary, one DETACHED - and shuts
    // down WITHOUT stopping either.
    "tree.mjs": `import { spawn } from "node:child_process";
const idle = ["-e", "setInterval(() => {}, 1000)"];
const plain = spawn(process.execPath, idle, { stdio: "ignore" });
const detached = spawn(process.execPath, idle, { stdio: "ignore", detached: true, windowsHide: true });
plain.unref();
detached.unref();
const timer = setInterval(() => {}, 1000);
process.on("SIGTERM", () => { clearInterval(timer); process.exitCode = 0; });
console.log("GRANDCHILD " + plain.pid + " DETACHED " + detached.pid);
console.log("READY");
`
};
for (const [name, source] of Object.entries(scripts)) {
    fs.writeFileSync(path.join(SCRIPTS, name), source, { flag: "wx" });
}

const listener = net.createServer((s) => { s.resume(); s.on("error", () => {}); });
await new Promise((r) => listener.listen(0, "127.0.0.1", r));
const ALLOWED = listener.address().port;

const BASE_ENV = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot };
const children = [];
const dirs = [];
const extraPids = [];

/** Starts `script` instrumented for shutdown (and evidence); resolves once READY. */
const start = async (script, args = [], { ipc = true, inject = false } = {}) => {
    const dir = createEvidenceDir("8ball-shutdown-");
    dirs.push(dir);
    let env = withGracefulShutdown(withNetworkEvidence({ ...BASE_ENV }, { dir, role: script }), { dir });
    if (inject) env = { ...env, NODE_OPTIONS: `${env.NODE_OPTIONS} --import=${INJECT}` };
    const child = spawn(process.execPath, [path.join(SCRIPTS, script), ...args.map(String)],
        { cwd: ROOT, env, stdio: ipc ? GRACEFUL_STDIO : ["ignore", "pipe", "pipe"] });
    children.push(child);
    const handle = { child, dir, stdout: "", stderr: "" };
    child.stdout.on("data", (d) => { handle.stdout += d; });
    child.stderr.on("data", (d) => { handle.stderr += d; });
    handle.exited = new Promise((r) => child.on("exit", (code, signal) => r({ code, signal })));
    for (let i = 0; i < 200 && !/READY/.test(handle.stdout) && child.exitCode === null; i += 1) {
        await new Promise((r) => setTimeout(r, 25));
    }
    return handle;
};

try {

    // ========================================================
    section("A. graceful: the child's own handler runs, and it exits by itself");
    // ========================================================
    const a = await start("graceful.mjs", [DATABASE_URL, ALLOWED], { inject: true });
    const aStop = await shutdownChild(a.child, { graceMs: 10_000 });
    const aRecord = readShutdownRecord(a.dir, a.child.pid);
    check("A1 the request was SENT and the child exited by itself - code 0, " +
        "no signal, not forced, within the grace period",
        aStop.requested && aStop.graceful && !aStop.forced && !aStop.timedOut &&
            aStop.exitCode === 0 && aStop.signal === null && aStop.stopped,
        JSON.stringify(aStop));
    check("A2 the child RECORDED the request, found its SIGTERM handler, and " +
        "exited after it ran",
        aRecord.problems.length === 0 && aRecord.requested &&
            aRecord.requested.sigtermListeners >= 1 &&
            aRecord.exit && aRecord.exit.code === 0 && aRecord.exit.requested === true,
        JSON.stringify(aRecord));
    check("A3 the application's database module (here the stand-in) was the " +
        "pool snapshotted at exit, and it had ENDED with no client left - " +
        "the mechanism, not a claim about PostgreSQL",
        aRecord.database === "stand-in" && poolClosedAtExit(aRecord),
        JSON.stringify(aRecord.exit && aRecord.exit.pool));
    check("A4 the preload wrote nothing to stdout",
        a.stdout.trim() === "READY", JSON.stringify(a.stdout));

    // ========================================================
    section("B. timeout: no exit in time, then a bounded SIGKILL fallback");
    // ========================================================
    const b = await start("stubborn.mjs");
    const t0 = Date.now();
    const bStop = await shutdownChild(b.child, { graceMs: 800, killMs: 5000 });
    const bMs = Date.now() - t0;
    check("B1 a child that ignores the request is detected as TIMED OUT, then " +
        "force-killed, and the parent waited for its ACTUAL exit",
        bStop.requested && bStop.timedOut && bStop.forced && !bStop.graceful &&
            bStop.stopped && bStop.signal === "SIGKILL" && !alive(b.child.pid) &&
            /no exit within 800ms/.test(bStop.reason),
        JSON.stringify(bStop));
    check("B2 and the whole thing was bounded - grace plus kill, not a hang",
        bMs >= 800 && bMs < 800 + 5000 + 2000, `${bMs}ms`);
    const n = await start("nohandler.mjs");
    const nStop = await shutdownChild(n.child, { graceMs: 600 });
    const nRecord = readShutdownRecord(n.dir, n.child.pid);
    check("B3 a child with NO SIGTERM handler records that, is never reported " +
        "graceful, and is force-killed after the grace period",
        nStop.forced && !nStop.graceful && nStop.stopped &&
            nRecord.events.some((e) => e.kind === "no-handler"),
        JSON.stringify({ nStop, kinds: nRecord.events.map((e) => e.kind) }));

    // ========================================================
    section("C. an already-exited child: idempotent, no signal");
    // ========================================================
    const c = await start("quick.mjs");
    const cExit = await c.exited;
    const cFirst = await shutdownChild(c.child);
    const cSecond = await shutdownChild(c.child);
    check("C1 an exited child is reported as such - its own exit kept, nothing " +
        "requested, nothing forced - and a second call returns the same",
        cExit.code === 0 && cFirst.alreadyExited && !cFirst.requested &&
            !cFirst.forced && cFirst.exitCode === 0 && cFirst.stopped &&
            JSON.stringify(cFirst) === JSON.stringify(cSecond),
        JSON.stringify({ cFirst, cSecond }));

    // ========================================================
    section("D. a cleanup failure is visible");
    // ========================================================
    const d = await start("failing.mjs");
    const dStop = await shutdownChild(d.child, { graceMs: 10_000 });
    check("D1 a child whose cleanup fails exits by itself with code 1 - reported " +
        "as NOT graceful, with the reason, and never force-killed",
        dStop.requested && !dStop.graceful && !dStop.forced && dStop.stopped &&
            dStop.exitCode === 1 && /exited with code 1/.test(dStop.reason),
        JSON.stringify(dStop));
    const ni = await start("nohandler.mjs", [], { ipc: false });
    const niStop = await shutdownChild(ni.child, { graceMs: 600 });
    check("D2 a child with NO IPC channel cannot be asked - that is reported, " +
        "and it is force-killed at once, never called graceful",
        !niStop.requested && niStop.forced && !niStop.graceful && niStop.stopped &&
            /no IPC channel/.test(niStop.reason),
        JSON.stringify(niStop));
    const missing = path.join(os.tmpdir(), `8ball-no-such-shutdown-dir-${process.pid}-${Date.now()}`);
    const brokenEnv = { ...withGracefulShutdown({ ...BASE_ENV }, { dir: SCRIPTS }),
        TEST_GRACEFUL_SHUTDOWN_DIR: missing };
    const broken = spawn(process.execPath, [path.join(SCRIPTS, "quick.mjs")],
        { cwd: ROOT, env: brokenEnv, stdio: GRACEFUL_STDIO });
    children.push(broken);
    let brokenErr = "";
    broken.stderr.on("data", (x) => { brokenErr += x; });
    const brokenExit = await new Promise((r) => broken.on("exit", (code) => r(code)));
    check("D3 a shutdown preload that cannot open its record stops the child " +
        "from starting (fail-closed)",
        brokenExit !== 0 && /ENOENT|no such file/i.test(brokenErr), `exit=${brokenExit}`);

    // ========================================================
    section("E. CP534X.29 network evidence survives both endings");
    // ========================================================
    const aEv = readNetworkEvidence(a.dir);
    const aSum = summariseNetworkEvidence(aEv).find((s) => s.pid === a.child.pid) || {};
    const bSum = summariseNetworkEvidence(readNetworkEvidence(b.dir))
        .find((s) => s.pid === b.child.pid) || {};
    check("E1 a graceful shutdown still leaves the full network record - its " +
        "connection AND a normal exit record",
        (aSum.connects || []).includes(`127.0.0.1:${ALLOWED}`) && aSum.exit === 0 &&
            judgeNetworkEvidence(aEv, { expected: [{ pid: a.child.pid, role: "graceful.mjs" }],
                allowedPorts: [ALLOWED] }).ok,
        JSON.stringify(aSum));
    check("E2 a forced one keeps what was written before the kill, and has no " +
        "exit record - it did not exit normally",
        bSum.exit === null && bSum.role === "stubborn.mjs", JSON.stringify(bSum));
    const evFile = path.join(a.dir, `evidence-${a.child.pid}.jsonl`);
    fs.appendFileSync(evFile, "{this is not json\n");
    check("E3 malformed evidence FAILS the verdict - it is never skipped",
        !judgeNetworkEvidence(readNetworkEvidence(a.dir),
            { expected: [{ pid: a.child.pid, role: "graceful.mjs" }],
              allowedPorts: [ALLOWED] }).ok);

    // ========================================================
    section("F. the process tree: what shutdownChild does NOT do");
    // ========================================================
    // What happens to descendants is the PLATFORM's doing, not
    // shutdownChild's: on Windows, libuv puts a Node process's ordinary
    // children in a job object that is closed when that process exits, so
    // they are terminated with it; a DETACHED child is outside it. On
    // POSIX neither is killed - both are orphaned. Measured, not assumed.
    const t = await start("tree.mjs");
    const ids = /GRANDCHILD (\d+) DETACHED (\d+)/.exec(t.stdout) || [];
    const plainPid = Number(ids[1]);
    const detachedPid = Number(ids[2]);
    for (const pid of [plainPid, detachedPid]) if (pid) extraPids.push(pid);
    const bothAliveBefore = plainPid > 0 && detachedPid > 0 && alive(plainPid) && alive(detachedPid);
    const tStop = await shutdownChild(t.child, { graceMs: 10_000 });
    await new Promise((r) => setTimeout(r, 300));
    const plainAfter = alive(plainPid);
    const detachedAfter = alive(detachedPid);
    const expectedPlain = process.platform !== "win32";
    console.log(`        platform ${process.platform}: ordinary grandchild ` +
        `${plainAfter ? "SURVIVED" : "was terminated with its parent"}; detached ` +
        `grandchild ${detachedAfter ? "SURVIVED" : "was terminated"}`);
    check("F1 the child shuts down gracefully, and shutdownChild's result claims " +
        "NOTHING about descendants - what happened to them is measured: the " +
        `ordinary grandchild ${expectedPlain ? "survives (POSIX)" : "dies with its parent (Windows job object)"}, ` +
        "the DETACHED one survives on every platform",
        tStop.graceful && bothAliveBefore && !("descendants" in tStop) &&
            plainAfter === expectedPlain && detachedAfter === true,
        JSON.stringify({ tStop, plainPid, detachedPid, bothAliveBefore, plainAfter, detachedAfter }));
    for (const pid of [plainPid, detachedPid]) {
        if (pid && alive(pid)) {
            try { process.kill(pid, "SIGKILL"); } catch { /* checked below */ }
        }
    }
    for (let i = 0; i < 100 && (alive(plainPid) || alive(detachedPid)); i += 1) {
        await new Promise((r) => setTimeout(r, 50));
    }
    check("F2 every surviving descendant is then stopped EXPLICITLY by its pid, " +
        "and is gone - no test process is left behind",
        !alive(plainPid) && !alive(detachedPid));

    // ========================================================
    section("P. the REAL production entry, on the in-process stand-in database");
    // ========================================================
    const port = await reserveEphemeralPort();
    const pDir = createEvidenceDir("8ball-shutdown-");
    dirs.push(pDir);
    let pEnv = withNetworkEvidence({ ...BASE_ENV, ...SEVERED_CONNECTION, PORT: String(port) },
        { dir: pDir, role: "production-entry" });
    pEnv = { ...pEnv, NODE_OPTIONS: `${pEnv.NODE_OPTIONS} --import=${INJECT}` };
    pEnv = withGracefulShutdown(pEnv, { dir: pDir });
    const prod = spawn(process.execPath, [path.join(ROOT, "server", "start-production.js")],
        { cwd: ROOT, env: pEnv, stdio: GRACEFUL_STDIO });
    children.push(prod);
    let prodLog = "";
    prod.stdout.on("data", (x) => { prodLog += x; });
    prod.stderr.on("data", (x) => { prodLog += x; });
    const listening = await waitForChildListening(prod, port, { timeoutMs: 25_000 });
    const pStop = await shutdownChild(prod, { graceMs: 15_000 });
    const pRecord = readShutdownRecord(pDir, prod.pid);
    const pEv = readNetworkEvidence(pDir);
    check("P1 npm start's entry point listens, and on the request runs ITS OWN " +
        "shutdown - '[shutdown] SIGTERM received ... complete.' - and exits by " +
        "itself with code 0",
        listening.ok && pStop.graceful && pStop.exitCode === 0 && !pStop.forced &&
            /\[shutdown\] SIGTERM received/.test(prodLog) && /\[shutdown\] complete\./.test(prodLog),
        JSON.stringify({ listening: listening.ok, pStop }));
    check("P2 its application pool - stopServer({ closePool: true }) ended it - " +
        "had ENDED with no client left at exit (the in-process stand-in here; " +
        "a real PostgreSQL pool only in a database run)",
        pRecord.database === "stand-in" && poolClosedAtExit(pRecord),
        JSON.stringify(pRecord.exit));
    check("P3 and its network evidence shows NO connection and NO lookup by " +
        "name, and a normal exit record",
        judgeNetworkEvidence(pEv, { expected: [{ pid: prod.pid, role: "production-entry" }],
            allowedPorts: [] }).ok &&
            (summariseNetworkEvidence(pEv).find((s) => s.pid === prod.pid) || {}).exit === 0,
        JSON.stringify(summariseNetworkEvidence(pEv)));

    // ========================================================
    section("G. ProductionSecurityGateTest: graceful, then pools, then the drop");
    // ========================================================
    const PSG = fs.readFileSync(path.join(ROOT, "server/tests/ProductionSecurityGateTest.js"), "utf8");
    const wired = (src) => {
        const code = maskSource(src);
        const fin = code.lastIndexOf("} finally {");
        const steps = code.indexOf("await runTeardownSteps([", fin);
        const stopAt = code.indexOf("shutdownChild(child)", steps);
        const endDb = code.indexOf("endPool(db)", steps);
        const endApp = code.indexOf("endPool(appPool)", steps);
        const drop = code.indexOf("cleanupScratchDatabase(scratch)", steps);
        return /env: bootSpawnEnv, stdio: GRACEFUL_STDIO/.test(code) &&
            /env: refuseSpawnEnv, stdio: GRACEFUL_STDIO/.test(code) &&
            /const bootSpawnEnv = withGracefulShutdown\(bootEnv, \{ dir: evidenceDir \}\);/.test(code) &&
            /const refuseSpawnEnv = withGracefulShutdown\(refuseEnv, \{ dir: evidenceDir \}\);/.test(code) &&
            /const stopped = await shutdownChild\(serverChild\);/.test(code) &&
            /check\("F5b /.test(src) && /check\("F5c /.test(src) && /check\("G12c /.test(src) &&
            /poolClosedAtExit\(serverRecord\)/.test(code) &&
            /poolClosedAtExit\(g12Record\)/.test(code) &&
            !/\bstopChild\(/.test(code.slice(code.indexOf("const bootSpawnEnv"))) &&
            fin > 0 && steps > fin && stopAt > steps && endDb > stopAt &&
            endApp > endDb && drop > endApp;
    };
    const mutants = {
        "the server still force-killed": PSG.replace(
            "const stopped = await shutdownChild(serverChild);",
            "const stopped = await stopChild(serverChild);"),
        "the server spawned without IPC": PSG.replace(
            "env: bootSpawnEnv, stdio: GRACEFUL_STDIO", "env: bootSpawnEnv"),
        "the G12 child not asked gracefully": PSG.replace(
            "const refuseSpawnEnv = withGracefulShutdown(refuseEnv, { dir: evidenceDir });",
            "const refuseSpawnEnv = refuseEnv;"),
        "pool closure no longer checked": PSG.replace(
            "poolClosedAtExit(serverRecord)", "true"),
        "the drop moved ahead of the pools": (() => {
            const fin = PSG.lastIndexOf("} finally {");
            const a = PSG.indexOf("            { name: \"end the test pool\"", fin);
            const dropStart = PSG.indexOf("            {\n                name: \"drop the scratch database\"", fin);
            const dropEnd = PSG.indexOf("            }\n        ]);", dropStart);
            if (a < 0 || dropStart < 0 || dropEnd < 0) return PSG;
            const dropBlock = PSG.slice(dropStart, dropEnd + "            }\n".length);
            const without = PSG.slice(0, dropStart).replace(/,\n$/, "\n") + PSG.slice(dropEnd + "            }\n".length);
            return without.slice(0, a) + dropBlock.replace(/\n$/, ",\n") + without.slice(a);
        })()
    };
    const outcome = Object.entries(mutants).map(([name, src]) =>
        ({ name, applied: src !== PSG, refused: src !== PSG && wired(src) === false }));
    check("G1 ProductionSecurityGateTest starts BOTH production-server children " +
        "with IPC and the shutdown preload, shuts them down gracefully, checks " +
        "graceful exit and the application pool's closure (F5b/F5c/G12c), and " +
        "its teardown stops children, then ends the pools, then drops",
        wired(PSG));
    check("G2 ...and that contract BITES on a server still force-killed, spawned " +
        "without IPC, a G12 child not asked, the pool check removed, and the drop " +
        "moved ahead of the pools",
        outcome.every((o) => o.applied && o.refused), JSON.stringify(outcome));

} catch (error) {
    failed += 1;
    console.log(`\n  FATAL  ${error.stack}`);
} finally {

    // ========================================================
    section("Z. cleanup");
    // ========================================================
    for (const child of children) {
        if (child.exitCode === null && child.signalCode === null) {
            await stopChild(child);
        }
    }
    for (const pid of extraPids) {
        try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
    }
    await new Promise((r) => listener.close(r));
    await new Promise((r) => setTimeout(r, 200));
    const left = [...children.map((c) => c.pid), ...extraPids].filter(alive);
    const removed = dirs.every((dir) => removeEvidenceDir(dir));
    let scriptsRemoved = false;
    try {
        fs.rmSync(SCRIPTS, { recursive: true, force: true });
        scriptsRemoved = !fs.existsSync(SCRIPTS);
    } catch { scriptsRemoved = false; }
    check("Z1 no child or grandchild is still alive, and every record directory " +
        "and child script was removed",
        left.length === 0 && removed && scriptsRemoved,
        JSON.stringify({ left, removed, scriptsRemoved }));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
