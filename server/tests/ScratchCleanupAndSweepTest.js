// ============================================================
// SCRATCH CLEANUP, ORPHAN SWEEP AND CHILD PORTS (CP534V)
// ============================================================
//
// A. a created scratch database is registered at once, and a
//    process that ends without a VERIFIED drop exits 1 and names it
// B. the orphan sweep: every refusal, dry run, the second opt-in,
//    revalidation before dropping, forbidden names, failures
// C. the sweep script refuses without the disposable server
// D. child servers: an OS-assigned port, the child's own listening
//    line, and the port freed by stopping it
// E. ProductionSecurityGateTest uses all of D and no fixed port
// F. no suite swallows a drop failure or leaves a create unguarded
//
// ---- NO DATABASE, NO BACKEND ----
// No opt-in is set in this process or any child. Where the helper
// must believe a server is configured, it is given an injected
// configuration object and a pg.Client whose connect/query are
// recorders - in A that happens inside a child process. The only
// real children are a few-line `node -e` listener (D) and the sweep
// script (C), which refuses before connecting.
//
// Run: node server/tests/ScratchCleanupAndSweepTest.js

import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import pg from "pg";

import {
    DISPOSABLE_KEYS,
    DISPOSABLE_OPT_IN,
    disposableOptInAbsent
} from "./support/disposableDatabase.js";
import { CLUSTER_KEYS } from "./support/disposableCluster.js";
import {
    SWEEP_DROP_FLAG,
    SWEEP_DROP_OPT_IN,
    classifyScratchDatabases,
    sweepOrphanedScratchDatabases
} from "./support/orphanSweep.js";
import {
    LISTENING_LINE,
    portIsFree,
    reserveEphemeralPort,
    stopChild,
    waitForChildListening
} from "./support/childServer.js";
import { analyseScratchLifecycle, maskSource } from "./support/scratchLifecycleAudit.js";
import { auditSeamConnections, auditSeamImports } from "./support/seamAudit.js";
import {
    bootstrapCleanup,
    endPool,
    runTeardownSteps
} from "./support/suiteTeardown.js";

for (const key of [...DISPOSABLE_KEYS, ...CLUSTER_KEYS, SWEEP_DROP_OPT_IN]) {
    delete process.env[key];
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const url = (rel) => pathToFileURL(path.join(ROOT, rel)).href;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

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

function section(title) {
    console.log(`\n  -- ${title} --`);
}

/** Runs `node -e <source>` with only what Node needs - no opt-ins. */
function runNode(source, { env = {}, args = [], timeoutMs = 20_000 } = {}) {
    return new Promise((resolve) => {
        const base = {};
        for (const k of ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "TEMP", "TMP"]) {
            if (process.env[k] !== undefined) base[k] = process.env[k];
        }
        const child = spawn(process.execPath,
            [...args.length ? args : ["--input-type=module", "-e", source]],
            { cwd: ROOT, env: { ...base, ...env }, stdio: ["ignore", "pipe", "pipe"] });
        let out = "";
        let err = "";
        child.stdout.on("data", (d) => { out += d; });
        child.stderr.on("data", (d) => { err += d; });
        const timer = setTimeout(() => {
            child.kill("SIGKILL");
            resolve({ code: null, out, err, timedOut: true });
        }, timeoutMs);
        child.on("exit", (code) => {
            clearTimeout(timer);
            resolve({ code, out, err, timedOut: false });
        });
    });
}

// ============================================================
section("A. nothing is left behind silently");
// ============================================================

/** DROP DATABASE statements the mocked child really sent. */
const dropsSent = (run) => (run.out.match(/MOCK-DROP-SENT/g) || []).length;

// A child that patches pg.Client so CREATE/DROP are recorded, not
// sent, and passes the helper an injected configuration object.
const exitNetChild = (afterCreate, { dropFails = false } = {}) => `
    import pg from "pg";
    const DROP_FAILS = ${dropFails ? "true" : "false"};
    const IDENTITY = {
        role_name: "cp534v_role", database_name: "postgres",
        server_port: 55439, cluster_name: "8ball_disposable_cp534v",
        rolsuper: false, rolcreatedb: true,
        databases: ["postgres", "template0", "template1"]
    };
    pg.Client.prototype.connect = async function () {};
    pg.Client.prototype.end = async function () {};
    pg.Client.prototype.query = async function (sql) {
        const text = String(sql);
        // CP534V.2: every DROP actually sent is counted on stdout.
        if (/DROP DATABASE/.test(text)) process.stdout.write("MOCK-DROP-SENT\\n");
        if (/role_name/.test(text)) return { rows: [IDENTITY] };
        // CP44W-R11P/R11Q: createScratchDatabase captures the OID on
        // the creating connection, and dropScratchDatabase re-reads it
        // before termination and again before the DROP. All three go
        // through readDatabaseOid's "SELECT oid::text AS oid FROM
        // pg_database WHERE datname = $1". Matched on the cast so it
        // cannot overlap the existence probe below. Without this the
        // query fell to the catch-all, read as OID_ABSENT, and CREATE
        // threw OWNERSHIP UNVERIFIED before any scenario body ran.
        // One constant OID is correct: confirmOwnedInstance only
        // requires the re-read to EQUAL the recorded value.
        if (/oid::text/.test(text)) return { rows: [{ oid: "16384" }] };
        if (/SELECT 1 FROM pg_database WHERE datname/.test(text)) {
            return { rows: DROP_FAILS ? [{ present: 1 }] : [] };
        }
        return { rows: [] };
    };
    const h = await import(${JSON.stringify(url("server/tests/support/scratchDatabase.js"))});
    const env = {
        ALLOW_DISPOSABLE_TEST_DATABASE: "1",
        TEST_DB_HOST: "127.0.0.1", TEST_DB_PORT: "55439",
        TEST_DB_USER: "cp534v_role", TEST_DB_PASSWORD: "cp534v-only",
        TEST_DB_EXPECTED_CLUSTER_NAME: "8ball_disposable_cp534v",
        DB_NAME: "8ball_no_database_selected"
    };
    const name = "8ball_integration_7_534";
    await h.createScratchDatabase(name, env);
    ${afterCreate}
`;

{
    const left = await runNode(exitNetChild("process.exit(2);"));
    check("A1 a suite that exits after creating, without dropping, " +
        "exits 1 - not the 2 (skip) it asked for",
        left.code === 1, `code=${left.code} ${left.err.slice(0, 200)}`);
    check("A1b ...and names the database it left behind",
        /SCRATCH DATABASE LEFT BEHIND: "8ball_integration_7_534"/.test(left.err));

    const dropped = await runNode(exitNetChild(
        "const r = await h.cleanupScratchDatabase(name, { env }); " +
        "process.exit(r.dropped ? 0 : 5);"));
    check("A2 a verified drop leaves nothing registered - the exit " +
        "code is the suite's own",
        dropped.code === 0 && !/LEFT BEHIND/.test(dropped.err),
        `code=${dropped.code} ${dropped.err.slice(0, 200)}`);
    check("A2b ...after exactly ONE DROP DATABASE was sent",
        dropsSent(dropped) === 1, `drops=${dropsSent(dropped)}`);
    check("A1c a suite that never cleans up sends no DROP at all",
        dropsSent(left) === 0, `drops=${dropsSent(left)}`);

    const thrown = await runNode(exitNetChild(
        "throw new Error('the suite failed after creating');"));
    check("A3 a suite that crashes after creating fails AND names the " +
        "database", thrown.code === 1 && /LEFT BEHIND/.test(thrown.err) &&
            /the suite failed after creating/.test(thrown.err));

    // ---- CP534V.1: the suite's own error survives its cleanup ----

    const ORIGINAL = "try { throw new Error('ORIGINAL assertion failure'); } " +
        "finally { await h.cleanupScratchDatabase(name, { env }); }";

    const cleanOk = await runNode(exitNetChild(ORIGINAL));
    check("A4 a failing suite whose cleanup SUCCEEDS still fails, with " +
        "its own error - cleanup does not turn it into a pass",
        cleanOk.code === 1 &&
            /ORIGINAL assertion failure/.test(cleanOk.err) &&
            /CLEANUP: scratch database dropped/.test(cleanOk.out) &&
            !/LEFT BEHIND/.test(cleanOk.err) && dropsSent(cleanOk) === 1,
        `code=${cleanOk.code} drops=${dropsSent(cleanOk)}`);

    const cleanBad = await runNode(exitNetChild(ORIGINAL, { dropFails: true }));
    check("A5 when the cleanup ALSO fails, both are reported: the " +
        "original error is kept, the failed drop is named, exit 1",
        cleanBad.code === 1 &&
            /ORIGINAL assertion failure/.test(cleanBad.err) &&
            /CLEANUP: FAILED/.test(cleanBad.out) &&
            /LEFT BEHIND/.test(cleanBad.err) &&
            !/CLEANUP: scratch database dropped/.test(cleanBad.out) &&
            dropsSent(cleanBad) === 1,
        `code=${cleanBad.code} drops=${dropsSent(cleanBad)}`);
    check("A5b ...the error that escapes is the ORIGINAL one; the drop " +
        "failure is reported beside it, never in its place",
        /Error: ORIGINAL assertion failure/.test(cleanBad.err) &&
            !/CLEANUP FAILED/.test(cleanBad.err) &&
            /CLEANUP: FAILED - CLEANUP FAILED: .* still exists/.test(cleanBad.out));

    const passingBadDrop = await runNode(exitNetChild(
        "await h.cleanupScratchDatabase(name, { env }); process.exit(0);",
        { dropFails: true }));
    check("A6 a PASSING suite whose drop fails still exits 1 - a failed " +
        "drop is never hidden behind a pass",
        passingBadDrop.code === 1 && /LEFT BEHIND/.test(passingBadDrop.err),
        `code=${passingBadDrop.code}`);

    const twice = await runNode(exitNetChild(
        "await h.cleanupScratchDatabase(name, { env }); " +
        "const r = await h.cleanupScratchDatabase(name, { env }); " +
        "process.exit(r.repeated ? 0 : 7);"));
    check("A7 a repeated cleanup reports the drop once and is marked " +
        "repeated", twice.code === 0 &&
            (twice.out.match(/CLEANUP: scratch database dropped/g) || [])
                .length === 1 && dropsSent(twice) === 1,
        `code=${twice.code} drops=${dropsSent(twice)}`);
}

// ============================================================
section("B. the orphan sweep");
// ============================================================

const NOW = 1_800_000_000_000;
const OLD = NOW - 3 * 60 * 60 * 1000;
const scratchAt = (ts, pid = 4242) => `8ball_integration_${pid}_${ts}`;

const ROWS = [
    { name: "postgres", is_template: false, connections: 0 },
    { name: "template1", is_template: true, connections: 0 },
    { name: scratchAt(OLD), is_template: false, connections: 0 },
    { name: scratchAt(OLD, 4243), is_template: false, connections: 2 },
    { name: scratchAt(NOW - 60_000), is_template: false, connections: 0 },
    { name: scratchAt(NOW + 86_400_000), is_template: false, connections: 0 },
    { name: "8ball_integration_" + "x_1", is_template: false, connections: 0 },
    { name: scratchAt(OLD) + "_copy", is_template: false, connections: 0 },
    { name: "pool" + "_platform", is_template: false, connections: 0 },
    { name: scratchAt(OLD, 9), is_template: true, connections: 0 }
];

{
    const c = classifyScratchDatabases(ROWS, { now: NOW,
        forbiddenNames: ["pool" + "_platform"] });
    check("B1 only an old, idle, exactly-shaped scratch database is " +
        "eligible", JSON.stringify(c.eligible) ===
            JSON.stringify([scratchAt(OLD)]), JSON.stringify(c.eligible));
    check("B2 a busy one is skipped, with the reason",
        c.skipped.some((s) => s.name === scratchAt(OLD, 4243) &&
            /open connection/.test(s.reason)));
    check("B3 a young one is skipped - it may be a run in progress",
        c.skipped.some((s) => s.name === scratchAt(NOW - 60_000) &&
            /younger than the minimum age/.test(s.reason)));
    check("B4 a timestamp in the future is skipped",
        c.skipped.some((s) => /future/.test(s.reason)));
    check("B5 production, system, template and look-alike names are " +
        "never candidates",
        ["postgres", "template1", "8ball_integration_x_1",
            scratchAt(OLD) + "_copy", "pool" + "_platform", scratchAt(OLD, 9)]
            .every((n) => !c.eligible.includes(n) &&
                !c.skipped.some((s) => s.name === n)));
}

const GOOD = Object.freeze({
    ALLOW_DISPOSABLE_TEST_DATABASE: "1",
    TEST_DB_HOST: "127.0.0.1", TEST_DB_PORT: "55439",
    TEST_DB_USER: "cp534v_role", TEST_DB_PASSWORD: "cp534v-only",
    TEST_DB_EXPECTED_CLUSTER_NAME: "8ball_disposable_cp534v"
});

const sweep = async ({ env = GOOD, argv = [], verify = [], list = ROWS,
    dropFails = [], configThrows = false, listThrows = false } = {}) => {
    const calls = { config: 0, verify: 0, list: 0, drops: [] };
    const lines = [];
    const results = [...verify];
    const r = await sweepOrphanedScratchDatabases({
        env, argv, now: NOW, log: (l) => lines.push(l),
        databaseConfig: () => {
            calls.config += 1;
            if (configThrows) throw new Error("DISPOSABLE DATABASE REFUSED: no opt-in");
            return {};
        },
        verifyServer: async () => {
            calls.verify += 1;
            return results.length ? results.shift() : { ok: true, problems: [] };
        },
        listDatabases: async () => {
            calls.list += 1;
            if (listThrows) throw new Error("connection reset");
            return list;
        },
        dropDatabase: async (name) => {
            calls.drops.push(name);
            if (dropFails.includes(name)) {
                throw new Error(`CLEANUP FAILED: "${name}" still exists`);
            }
        }
    });
    return { r, calls, lines };
};

{
    const a = await sweep({ configThrows: true });
    check("B6 without the disposable configuration: refused, exit 1, " +
        "no server contact", a.r.exitCode === 1 && a.calls.verify === 0 &&
            a.calls.list === 0 && a.calls.drops.length === 0);

    const b = await sweep({ verify: [{ ok: false, problems: ["cluster_name does not match"] }] });
    check("B7 an identity mismatch: refused, nothing listed",
        b.r.exitCode === 1 && /cluster_name/.test(b.r.refused) &&
            b.calls.list === 0);

    const c = await sweep({ listThrows: true });
    check("B8 a listing failure is a refusal, not an empty result",
        c.r.exitCode === 1 && c.calls.drops.length === 0);

    const d = await sweep({ argv: [SWEEP_DROP_FLAG] });
    check("B9 --drop without the second opt-in: refused before any " +
        "server contact", d.r.exitCode === 1 && d.calls.config === 0 &&
            d.calls.verify === 0 && d.calls.drops.length === 0);

    const e = await sweep({ env: { ...GOOD, [SWEEP_DROP_OPT_IN]: "1" } });
    check("B10 the second opt-in without --drop is still a dry run",
        e.r.mode === "dry-run" && e.calls.drops.length === 0);

    const f = await sweep();
    check("B11 the default is a dry run: nothing dropped, candidates " +
        "listed, exit 2",
        f.r.mode === "dry-run" && f.r.exitCode === 2 &&
            f.calls.drops.length === 0 &&
            f.lines.some((l) => /WOULD DROP/.test(l)));

    const g = await sweep({ list: [{ name: "postgres", is_template: false, connections: 0 }] });
    check("B12 a dry run with nothing to do exits 0", g.r.exitCode === 0);

    const DROP = { env: { ...GOOD, [SWEEP_DROP_OPT_IN]: "1" }, argv: [SWEEP_DROP_FLAG] };

    const h = await sweep({ ...DROP, verify: [{ ok: true }, { ok: false, problems: ["changed"] }] });
    check("B13 identity is re-checked immediately before dropping - " +
        "a change refuses, nothing dropped",
        h.r.exitCode === 1 && h.calls.verify === 2 && h.calls.drops.length === 0);

    const i = await sweep({ ...DROP });
    check("B14 both opt-ins: only the eligible database is dropped; " +
        "skipped ones remain, so exit 2",
        JSON.stringify(i.calls.drops) === JSON.stringify([scratchAt(OLD)]) &&
            i.r.exitCode === 2 && i.calls.verify === 2);

    const j = await sweep({ ...DROP, dropFails: [scratchAt(OLD)] });
    check("B15 a failed drop is reported and exits 1",
        j.r.exitCode === 1 && j.r.failed.length === 1 &&
            j.lines.some((l) => /FAILED/.test(l)) &&
            !j.lines.some((l) => /DROPPED/.test(l)));

    const k = await sweep({ ...DROP, list: [{ name: scratchAt(OLD),
        is_template: false, connections: 0 }] });
    check("B16 everything eligible dropped, nothing skipped: exit 0",
        k.r.exitCode === 0 && k.r.dropped.length === 1);

    // The real defaults, in this process - no opt-in: refused, and
    // pg.Client never connects.
    const proto = pg.Client.prototype;
    const original = proto.connect;
    let connects = 0;
    proto.connect = async function () {
        connects += 1;
        throw new Error("must not connect");
    };
    let real;
    try {
        real = await sweepOrphanedScratchDatabases({ log: () => {} });
    } finally {
        proto.connect = original;
    }
    check("B17 with this process's real environment the sweep is " +
        "refused and opens no connection",
        real.exitCode === 1 && real.mode === "refused" && connects === 0);
}

// ============================================================
section("C. the sweep script");
// ============================================================

{
    const dry = await runNode(null, {
        args: [path.join(ROOT, "scripts", "sweep-scratch-databases.mjs")] });
    check("C1 without the disposable server it is refused (exit 1)",
        dry.code === 1 && /SWEEP REFUSED/.test(dry.out),
        `code=${dry.code}`);

    const drop = await runNode(null, {
        args: [path.join(ROOT, "scripts", "sweep-scratch-databases.mjs"),
            SWEEP_DROP_FLAG] });
    check("C2 --drop without the second opt-in is refused (exit 1)",
        drop.code === 1 && new RegExp(SWEEP_DROP_OPT_IN).test(drop.out),
        `code=${drop.code}`);

    check("C3 the script never loads .env",
        !/dotenv|loadEnvFile/.test(read("scripts/sweep-scratch-databases.mjs")
            .replace(/^\s*\/\/.*$/gm, "")));
}

// ============================================================
section("D. a child server on its own port");
// ============================================================

const fakeChild = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.exitCode = null;
    child.killed = [];
    child.kill = (sig) => {
        child.killed.push(sig);
        setImmediate(() => { child.exitCode = 137; child.emit("exit", 137); });
    };
    return child;
};

{
    const port = await reserveEphemeralPort();
    check("D1 the operating system assigns the port",
        Number.isInteger(port) && port > 1024 && port !== 3000, String(port));
    check("D1b and it is free to hand on", await portIsFree(port));

    const ok = fakeChild();
    const okWait = waitForChildListening(ok, 51111, { timeoutMs: 2000 });
    ok.stdout.emit("data", "booting\nServer running on port 51111\n");
    check("D2 listening means the child's own line names that port",
        (await okWait).ok === true);

    const other = fakeChild();
    const otherWait = waitForChildListening(other, 51111, { timeoutMs: 2000 });
    other.stdout.emit("data", "Server running on port 3000\n");
    const o = await otherWait;
    check("D3 a child on any other port is a failure",
        o.ok === false && /3000, not 51111/.test(o.reason));

    const died = fakeChild();
    const diedWait = waitForChildListening(died, 51111, { timeoutMs: 2000 });
    died.emit("exit", 1);
    const dd = await diedWait;
    check("D4 a child that exits before listening is a startup failure",
        dd.ok === false && /exited \(code 1\)/.test(dd.reason));

    const slow = fakeChild();
    const s = await waitForChildListening(slow, 51111, { timeoutMs: 50 });
    check("D5 no listening line in time is a failure", s.ok === false &&
        /no listening line/.test(s.reason));

    const already = fakeChild();
    already.exitCode = 3;
    const a = await waitForChildListening(already, 51111, { timeoutMs: 2000 });
    check("D6 a child that had already exited fails at once",
        a.ok === false && /code 3/.test(a.reason));

    const running = fakeChild();
    const stopped = await stopChild(running);
    check("D7 stopChild kills a running child and waits for it",
        stopped.stopped === true && running.killed.includes("SIGKILL"));

    const gone = fakeChild();
    gone.exitCode = 0;
    check("D8 stopChild leaves an exited child alone",
        (await stopChild(gone)).stopped === true && gone.killed.length === 0);

    // A REAL child: a few-line listener, not a backend. It takes
    // PORT from its environment exactly as server.js does, answers
    // with its own pid, and is then stopped.
    const realPort = await reserveEphemeralPort();
    const listener = spawn(process.execPath, ["-e", `
        const http = require("node:http");
        const port = Number(process.env.PORT);
        http.createServer((q, r) => r.end(String(process.pid)))
            .listen(port, "127.0.0.1",
                () => console.log("Server running on port " + port));
    `], { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
        PORT: String(realPort) }, stdio: ["ignore", "pipe", "pipe"] });

    const real = await waitForChildListening(listener, realPort, { timeoutMs: 10_000 });
    check("D9 PORT reaches the child and it announces that port",
        real.ok === true, real.reason ?? "");

    const answered = await new Promise((resolve) => {
        const socket = net.connect(realPort, "127.0.0.1", () =>
            socket.write("GET / HTTP/1.0\r\n\r\n"));
        let body = "";
        socket.on("data", (d) => { body += d; });
        socket.on("end", () => resolve(body));
        socket.on("error", () => resolve(""));
    });
    check("D10 the process that answers on that port is the child",
        answered.endsWith(String(listener.pid)), answered.slice(-40));

    const stop = await stopChild(listener);
    check("D11 stopping the child frees the port - it, and nothing " +
        "else, held it", stop.stopped && await portIsFree(realPort));

    check("D12 the listening line is the one server.js prints",
        LISTENING_LINE.test("Server running on port 51111") &&
            /`Server running on port \$\{actualPort\}`/.test(read("server/server.js")));
}

// ============================================================
section("E. ProductionSecurityGateTest has no fixed port");
// ============================================================

{
    const gate = read("server/tests/ProductionSecurityGateTest.js")
        .split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");

    check("E1 no hard-coded 3000 remains in its code",
        !/\b3000\b/.test(gate));
    check("E2 the boot child gets the reserved port as PORT",
        /bootPort = await reserveEphemeralPort\(\)/.test(gate) &&
            /bootEnv\.PORT = String\(bootPort\)/.test(gate));
    check("E3 its requests go to that port",
        /const BASE = `http:\/\/127\.0\.0\.1:\$\{bootPort\}`/.test(gate));
    check("E4 listening is the child's own line on that port",
        /waitForChildListening\(serverChild, bootPort\)/.test(gate) &&
            /waitForChildListening\(child, refusePort\)/.test(gate));
    // CP534X.30: stopped by shutdownChild (graceful, bounded SIGKILL
    // fallback) - either helper waits for the exit before the port check.
    check("E5 stopping it must free the port",
        /(?:stopChild|shutdownChild)\(serverChild\)/.test(gate) &&
            /portIsFree\(bootPort\)/.test(gate));
    check("E6 the G12 child gets a port of its own",
        /PORT: String\(refusePort\)/.test(gate));
}

// ============================================================
section("F. no swallowed drop, no unguarded create");
// ============================================================

{
    const suites = fs.readdirSync(path.join(ROOT, "server/tests"))
        .filter((f) => f.endsWith(".js")).map((f) => `server/tests/${f}`)
        .concat(["e2e/support/testEnvironment.js"]);

    const swallowing = suites.filter((f) =>
        /dropScratchDatabase\([^()]*\)\s*\.catch\(/.test(read(f)));
    check("F1 no suite swallows a drop failure",
        swallowing.length === 0, JSON.stringify(swallowing));

    // CP534V.1: one authoritative path. A raw drop in a finally can
    // throw and REPLACE the error that sent the suite there.
    const HELPER_TESTS = new Set([
        "server/tests/DisposableDatabaseIsolationTest.js",
        "server/tests/ScratchCleanupAndSweepTest.js"
    ]);
    const code = (f) => read(f).split("\n")
        .filter((l) => !/^\s*(\/\/|\*)/.test(l)).join("\n");

    const rawDrops = suites.filter((f) => !HELPER_TESTS.has(f) &&
        /(?:await|bounded\()\s*(?:\w+\.)?dropScratchDatabase\(/.test(code(f)));
    check("F1b no suite drops a scratch database except through " +
        "cleanupScratchDatabase", rawDrops.length === 0,
        JSON.stringify(rawDrops));

    const unconditional = suites.filter((f) => !HELPER_TESTS.has(f) &&
        /^\s*console\.(?:log|error)\(\s*[`"'][^`"'?]*(?:database dropped|CLEANUP: SUCCESS)/m
            .test(code(f)));
    check("F1c no suite prints an unconditional \"dropped\" - only the " +
        "helper reports a drop, and only a verified one",
        unconditional.length === 0, JSON.stringify(unconditional));

    check("F1e and both scans BITE on planted code",
        /(?:await|bounded\()\s*(?:\w+\.)?dropScratchDatabase\(/
            .test("    await harness.dropScratchDatabase(scratch);") &&
        /^\s*console\.(?:log|error)\(\s*[`"'][^`"'?]*(?:database dropped|CLEANUP: SUCCESS)/m
            .test("    console.log(\"  scratch database dropped\");"));

    check("F1d liveScratch closes through the same path",
        /return cleanupScratchDatabase\(scratch/.test(
            code("server/tests/support/liveScratch.js")) &&
            !/dropScratchDatabase\(/.test(code("server/tests/support/liveScratch.js")));

    // Files the lifecycle analysis cannot read, each with its reason.
    const REVIEWED = new Map([
        ["server/tests/DisposableDatabaseIsolationTest.js",
            "creates only through a mocked pg.Client"],
        ["server/tests/ScratchCleanupAndSweepTest.js",
            "creates only inside a mocked child"]
    ]);

    // ---- P1F-127: TWO INTENTIONAL FATAL-HARNESS EXITS ----
    //
    // Each is a deliberate stop after a race harness found operations
    // still unsettled following a forced release. Running the normal
    // teardown there could wait without bound in pool.end() or drop
    // the scratch database under live work, so the branch prints the
    // database name as LEFT IN PLACE (for a separately authorized
    // clean-up), prints the summary and exits 1 - a FAIL, never a
    // silent pass. An exemption needs ALL of: this exact path, the one
    // brace block opened by this exact guard (in executable code) that
    // holds the exit, LEFT IN PLACE and ${scratch} in that block,
    // exactly one process.exit there and it is process.exit(1), at
    // this exact line. Anything else stays an F2 failure. (Both guards
    // also appear elsewhere in their files, in blocks with no exit -
    // those are not exempted and never could be.)
    // 2026-12-13: lines re-baselined 2270 -> 2306 and 3571 -> 3631.
    // 2026-12-15 (Wave 12): defect-A/Wave 11 added lines above
    // both exits; re-baselined 2306 -> 2351 and 3631 -> 3675,
    // guard blocks verified unchanged at the new lines.
    // The 13 Dec pot/prize re-baseline added lines above both
    // fatal-harness exits; the guard blocks themselves are unchanged
    // (one process.exit(1) each, LEFT IN PLACE + ${scratch} intact,
    // verified at the new lines before this re-baseline).
    const FATAL_LEAVE_IN_PLACE = {
        "server/tests/TournamentPostgresIntegrationTest.js":
            { guard: "if (i15Harness.fatal) {", line: 2351 },
        "server/tests/MatchAbandonmentReaperTest.js":
            { guard: "if (p82.fatal) {", line: 3675 }
    };

    /** The one approved exit of `rel`, or why there is none. */
    const fatalExemption = (rel, src, allow) => {
        const entry = Object.prototype.hasOwnProperty.call(allow, rel)
            ? allow[rel] : null;
        if (!entry) return { applies: false, why: "not allowlisted" };
        const m = maskSource(src);
        const lineAt = (pos) => src.slice(0, pos).split("\n").length;
        // Every occurrence of the guard in executable code, with its
        // brace block (masked text: comments, strings and regex
        // literals cannot move the depth count).
        const blocks = [];
        for (let k = m.indexOf(entry.guard); k >= 0; k = m.indexOf(entry.guard, k + 1)) {
            const open = k + entry.guard.length - 1;
            let depth = 0;
            let close = -1;
            for (let j = open; j < m.length; j++) {
                if (m[j] === "{") depth++;
                else if (m[j] === "}" && --depth === 0) { close = j; break; }
            }
            if (m[open] !== "{" || close < 0) {
                return { applies: false, why: `guard block at line ${lineAt(k)} not closed` };
            }
            blocks.push({ open, close });
        }
        // The approved block is the ONE guard block holding an exit at
        // the expected line; zero or several such blocks is a refusal.
        const holding = blocks.filter((b) =>
            [...m.slice(b.open, b.close + 1).matchAll(/\bprocess\.exit\s*\(/g)]
                .some((e) => lineAt(b.open + e.index) === entry.line));
        if (holding.length !== 1) {
            return { applies: false,
                why: `${holding.length} guard blocks hold an exit at line ${entry.line}` };
        }
        const { open, close } = holding[0];
        const raw = src.slice(open, close + 1);
        if (!raw.includes("LEFT IN PLACE")) {
            return { applies: false, why: "no LEFT IN PLACE message" };
        }
        if (!raw.includes("${scratch}")) {
            return { applies: false, why: "no ${scratch} identifier" };
        }
        const exits = [...m.slice(open, close + 1).matchAll(/\bprocess\.exit\s*\(/g)];
        if (exits.length !== 1) {
            return { applies: false, why: `${exits.length} exits in the block` };
        }
        const at = open + exits[0].index;
        if (src.slice(at, at + 15) !== "process.exit(1)") {
            return { applies: false, why: "exit is not process.exit(1)" };
        }
        const line = src.slice(0, at).split("\n").length;
        if (line !== entry.line) {
            return { applies: false, why: `exit at line ${line}, expected ${entry.line}` };
        }
        return { applies: true, at, line };
    };

    /**
     * F2's findings for one suite. An approved exit is neutralised in
     * a copy (same length, so every line number holds) and the copy is
     * analysed again: the shared analyzer reports only the FIRST
     * unsafe exit after a create, so a second exit can never hide
     * behind the approved one.
     */
    const f2Findings = (rel, src, allow) => {
        const ex = fatalExemption(rel, src, allow);
        let analysed = src;
        let exempted = null;
        if (ex.applies) {
            const original = analyseScratchLifecycle(src);
            if (original.some((r) => !r.ok &&
                r.problem === `process.exit at line ${ex.line} skips the cleanup`)) {
                exempted = { rel, line: ex.line };
            }
            analysed = src.slice(0, ex.at) + "void 0".padEnd(15) + src.slice(ex.at + 15);
        }
        const problems = analyseScratchLifecycle(analysed)
            .filter((r) => !r.ok)
            .map((r) => `${rel}:${r.line} ${r.problem}`);
        return { problems, exempted, why: ex.applies ? null : ex.why };
    };

    const creators = suites.filter((f) =>
        /createScratchDatabase\(/.test(read(f)) && !REVIEWED.has(f));
    const f2 = creators.map((f) => f2Findings(f, read(f), FATAL_LEAVE_IN_PLACE));
    const unguarded = f2.flatMap((r) => r.problems);
    const exemptionsApplied = f2.filter((r) => r.exempted).map((r) => r.exempted);

    check("F2 every scratch database created in the test tree reaches " +
        "a cleanup on every path", unguarded.length === 0,
        JSON.stringify(unguarded));

    check("F2c the real scan applies exactly two fatal-exit exemptions, " +
        "one at each allowlisted file and line",
        JSON.stringify(exemptionsApplied.map((e) => `${e.rel}:${e.line}`).sort()) ===
            JSON.stringify(Object.entries(FATAL_LEAVE_IN_PLACE)
                .map(([rel, e]) => `${rel}:${e.line}`).sort()),
        JSON.stringify(exemptionsApplied));

    check("F2b NON-VACUITY: the creators were analysed",
        creators.length >= 90, String(creators.length));

    const planted = analyseScratchLifecycle(
        "await createScratchDatabase(s);\nawait migrateScratchDatabase(s);\n" +
        "try { x(); } finally { await cleanupScratchDatabase(s); }\n");
    check("F3 and it BITES on a planted unguarded migration",
        planted.some((r) => !r.ok));

    const plantedExit = analyseScratchLifecycle(
        "await createScratchDatabase(s);\nlet db = null;\n" +
        "try { if (x) process.exit(2); } finally { await cleanupScratchDatabase(s); }\n");
    check("F3b ...and on an exit that skips the finally",
        plantedExit.some((r) => !r.ok));

    const guardedBy = (body) => analyseScratchLifecycle(
        "await createScratchDatabase(s);\n" + body +
        "\ntry { x(); } finally { await cleanupScratchDatabase(s); }\n")[0].ok;

    check("F3c ...and on an awaited assignment, a call hidden in " +
        "arithmetic, and an immediately-invoked function",
        guardedBy("X.y = await load();") === false &&
            guardedBy("const n = compute(1) + 2;") === false &&
            guardedBy("(async () => { await seed(); })();") === false);

    check("F3d ...and on work after a hand-over guard",
        analyseScratchLifecycle(
            "async function f() {\nawait createScratchDatabase(s);\n" +
            "try { await m(); } catch (e) { await cleanupScratchDatabase(s); throw e; }\n" +
            "await seed();\nreturn s;\n}\n")[0].ok === false);

    check("F3e while declarations, listeners and cleaner-guarded " +
        "steps pass",
        guardedBy("const n = (A / 1000) + 60;\nlet db = null;") &&
            guardedBy("process.on(\"exit\", (e) => { boom(); });") &&
            guardedBy("const f = async (e) => { await cleanupScratchDatabase(s); throw e; };\n" +
                "await migrateScratchDatabase(s).catch(f);"));

    // ---- P1F-127: the fatal-exit exemption, on in-memory text ----
    // The exit below is on line 5 of every fixture.
    const BT = "`";
    const LEFT = "console.log(" + BT + "  scratch database LEFT IN PLACE: ${scratch}" + BT + ");";
    const fatalFixture = ({ guard = "if (h.fatal) {", body = LEFT,
        exit = "process.exit(1);", extra = "" } = {}) =>
        "await createScratchDatabase(scratch);\n" +
        "try {\n" +
        "    " + guard + "\n" +
        "        " + body + "\n" +
        "        " + exit + "\n" +
        "    }\n" + extra +
        "} finally { await cleanupScratchDatabase(scratch); }\n";
    const CTL = "server/tests/FatalControl.js";
    const CTL_ALLOW = { [CTL]: { guard: "if (h.fatal) {", line: 5 } };
    const exempts = (r) => r.exempted !== null && r.exempted.line === 5 &&
        r.problems.length === 0;
    const rejects = (r) => r.exempted === null && r.problems.length > 0;

    const f3f = f2Findings(CTL, fatalFixture(), CTL_ALLOW);
    check("F3f an exact allowlisted fatal block - its guard, LEFT IN PLACE " +
        "with ${scratch}, one process.exit(1) at the expected line - is exempted",
        exempts(f3f), JSON.stringify(f3f));

    const f3g = [
        f2Findings(CTL, fatalFixture({ guard: "if (other.fatal) {" }), CTL_ALLOW),
        f2Findings("server/tests/NotAllowlisted.js", fatalFixture(), CTL_ALLOW)
    ];
    check("F3g the same block under a different guard, and the exact guard " +
        "in a file that is not allowlisted, are both still F2 failures",
        f3g.every(rejects), JSON.stringify(f3g));

    const f3h = [
        f2Findings(CTL, fatalFixture({ exit: "process.exit(" + "0);" }), CTL_ALLOW),
        f2Findings(CTL, fatalFixture(),
            { [CTL]: { guard: "if (h.fatal) {", line: 6 } })
    ];
    check("F3h the exact guard with process.exit(0), or with the exit at an " +
        "unexpected line, is still an F2 failure",
        f3h.every(rejects), JSON.stringify(f3h));

    const f3i = [
        f2Findings(CTL, fatalFixture({
            body: "console.log(" + BT + "  scratch database: ${scratch}" + BT + ");" }),
        CTL_ALLOW),
        f2Findings(CTL, fatalFixture({
            body: "console.log(\"  scratch database LEFT IN PLACE\");" }), CTL_ALLOW)
    ];
    check("F3i the exact guard without the LEFT IN PLACE message, or without " +
        "the ${scratch} identifier, is still an F2 failure",
        f3i.every(rejects), JSON.stringify(f3i));

    const f3jOutside = f2Findings(CTL,
        fatalFixture({ extra: "    if (y) process.exit(2);\n" }), CTL_ALLOW);
    const f3jInside = f2Findings(CTL,
        fatalFixture({ body: LEFT + " if (z) process.exit(1);" }), CTL_ALLOW);
    check("F3j a second process.exit outside the approved block is still " +
        "reported, and a second exit inside the block voids the exemption",
        f3jOutside.exempted !== null &&
            f3jOutside.problems.some((p) => p.includes("process.exit at line 7")) &&
            rejects(f3jInside),
        JSON.stringify({ f3jOutside, f3jInside }));
}

// ============================================================
section("G. ordered teardown: pools closed before the drop (CP534X.3F)");
// ============================================================

/** A pg.Pool stand-in: end() is counted and flips ended, like pg's. */
const fakePool = (journal, label, { endFails = false } = {}) => {
    const pool = { ended: false, ending: false, ends: 0 };
    pool.end = async () => {
        pool.ends += 1;
        journal.push(`end ${label}`);
        if (endFails) throw new Error(`${label} end() failed`);
        pool.ended = true;
    };
    return pool;
};

{
    const journal = [];
    const lines = [];
    const testPool = fakePool(journal, "test pool");
    const appPool = fakePool(journal, "app pool");
    let appEndedAtDrop = null;
    const results = await runTeardownSteps([
        { name: "end the test pool", run: () => endPool(testPool) },
        { name: "end the application pool", run: () => endPool(appPool) },
        { name: "drop", run: () => {
            appEndedAtDrop = appPool.ended;
            journal.push("drop");
        } }
    ], { log: (l) => lines.push(l) });

    check("G1 steps run in the order given and all report ok",
        JSON.stringify(journal) ===
            JSON.stringify(["end test pool", "end app pool", "drop"]) &&
            results.every((r) => r.ok) && lines.length === 0,
        JSON.stringify(journal));
    check("G2 the application pool has ENDED by the time the drop " +
        "starts", appEndedAtDrop === true);
}

{
    const journal = [];
    const lines = [];
    const testPool = fakePool(journal, "test pool", { endFails: true });
    const appPool = fakePool(journal, "app pool");
    let dropped = false;
    let threw = false;
    let results = [];
    try {
        results = await runTeardownSteps([
            { name: "close sockets", run: () => { throw new Error("socket boom"); } },
            { name: "end the test pool", run: () => endPool(testPool) },
            { name: "end the application pool", run: () => endPool(appPool) },
            { name: "drop", run: async () => { dropped = true; } }
        ], { log: (l) => lines.push(l) });
    } catch {
        threw = true;
    }

    check("G3 earlier failures do not stop the remaining steps - the " +
        "app pool is still ended and the drop still runs",
        !threw && dropped && appPool.ended === true && appPool.ends === 1);
    check("G4 each failure is recorded by name, with its error, and " +
        "logged - never silently swallowed",
        results.map((r) => `${r.name}:${r.ok}`).join() ===
            "close sockets:false,end the test pool:false," +
            "end the application pool:true,drop:true" &&
            results[0].error instanceof Error &&
            lines.length === 2 && /"close sockets" failed - socket boom/.test(lines[0]) &&
            /"end the test pool" failed - test pool end\(\) failed/.test(lines[1]),
        JSON.stringify(lines));
}

{
    const journal = [];
    const open = fakePool(journal, "open");
    const ended = fakePool(journal, "ended"); ended.ended = true;
    const ending = fakePool(journal, "ending"); ending.ending = true;
    await endPool(open);
    await endPool(open);
    await endPool(ended);
    await endPool(ending);
    await endPool(null);
    check("G5 endPool ends an open pool exactly once and leaves absent, " +
        "ended or ending pools alone",
        open.ends === 1 && ended.ends === 0 && ending.ends === 0,
        JSON.stringify(journal));

    let surfaced = false;
    try {
        await endPool(fakePool([], "failing", { endFails: true }));
    } catch {
        surfaced = true;
    }
    check("G5b endPool lets an end() failure surface, so the teardown " +
        "records it", surfaced);
}

{
    // The suite this was found in, read as source.
    const turn = read("server/tests/TurnTimeoutTest.js")
        .split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");

    /**
     * Order of the three steps inside one runTeardownSteps([...]).
     * `testPool` is the suite's own pool variable (CP534X.5: not
     * every suite calls it db).
     */
    const teardownOrder = (src, testPool = "db") => {
        const start = src.indexOf("await runTeardownSteps([");
        if (start < 0) return null;
        const body = src.slice(start, src.indexOf("]);", start));
        const at = (re) => body.search(re);
        return {
            testPool: at(new RegExp(`endPool\\(${testPool}\\)`)),
            appPool: at(/endPool\(appPool\)/),
            drop: at(/cleanupScratchDatabase\(scratch\)/)
        };
    };

    const order = teardownOrder(turn);
    check("G6 TurnTimeoutTest ends the test pool, then the application " +
        "pool, then drops - all inside one runTeardownSteps",
        order !== null && order.testPool >= 0 &&
            order.testPool < order.appPool && order.appPool < order.drop,
        JSON.stringify(order));

    check("G6b ...and drops nowhere else",
        (turn.match(/cleanupScratchDatabase\(scratch\)/g) || []).length === 1 &&
            !/dropScratchDatabase\(/.test(turn.replace(/^\s*dropScratchDatabase,$/m, "")));

    const redirect = turn.indexOf("redirectProcessToScratch(scratch)");
    const appImport = turn.indexOf('appPool = (await import("../config/database.js")).default');
    const firstService = turn.indexOf('await import("../services/');
    check("G7 the application pool is taken right after the redirect, " +
        "before any service import",
        redirect > 0 && redirect < appImport && appImport < firstService);

    const proof = turn.indexOf("scratchConnectionProof(appPool, scratch)");
    const firstBehaviour = turn.indexOf('section("1. a connected idle player forfeits")');
    check("G8 it proves the APPLICATION pool is on the scratch database " +
        "(alongside the test pool's own check) before any match behaviour",
        /check\("0\.1 running on the scratch database"/.test(turn) &&
            proof > 0 && proof < firstBehaviour &&
            /REFUSING TO CONTINUE: the application pool/.test(turn));

    // The G6 check bites: the CP534X.3 shape, and a drop moved first.
    check("G9 and G6 BITES on the old teardown and on a drop placed " +
        "before the application pool's end",
        teardownOrder("} finally {\n    await db.end();\n" +
            "    await cleanupScratchDatabase(scratch);\n}") === null &&
        (() => {
            const o = teardownOrder("await runTeardownSteps([\n" +
                "  { run: () => endPool(db) },\n" +
                "  { run: () => cleanupScratchDatabase(scratch) },\n" +
                "  { run: () => endPool(appPool) }\n]);");
            return !(o.testPool < o.appPool && o.appPool < o.drop);
        })());

    // ---- CP534X.5/6: suites whose services default to the app pool ----
    //
    // Their services take the application pool by default (no db is
    // injected) and settlement/void connect through it, so each must
    // prove it is on the scratch database and close it before the drop.
    // One contract, checked per suite, so the suites cannot drift apart.
    // CP534X.11: `testPool` names the suite's own pool (db in
    // WithdrawalAccountingTest), and `fixtures: false` is for a suite
    // with no fixture-row step - its fixtures die with the scratch
    // database. The defaults are exactly the CP534X.5-.9 contract.
    const appPoolContract = (source, firstBehaviour,
        { testPool = "pool", fixtures: hasFixtures = true } = {}) => {
        const src = source
            .split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");

        const order = teardownOrder(src, testPool);
        const steps = src.indexOf("await runTeardownSteps([");
        const fixtures = src.indexOf("run: () => cleanup()", steps);
        const finallyAt = src.lastIndexOf("} finally {");
        const redirect = src.indexOf("redirectProcessToScratch(scratch)");
        const appImport = src.indexOf('await import("../config/database.js")');
        // CP534X.9: the first APPLICATION module imported after it -
        // services/, or net/playerPresence.js in PlayerPresenceTest.
        const firstService = src.search(/await import\("\.\.\/(?!config\/database\.js")/);
        const appProof = src.indexOf("scratchConnectionProof(appPool, scratch)");
        const behaviour = src.indexOf(`section("${firstBehaviour}")`);

        return {
            order,
            teardown: order !== null && steps > 0 &&
                (hasFixtures
                    ? steps < fixtures &&
                        fixtures < src.indexOf(`endPool(${testPool})`, fixtures)
                    : true) &&
                order.testPool >= 0 && order.testPool < order.appPool &&
                order.appPool < order.drop,
            singleDrop:
                (src.slice(finallyAt).match(/cleanupScratchDatabase\(scratch\)/g) || [])
                    .length === 1 &&
                !/\.end\(\)\.catch\(\(\) => \{\}\)/.test(src.slice(finallyAt)),
            importOrder: redirect > 0 && redirect < appImport &&
                appImport < firstService &&
                /\bappPool = \(await import\("\.\.\/config\/database\.js"\)/.test(src),
            proofFirst: src.indexOf(`scratchConnectionProof(${testPool}, scratch)`) > 0 &&
                appProof > 0 && behaviour > 0 && appProof < behaviour &&
                /REFUSING TO CONTINUE: a pool is not on the scratch database/.test(src)
        };
    };

    for (const [rel, first, n] of [
        ["server/tests/MatchAbandonmentReaperTest.js",
            "1-9. a stale abandonment is forfeited", 10],
        ["server/tests/DoubleAbandonmentTest.js",
            "1-8. both abandoned -> void + refund both", 14],
        ["server/tests/CancelWaitingMatchTest.js",
            "1-10. one-player WAITING cancellation", 18],
        ["server/tests/WaitingMatchReaperTest.js",
            "1, 7-11. stale one-player WAITING is recovered", 22],
        ["server/tests/PlayerPresenceTest.js",
            "1-4. PLAYING disconnect writes left_at", 26]
    ]) {
        const name = rel.replace(/^.*\//, "").replace(/\.js$/, "");
        const c = appPoolContract(read(rel), first);

        check(`G${n} ${name} deletes its fixtures, ends the test pool, ` +
            "then the application pool, then drops - in one runTeardownSteps",
            c.teardown, JSON.stringify(c.order));
        check(`G${n}b ...its main finally drops only through that step, ` +
            "and no pool close there is swallowed", c.singleDrop);
        check(`G${n + 1} its application pool is taken after the redirect ` +
            "and before any service import", c.importOrder);
        check(`G${n + 2} it proves BOTH pools are on the scratch database ` +
            "before any behaviour, and refuses to continue otherwise",
            c.proofFirst);
    }

    check("G13 and the order check BITES on the pre-fix shape of these " +
        "suites' finally (test pool only, then the drop)",
        teardownOrder("} finally {\n    await cleanup();\n" +
            "    await pool.end().catch(() => {});\n" +
            "    await cleanupScratchDatabase(scratch);\n}", "pool") === null);

    // The REAL contract, run on planted sources: the fixed suite with
    // its proof moved after the first behaviour section, and with the
    // application pool's end removed from the teardown.
    const double = read("server/tests/DoubleAbandonmentTest.js");
    const DOUBLE_FIRST = "1-8. both abandoned -> void + refund both";
    const proofBlock = double.slice(
        double.indexOf('    section("0. both pools are on the scratch database");'),
        double.indexOf(`    section("${DOUBLE_FIRST}");`));
    const proofLate = double.replace(proofBlock, "")
        .replace(`    section("${DOUBLE_FIRST}");`,
            `    section("${DOUBLE_FIRST}");\n` + proofBlock);
    const noAppEnd = double.replace(
        '        { name: "end the application pool", run: () => endPool(appPool) },\n', "");

    check("G17 and the contract BITES on a proof moved after the first " +
        "behaviour and on a teardown that never ends the application pool",
        proofBlock.length > 0 && proofLate !== double && noAppEnd !== double &&
            appPoolContract(double, DOUBLE_FIRST).proofFirst === true &&
            appPoolContract(proofLate, DOUBLE_FIRST).proofFirst === false &&
            appPoolContract(noAppEnd, DOUBLE_FIRST).teardown === false);

    // CP534X.7: the unfixed pattern, planted into CancelWaitingMatchTest
    // itself - the pool never taken before the service import, and the
    // application pool's end missing from the teardown.
    const cancel = read("server/tests/CancelWaitingMatchTest.js");
    const CANCEL_FIRST = "1-10. one-player WAITING cancellation";
    const cancelNoCapture = cancel.replace(
        'const appPool = (await import("../config/database.js")',
        'const appPool = (await import("../config/elsewhere.js")');
    const cancelNoAppEnd = cancel.replace(
        '        { name: "end the application pool", run: () => endPool(appPool) },\n', "");

    check("G21 and the contract BITES on CancelWaitingMatchTest without " +
        "its early application-pool capture, and without its end",
        cancelNoCapture !== cancel && cancelNoAppEnd !== cancel &&
            appPoolContract(cancelNoCapture, CANCEL_FIRST).importOrder === false &&
            appPoolContract(cancelNoAppEnd, CANCEL_FIRST).teardown === false);

    // CP534X.8: the same two mutations, planted into
    // WaitingMatchReaperTest - the real file passes, each mutant fails.
    const reaperWaiting = read("server/tests/WaitingMatchReaperTest.js");
    const WAITING_FIRST = "1, 7-11. stale one-player WAITING is recovered";
    const waitingNoCapture = reaperWaiting.replace(
        'const appPool = (await import("../config/database.js")',
        'const appPool = (await import("../config/elsewhere.js")');
    const waitingNoAppEnd = reaperWaiting.replace(
        '        { name: "end the application pool", run: () => endPool(appPool) },\n', "");
    const waitingReal = appPoolContract(reaperWaiting, WAITING_FIRST);

    check("G25 and the contract BITES on WaitingMatchReaperTest without " +
        "its early application-pool capture, and without its end",
        waitingNoCapture !== reaperWaiting && waitingNoAppEnd !== reaperWaiting &&
            waitingReal.importOrder === true && waitingReal.teardown === true &&
            appPoolContract(waitingNoCapture, WAITING_FIRST).importOrder === false &&
            appPoolContract(waitingNoAppEnd, WAITING_FIRST).teardown === false);

    // ---- CP534X.9: PlayerPresenceTest ----
    const presence = read("server/tests/PlayerPresenceTest.js");
    const PRESENCE_FIRST = "1-4. PLAYING disconnect writes left_at";
    const presenceNoCapture = presence.replace(
        'const appPool = (await import("../config/database.js")',
        'const appPool = (await import("../config/elsewhere.js")');
    const presenceNoAppEnd = presence.replace(
        '        { name: "end the application pool", run: () => endPool(appPool) },\n', "");
    const presenceReal = appPoolContract(presence, PRESENCE_FIRST);

    check("G29 and the contract BITES on PlayerPresenceTest without its " +
        "early application-pool capture, and without its end",
        presenceNoCapture !== presence && presenceNoAppEnd !== presence &&
            presenceReal.importOrder === true && presenceReal.teardown === true &&
            appPoolContract(presenceNoCapture, PRESENCE_FIRST).importOrder === false &&
            appPoolContract(presenceNoAppEnd, PRESENCE_FIRST).teardown === false);

    // Unlike the others, this suite STATICALLY imports application
    // modules (PoolMatchState, handleDisconnect) - they load before
    // the redirect, so they must never reach config/database.js, or
    // the shared pool would be built from .env's DB_*.
    const reachesAppDatabase = (rel, seen = new Set()) => {
        const file = /\.m?js$/.test(rel) ? rel : `${rel}.js`;
        if (seen.has(file) || !fs.existsSync(path.join(ROOT, file))) return false;
        seen.add(file);
        if (file === "server/config/database.js") return true;
        const src = read(file).replace(/\/\*[\s\S]*?\*\//g, "")
            .replace(/^\s*\/\/.*$/gm, "");
        for (const m of src.matchAll(
            /(?:import|export)\s[^;]*?from\s+["']([^"']+)["']|import\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
            const spec = m[1] || m[2] || m[3];
            if (spec.startsWith(".") && reachesAppDatabase(path.posix.normalize(
                path.posix.join(path.posix.dirname(file), spec)), seen)) {
                return true;
            }
        }
        return false;
    };

    /** The ../ modules a suite imports STATICALLY (top-level import ... from). */
    const staticAppImports = (src) => [...src.matchAll(
        /^import\s[^;]*?from\s+"(\.\.\/[^"]+)"/gm)]
        .map((m) => path.posix.normalize(path.posix.join("server/tests", m[1])));

    const presenceStatic = staticAppImports(presence);
    check("G30 PlayerPresenceTest's pre-redirect static imports cannot " +
        "reach config/database.js",
        presenceStatic.length === 2 &&
            presenceStatic.every((f) => !reachesAppDatabase(f)),
        JSON.stringify(presenceStatic));

    check("G30b and that check BITES: it sees playerPresence.js reach the " +
        "pool, and flags a planted static import of it",
        reachesAppDatabase("server/net/playerPresence.js") === true &&
            staticAppImports('import x from "../net/playerPresence.js";\n')
                .some((f) => reachesAppDatabase(f)));

    // ---- CP534X.11: WithdrawalAccountingTest ----
    //
    // Its own pool is `db`, it has no fixture-row step (every fixture
    // lives in the scratch database), and appPool is a `let` assigned
    // after the redirect - so the contract is run with those options.
    const accounting = read("server/tests/WithdrawalAccountingTest.js");
    const ACCOUNTING_FIRST = "1. the reservation itself - the CP160 model";
    const ACCOUNTING_OPTS = { testPool: "db", fixtures: false };
    const accountingReal = appPoolContract(accounting, ACCOUNTING_FIRST, ACCOUNTING_OPTS);

    check("G31 WithdrawalAccountingTest ends the test pool, then the " +
        "application pool, then drops - in one runTeardownSteps",
        accountingReal.teardown, JSON.stringify(accountingReal.order));
    check("G31b ...its main finally drops only through that step, and no " +
        "pool close there is swallowed", accountingReal.singleDrop);
    check("G32 its application pool is taken after the redirect and " +
        "before any service import", accountingReal.importOrder);
    check("G33 it proves BOTH pools are on the scratch database before " +
        "any behaviour, and refuses to continue otherwise",
        accountingReal.proofFirst);

    const accountingNoCapture = accounting.replace(
        'appPool = (await import("../config/database.js")',
        'appPool = (await import("../config/elsewhere.js")');
    const accountingNoAppEnd = accounting.replace(
        '        { name: "end the application pool", run: () => endPool(appPool) },\n', "");

    check("G34 and the contract BITES on WithdrawalAccountingTest without " +
        "its early application-pool capture, and without its end",
        accountingNoCapture !== accounting && accountingNoAppEnd !== accounting &&
            appPoolContract(accountingNoCapture, ACCOUNTING_FIRST, ACCOUNTING_OPTS)
                .importOrder === false &&
            appPoolContract(accountingNoAppEnd, ACCOUNTING_FIRST, ACCOUNTING_OPTS)
                .teardown === false);

    // ---- CP534X.12: WithdrawalReviewServiceTest ----
    //
    // Same shape as WithdrawalAccountingTest: its own pool is `db` and
    // it has no fixture-row step. Its redirect runs before the try, so
    // appPool is a top-level const taken before the first application
    // import (WithdrawalReviewService.js, in section F).
    const review = read("server/tests/WithdrawalReviewServiceTest.js");
    const REVIEW_FIRST = "A. REVIEW_REQUIRED -> PAID";
    const REVIEW_OPTS = { testPool: "db", fixtures: false };
    const reviewReal = appPoolContract(review, REVIEW_FIRST, REVIEW_OPTS);

    check("G35 WithdrawalReviewServiceTest ends the test pool, then the " +
        "application pool, then drops - in one runTeardownSteps",
        reviewReal.teardown, JSON.stringify(reviewReal.order));
    check("G35b ...its main finally drops only through that step, and no " +
        "pool close there is swallowed", reviewReal.singleDrop);
    check("G36 its application pool is taken after the redirect and " +
        "before any service import", reviewReal.importOrder);
    check("G37 it proves BOTH pools are on the scratch database before " +
        "any behaviour, and refuses to continue otherwise",
        reviewReal.proofFirst);

    const reviewNoCapture = review.replace(
        'appPool = (await import("../config/database.js")',
        'appPool = (await import("../config/elsewhere.js")');
    const reviewNoAppEnd = review.replace(
        '        { name: "end the application pool", run: () => endPool(appPool) },\n', "");

    check("G38 and the contract BITES on WithdrawalReviewServiceTest " +
        "without its early application-pool capture, and without its end",
        reviewNoCapture !== review && reviewNoAppEnd !== review &&
            appPoolContract(reviewNoCapture, REVIEW_FIRST, REVIEW_OPTS)
                .importOrder === false &&
            appPoolContract(reviewNoAppEnd, REVIEW_FIRST, REVIEW_OPTS)
                .teardown === false);

    // ---- CP534X.13: WithdrawalSafetyGateTest ----
    //
    // Same pool shape as the two above (`db`, no fixture-row step),
    // plus an HTTP server whose handlers are the application pool's
    // users: it must be closed - through closeServer, which drops
    // undici's keep-alive sockets - as the FIRST step, before either
    // pool is ended, and the finally must close it nowhere else.
    const gate = read("server/tests/WithdrawalSafetyGateTest.js");
    const GATE_FIRST = "E. production creation over real HTTP";
    const GATE_OPTS = { testPool: "db", fixtures: false };
    const gateReal = appPoolContract(gate, GATE_FIRST, GATE_OPTS);

    /** The server is closed first, once, by closeServer, inside the steps. */
    const serverClosedFirst = (source) => {
        const src = source
            .split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
        const start = src.indexOf("await runTeardownSteps([");
        if (start < 0) return false;
        const body = src.slice(start, src.indexOf("]);", start));
        const close = body.indexOf("closeServer(server)");
        const tail = src.slice(src.lastIndexOf("} finally {"));
        return close >= 0 && close < body.indexOf("endPool(db)") &&
            close < body.indexOf("endPool(appPool)") &&
            (tail.match(/closeServer\(server\)/g) || []).length === 1 &&
            !/server\.close\(/.test(tail);
    };

    check("G39 WithdrawalSafetyGateTest ends the test pool, then the " +
        "application pool, then drops - in one runTeardownSteps",
        gateReal.teardown, JSON.stringify(gateReal.order));
    check("G39b ...its main finally drops only through that step, and no " +
        "pool close there is swallowed", gateReal.singleDrop);
    check("G40 its application pool is taken after the redirect and " +
        "before any application import", gateReal.importOrder);
    check("G41 it proves BOTH pools are on the scratch database before " +
        "any behaviour, and refuses to continue otherwise",
        gateReal.proofFirst);
    check("G42 it closes the HTTP server first, through closeServer, " +
        "before either pool is ended - and nowhere else in the finally",
        serverClosedFirst(gate));

    const gateNoCapture = gate.replace(
        'appPool = (await import("../config/database.js")',
        'appPool = (await import("../config/elsewhere.js")');
    const gateNoAppEnd = gate.replace(
        '        { name: "end the application pool", run: () => endPool(appPool) },\n', "");
    const SERVER_STEP =
        '        { name: "close the HTTP server", run: () => closeServer(server) },\n';
    const gateNoServerStep = gate.replace(SERVER_STEP, "");
    const gateServerLast = gateNoServerStep.replace(
        '        { name: "end the application pool", run: () => endPool(appPool) },\n',
        '        { name: "end the application pool", run: () => endPool(appPool) },\n' +
            SERVER_STEP);
    const gateBareClose = gateNoServerStep.replace(
        "    const teardown = await runTeardownSteps([",
        "    await new Promise((resolve) => server.close(resolve));\n\n" +
            "    const teardown = await runTeardownSteps([");

    check("G43 and the contract BITES on WithdrawalSafetyGateTest without " +
        "its early application-pool capture, and without its end",
        gateNoCapture !== gate && gateNoAppEnd !== gate &&
            appPoolContract(gateNoCapture, GATE_FIRST, GATE_OPTS)
                .importOrder === false &&
            appPoolContract(gateNoAppEnd, GATE_FIRST, GATE_OPTS)
                .teardown === false);
    check("G44 and G42 BITES on a server step removed, moved after the " +
        "pools, or replaced by a bare server.close in the finally",
        gateNoServerStep !== gate && gateServerLast !== gateNoServerStep &&
            gateBareClose !== gateNoServerStep &&
            serverClosedFirst(gateNoServerStep) === false &&
            serverClosedFirst(gateServerLast) === false &&
            serverClosedFirst(gateBareClose) === false);

    // ---- CP534X.14: SettlementStatusGuardTest ----
    //
    // The CP534X.5-.9 shape exactly - test pool `pool`, a fixture-row
    // step - so the contract runs with its defaults. settleMatch and
    // refund take no db, so every behaviour call is on the
    // application pool. Each mutant below removes or reorders ONE
    // thing the real file does.
    const settle = read("server/tests/SettlementStatusGuardTest.js");
    const SETTLE_FIRST = "1-8. PLAYING settles - the real gameplay path";
    const settleReal = appPoolContract(settle, SETTLE_FIRST);

    check("G45 SettlementStatusGuardTest deletes its fixtures, ends the " +
        "test pool, then the application pool, then drops - in one " +
        "runTeardownSteps", settleReal.teardown, JSON.stringify(settleReal.order));
    check("G45b ...its main finally drops only through that step, and no " +
        "pool close there is swallowed", settleReal.singleDrop);
    check("G46 its application pool is taken after the redirect and " +
        "before any service import", settleReal.importOrder);
    check("G47 it proves BOTH pools are on the scratch database before " +
        "any behaviour, and refuses to continue otherwise",
        settleReal.proofFirst);

    const mutate = (from, to) => {
        const out = settle.replace(from, to);
        return out === settle ? null : appPoolContract(out, SETTLE_FIRST);
    };
    // CP534X.15: an assignment now - the binding is declared earlier so
    // the bootstrap cleanup can reach it.
    const CAPTURE = '\nappPool = (await import("../config/database.js")\n' +
        "    .catch(bootstrapFailed)).default;\n";
    const SETTLE_IMPORT =
        '    await import("../services/MatchSettlementService.js").catch(bootstrapFailed);\n';
    const APP_END =
        '        { name: "end the application pool", run: () => endPool(appPool) },\n';
    const TEST_END = '        { name: "end the test pool", run: () => endPool(pool) },\n';
    const FIXTURES =
        "        { name: \"delete this suite's fixture rows\", run: () => cleanup() },\n";

    const mutants = {
        noCapture: mutate('appPool = (await import("../config/database.js")',
            'appPool = (await import("../config/elsewhere.js")'),
        lateCapture: (() => {
            const without = settle.replace(CAPTURE, "");
            if (without === settle || !without.includes(SETTLE_IMPORT)) return null;
            return appPoolContract(
                without.replace(SETTLE_IMPORT, SETTLE_IMPORT + CAPTURE), SETTLE_FIRST);
        })(),
        noTestProof: mutate("scratchConnectionProof(pool, scratch)", "({ ok: true })"),
        noAppProof: mutate("scratchConnectionProof(appPool, scratch)", "({ ok: true })"),
        noRefusal: mutate("REFUSING TO CONTINUE: a pool is not on the scratch database.",
            "proof failed"),
        noAppEnd: mutate(APP_END, ""),
        noTestEnd: mutate(TEST_END, ""),
        appBeforeTest: mutate(TEST_END + APP_END, APP_END + TEST_END),
        fixturesLast: mutate(FIXTURES + TEST_END + APP_END, TEST_END + APP_END + FIXTURES),
        secondDrop: mutate('    section("T. teardown");',
            '    await cleanupScratchDatabase(scratch);\n\n    section("T. teardown");'),
        swallowedClose: mutate('    section("T. teardown");',
            '    await pool.end().catch(() => {});\n\n    section("T. teardown");')
    };

    check("G48 the mutations apply - every planted change altered the file",
        Object.values(mutants).every((m) => m !== null),
        JSON.stringify(Object.keys(mutants).filter((k) => mutants[k] === null)));
    check("G49 and the contract BITES on SettlementStatusGuardTest " +
        "without its early capture, or with it moved after a service import",
        mutants.noCapture && mutants.noCapture.importOrder === false &&
            mutants.lateCapture && mutants.lateCapture.importOrder === false);
    check("G50 ...without either identity proof, or without the refusal",
        [mutants.noTestProof, mutants.noAppProof, mutants.noRefusal]
            .every((m) => m && m.proofFirst === false));
    check("G51 ...without either pool's end, with the pools ended out of " +
        "order, or with the fixtures deleted after the pools are ended",
        [mutants.noAppEnd, mutants.noTestEnd, mutants.appBeforeTest,
            mutants.fixturesLast].every((m) => m && m.teardown === false));
    check("G52 ...and with a second drop or a swallowed pool close in its " +
        "finally", [mutants.secondDrop, mutants.swallowedClose]
            .every((m) => m && m.singleDrop === false));

    // ---- CP534X.17: PayoutRecoveryWorkerTest ----
    //
    // The CP534X.11/.12 shape - test pool `db`, no fixture-row step,
    // no server - with appPool a top-level const taken right after
    // the redirect, before PayoutRecoveryWorker.js (whose reapPayouts
    // defaults to the application pool) is imported.
    const payout = read("server/tests/PayoutRecoveryWorkerTest.js");
    const PAYOUT_FIRST = "A. it claims the least-tried, oldest row first";
    const PAYOUT_OPTS = { testPool: "db", fixtures: false };
    const payoutReal = appPoolContract(payout, PAYOUT_FIRST, PAYOUT_OPTS);

    check("G53 PayoutRecoveryWorkerTest ends the test pool, then the " +
        "application pool, then drops - in one runTeardownSteps",
        payoutReal.teardown, JSON.stringify(payoutReal.order));
    check("G53b ...its main finally drops only through that step, and no " +
        "pool close there is swallowed", payoutReal.singleDrop);
    check("G54 its application pool is taken after the redirect and " +
        "before the worker (or any other application module) is imported",
        payoutReal.importOrder);
    check("G55 it proves BOTH pools are on the scratch database before " +
        "any behaviour, and refuses to continue otherwise",
        payoutReal.proofFirst);

    const payoutMutate = (from, to) => {
        const out = payout.replace(from, to);
        return out === payout ? null : appPoolContract(out, PAYOUT_FIRST, PAYOUT_OPTS);
    };
    const P_CAPTURE = 'const appPool = (await import("../config/database.js")).default;\n';
    const P_WORKER = '} = await import("../payments/PayoutRecoveryWorker.js");\n';
    const P_APP_END =
        '        { name: "end the application pool", run: () => endPool(appPool) },\n';
    const P_TEST_END = '        { name: "end the test pool", run: () => endPool(db) },\n';
    const P_T = '    section("T. teardown");';

    const payoutMutants = {
        noCapture: payoutMutate('appPool = (await import("../config/database.js")',
            'appPool = (await import("../config/elsewhere.js")'),
        lateCapture: (() => {
            const without = payout.replace(P_CAPTURE, "");
            if (without === payout || !without.includes(P_WORKER)) return null;
            return appPoolContract(without.replace(P_WORKER, P_WORKER + P_CAPTURE),
                PAYOUT_FIRST, PAYOUT_OPTS);
        })(),
        noTestProof: payoutMutate("scratchConnectionProof(db, scratch)", "({ ok: true })"),
        noAppProof: payoutMutate("scratchConnectionProof(appPool, scratch)", "({ ok: true })"),
        noRefusal: payoutMutate(
            "REFUSING TO CONTINUE: a pool is not on the scratch database.", "proof failed"),
        noAppEnd: payoutMutate(P_APP_END, ""),
        noTestEnd: payoutMutate(P_TEST_END, ""),
        appBeforeTest: payoutMutate(P_TEST_END + P_APP_END, P_APP_END + P_TEST_END),
        secondDrop: payoutMutate(P_T,
            "    await cleanupScratchDatabase(scratch);\n\n" + P_T),
        swallowedClose: payoutMutate(P_T,
            "    await db.end().catch(() => {});\n\n" + P_T)
    };

    check("G56 the PayoutRecoveryWorkerTest mutations apply - every " +
        "planted change altered the file",
        Object.values(payoutMutants).every((m) => m !== null),
        JSON.stringify(Object.keys(payoutMutants)
            .filter((k) => payoutMutants[k] === null)));
    check("G57 and the contract BITES on it without its early capture, or " +
        "with the capture moved after the worker import",
        payoutMutants.noCapture?.importOrder === false &&
            payoutMutants.lateCapture?.importOrder === false);
    check("G58 ...without either identity proof, or without the refusal",
        [payoutMutants.noTestProof, payoutMutants.noAppProof, payoutMutants.noRefusal]
            .every((m) => m && m.proofFirst === false));
    check("G59 ...without either pool's end, or with the pools ended out " +
        "of order",
        [payoutMutants.noAppEnd, payoutMutants.noTestEnd, payoutMutants.appBeforeTest]
            .every((m) => m && m.teardown === false));
    check("G60 ...and with a second drop or a swallowed pool close in its " +
        "finally", [payoutMutants.secondDrop, payoutMutants.swallowedClose]
            .every((m) => m && m.singleDrop === false));

    // ---- CP534X.18: PayoutRecoveryWiringTest ----
    //
    // Its reapPayouts calls inject `db`, but the worker's transitions
    // run on the application pool, so the same contract applies -
    // with `let appPool = null` before the try (its redirect is inside
    // it, after the migration). Two checks the shared contract does
    // not make: the finally must never import config/database.js
    // (after an early failure that would BUILD the pool from .env),
    // and the one summary line must come after the teardown, or the
    // runner's count would leave T1-T3 out.
    const wiring = read("server/tests/PayoutRecoveryWiringTest.js");
    const WIRING_FIRST = "A4-A7, A45. no provider is a SAFE NO-OP";
    const WIRING_OPTS = { testPool: "db", fixtures: false };
    const SUMMARY_PRINT = /console\.log\(`[^`]*\$\{passed\} passed, \$\{failed\} failed/g;

    const wiringContract = (source) => {
        const src = source
            .split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
        const finallyAt = src.lastIndexOf("} finally {");
        const prints = [...src.matchAll(SUMMARY_PRINT)].map((m) => m.index);
        return {
            ...appPoolContract(source, WIRING_FIRST, WIRING_OPTS),
            declaredNullable: /\blet appPool = null;/.test(src) &&
                src.indexOf("let appPool = null;") < src.indexOf("try {",
                    src.indexOf("await createScratchDatabase(scratch)")),
            noFinallyImport: finallyAt > 0 &&
                !/config\/database\.js/.test(src.slice(finallyAt)),
            summaryAfterTeardown: prints.length === 1 &&
                prints[0] > src.indexOf('section("T. teardown")', finallyAt) &&
                src.indexOf('section("T. teardown")', finallyAt) > finallyAt
        };
    };

    const wiringReal = wiringContract(wiring);

    check("G61 PayoutRecoveryWiringTest ends the test pool, then the " +
        "application pool, then drops - in one runTeardownSteps",
        wiringReal.teardown, JSON.stringify(wiringReal.order));
    check("G61b ...its main finally drops only through that step, and no " +
        "pool close there is swallowed", wiringReal.singleDrop);
    check("G62 its application pool is a nullable binding declared before " +
        "the try, taken after the redirect and before the worker import",
        wiringReal.declaredNullable && wiringReal.importOrder);
    check("G63 it proves BOTH pools are on the scratch database before " +
        "any behaviour, and refuses to continue otherwise",
        wiringReal.proofFirst);
    check("G64 its finally never imports config/database.js - a pool " +
        "never built is skipped, not built", wiringReal.noFinallyImport);
    check("G65 its one summary line comes after the teardown, so T1-T3 " +
        "are in the count the runner reads", wiringReal.summaryAfterTeardown);

    const W_CAPTURE = '    appPool = (await import("../config/database.js")).default;\n';
    const W_WORKER = '    } = await import("../payments/PayoutRecoveryWorker.js");\n';
    const W_APP_END =
        '        { name: "end the application pool", run: () => endPool(appPool) },\n';
    const W_TEST_END = '        { name: "end the test pool", run: () => endPool(db) },\n';
    const W_T = '    section("T. teardown");';
    const W_SUMMARY = "console.log(`\\n  ${passed} passed, ${failed} failed\\n`);\n";

    const wiringMutate = (from, to) => {
        const out = wiring.replace(from, to);
        return out === wiring ? null : wiringContract(out);
    };

    const wiringMutants = {
        noCapture: wiringMutate(W_CAPTURE, ""),
        lateCapture: (() => {
            const without = wiring.replace(W_CAPTURE, "");
            if (without === wiring || !without.includes(W_WORKER)) return null;
            return wiringContract(without.replace(W_WORKER, W_WORKER + W_CAPTURE));
        })(),
        noTestProof: wiringMutate("scratchConnectionProof(db, scratch)", "({ ok: true })"),
        noAppProof: wiringMutate("scratchConnectionProof(appPool, scratch)", "({ ok: true })"),
        noRefusal: wiringMutate(
            "REFUSING TO CONTINUE: a pool is not on the scratch database.", "proof failed"),
        noAppEnd: wiringMutate(W_APP_END, ""),
        noTestEnd: wiringMutate(W_TEST_END, ""),
        reversed: wiringMutate(W_TEST_END + W_APP_END, W_APP_END + W_TEST_END),
        secondDrop: wiringMutate(W_T,
            "    await cleanupScratchDatabase(scratch);\n\n" + W_T),
        swallowedClose: wiringMutate(W_T,
            "    await db.end().catch(() => {});\n\n" + W_T),
        finallyImport: wiringMutate(W_T,
            '    await (await import("../config/database.js")).default.end();\n\n' + W_T),
        summaryFirst: (() => {
            const without = wiring.replace(W_SUMMARY, "");
            if (without === wiring || !without.includes("} finally {")) return null;
            return wiringContract(without.replace("} finally {",
                "    " + W_SUMMARY + "\n} finally {"));
        })()
    };

    check("G66 the PayoutRecoveryWiringTest mutations apply - every planted " +
        "change altered the file",
        Object.values(wiringMutants).every((m) => m !== null),
        JSON.stringify(Object.keys(wiringMutants)
            .filter((k) => wiringMutants[k] === null)));
    check("G67 and the contract BITES on it with the application-pool " +
        "capture missing, or moved after the worker import",
        wiringMutants.noCapture?.importOrder === false &&
            wiringMutants.lateCapture?.importOrder === false);
    check("G68 ...without either identity proof, or without the refusal",
        [wiringMutants.noTestProof, wiringMutants.noAppProof, wiringMutants.noRefusal]
            .every((m) => m && m.proofFirst === false));
    check("G69 ...without either pool's end, or with the ends reversed",
        [wiringMutants.noAppEnd, wiringMutants.noTestEnd, wiringMutants.reversed]
            .every((m) => m && m.teardown === false));
    check("G70 ...with a second drop or a swallowed close in its finally",
        [wiringMutants.secondDrop, wiringMutants.swallowedClose]
            .every((m) => m && m.singleDrop === false));
    check("G71 ...with config/database.js imported from its finally, and " +
        "with the summary printed before the teardown",
        wiringMutants.finallyImport?.noFinallyImport === false &&
            wiringMutants.summaryFirst?.summaryAfterTeardown === false);

    // ---- CP534X.18B: the three gaps CP534X.18A found ----
    //
    // appPoolContract checks the test-pool proof's PRESENCE, not its
    // position; the refusal TEXT, not that it is thrown; and only the
    // exact `.end().catch(() => {})` shape of a swallowed close. These
    // stricter checks are this suite's own - the shared contract, and
    // every suite already held to it, are unchanged.

    /** The block a `{` at or after `from` opens, braces matched. */
    const blockAfter = (src, from) => {
        const open = src.indexOf("{", from);
        if (from < 0 || open < 0) return "";
        let depth = 0;
        for (let i = open; i < src.length; i++) {
            if (src[i] === "{") depth++;
            else if (src[i] === "}" && --depth === 0) return src.slice(open, i + 1);
        }
        return "";
    };

    // A close whose failure is thrown away: `.end()` or endPool(...)
    // followed by a catch whose handler only discards. A handler that
    // DOES something with the error, or a catch on anything that is
    // not a pool close, is not this.
    const SWALLOWED_CLOSE =
        /(?:\.end\(\s*\)|\bendPool\([^()]*\))\s*\.catch\(\s*(?:async\s*)?(?:\(\s*[\w$]*\s*\)|[\w$]+)\s*=>\s*(?:\{\s*\}|undefined|null|void\s+0)\s*\)/;

    const strictWiring = (source) => {
        const src = source
            .split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
        const testAt = src.indexOf("const testProof = await scratchConnectionProof(db, scratch)");
        const appAt = src.indexOf("const appProof = await scratchConnectionProof(appPool, scratch)");
        const behaviour = src.indexOf(`section("${WIRING_FIRST}")`);
        const firstWrite = src.search(/\b(?:INSERT INTO|DELETE FROM|UPDATE\s+[a-z_]+\s+SET)\b/);
        const guardAt = src.indexOf("if (!testProof.ok || !appProof.ok)");
        const guard = blockAfter(src, guardAt);
        return {
            proofsBeforeBehaviour: testAt > 0 && appAt > 0 && behaviour > 0 &&
                firstWrite > 0 && Math.max(testAt, appAt) < Math.min(behaviour, firstWrite),
            refusalThrown: guardAt > Math.max(testAt, appAt) && guardAt < behaviour &&
                testAt > 0 && appAt > 0 &&
                /^\{\s*throw new Error\(\s*"REFUSING TO CONTINUE: a pool is not on the scratch database\."\s*\);\s*\}$/
                    .test(guard),
            noSwallowedClose: src.lastIndexOf("} finally {") > 0 &&
                !SWALLOWED_CLOSE.test(src.slice(src.lastIndexOf("} finally {")))
        };
    };

    const strictReal = strictWiring(wiring);

    check("G72 PayoutRecoveryWiringTest proves BOTH pools before its first " +
        "behaviour section AND before any fixture write",
        strictReal.proofsBeforeBehaviour);
    check("G72b ...and the guard after both proofs, covering both, THROWS " +
        "the refusal - nothing else in it", strictReal.refusalThrown);
    check("G73 no pool close in its finally is swallowed, in any of the " +
        "common discarding forms", strictReal.noSwallowedClose);

    const TEST_PROOF_LINE =
        "        const testProof = await scratchConnectionProof(db, scratch);\n";
    const APP_PROOF_LINE =
        "        const appProof = await scratchConnectionProof(appPool, scratch);\n";
    const SECTION_A_LINE = `    section("${WIRING_FIRST}");\n`;
    const GUARD_LINE = "        if (!testProof.ok || !appProof.ok) {\n";
    const THROW_LINES = "            throw new Error(\n" +
        '                "REFUSING TO CONTINUE: a pool is not on the scratch database.");\n';
    const AFTER_PROOFS = "    const one = async (sql, p) => (await db.query(sql, p)).rows[0];\n";
    const W_SECTION_T = '    section("T. teardown");';

    const moveLine = (line, anchor) => {
        const without = wiring.replace(line, "");
        return without === wiring || !without.includes(anchor)
            ? null : without.replace(anchor, anchor + line);
    };
    const plant = (from, to) => {
        const out = wiring.replace(from, to);
        return out === wiring ? null : out;
    };

    const strictSources = {
        testProofLate: moveLine(TEST_PROOF_LINE, SECTION_A_LINE),
        appProofLate: moveLine(APP_PROOF_LINE, SECTION_A_LINE),
        refusalLogged: plant(THROW_LINES, THROW_LINES.replace("throw new Error(", "console.log(")),
        refusalReturned: plant(THROW_LINES, "            return;\n"),
        guardOneProof: plant(GUARD_LINE, "        if (!testProof.ok) {\n"),
        appProofAfterGuard: moveLine(APP_PROOF_LINE, AFTER_PROOFS),
        swallowedUndefined: plant(W_SECTION_T,
            "    await db.end().catch(() => undefined);\n\n" + W_SECTION_T),
        swallowedNull: plant(W_SECTION_T,
            "    await appPool.end().catch(() => null);\n\n" + W_SECTION_T),
        swallowedEndPool: plant(W_SECTION_T,
            "    await endPool(db).catch((error) => {});\n\n" + W_SECTION_T),
        constPool: (() => {
            const out = plant("let appPool = null;\n", "");
            return out === null || !out.includes(W_CAPTURE) ? null
                : out.replace(W_CAPTURE, W_CAPTURE.replace("    appPool =", "    const appPool ="));
        })()
    };

    const strictOf = (k) => strictSources[k] && strictWiring(strictSources[k]);
    const sharedOf = (k) => strictSources[k] && wiringContract(strictSources[k]);

    check("G74 the CP534X.18B mutations apply - every planted change " +
        "altered the file",
        Object.values(strictSources).every((s) => s !== null),
        JSON.stringify(Object.keys(strictSources)
            .filter((k) => strictSources[k] === null)));

    // The weaker shared check still PASSES each late-proof and
    // log-instead-of-throw mutant - which is the gap this closes.
    check("G75 the stricter contract REJECTS either proof moved after the " +
        "behaviour section (which the shared proofFirst check misses for " +
        "the test pool)",
        strictOf("testProofLate")?.proofsBeforeBehaviour === false &&
            strictOf("appProofLate")?.proofsBeforeBehaviour === false,
        JSON.stringify({ sharedMissesTestProofLate:
            sharedOf("testProofLate")?.proofFirst === true }));
    check("G76 ...a refusal that is logged or returned instead of THROWN, a " +
        "guard that ignores the application pool's proof, and a guard " +
        "placed before that proof",
        ["refusalLogged", "refusalReturned", "guardOneProof", "appProofAfterGuard"]
            .every((k) => strictOf(k)?.refusalThrown === false),
        JSON.stringify({ sharedMissesLoggedRefusal:
            sharedOf("refusalLogged")?.proofFirst === true }));
    check("G77 ...and a swallowed close as .catch(() => undefined), " +
        ".catch(() => null) or on endPool(...)",
        ["swallowedUndefined", "swallowedNull", "swallowedEndPool"]
            .every((k) => strictOf(k)?.noSwallowedClose === false),
        JSON.stringify({ sharedMissesUndefined:
            sharedOf("swallowedUndefined")?.singleDrop === true }));
    check("G77b the swallowed-close check does NOT match error handling that " +
        "keeps the error, or a catch on something that is not a pool close",
        !SWALLOWED_CLOSE.test("await db.end().catch((error) => { failures.push(error); });") &&
            !SWALLOWED_CLOSE.test("await endPool(db).catch((e) => report(e));") &&
            !SWALLOWED_CLOSE.test('const r = await db.query("SELECT 1").catch(() => null);') &&
            !SWALLOWED_CLOSE.test("await fs.promises.rm(dir).catch(() => {});") &&
            SWALLOWED_CLOSE.test("await db.end().catch(() => {});") &&
            SWALLOWED_CLOSE.test("await pool.end().catch(async (e) => void 0);"));
    check("G78 and the contract REJECTS the application pool declared as a " +
        "const at its capture - it must stay a nullable binding so an early " +
        "failure can skip it (the import-order check alone still passes it)",
        sharedOf("constPool")?.declaredNullable === false &&
            sharedOf("constPool")?.importOrder === true);

    // ---- CP534X.19: MoneyIngressProviderDispatchTest ----
    //
    // A different lifecycle from every suite above, so its own
    // contract: NO test pool (nothing there queries the database
    // directly - the route ingests through the application pool), a
    // SKIP path that still drives the route over HTTP and so must be
    // SEVERED rather than left to .env, an HTTP server per request,
    // and a drop only when a scratch database exists.
    const ingress = read("server/tests/MoneyIngressProviderDispatchTest.js");
    const INGRESS_SUMMARY =
        /console\.log\(\s*`[^`]*\$\{passed\} passed, \$\{failed\} failed/g;

    const ingressContract = (source) => {
        const src = source
            .split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
        const mainTry = src.indexOf("try {", src.indexOf("const openServers"));
        const redirect = src.indexOf("redirectProcessToScratch(scratch)");
        const sever = src.indexOf("Object.assign(process.env, SEVERED_CONNECTION)");
        const appImport = src.indexOf('await import("../config/database.js")');
        const firstApp = src.search(/await import\("\.\.\/(?!config\/database\.js")/);
        const scratchProof = src.indexOf("scratchConnectionProof(appPool, scratch)");
        // CP534X.26D: the skip path's proof is now that the pool IS the
        // in-process stand-in (no longer that it was built severed).
        const severProof = src.indexOf("appPool === standIn.default");
        const injectAt = src.indexOf('injection = await import("./support/injectRejectingDatabase.js")');
        const ifBranch = src.slice(src.indexOf("if (permission.ok) {"),
            src.indexOf("} else {", src.indexOf("if (permission.ok) {")));
        const firstWrite = src.indexOf("const probe = await legacyRequest()");
        const firstSection = src.indexOf('section("R1-R2. the legacy rail is unchanged")');
        const finallyAt = src.lastIndexOf("} finally {");
        const tail = finallyAt > 0 ? src.slice(finallyAt) : "";
        const steps = tail.indexOf("await runTeardownSteps([");
        const body = steps >= 0 ? tail.slice(steps, tail.indexOf("]);", steps)) : "";
        const at = (needle) => body.indexOf(needle);
        const prints = [...src.matchAll(INGRESS_SUMMARY)].map((m) => m.index);
        const req = blockAfter(src, src.indexOf("async function request("));
        return {
            declared: /\blet appPool = null;/.test(src) &&
                src.indexOf("let appPool = null;") < mainTry &&
                src.indexOf("const openServers = new Set();") < mainTry,
            severedSkip: sever > 0 && sever < appImport &&
                /\}\s*else\s*\{[^}]*Object\.assign\(process\.env, SEVERED_CONNECTION\)/
                    .test(src),
            // CP534X.26D: the stand-in is injected on the skip path only,
            // after the sever and before config/database.js is imported.
            injectedSkip: injectAt > sever && injectAt < appImport &&
                /\}\s*else\s*\{[^}]*Object\.assign\(process\.env, SEVERED_CONNECTION\);\s*injection = await import\(/
                    .test(src) &&
                ifBranch.length > 0 && !/injectRejectingDatabase|rejectingApplicationDatabase/.test(ifBranch),
            importOrder: redirect > 0 && redirect < appImport &&
                appImport > 0 && appImport < firstApp &&
                /\bappPool = \(await import\("\.\.\/config\/database\.js"\)/.test(src),
            proofFirst: scratchProof > appImport && severProof > appImport &&
                Math.max(scratchProof, severProof) < Math.min(firstWrite, firstSection) &&
                /^\{\s*throw new Error\(\s*"REFUSING TO CONTINUE: the application pool is not on the scratch database\."\s*\);\s*\}$/
                    .test(blockAfter(src, src.indexOf("if (!appProof.ok)"))) &&
                /^\{\s*throw new Error\(\s*"REFUSING TO CONTINUE: the application pool is not the in-process stand-in\."\s*\);\s*\}$/
                    .test(blockAfter(src, src.indexOf("if (!injected)"))),
            serversTracked: /const server = app\.listen\(0\);\s*openServers\.add\(server\);/.test(req) &&
                /\}\s*finally\s*\{[\s\S]*server\.close[\s\S]*openServers\.delete\(server\);/.test(req),
            teardown: steps >= 0 && at("closeServer(server)") >= 0 &&
                at("closeServer(server)") < at("endPool(appPool)") &&
                at("endPool(appPool)") >= 0 &&
                at("endPool(appPool)") < at("cleanupScratchDatabase(scratch)"),
            singleDrop: (tail.match(/cleanupScratchDatabase\(scratch\)/g) || []).length === 1 &&
                !SWALLOWED_CLOSE.test(tail),
            noFinallyImport: finallyAt > 0 && !/config\/database\.js/.test(tail),
            summaryAfterTeardown: prints.length === 1 &&
                prints[0] > src.indexOf('section("T. teardown")', finallyAt) &&
                src.indexOf('section("T. teardown")', finallyAt) > finallyAt
        };
    };

    const ingressReal = ingressContract(ingress);

    check("G79 MoneyIngressProviderDispatchTest declares its application " +
        "pool (nullable) and its server set before the main try",
        ingressReal.declared);
    check("G80 its SKIP path severs the application connection before " +
        "the route is imported - .env can no longer choose the server",
        ingressReal.severedSkip);
    check("G81 its application pool is taken after the database decision " +
        "and before the first application module", ingressReal.importOrder);
    check("G82 it proves the pool before its first write - the scratch " +
        "identity, or (CP534X.26D) that it is the in-process stand-in - " +
        "and THROWS otherwise",
        ingressReal.proofFirst);
    check("G83 every per-request server is tracked until its own finally " +
        "has closed it", ingressReal.serversTracked);
    check("G84 its teardown closes any open server, then ends the " +
        "application pool, then drops - in one runTeardownSteps",
        ingressReal.teardown, JSON.stringify(Object.keys(ingressReal)
            .filter((k) => !ingressReal[k])));
    check("G84b ...drops only there, swallows no close, never imports " +
        "config/database.js, and prints its one summary after T",
        ingressReal.singleDrop && ingressReal.noFinallyImport &&
            ingressReal.summaryAfterTeardown);

    const I_CAPTURE = '    appPool = (await import("../config/database.js")).default;\n';
    const I_RAWBODY = '        await import("../middleware/rawBody.js");\n';
    const I_SEVER = "            Object.assign(process.env, SEVERED_CONNECTION);\n";
    const I_INJECT = '            injection = await import("./support/injectRejectingDatabase.js");\n';
    const I_SERVER_STEP_OPEN = '            name: "close any HTTP server still open",';
    const I_APP_END_CALL = "                return endPool(appPool);\n";
    const I_T = '    section("T. teardown");';
    const I_SUMMARY_LINE = "    `\\n  ${passed} passed, ${failed} failed, ${skipped} skipped\\n`\n";

    const ingressPlant = (from, to) => {
        const out = ingress.replace(from, to);
        return out === ingress ? null : out;
    };
    const ingressMove = (line, anchor) => {
        const without = ingress.replace(line, "");
        return without === ingress || !without.includes(anchor)
            ? null : without.replace(anchor, anchor + line);
    };

    const ingressSources = {
        noCapture: ingressPlant(I_CAPTURE, ""),
        lateCapture: ingressMove(I_CAPTURE, I_RAWBODY),
        noSever: ingressPlant(I_SEVER, ""),
        severAfterCapture: ingressMove(I_SEVER, I_CAPTURE),
        noScratchProof: ingressPlant("scratchConnectionProof(appPool, scratch)", "({ ok: true })"),
        scratchRefusalLogged: ingressPlant(
            '            throw new Error(\n                "REFUSING TO CONTINUE: the application pool is not on the scratch database.");',
            '            console.log(\n                "REFUSING TO CONTINUE: the application pool is not on the scratch database.");'),
        severRefusalLogged: ingressPlant(
            '            throw new Error(\n                "REFUSING TO CONTINUE: the application pool is not the in-process stand-in.");',
            '            console.log(\n                "REFUSING TO CONTINUE: the application pool is not the in-process stand-in.");'),
        // CP534X.26D: the injection removed, moved after the capture, or
        // copied into the scratch branch.
        noInjection: ingressPlant(I_INJECT, ""),
        injectionAfterCapture: ingressMove(I_INJECT, I_CAPTURE),
        injectionInScratchBranch: ingressPlant(
            "            redirectProcessToScratch(scratch);\n",
            "            redirectProcessToScratch(scratch);\n" + I_INJECT),
        proofAfterProbe: ingressMove(
            "        const appProof = await scratchConnectionProof(appPool, scratch);\n",
            "        const probe = await legacyRequest();\n"),
        untrackedServer: ingressPlant("        openServers.add(server);\n", ""),
        noAppEnd: ingressPlant(I_APP_END_CALL, "                return undefined;\n"),
        serverAfterPool: (() => {
            const open = ingress.indexOf("        {\n" + I_SERVER_STEP_OPEN);
            const close = ingress.indexOf("        },\n", open) + "        },\n".length;
            if (open < 0) return null;
            const step = ingress.slice(open, close);
            const without = ingress.slice(0, open) + ingress.slice(close);
            const appStep = without.indexOf('            name: "end the application pool",');
            const appClose = without.indexOf("        },\n", appStep) + "        },\n".length;
            return appStep < 0 ? null
                : without.slice(0, appClose) + step + without.slice(appClose);
        })(),
        secondDrop: ingressPlant(I_T, "    await cleanupScratchDatabase(scratch);\n\n" + I_T),
        swallowedClose: ingressPlant(I_T, "    await appPool.end().catch(() => null);\n\n" + I_T),
        finallyImport: ingressPlant(I_T,
            '    await (await import("../config/database.js")).default.end();\n\n' + I_T),
        summaryFirst: (() => {
            const block = "console.log(\n" + I_SUMMARY_LINE + ");\n";
            const without = ingress.replace(block, "");
            return without === ingress ? null
                : without.replace("} finally {", "    " + block + "\n} finally {");
        })()
    };

    const ingressOf = (k) => ingressSources[k] && ingressContract(ingressSources[k]);

    check("G85 the MoneyIngressProviderDispatchTest mutations apply - every " +
        "planted change altered the file",
        Object.values(ingressSources).every((s) => s !== null),
        JSON.stringify(Object.keys(ingressSources)
            .filter((k) => ingressSources[k] === null)));
    check("G86 and its contract BITES on the capture missing or moved after " +
        "the first application import, and on the skip path left unsevered " +
        "or severed only after the pool was built",
        ingressOf("noCapture")?.importOrder === false &&
            ingressOf("lateCapture")?.importOrder === false &&
            ingressOf("noSever")?.severedSkip === false &&
            ingressOf("severAfterCapture")?.severedSkip === false);
    check("G86b its SKIP path injects the in-process stand-in after the " +
        "sever and before config/database.js is imported - never on the " +
        "scratch path - and the contract BITES on the injection removed, " +
        "moved after the capture, or copied into the scratch branch",
        ingressReal.injectedSkip &&
            ingressOf("noInjection")?.injectedSkip === false &&
            ingressOf("injectionAfterCapture")?.injectedSkip === false &&
            ingressOf("injectionInScratchBranch")?.injectedSkip === false,
        JSON.stringify(["noInjection", "injectionAfterCapture", "injectionInScratchBranch"]
            .map((k) => [k, ingressOf(k)?.injectedSkip])));
    check("G87 ...on the scratch proof missing or moved after the first " +
        "write, and on either refusal logged instead of thrown",
        ["noScratchProof", "proofAfterProbe", "scratchRefusalLogged",
            "severRefusalLogged"].every((k) => ingressOf(k)?.proofFirst === false));
    check("G88 ...on a server not tracked, the application pool never " +
        "ended, and the server step moved after the pool's end",
        ingressOf("untrackedServer")?.serversTracked === false &&
            ingressOf("noAppEnd")?.teardown === false &&
            ingressOf("serverAfterPool")?.teardown === false);
    check("G89 ...and on a second drop, a swallowed close, config/database.js " +
        "imported from the finally, and the summary printed before teardown",
        ingressOf("secondDrop")?.singleDrop === false &&
            ingressOf("swallowedClose")?.singleDrop === false &&
            ingressOf("finallyImport")?.noFinallyImport === false &&
            ingressOf("summaryFirst")?.summaryAfterTeardown === false);

    // ---- CP534X.20B: NO CLOSE OUTSIDE THE TEARDOWN STEPS ----
    //
    // Every contract above looks INSIDE runTeardownSteps([...]) for
    // the right steps in the right order. None looked at the rest of
    // the finally, so an early `if (db) { await db.end(); }` before
    // the helper passed them all - and if that end() rejects, it
    // throws out of the finally before the server, the other pool and
    // the drop ever get their turn. A close after the helper returns
    // is the same mistake the other way round (a second end() on a
    // pg.Pool rejects).
    //
    // So: in the main finally, through to the end of the file, the
    // ONLY pool, server or scratch-cleanup calls are the ones inside
    // the one runTeardownSteps([...]) body. Calls before the finally -
    // request.end() on an outgoing HTTP request, a per-request server
    // closed in its own finally - are not teardown and are not seen.
    const CLOSE_CALL =
        /\.end\(\s*\)|\bendPool\(|\bcloseServers?\(|\.close\(|\bcleanupScratchDatabase\(|\bdropScratchDatabase\(/;

    const closesOnlyInSteps = (source) => {
        const src = source
            .split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
        const finallyAt = src.lastIndexOf("} finally {");
        if (finallyAt < 0) return false;
        const tail = src.slice(finallyAt);
        const steps = tail.indexOf("await runTeardownSteps([");
        const end = steps < 0 ? -1 : tail.indexOf("]);", steps);
        if (end < 0) return false;
        return !CLOSE_CALL.test(tail.slice(0, steps) + tail.slice(end + 3));
    };

    // ---- CP534X.20: ApprovalDriftOperatorReviewTest ----
    //
    // Test pool `db`, no fixture-row step, ONE server for the whole
    // run, and a router whose every call - the authority check on each
    // request included - defaults to the application pool. Its fixture
    // writes (users, a grant) come BEFORE section A, so "before the
    // first behaviour" is not enough: both proofs must precede the
    // first write and the server. Built from the shared pieces -
    // appPoolContract, serverClosedFirst, blockAfter, SWALLOWED_CLOSE.
    const drift = read("server/tests/ApprovalDriftOperatorReviewTest.js");
    const DRIFT_FIRST = "A - vocabulary and absence";
    const DRIFT_OPTS = { testPool: "db", fixtures: false };
    const DRIFT_SUMMARY = /console\.log\(`[^`]*\$\{passed\} passed, \$\{failed\} failed/g;

    const driftContract = (source) => {
        const src = source
            .split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
        const shared = appPoolContract(source, DRIFT_FIRST, DRIFT_OPTS);
        const mainTry = src.indexOf("try {", src.indexOf("await createScratchDatabase(scratch)"));
        const testAt = src.indexOf("const testProof = await scratchConnectionProof(db, scratch)");
        const appAt = src.indexOf("const appProof = await scratchConnectionProof(appPool, scratch)");
        const firstWrite = Math.min(
            ...[src.indexOf("const operator = await makeUser()"),
                src.indexOf("server = app.listen(0)"),
                src.indexOf(`section("${DRIFT_FIRST}")`)]
                .map((i) => (i < 0 ? Infinity : i)));
        const guardAt = src.indexOf("if (!testProof.ok || !appProof.ok)");
        const finallyAt = src.lastIndexOf("} finally {");
        const tail = finallyAt > 0 ? src.slice(finallyAt) : "";
        const prints = [...src.matchAll(DRIFT_SUMMARY)].map((m) => m.index);
        const tAt = src.indexOf('section("T. teardown")', finallyAt);
        return {
            ...shared,
            declaredNullable: /\blet appPool = null;/.test(src) &&
                src.indexOf("let appPool = null;") < mainTry,
            proofsBeforeWrites: testAt > 0 && appAt > 0 &&
                Math.max(testAt, appAt) < firstWrite && firstWrite !== Infinity,
            refusalThrown: guardAt > Math.max(testAt, appAt) && guardAt < firstWrite &&
                /^\{\s*throw new Error\(\s*"REFUSING TO CONTINUE: a pool is not on the scratch database\."\s*\);\s*\}$/
                    .test(blockAfter(src, guardAt)),
            serverFirst: serverClosedFirst(source),
            noSwallowedClose: tail.length > 0 && !SWALLOWED_CLOSE.test(tail),
            noFinallyImport: tail.length > 0 && !/config\/database\.js/.test(tail),
            summaryAfterTeardown: prints.length === 1 && tAt > finallyAt && prints[0] > tAt,
            closesOnlyInSteps: closesOnlyInSteps(source)
        };
    };

    const driftReal = driftContract(drift);

    check("G90 ApprovalDriftOperatorReviewTest ends the test pool, then the " +
        "application pool, then drops - in one runTeardownSteps",
        driftReal.teardown, JSON.stringify(driftReal.order));
    check("G90b ...its finally drops only there, and swallows no close in " +
        "any common discarding form",
        driftReal.singleDrop && driftReal.noSwallowedClose);
    check("G91 its application pool is a nullable binding declared before " +
        "the try, taken after the redirect and before any application import",
        driftReal.declaredNullable && driftReal.importOrder);
    check("G92 it proves BOTH pools before its first fixture write and " +
        "before the server exists - not merely before section A",
        driftReal.proofsBeforeWrites);
    check("G92b ...and the guard after both proofs THROWS the refusal",
        driftReal.refusalThrown);
    check("G93 its one server is closed first, through closeServer, before " +
        "either pool is ended - and nowhere else in the finally",
        driftReal.serverFirst);
    check("G93b its finally never imports config/database.js, and its one " +
        "summary line comes after the teardown",
        driftReal.noFinallyImport && driftReal.summaryAfterTeardown);

    const D_CAPTURE = '    appPool = (await import("../config/database.js")).default;\n';
    const D_FIRST_APP = '        await import("../reconciliation/ReviewIntegrityContract.js");\n';
    const D_APP_PROOF =
        "        const appProof = await scratchConnectionProof(appPool, scratch);\n";
    const D_FIRST_WRITE = "    const operator = await makeUser();\n";
    const D_THROW = "            throw new Error(\n" +
        '                "REFUSING TO CONTINUE: a pool is not on the scratch database.");\n';
    const D_SERVER_STEP =
        '        { name: "close the HTTP server", run: () => closeServer(server) },\n';
    const D_APP_END =
        '        { name: "end the application pool", run: () => endPool(appPool) },\n';
    const D_TEST_END = "                return endPool(db);\n";
    const D_T = '    section("T. teardown");';
    const D_SUMMARY = "console.log(`\\n  ${passed} passed, ${failed} failed\\n`);\n";

    const driftPlant = (from, to) => {
        const out = drift.replace(from, to);
        return out === drift ? null : out;
    };
    const driftMove = (line, anchor) => {
        const without = drift.replace(line, "");
        return without === drift || !without.includes(anchor)
            ? null : without.replace(anchor, anchor + line);
    };

    const driftSources = {
        noCapture: driftPlant(D_CAPTURE, ""),
        lateCapture: driftMove(D_CAPTURE, D_FIRST_APP),
        constPool: (() => {
            const out = driftPlant("let appPool = null;\n", "");
            return out === null ? null
                : out.replace(D_CAPTURE, D_CAPTURE.replace("    appPool =", "    const appPool ="));
        })(),
        noTestProof: driftPlant("scratchConnectionProof(db, scratch)", "({ ok: true })"),
        noAppProof: driftPlant("scratchConnectionProof(appPool, scratch)", "({ ok: true })"),
        appProofAfterWrites: driftMove(D_APP_PROOF, D_FIRST_WRITE),
        refusalLogged: driftPlant(D_THROW, D_THROW.replace("throw new Error(", "console.log(")),
        noAppEnd: driftPlant(D_APP_END, ""),
        noTestEnd: driftPlant(D_TEST_END, "                return undefined;\n"),
        poolsReversed: (() => {
            const appOut = drift.indexOf(D_APP_END);
            const testStep = drift.indexOf('        {\n            name: "end the test pool",');
            if (appOut < 0 || testStep < 0) return null;
            const without = drift.replace(D_APP_END, "");
            return without.replace('        {\n            name: "end the test pool",',
                D_APP_END + '        {\n            name: "end the test pool",');
        })(),
        noServerStep: driftPlant(D_SERVER_STEP, ""),
        serverLast: driftMove(D_SERVER_STEP, D_APP_END),
        bareServerClose: (() => {
            const out = driftPlant(D_SERVER_STEP, "");
            return out === null ? null : out.replace("    const teardown = await runTeardownSteps([",
                "    await new Promise((resolve) => server.close(resolve));\n\n" +
                "    const teardown = await runTeardownSteps([");
        })(),
        secondDrop: driftPlant(D_T, "    await cleanupScratchDatabase(scratch);\n\n" + D_T),
        swallowedClose: driftPlant(D_T, "    await db.end().catch(() => undefined);\n\n" + D_T),
        finallyImport: driftPlant(D_T,
            '    await (await import("../config/database.js")).default.end();\n\n' + D_T),
        summaryFirst: (() => {
            const without = drift.replace(D_SUMMARY, "");
            return without === drift ? null
                : without.replace("\n} finally {\n\n    // CP534X.20",
                    "\n    " + D_SUMMARY + "} finally {\n\n    // CP534X.20");
        })()
    };

    const driftOf = (k) => driftSources[k] && driftContract(driftSources[k]);

    check("G94 the ApprovalDriftOperatorReviewTest mutations apply - every " +
        "planted change altered the file",
        Object.values(driftSources).every((s) => s !== null && s !== drift),
        JSON.stringify(Object.keys(driftSources)
            .filter((k) => driftSources[k] === null || driftSources[k] === drift)));
    check("G95 and its contract BITES on the capture missing, moved after " +
        "the first application import, or made a const",
        driftOf("noCapture")?.importOrder === false &&
            driftOf("lateCapture")?.importOrder === false &&
            driftOf("constPool")?.declaredNullable === false);
    check("G96 ...on either proof missing, the app proof moved after the " +
        "first fixture write, and the refusal logged instead of thrown",
        driftOf("noTestProof")?.proofsBeforeWrites === false &&
            driftOf("noAppProof")?.proofsBeforeWrites === false &&
            driftOf("appProofAfterWrites")?.proofsBeforeWrites === false &&
            driftOf("refusalLogged")?.refusalThrown === false);
    check("G97 ...on either pool's end removed or the ends reversed",
        ["noAppEnd", "noTestEnd", "poolsReversed"]
            .every((k) => driftOf(k)?.teardown === false));
    check("G98 ...on the server step removed, moved after the pools, or " +
        "replaced by a bare server.close in the finally",
        ["noServerStep", "serverLast", "bareServerClose"]
            .every((k) => driftOf(k)?.serverFirst === false));
    check("G99 ...and on a second drop, a swallowed close, config/database.js " +
        "imported from the finally, and the summary printed before teardown",
        driftOf("secondDrop")?.singleDrop === false &&
            driftOf("swallowedClose")?.noSwallowedClose === false &&
            driftOf("finallyImport")?.noFinallyImport === false &&
            driftOf("summaryFirst")?.summaryAfterTeardown === false);

    // ---- CP534X.20B: closes only inside the teardown steps ----
    {
        const D_STEPS_CALL = "    const teardown = await runTeardownSteps([";
        const D_SECTION_T = '    section("T. teardown");';
        const drift20b = {
            earlyEnd: driftPlant(D_STEPS_CALL,
                "    if (db) { await db.end(); }\n\n" + D_STEPS_CALL),
            lateClose: driftPlant(D_SECTION_T,
                D_SECTION_T + "\n\n    await appPool.end();"),
            directCleanup: driftPlant(D_STEPS_CALL,
                "    await cleanupScratchDatabase(scratch);\n\n" + D_STEPS_CALL)
        };
        const of20b = (k) => drift20b[k] && driftContract(drift20b[k]);

        // The saved file's request.end() (the call() helper) is the
        // legitimate .end() this must not flag: it sits before the
        // finally, so the real source passes with it present.
        const realSrc = drift.split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
        const requestEndAt = realSrc.indexOf("request.end();");

        check("G100 ApprovalDriftOperatorReviewTest closes pools, the server " +
            "and the scratch database ONLY inside its runTeardownSteps([...])",
            driftReal.closesOnlyInSteps === true);
        check("G100b ...and that check does not flag its legitimate " +
            "request.end() - which is outside the finally",
            requestEndAt > 0 && requestEndAt < realSrc.lastIndexOf("} finally {") &&
                driftReal.closesOnlyInSteps === true);
        check("G101 the CP534X.20B mutations apply - every planted change " +
            "altered the file",
            Object.values(drift20b).every((s) => s !== null && s !== drift),
            JSON.stringify(Object.keys(drift20b)
                .filter((k) => drift20b[k] === null || drift20b[k] === drift)));
        check("G102 and it BITES on an unguarded `if (db) { await db.end(); }` " +
            "before the helper, a pool closed after it returns, and a scratch " +
            "cleanup outside it",
            ["earlyEnd", "lateClose", "directCleanup"]
                .every((k) => of20b(k)?.closesOnlyInSteps === false),
            JSON.stringify(Object.fromEntries(["earlyEnd", "lateClose", "directCleanup"]
                .map((k) => [k, {
                    closesOnlyInSteps: of20b(k)?.closesOnlyInSteps,
                    teardown: of20b(k)?.teardown,
                    singleDrop: of20b(k)?.singleDrop,
                    serverFirst: of20b(k)?.serverFirst
                }]))));
        check("G102b the early end() and the late close are missed by every " +
            "pre-CP534X.20B teardown check - the gap this closes was real " +
            "(a direct cleanup was already caught by singleDrop's count)",
            ["earlyEnd", "lateClose"].every((k) =>
                of20b(k)?.teardown === true && of20b(k)?.singleDrop === true &&
                of20b(k)?.noSwallowedClose === true && of20b(k)?.serverFirst === true) &&
                of20b("directCleanup")?.singleDrop === false);

        // The same gap existed in appPoolContract, wiringContract and
        // ingressContract - they share teardownOrder and the same
        // finally-slice checks. Rather than rework each, the one
        // helper is applied to every suite those contracts hold.
        const CONTRACTED = ["TurnTimeoutTest", "MatchAbandonmentReaperTest",
            "DoubleAbandonmentTest", "CancelWaitingMatchTest",
            "WaitingMatchReaperTest", "PlayerPresenceTest",
            "WithdrawalAccountingTest", "WithdrawalReviewServiceTest",
            "WithdrawalSafetyGateTest", "SettlementStatusGuardTest",
            "PayoutRecoveryWorkerTest", "PayoutRecoveryWiringTest",
            "MoneyIngressProviderDispatchTest", "ApprovalDriftOperatorReviewTest"];
        const outsiders = CONTRACTED.filter((name) =>
            !closesOnlyInSteps(read(`server/tests/${name}.js`)));
        check("G103 every suite the teardown contracts cover (" +
            `${CONTRACTED.length}) closes only inside its runTeardownSteps([...])`,
            outsiders.length === 0, JSON.stringify(outsiders));
    }

    // ---- CP534X.21: ReconciliationHttpTest ----
    //
    // Same lifecycle as ApprovalDriftOperatorReviewTest - test pool
    // `db`, one server, a router whose every call (the authority
    // check included) defaults to the application pool - with one
    // difference: its redirect is at top level, BEFORE an offline
    // section S and a no-opt-in exit, and nothing database-backed may
    // be imported until that exit has had its chance. Built from the
    // shared pieces; nothing above is changed.
    {
        const recon = read("server/tests/ReconciliationHttpTest.js");
        const RECON_FIRST = "A. authentication and authorization";
        const RECON_SKIP_EXIT = "process.exit(offlineFailed === 0 ? 2 : 1)";

        const reconContract = (source) => {
            const src = source
                .split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
            const shared = appPoolContract(source, RECON_FIRST,
                { testPool: "db", fixtures: false });
            const mainTry = src.indexOf("try {", src.indexOf("await createScratchDatabase(scratch)"));
            const testAt = src.indexOf("const testProof = await scratchConnectionProof(db, scratch)");
            const appAt = src.indexOf("const appProof = await scratchConnectionProof(appPool, scratch)");
            const firstUse = Math.min(...[
                src.indexOf("server = app.listen(0)"),
                src.indexOf("const player = await makeUser()"),
                src.indexOf(`section("${RECON_FIRST}")`)
            ].map((i) => (i < 0 ? Infinity : i)));
            const guardAt = src.indexOf("if (!testProof.ok || !appProof.ok)");
            const skipExit = src.indexOf(RECON_SKIP_EXIT);
            const firstAppImport = src.search(/await import\("\.\.\//);
            const finallyAt = src.lastIndexOf("} finally {");
            const tail = finallyAt > 0 ? src.slice(finallyAt) : "";
            const tAt = src.indexOf('section("T. teardown")', finallyAt);
            const prints = [...src.matchAll(
                /console\.log\(`[^`]*\$\{passed\} passed, \$\{failed\} failed/g)].map((m) => m.index);
            return {
                ...shared,
                declaredNullable: /\blet appPool = null;/.test(src) &&
                    src.indexOf("let appPool = null;") < mainTry,
                noOptInExitsFirst: skipExit > 0 && firstAppImport > skipExit &&
                    skipExit < src.indexOf("await createScratchDatabase(scratch)"),
                proofsBeforeUse: testAt > 0 && appAt > 0 && firstUse !== Infinity &&
                    Math.max(testAt, appAt) < firstUse,
                refusalThrown: guardAt > Math.max(testAt, appAt) && guardAt < firstUse &&
                    /^\{\s*throw new Error\(\s*"REFUSING TO CONTINUE: a pool is not on the scratch database\."\s*\);\s*\}$/
                        .test(blockAfter(src, guardAt)),
                serverFirst: serverClosedFirst(source),
                noSwallowedClose: tail.length > 0 && !SWALLOWED_CLOSE.test(tail),
                noRawDrop: !/\bdropScratchDatabase\(/.test(src),
                noFinallyImport: tail.length > 0 && !/config\/database\.js/.test(tail),
                summaryAfterTeardown: prints.length === 1 && tAt > finallyAt && prints[0] > tAt,
                closesOnlyInSteps: closesOnlyInSteps(source)
            };
        };

        const reconReal = reconContract(recon);

        check("G104 ReconciliationHttpTest ends the test pool, then the " +
            "application pool, then drops - in one runTeardownSteps",
            reconReal.teardown, JSON.stringify(reconReal.order));
        check("G104b ...drops only there, through cleanupScratchDatabase - " +
            "no second drop, no raw dropScratchDatabase, no swallowed close",
            reconReal.singleDrop && reconReal.noRawDrop && reconReal.noSwallowedClose);
        check("G105 its no-opt-in exit comes before ANY application import " +
            "and before a scratch database exists",
            reconReal.noOptInExitsFirst);
        check("G106 its application pool is a nullable binding declared " +
            "before the try, taken after the redirect and before the router",
            reconReal.declaredNullable && reconReal.importOrder);
        check("G107 it proves BOTH pools before the server listens, before " +
            "the first fixture write and before any route is exercised",
            reconReal.proofsBeforeUse && reconReal.proofFirst);
        check("G107b ...and the guard after both proofs THROWS the refusal",
            reconReal.refusalThrown);
        check("G108 its server is closed first through closeServer, every " +
            "close and the drop happen ONLY inside runTeardownSteps, nothing " +
            "there imports config/database.js, and the summary follows T",
            reconReal.serverFirst && reconReal.closesOnlyInSteps &&
                reconReal.noFinallyImport && reconReal.summaryAfterTeardown);

        const R_CAPTURE = '    appPool = (await import("../config/database.js")).default;\n';
        const R_ROUTER = '        (await import("../routes/reconciliation.routes.js")).default;\n';
        const R_TEST_PROOF =
            "        const testProof = await scratchConnectionProof(db, scratch);\n";
        const R_APP_PROOF =
            "        const appProof = await scratchConnectionProof(appPool, scratch);\n";
        const R_LISTEN = "    server = app.listen(0);\n";
        const R_FIRST_FIXTURE = "    const player = await makeUser();\n";
        const R_THROW = "            throw new Error(\n" +
            '                "REFUSING TO CONTINUE: a pool is not on the scratch database.");\n';
        const R_SERVER_STEP =
            '        { name: "close the HTTP server", run: () => closeServer(server) },\n';
        const R_APP_END =
            '        { name: "end the application pool", run: () => endPool(appPool) },\n';
        const R_TEST_END = "                return endPool(db);\n";
        const R_STEPS_CALL = "    const teardown = await runTeardownSteps([";
        const R_T = '    section("T. teardown");';
        const R_SKIP_IF = "if (!permission.ok) {\n";
        const R_DROP_STEP_OPEN = "        {\n            name: \"drop the scratch database\",";

        const reconPlant = (from, to) => {
            const out = recon.replace(from, to);
            return out === recon ? null : out;
        };
        const reconMove = (line, anchor) => {
            const without = recon.replace(line, "");
            return without === recon || !without.includes(anchor)
                ? null : without.replace(anchor, anchor + line);
        };

        const reconSources = {
            noTestProof: reconPlant("scratchConnectionProof(db, scratch)", "({ ok: true })"),
            testProofAfterFixtures: reconMove(R_TEST_PROOF, R_FIRST_FIXTURE),
            noCapture: reconPlant(R_CAPTURE, ""),
            lateCapture: reconMove(R_CAPTURE, R_ROUTER),
            noAppProof: reconPlant("scratchConnectionProof(appPool, scratch)", "({ ok: true })"),
            appProofAfterListen: reconMove(R_APP_PROOF, R_LISTEN),
            refusalLogged: reconPlant(R_THROW, R_THROW.replace("throw new Error(", "console.log(")),
            noServerStep: reconPlant(R_SERVER_STEP, ""),
            noTestEnd: reconPlant(R_TEST_END, "                return undefined;\n"),
            noAppEnd: reconPlant(R_APP_END, ""),
            dropBeforePools: (() => {
                const open = recon.indexOf(R_DROP_STEP_OPEN);
                const close = open < 0 ? -1 : recon.indexOf("        }\n    ]);", open);
                if (close < 0) return null;
                const step = recon.slice(open, close + "        }\n".length);
                const without = recon.slice(0, open) + recon.slice(close + "        }\n".length);
                const at = without.indexOf(R_SERVER_STEP);
                return at < 0 ? null
                    : without.slice(0, at + R_SERVER_STEP.length) +
                        step.replace(/\n$/, ",\n") + without.slice(at + R_SERVER_STEP.length);
            })(),
            secondDrop: reconPlant(R_T, "    await cleanupScratchDatabase(scratch);\n\n" + R_T),
            rawDrop: reconPlant(R_STEPS_CALL,
                "    await dropScratchDatabase(scratch);\n\n" + R_STEPS_CALL),
            earlyEnd: reconPlant(R_STEPS_CALL,
                "    if (db) { await db.end(); }\n\n" + R_STEPS_CALL),
            swallowedClose: reconPlant(R_T, "    await appPool.end().catch(() => null);\n\n" + R_T),
            // CP534X.23: a pool closed AFTER the helper has returned.
            lateClose: reconPlant(R_T, R_T + "\n\n    await appPool.end();"),
            importBeforeSkip: reconPlant(R_SKIP_IF,
                'const early = await import("../routes/reconciliation.routes.js");\n\n' + R_SKIP_IF)
        };

        const reconOf = (k) => reconSources[k] && reconContract(reconSources[k]);
        const reconRejects = (k, field) => reconOf(k)?.[field] === false;

        check("G109 the ReconciliationHttpTest mutations apply - every planted " +
            "change altered the file",
            Object.values(reconSources).every((s) => s !== null && s !== recon),
            JSON.stringify(Object.keys(reconSources)
                .filter((k) => reconSources[k] === null || reconSources[k] === recon)));
        check("G110 and its contract BITES on the scratch proof missing or after " +
            "the fixture writes, and on the application-pool capture missing or late",
            reconRejects("noTestProof", "proofsBeforeUse") &&
                reconRejects("testProofAfterFixtures", "proofsBeforeUse") &&
                reconRejects("noCapture", "importOrder") &&
                reconRejects("lateCapture", "importOrder"));
        check("G111 ...on the application-pool proof missing, a route-serving " +
            "server listening before it, and the refusal logged instead of thrown",
            reconRejects("noAppProof", "proofsBeforeUse") &&
                reconRejects("appProofAfterListen", "proofsBeforeUse") &&
                reconRejects("refusalLogged", "refusalThrown"));
        check("G112 ...on the server never closed, either pool never ended, " +
            "and the drop moved ahead of the pools",
            reconRejects("noServerStep", "serverFirst") &&
                reconRejects("noTestEnd", "teardown") &&
                reconRejects("noAppEnd", "teardown") &&
                reconRejects("dropBeforePools", "teardown"));
        check("G113 ...on a second cleanup call, a raw dropScratchDatabase, a " +
            "pool closed outside the teardown helper, and a swallowed close",
            reconRejects("secondDrop", "singleDrop") &&
                reconRejects("rawDrop", "noRawDrop") &&
                reconRejects("rawDrop", "closesOnlyInSteps") &&
                reconRejects("earlyEnd", "closesOnlyInSteps") &&
                reconRejects("lateClose", "closesOnlyInSteps") &&
                reconRejects("swallowedClose", "noSwallowedClose"));
        check("G114 ...and on a database-backed module imported before the " +
            "no-opt-in exit", reconRejects("importBeforeSkip", "noOptInExitsFirst"));

        // Add it to the closes-only-in-steps sweep the other 14 are in.
        check("G115 ReconciliationHttpTest joins the CP534X.20B sweep - 15 " +
            "contracted suites close only inside runTeardownSteps([...])",
            closesOnlyInSteps(recon));
    }

    // ---- CP534X.22: the 22 CP534X.10-caveated suites ----
    //
    // Each builds the application pool (after its redirect) and never
    // closes it, so each must never ACQUIRE a connection from it. The
    // CP534X.22 audit found one path that did, missed by CP534X.10's
    // "is db anywhere in the arguments" call-site scan: review()
    // takes its AUTHORIZATION options as a separate third argument
    // (authorizeReconciliationReview -> hasAuthority, db = pool), and
    // its store write from persist.db. A call passing db only in
    // persist - or nowhere - authorizes on the shared pool.
    //
    // The rule, over executable code only (maskSource blanks comments,
    // strings, templates and regex literals with offsets kept): every
    // acknowledgeDiscrepancy/resolveDiscrepancy call passes a third
    // argument carrying db, and every `persist: {...}` literal carries
    // db.
    {
        const CAVEATED_22 = [
            "AddressValidatorBoundaryTest", "CommercialMoneyRailReadinessTest",
            "ControlPlaneRecoveryLongRunTest", "ControlPlaneRecoveryReconciliationTest",
            "OperatorAuthorityServiceTest", "PaymentEventStateMachineTest",
            "ProductionActivationChainIntegrityTest", "ProductionActivationExecutionTest",
            "ProductionActivationHandoffTest", "ProductionApprovalAuditTest",
            "ProductionApprovalAuthorityPersistenceTest", "ProductionApprovalAuthorityTest",
            "ProductionApprovalDecisionTest", "ProductionApprovalDriftReconciliationTest",
            "ProductionApprovalProvisioningAuthorityTest", "ProductionApprovalVerificationTest",
            "ProductionControlPlaneRecoveryTest", "ProductionValidatorRegistrationTest",
            "ReconciliationAuditTest", "ReconciliationDiscrepancyStoreTest",
            "ReconciliationRunHistoryTest", "RecoveryFailurePathLivenessTest"
        ];

        /** Executable review calls, each with its top-level argument texts. */
        const reviewCalls = (source) => {
            const m = maskSource(source);
            const calls = [];
            for (const hit of m.matchAll(/\b(acknowledgeDiscrepancy|resolveDiscrepancy)\s*\(/g)) {
                if (/function\s+$/.test(m.slice(Math.max(0, hit.index - 20), hit.index))) continue;
                const open = hit.index + hit[0].length - 1;
                const cuts = [];
                let depth = 0, k = open;
                for (; k < m.length; k++) {
                    if ("([{".includes(m[k])) depth++;
                    else if (")]}".includes(m[k])) { if (--depth === 0) break; }
                    else if (m[k] === "," && depth === 1) cuts.push(k);
                }
                const bounds = [open, ...cuts, k];
                calls.push(bounds.slice(0, -1)
                    .map((b, i) => source.slice(b + 1, bounds[i + 1]).trim()));
            }
            return calls;
        };

        /** Executable `persist: {...}` object literals. */
        const persistLiterals = (source) => {
            const m = maskSource(source);
            return [...m.matchAll(/\bpersist\s*:\s*\{/g)].map((hit) => {
                const open = hit.index + hit[0].length - 1;
                let depth = 0, k = open;
                for (; k < m.length; k++) {
                    if (m[k] === "{") depth++;
                    else if (m[k] === "}" && --depth === 0) break;
                }
                return source.slice(open, k + 1);
            });
        };

        // CP534X.23: a third argument may instead carry an explicit
        // `authorize:` override - a stub that decides without any pool,
        // as DepositDispositionBoundaryTest uses on purpose.
        const reviewAuthorityOk = (source) =>
            reviewCalls(source).every((args) => args.length >= 3 &&
                (/\bdb\b/.test(args[2]) || /\bauthorize\s*:/.test(args[2]))) &&
            persistLiterals(source).every((body) => /\bdb\b/.test(body));

        const violators = CAVEATED_22.filter((name) =>
            !reviewAuthorityOk(read(`server/tests/${name}.js`)));
        check("G116 every one of the 22 caveated suites authorizes and " +
            "persists reviews on its OWN pool - each review call passes " +
            "authority { db }, each persist literal carries db",
            violators.length === 0, JSON.stringify(violators));

        const FIXED = {
            ControlPlaneRecoveryLongRunTest: 9,
            ControlPlaneRecoveryReconciliationTest: 1,
            ProductionApprovalDriftReconciliationTest: 3
        };
        const counted = Object.fromEntries(Object.keys(FIXED).map((n) =>
            [n, reviewCalls(read(`server/tests/${n}.js`)).length]));
        check("G117 NON-VACUITY: the three suites CP534X.22 fixed are seen " +
            "making exactly their review calls (9, 1 and 3)",
            Object.entries(FIXED).every(([n, c]) => counted[n] === c),
            JSON.stringify(counted));

        const longRun = read("server/tests/ControlPlaneRecoveryLongRunTest.js");
        const cprr = read("server/tests/ControlPlaneRecoveryReconciliationTest.js");
        const padr = read("server/tests/ProductionApprovalDriftReconciliationTest.js");
        const plant22 = (src, from, to) => {
            const out = src.replace(from, to);
            return out === src ? null : out;
        };
        const mutants22 = {
            longRunHelperNoAuthority: plant22(longRun,
                "            reviewArgs(row, { note }), { db });",
                "            reviewArgs(row, { note }));"),
            cprrNoAuthority: plant22(cprr, "                }, { db });", "                });"),
            padrPersistNoDb: plant22(padr,
                "        persist: { applyReviewTransition, db }",
                "        persist: { applyReviewTransition }"),
            padrCallNoAuthority: plant22(padr,
                '            note: "handled"\n        }, { db });',
                '            note: "handled"\n        });'),
            // CP534X.23: a third argument that is PRESENT but carries no
            // db - authority options of the wrong pool are no authority.
            padrAuthorityWithoutDb: plant22(padr,
                '            note: "handled"\n        }, { db });',
                '            note: "handled"\n        }, {});')
        };
        check("G118 the CP534X.22 mutations apply - every planted change " +
            "altered its file",
            Object.values(mutants22).every((s) => s !== null),
            JSON.stringify(Object.keys(mutants22).filter((k) => mutants22[k] === null)));
        check("G119 and the rule BITES on a review call with no authority " +
            "argument (helper or direct) and on a persist literal without db",
            Object.values(mutants22).every((s) => s !== null && !reviewAuthorityOk(s)));
        check("G119b ...while a review call that exists only in a string or a " +
            "comment is not counted, and a real one is",
            reviewCalls('const s = "acknowledgeDiscrepancy(a, b)";\n' +
                "// resolveDiscrepancy(a, b)\n").length === 0 &&
                reviewCalls("await acknowledgeDiscrepancy(a, b);\n").length === 1 &&
                !reviewAuthorityOk("await acknowledgeDiscrepancy(a, b);\n") &&
                reviewAuthorityOk("await acknowledgeDiscrepancy(a, b, { db });\n"));

        // ---- CP534X.23: the six suites outside the 22 ----
        //
        // Their persist already carried db (persistence() returns it),
        // but 48 review calls passed no authority options, so every
        // operator check read user_authorities through the shared pool -
        // 51, 253, 65, 30, 2 and 8 acquisitions at runtime, unproven.
        const SIX = {
            DepositDispositionBoundaryTest: 23, DepositDispositionClosureTest: 15,
            DepositReconciliationTruthTest: 5, FinancialEvidenceBoundaryTest: 2,
            IngestionIdempotencyBoundaryTest: 1, ProviderDomainEvidenceTest: 2
        };
        const sixViolators = Object.keys(SIX).filter((n) =>
            !reviewAuthorityOk(read(`server/tests/${n}.js`)));
        const withDb = Object.fromEntries(Object.keys(SIX).map((n) =>
            [n, reviewCalls(read(`server/tests/${n}.js`))
                .filter((a) => a.length >= 3 && /\bdb\b/.test(a[2])).length]));
        check("G119c the six additional suites authorize every review on " +
            "their OWN pool - 48 calls, each with authority { db } (the one " +
            "deliberate authorize-stub call aside)",
            sixViolators.length === 0 &&
                Object.entries(SIX).every(([n, c]) => withDb[n] === c),
            JSON.stringify({ sixViolators, withDb }));

        const ddc = read("server/tests/DepositDispositionClosureTest.js");
        const ddb = read("server/tests/DepositDispositionBoundaryTest.js");
        const sixMutants = {
            helperNoAuthority: (() => {
                const at = ddc.indexOf("const ack = (op, row, over = {}) => svc.acknowledgeDiscrepancy(op, {");
                const end = at < 0 ? -1 : ddc.indexOf("}, { db });", at);
                return end < 0 ? null
                    : ddc.slice(0, end) + "});" + ddc.slice(end + "}, { db });".length);
            })(),
            stubWithoutAuthorize: (() => {
                const at = ddb.indexOf("authorize: async () => {");
                return at < 0 ? null : ddb.slice(0, at) + "authorizeX: async () => {" +
                    ddb.slice(at + "authorize: async () => {".length);
            })()
        };
        check("G119d and the rule BITES on a review helper stripped of its " +
            "authority argument, and on a stub that no longer names authorize",
            Object.values(sixMutants).every((s) => s !== null && !reviewAuthorityOk(s)));

        // CP534X.23: the runtime probe's call sites showed what the
        // authority fix left: each suite's operator fixture WROTE its
        // grant through the shared pool - grantAuthority({...}) with no
        // db, whose db defaults to the application pool. Every
        // executable grantAuthority object literal must carry db.
        const grantsWithoutDb = (source) => {
            const m = maskSource(source);
            let missing = 0, seen = 0;
            for (const hit of m.matchAll(/\bgrantAuthority\s*\(\s*\{/g)) {
                if (/function\s+$/.test(m.slice(Math.max(0, hit.index - 20), hit.index))) continue;
                seen += 1;
                const body = blockAfter(m, hit.index + hit[0].length - 1);
                if (!/[{,]\s*db\s*[,}:]/.test(body)) missing += 1;
            }
            return { seen, missing };
        };
        const grantScan = Object.fromEntries(Object.keys(SIX).map((n) =>
            [n, grantsWithoutDb(read(`server/tests/${n}.js`))]));
        check("G119e every grantAuthority call in the six suites carries db - " +
            "the operator fixtures no longer write through the shared pool",
            Object.values(grantScan).every((g) => g.seen > 0 && g.missing === 0),
            JSON.stringify(grantScan));
        const pde = read("server/tests/ProviderDomainEvidenceTest.js");
        const pdeNoDb = pde.replace("        grantedBy: granter,\n        db\n    });",
            "        grantedBy: granter\n    });");
        check("G119f and it BITES on the operator fixture's grant with its db " +
            "removed",
            pdeNoDb !== pde && grantsWithoutDb(pdeNoDb).missing === 1);

        // CP534X.23: IngestionIdempotencyBoundaryTest's wide pool was a
        // `const` INSIDE the try, so the finally's widePool.end() threw a
        // ReferenceError that an empty catch swallowed: never ended, 16
        // connections killed by the drop. Its binding must be visible to
        // the finally, and its close must not be silently discarded.
        const widePoolOk = (source) => {
            const m = maskSource(source);
            const tryAt = m.search(/^try \{/m);
            const declAt = m.search(/^let widePool = null;/m);
            const finallyAt = m.lastIndexOf("} finally {");
            const tail = finallyAt > 0 ? m.slice(finallyAt) : "";
            return declAt >= 0 && tryAt > declAt &&
                !/\bconst widePool\b/.test(m) &&
                /widePool\.end\(\)/.test(tail) &&
                !/widePool\.end\(\);?\s*\}\s*catch\s*(\([^)]*\))?\s*\{\s*\}/.test(tail);
        };
        const ing = read("server/tests/IngestionIdempotencyBoundaryTest.js");
        // Split so TestHarnessDatabaseAccessTest's E1 scan for pool
        // constructions does not read these planted texts as this
        // suite's own pools.
        const WIDE_CTOR = "widePool = new pg." + "Pool({";
        const ingMutants = {
            constInsideTry: ing.replace("let widePool = null;\n", "")
                .replace("\n" + WIDE_CTOR, "\nconst " + WIDE_CTOR),
            swallowed: ing.replace(/    if \(widePool\) \{\n        try \{\n            await widePool\.end\(\);\n        \} catch \(error\) \{[\s\S]*?\n        \}\n    \}\n/,
                "    try { await widePool.end(); } catch { /* never opened */ }\n")
        };
        check("G119g IngestionIdempotencyBoundaryTest's wide pool is declared " +
            "where its finally can end it, and that end is not swallowed",
            widePoolOk(ing));
        check("G119h and it BITES on the pool declared const inside the try, and " +
            "on the end() put back inside an empty catch",
            Object.values(ingMutants).every((s) => s !== ing && !widePoolOk(s)),
            JSON.stringify(Object.fromEntries(Object.entries(ingMutants)
                .map(([k, s]) => [k, { changed: s !== ing, ok: widePoolOk(s) }]))));
    }

    // ---- CP534X.23: four suites whose OWN check left the pool open ----
    //
    // The runtime probe found OperatorAuthorityService, ReconciliationAudit,
    // ReconciliationDiscrepancyStore and ReconciliationRunHistory each
    // acquiring exactly one application-pool connection - their own D0
    // `SELECT current_database()` - and never ending the pool, so the
    // drop killed that idle client (57P01). Fixed with the established
    // shape and held to the shared contract here.
    {
        const FOUR = {
            OperatorAuthorityServiceTest: "A. no authority by default",
            ReconciliationAuditTest: "A. migration 018 applied, and is empty",
            ReconciliationDiscrepancyStoreTest: "A. it opens, durably",
            ReconciliationRunHistoryTest: "A. migration 017 applied, and is empty"
        };
        const OPTS = { testPool: "db", fixtures: false };
        const results = Object.fromEntries(Object.entries(FOUR).map(([name, first]) => {
            const src = read(`server/tests/${name}.js`);
            const c = appPoolContract(src, first, OPTS);
            return [name, { teardown: c.teardown, singleDrop: c.singleDrop,
                importOrder: c.importOrder, proofFirst: c.proofFirst,
                closesOnlyInSteps: closesOnlyInSteps(src) }];
        }));
        const failing = Object.entries(results).filter(([, r]) =>
            !Object.values(r).every(Boolean));
        check("G120 the four CP534X.23 suites each end the test pool, then " +
            "the application pool, then drop once - every close inside " +
            "runTeardownSteps - with the pool taken after the redirect and " +
            "proven before section A",
            failing.length === 0, JSON.stringify(failing));

        // The same mutants as before, on one of them: no capture, no app
        // end, a swallowed close outside the helper.
        const audit = read("server/tests/ReconciliationAuditTest.js");
        const AUDIT_FIRST = FOUR.ReconciliationAuditTest;
        const auditMutants = {
            noCapture: audit.replace(
                'const appPool = (await import("../config/database.js")',
                'const appPool = (await import("../config/elsewhere.js")'),
            noAppEnd: audit.replace(
                '        { name: "end the application pool", run: () => endPool(appPool) },\n', ""),
            noAppProof: audit.replace("scratchConnectionProof(appPool, scratch)", "({ ok: true })"),
            swallowedOutside: audit.replace("    const teardown = await runTeardownSteps([",
                "    await db.end().catch(() => {});\n\n    const teardown = await runTeardownSteps([")
        };
        check("G121 and that contract BITES on one of them without its early " +
            "capture, its application-pool end, or its proof, and with a " +
            "swallowed close before the teardown helper",
            Object.values(auditMutants).every((s) => s !== audit) &&
                appPoolContract(auditMutants.noCapture, AUDIT_FIRST, OPTS).importOrder === false &&
                appPoolContract(auditMutants.noAppEnd, AUDIT_FIRST, OPTS).teardown === false &&
                appPoolContract(auditMutants.noAppProof, AUDIT_FIRST, OPTS).proofFirst === false &&
                closesOnlyInSteps(auditMutants.swallowedOutside) === false);

        // The CP534X.20B sweep, extended to every suite now contracted.
        const NEWLY = ["OperatorAuthorityServiceTest", "ReconciliationAuditTest",
            "ReconciliationDiscrepancyStoreTest", "ReconciliationRunHistoryTest",
            "ReconciliationHttpTest"];
        check("G122 every suite contracted since CP534X.20B also closes only " +
            "inside its runTeardownSteps([...])",
            NEWLY.every((n) => closesOnlyInSteps(read(`server/tests/${n}.js`))),
            JSON.stringify(NEWLY.filter((n) => !closesOnlyInSteps(read(`server/tests/${n}.js`)))));
    }

    // ---- CP534X.23: no opt-in is a SKIP; a bad opt-in is not ----
    //
    // Eight suites redirected at top level before their skip check, so
    // with no opt-in at all the redirect refused and the runner reported
    // FAIL for a run that simply had no database. Each now asks
    // disposableOptInAbsent() first. That predicate is true for an UNSET
    // or empty opt-in ONLY: anyone who set it to anything is trying to
    // opt in, and the redirect must still refuse them - fail closed.
    {
        check("G123 disposableOptInAbsent is true only for an unset or " +
            "empty opt-in - never for \"0\", \"yes\", \"true\" or \"1\"",
            disposableOptInAbsent({}) === true &&
                disposableOptInAbsent({ [DISPOSABLE_OPT_IN]: "" }) === true &&
                disposableOptInAbsent({ [DISPOSABLE_OPT_IN]: "   " }) === true &&
                ["0", "yes", "true", "1", "2"].every((v) =>
                    disposableOptInAbsent({ [DISPOSABLE_OPT_IN]: v }) === false));

        const { redirectProcessToScratch } =
            await import("./support/scratchDatabase.js");
        const refusedFor = (env) => {
            try {
                redirectProcessToScratch("8ball_integration_1_23", env);
                return null;
            } catch (error) {
                return String(error.message);
            }
        };
        const attempts = {
            // an opt-in pointed at PostgreSQL's default port - the
            // application server's - is a refusal, not a skip
            productionPort: { [DISPOSABLE_OPT_IN]: "1", TEST_DB_HOST: "127.0.0.1",
                TEST_DB_PORT: "5432", TEST_DB_USER: "t", TEST_DB_PASSWORD: "p",
                TEST_DB_EXPECTED_CLUSTER_NAME: "8ball_disposable_x" },
            wrongValue: { [DISPOSABLE_OPT_IN]: "yes" },
            superuser: { [DISPOSABLE_OPT_IN]: "1", TEST_DB_HOST: "127.0.0.1",
                TEST_DB_PORT: "45999", TEST_DB_USER: "postgres", TEST_DB_PASSWORD: "p",
                TEST_DB_EXPECTED_CLUSTER_NAME: "8ball_disposable_x" }
        };
        const outcomes = Object.fromEntries(Object.entries(attempts).map(([k, env]) =>
            [k, { skip: disposableOptInAbsent(env), refused: refusedFor({ ...env }) }]));
        check("G124 a production-shaped or otherwise bad opt-in is NEVER a " +
            "skip: it is not 'absent', and the redirect REFUSES it",
            Object.values(outcomes).every((o) => o.skip === false &&
                /DISPOSABLE DATABASE REFUSED/.test(o.refused ?? "")),
            JSON.stringify(Object.fromEntries(Object.entries(outcomes)
                .map(([k, o]) => [k, { skip: o.skip, refused: Boolean(o.refused) }]))));

        const GUARDED = ["ReconciliationHttpTest", "WithdrawalSafetyGateTest",
            "WithdrawalReviewServiceTest", "PayoutRecoveryWorkerTest",
            "OperatorAuthorityServiceTest", "ReconciliationAuditTest",
            "ReconciliationDiscrepancyStoreTest", "ReconciliationRunHistoryTest"];

        /** The guard exits 2, before the top-level redirect and any app import. */
        const guardFirst = (source) => {
            const m = maskSource(source);
            const guard = m.search(/\bif\s*\(\s*disposableOptInAbsent\(\s*\)\s*\)\s*\{/);
            const redirect = m.search(/^redirectProcessToScratch\(scratch\);/m);
            const firstApp = m.search(/await import\("\.\.\//);
            if (guard < 0) return false;
            const open = m.indexOf("{", guard);
            let depth = 0, k = open;
            for (; k < m.length; k++) {
                if (m[k] === "{") depth++;
                else if (m[k] === "}" && --depth === 0) break;
            }
            return /process\.exit\(\s*2\s*\)/.test(m.slice(open, k)) &&
                redirect > guard && (firstApp < 0 || firstApp > guard);
        };
        const unguarded = GUARDED.filter((n) => !guardFirst(read(`server/tests/${n}.js`)));
        check("G125 all eight suites decide 'no opt-in' FIRST - a guard that " +
            "exits 2, before their redirect and before any application import",
            unguarded.length === 0, JSON.stringify(unguarded));

        const sample = read("server/tests/WithdrawalReviewServiceTest.js");
        const GUARD_OPEN = "if (disposableOptInAbsent()) {\n";
        const noGuard = sample.replace(GUARD_OPEN, "if (false) {\n");
        const exitsOne = sample.replace(
            "        \"no disposable database was named, so nothing ran.\\n\");\n    process.exit(2);",
            "        \"no disposable database was named, so nothing ran.\\n\");\n    process.exit(1);");
        const lateGuard = (() => {
            const start = sample.indexOf("// CP534X.23: NO opt-in at all is a SKIP");
            const end = sample.indexOf("redirectProcessToScratch(scratch);\n", start);
            if (start < 0 || end < 0) return sample;
            const block = sample.slice(start, end);
            const without = sample.slice(0, start) + sample.slice(end);
            return without.replace("redirectProcessToScratch(scratch);\n",
                "redirectProcessToScratch(scratch);\n" + block);
        })();
        check("G126 and it BITES on the guard disabled, on a guard that exits " +
            "1 instead of 2, and on the guard moved after the redirect",
            noGuard !== sample && exitsOne !== sample && lateGuard !== sample &&
                guardFirst(noGuard) === false && guardFirst(exitsOne) === false &&
                guardFirst(lateGuard) === false);
    }

    // ---- CP534X.23: the concurrency child and its file ----
    //
    // Behaviour first, with REAL processes and no database: the helper
    // ControlPlaneRecoveryLongRunTest now uses, then four broken copies
    // of it, then the suite's own lifecycle as read from its source.
    {
        const helperFile = path.join(ROOT, "server/tests/support/childScript.js");
        const helperSource = fs.readFileSync(helperFile, "utf8");
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cp534x23-child-"));
        const alive = (pid) => {
            try { process.kill(pid, 0); return true; } catch { return false; }
        };
        const within = (promise, ms) => Promise.race([promise,
            new Promise((resolve) => setTimeout(() => resolve("TIMED_OUT"), ms))]);

        /** The four behaviours, against any copy of the helper. */
        const exercise = async (createChildScript, dir) => {
            const out = {};
            const ok = createChildScript({ dir, prefix: "_c_ok",
                source: "console.log(JSON.stringify({ hi: 1 }));" });
            const r1 = await ok.run();
            const c1 = await ok.cleanup();
            const c1b = await ok.cleanup();
            out.normal = r1.code === 0 && r1.parsed?.hi === 1 && c1.ok &&
                c1.removed && !fs.existsSync(ok.file) && c1b.ok && c1b.killed === 0;

            const bad = createChildScript({ dir, prefix: "_c_bad", source: "process.exit(3);" });
            const r2 = await within(bad.run(), 10_000);
            await bad.cleanup();
            out.childFailure = r2 !== "TIMED_OUT" && r2.code === 3 && r2.parsed === null &&
                !fs.existsSync(bad.file);

            const hang = createChildScript({ dir, prefix: "_c_hang",
                source: "setInterval(() => {}, 1000);", timeoutMs: 300 });
            const r3 = await within(hang.run(), 6000);
            const c3 = await hang.cleanup({ graceMs: 1000 });
            out.timeout = r3 !== "TIMED_OUT" && r3.timedOut === true &&
                hang.liveCount() === 0 && c3.ok && !fs.existsSync(hang.file);

            const stuck = createChildScript({ dir, prefix: "_c_stuck",
                source: "setInterval(() => {}, 1000);" });
            const pending = stuck.run();
            let pid = null;
            for (let i = 0; i < 50 && pid === null; i++) {
                await new Promise((r) => setTimeout(r, 50));
                pid = [...(stuck.__live || [])][0]?.pid ?? null;
            }
            let cleaned = null;
            try {
                throw new Error("parent failed mid-run");
            } catch {
                cleaned = await stuck.cleanup({ graceMs: 1000 });
            }
            const settled = await within(pending, 3000);
            out.parentException = cleaned.ok && cleaned.killed === 1 &&
                settled !== "TIMED_OUT" && stuck.liveCount() === 0 &&
                !fs.existsSync(stuck.file);
            if (settled === "TIMED_OUT") {
                // a broken copy left it running: do not leave it behind
                for (const c of stuck.__live || []) { try { c.kill("SIGKILL"); } catch { /* */ } }
            }

            const userFile = path.join(dir, "user-owned.mjs");
            fs.writeFileSync(userFile, "USER FILE");
            let refused = null;
            try {
                createChildScript({ dir, prefix: "x", source: "x", name: "user-owned.mjs" });
            } catch (error) { refused = error.code; }
            out.preExisting = refused === "EEXIST" &&
                fs.readFileSync(userFile, "utf8") === "USER FILE";
            return out;
        };

        // Expose the live set to the parent-exception probe without
        // changing the helper's API: wrap run() to record children.
        const withLive = (create) => (opts) => {
            const live = new Set();
            const spawnTracked = (...args) => {
                const child = spawn(...args);
                live.add(child);
                child.on("close", () => live.delete(child));
                return child;
            };
            const handle = create({ ...opts, spawn: spawnTracked });
            handle.__live = live;
            return handle;
        };

        let real = {};
        let mutantResults = {};
        try {
            const { createChildScript } = await import(pathToFileURL(helperFile).href);
            real = await exercise(withLive(createChildScript), tmp);

            const MUTANTS = {
                noTimeoutKill: ["try { child.kill(); } catch { /* already gone */ }", "void 0;", "timeout"],
                noFileRemoval: ["                fs.unlinkSync(file);\n", "", "normal"],
                noChildKill: ["for (const child of [...live]) {", "for (const child of []) {", "parentException"],
                overwrites: ['flag: "wx"', 'flag: "w"', "preExisting"]
            };
            for (const [label, [from, to, property]] of Object.entries(MUTANTS)) {
                const mutated = helperSource.replace(from, to);
                const dir = fs.mkdtempSync(path.join(tmp, `${label}-`));
                const file = path.join(dir, `childScript.${label}.mjs`);
                fs.writeFileSync(file, mutated);
                const mod = await import(pathToFileURL(file).href);
                const result = await exercise(withLive(mod.createChildScript), dir);
                mutantResults[label] = { changed: mutated !== helperSource,
                    caught: result[property] === false };
            }
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }

        check("G127 createChildScript, with REAL processes: a normal run, a " +
            "failing child, a timeout, a parent exception mid-run and a " +
            "pre-existing file all end with no child alive and no file left - " +
            "and it never overwrites a file it did not create",
            Object.keys(real).length === 5 && Object.values(real).every(Boolean),
            JSON.stringify(real));
        check("G128 and those checks BITE on copies with no timeout kill, no " +
            "file removal, no kill of live children, and an overwriting write",
            Object.keys(mutantResults).length === 4 &&
                Object.values(mutantResults).every((m) => m.changed && m.caught),
            JSON.stringify(mutantResults));

        // The suite's lifecycle: created through the helper, cleaned up
        // FIRST in the main finally - before either pool closes and
        // before the drop - and no fixed-name write or unlink remains.
        const longRun = read("server/tests/ControlPlaneRecoveryLongRunTest.js");
        const childLifecycle = (source) => {
            const m = maskSource(source);
            const finallyAt = m.lastIndexOf("} finally {");
            const tail = finallyAt > 0 ? m.slice(finallyAt) : "";
            // The cleanup must be REACHABLE: inside an `if (childScript)`
            // guard - not merely present as text under some other
            // condition such as `if (false)`.
            const guardAt = tail.search(/\bif\s*\(\s*childScript\s*\)\s*\{/);
            const guardBody = guardAt < 0 ? "" : blockAfter(tail, guardAt);
            const dropAt = tail.search(/cleanupScratchDatabase\(scratch\)/);
            const dbEndAt = tail.search(/\bdb\.end\(\)/);
            return {
                viaHelper: /childScript = createChildScript\(/.test(m) &&
                    !/writeFileSync\(\s*CHILD_PATH/.test(m) &&
                    !/unlinkSync\(\s*CHILD_PATH/.test(m),
                cleanedFirst: guardAt > 0 &&
                    /await childScript\.cleanup\(\)/.test(guardBody) &&
                    dropAt > guardAt && (dbEndAt < 0 || dbEndAt > guardAt),
                failsLoudly: /if\s*\(\s*!children\.ok\s*\|\|\s*children\.killed\s*>\s*0\s*\)\s*\{\s*failed\s*\+=\s*1/
                    .test(tail),
                declaredOutside: /^let childScript = null;/m.test(m) &&
                    m.search(/^let childScript = null;/m) < m.indexOf("try {", m.search(/^let db = null;/m))
            };
        };
        const lifeReal = childLifecycle(longRun);
        const CLEANUP_BLOCK_START = "    if (childScript) {\n        const children = await childScript.cleanup();";
        const lifeMutants = {
            noFinallyCleanup: longRun.replace(CLEANUP_BLOCK_START,
                "    if (false) {\n        const children = await childScript.cleanup();"),
            dropFirst: longRun.replace("} finally {\n    // CP534X.23: FIRST,",
                "} finally {\n    await cleanupScratchDatabase(scratch);\n    // CP534X.23: FIRST,"),
            fixedName: longRun.replace("    const CHILD_PATH = childScript.file;",
                "    const CHILD_PATH = childScript.file;\n    fs.writeFileSync(CHILD_PATH, CHILD_SOURCE, \"utf8\");"),
            silent: longRun.replace("            failed += 1;\n            console.log(\"  FAIL  TEARDOWN: concurrency children - \" +",
                "            console.log(\"  FAIL  TEARDOWN: concurrency children - \" +")
        };
        check("G129 ControlPlaneRecoveryLongRunTest makes its child through the " +
            "helper and, FIRST in its main finally - before any pool closes " +
            "and before the drop - kills and waits for every child and removes " +
            "the file, failing the suite if it cannot",
            Object.values(lifeReal).every(Boolean), JSON.stringify(lifeReal));
        check("G130 and that contract BITES on the finally cleanup disabled, the " +
            "drop moved ahead of it, a fixed-name write put back, and a cleanup " +
            "failure that no longer fails the suite",
            Object.values(lifeMutants).every((s) => s !== longRun) &&
                childLifecycle(lifeMutants.noFinallyCleanup).cleanedFirst === false &&
                childLifecycle(lifeMutants.dropFirst).cleanedFirst === false &&
                childLifecycle(lifeMutants.fixedName).viaHelper === false &&
                childLifecycle(lifeMutants.silent).failsLoudly === false);
    }

    // ---- CP534X.24: the five re-baselined expectations ----
    //
    // Each was updated only after its old value was shown to be stale
    // and the current code correct. These prove the INVARIANT behind
    // each still bites - on in-memory mutants, never by editing a file.
    {
        const crypto = await import("node:crypto");
        const sha16 = (text) => crypto.createHash("sha256").update(text)
            .digest("hex").slice(0, 16);

        // S1: the database config's exact pin.
        const dbcfg = read("server/config/database.js");
        const liveness = read("server/tests/RecoveryFailurePathLivenessTest.js");
        const pinned = (liveness.match(
            /\.update\(read\(DBCFG\)\)\s*\.digest\("hex"\)\.startsWith\("([0-9a-f]{16})"\)/) || [])[1];
        const dbcfgMutants = {
            hardcodedHost: dbcfg.replace("host: process.env.DB_HOST,", "host: \"db.example\","),
            noEnvLoad: dbcfg.replace("loadEnvFile();", ""),
            oneByte: dbcfg + " "
        };
        check("G131 S1's database-config pin is the exact SHA-256 prefix of " +
            "the current file - and any change to it, even one byte, misses",
            pinned === sha16(dbcfg) &&
                Object.values(dbcfgMutants).every((s) => s !== dbcfg && sha16(s) !== pinned),
            JSON.stringify({ pinned, now: sha16(dbcfg) }));

        // N5b / N7 - CP534X.24B. The suite's checks and these contracts
        // run ONE implementation, support/seamAudit.js. G132 proves the
        // suite really calls it; G133-G133d drive it against mutants of
        // the real seam and of its closure, in memory - never by editing
        // a file. A mutant counts only if (1) its fixture differs from
        // the source, (2) the unsafe text is present AND reachable, and
        // (3) the audit refuses it with EXACTLY the intended problem
        // codes. A replacement that did not apply fails the contract.
        const exec = (src) => src.replace(/\/\*[\s\S]*?\*\//g, " ")
            .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
        const SEAM = "server/tests/support/controlPlaneFailure.js";
        const SCRATCH = "server/tests/support/scratchDatabase.js";
        const DISPOSABLE = "server/tests/support/disposableDatabase.js";
        const SUITE = "server/tests/ProductionControlPlaneRecoveryTest.js";
        const seam = read(SEAM);
        const BACKTICK = String.fromCharCode(96);
        const original = (rel) => { try { return read(rel); } catch { return null; } };
        const overlayRead = (overlay) => (rel) =>
            (Object.prototype.hasOwnProperty.call(overlay, rel) ? overlay[rel] : read(rel));
        // Insert after an anchor that must occur exactly once; null if not.
        const insertAfter = (src, anchor, text) =>
            (src.split(anchor).length === 2 ? src.replace(anchor, () => anchor + "\n" + text) : null);
        const replaceFirst = (src, from, to) =>
            (src.includes(from) ? src.replace(from, () => to) : null);
        const codesOf = (result) => [...new Set(result.problems.map((p) => p.code))].sort();
        const exactly = (codes, expected) =>
            JSON.stringify(codes) === JSON.stringify([...expected].sort());

        // ---- G132: the suite is bound to the shared implementation ----
        const checkSlice = (src, label) => {
            const start = src.indexOf("check(\"" + label);
            if (start < 0) return "";
            const next = src.indexOf("check(", start + 6);
            return src.slice(start, next < 0 ? undefined : next);
        };
        const bound = (src) => {
            const code = exec(src);
            const n5b = checkSlice(code, "N5b");
            const n7 = checkSlice(code, "N7 REMOVABLE");
            return /import \{\s*auditSeamConnections,\s*auditSeamImports\s*\} from "\.\/support\/seamAudit\.js";/.test(code) &&
                (code.match(/const connections = auditSeamConnections\(read\(CP244_FILES\.seam\)\);/g) || []).length === 1 &&
                (code.match(/const imports = auditSeamImports\(CP244_FILES\.seam, read\);/g) || []).length === 1 &&
                /\bconnections\.ok, JSON\.stringify\(connections\.problems\)\)/.test(n5b) &&
                /\bimports\.ok, JSON\.stringify\(imports\.problems\)\)/.test(n7) &&
                !/matchAll\(|new RegExp\(/.test(n5b + n7);
        };
        const suite = read(SUITE);
        const bindingMutants = {
            n5bConstant: replaceFirst(suite, "connections.ok, JSON.stringify(connections.problems))",
                "true, JSON.stringify(connections.problems))"),
            n7Stubbed: replaceFirst(suite, "auditSeamImports(CP244_FILES.seam, read)",
                "({ ok: true, problems: [] })"),
            importDropped: replaceFirst(suite, "} from \"./support/seamAudit.js\";",
                "} from \"./support/other.js\";")
        };
        const realConnections = auditSeamConnections(seam);
        const realImports = auditSeamImports(SEAM, read);
        check("G132 N5b and N7 RUN the shared support/seamAudit.js - the suite " +
            "imports it and its two checks pass its verdicts straight through, " +
            "with no local copy - and both accept the real seam: " +
            "connections from disposableConnection() only, closure inside " +
            "server/tests/",
            bound(suite) &&
                Object.values(bindingMutants).every((m) => m !== null && m !== suite && !bound(m)) &&
                realConnections.ok && realConnections.connections >= 1 &&
                realImports.ok &&
                JSON.stringify(realImports.closure.files) === JSON.stringify([SEAM, DISPOSABLE, SCRATCH]),
            JSON.stringify({ bound: bound(suite), connections: realConnections,
                imports: realImports.problems, files: realImports.closure && realImports.closure.files }));

        // ---- G133 / G133b: N7 refuses every reachable application import ----
        const APP_DB = "server/config/database.js";
        const APP_DEPLOY = "server/config/deployment.js";
        const IMPORT_DC = "import { disposableConnection } from \"./scratchDatabase.js\";";
        const IMPORT_PG = "import pg from \"pg\";";
        const IMPORT_DOTENV = "import dotenv from \"dotenv\";";
        const ANCHOR = { [SEAM]: IMPORT_DC, [SCRATCH]: IMPORT_PG, [DISPOSABLE]: IMPORT_DOTENV };
        const at = (rel, anchor, text) => ({ [rel]: insertAfter(read(rel), anchor, text) });
        const virtual = (name, text) => ({ ["server/tests/support/" + name]: text });
        const n7Mutants = [
            { name: "bare import in the seam", mutated: SEAM, target: APP_DB,
                injected: "import \"../../config/database.js\";",
                expect: ["APPLICATION_MODULE", "DIRECT_IMPORT_NOT_ALLOWED"] },
            { name: "bare import in a nested module", mutated: SCRATCH, target: APP_DB,
                injected: "import \"../../config/database.js\";", expect: ["APPLICATION_MODULE"] },
            { name: "dynamic import in the seam", mutated: SEAM, target: APP_DB,
                injected: "const late = await import(\"../../config/database.js\");",
                expect: ["APPLICATION_MODULE", "DIRECT_IMPORT_NOT_ALLOWED"] },
            { name: "dynamic import in a nested module", mutated: DISPOSABLE, target: APP_DEPLOY,
                injected: "const late = await import(\"../../config/deployment.js\");",
                expect: ["APPLICATION_MODULE"] },
            { name: "nested from-import", mutated: SCRATCH, target: APP_DB,
                injected: "import appPool from \"../../config/database.js\";", expect: ["APPLICATION_MODULE"] },
            { name: "re-export star", mutated: DISPOSABLE, target: "server/config/environment.js",
                injected: "export * from \"../../config/environment.js\";", expect: ["APPLICATION_MODULE"] },
            { name: "re-export named", mutated: SCRATCH, target: "server/config/loadEnvFile.js",
                injected: "export { loadEnvFile } from \"../../config/loadEnvFile.js\";",
                expect: ["APPLICATION_MODULE"] },
            { name: "nested require", mutated: DISPOSABLE, target: APP_DB,
                injected: "const late = require(\"../../config/database.js\");", expect: ["APPLICATION_MODULE"] },
            { name: "dynamic import of a computed name", mutated: SCRATCH, target: null,
                injected: "const late = await import(moduleName);", expect: ["UNPROVABLE_DYNAMIC_IMPORT"] }
        ].map((m) => ({ ...m, overlay: at(m.mutated, ANCHOR[m.mutated], m.injected) }));
        const DEEP_C = "server/tests/support/seamAuditDepthC.js";
        const CYCLE_B = "server/tests/support/seamAuditCycleB.js";
        n7Mutants.push(
            { name: "application import hidden three modules deep", mutated: DEEP_C,
                target: "server/services/WalletService.js",
                injected: "const wallet = await import(\"../../services/WalletService.js\");",
                expect: ["APPLICATION_MODULE"],
                overlay: { ...at(SEAM, IMPORT_DC, "import \"./seamAuditDepthA.js\";"),
                    ...virtual("seamAuditDepthA.js", "import { b } from \"./seamAuditDepthB.js\";\nexport const a = b;\n"),
                    ...virtual("seamAuditDepthB.js", "export * from \"./seamAuditDepthC.js\";\n"),
                    ...virtual("seamAuditDepthC.js",
                        "const wallet = await import(\"../../services/WalletService.js\");\nexport const b = 1;\n") } },
            { name: "application import inside an import cycle", mutated: CYCLE_B, target: APP_DEPLOY,
                injected: "import \"../../config/deployment.js\";",
                expect: ["APPLICATION_MODULE"],
                overlay: { ...at(SEAM, IMPORT_DC, "import \"./seamAuditCycleA.js\";"),
                    ...virtual("seamAuditCycleA.js",
                        "import \"./seamAuditCycleB.js\";\nimport \"./controlPlaneFailure.js\";\n"),
                    ...virtual("seamAuditCycleB.js",
                        "import \"./seamAuditCycleA.js\";\nimport \"../../config/deployment.js\";\n") } });

        const n7Outcome = (m) => {
            const valid = Object.values(m.overlay).every((s) => typeof s === "string");
            if (!valid) {
                return { name: m.name, changed: false, introduced: false, rejected: false, codes: ["NOT APPLIED"] };
            }
            const changed = Object.entries(m.overlay).every(([rel, s]) => s !== original(rel));
            const result = auditSeamImports(SEAM, overlayRead(m.overlay));
            const files = result.closure ? result.closure.files : [];
            const introduced = m.overlay[m.mutated].includes(m.injected) && files.includes(m.mutated) &&
                (m.target === null || (files.includes(m.target) && result.problems.some((p) =>
                    p.code === "APPLICATION_MODULE" && p.file === m.target)));
            const codes = codesOf(result);
            return { name: m.name, changed, introduced, rejected: !result.ok && exactly(codes, m.expect), codes };
        };
        const effective = (r) => r.changed && r.introduced && r.rejected;
        const n7Results = n7Mutants.map(n7Outcome);
        n7Results.forEach((r) => console.log("        N7 mutant  " +
            (effective(r) ? "REFUSED " : "MISSED  ") + r.name + "  [" + r.codes.join(", ") + "]"));
        check("G133 N7 refuses an application module reached by a bare import " +
            "(in the seam and nested), a dynamic import (both), a nested " +
            "from-import, star and named re-exports, a require, a computed " +
            "dynamic import, a chain three modules deep and an import cycle - " +
            "each mutant applied, reachable, and refused for exactly its reason",
            n7Results.length === 11 && n7Results.every(effective),
            JSON.stringify(n7Results.filter((r) => !effective(r))));

        // Controls: what is NOT an import must not be read as one, and a
        // cycle with nothing forbidden in it must end and pass.
        const n7Controls = {
            "an import inside comments": at(SEAM, IMPORT_DC,
                "// import \"../../config/database.js\";\n/* import appPool from \"../../config/database.js\"; */"),
            "an import inside strings, a template and a regex": at(SEAM, IMPORT_DC,
                "const note = 'import \"../../config/database.js\"';\n" +
                "const also = " + BACKTICK + "import(\"../../config/database.js\")" + BACKTICK + ";\n" +
                "const pattern = /import \"..\\/..\\/config\\/database.js\"/;"),
            "a cycle of support modules only": { ...at(SEAM, IMPORT_DC, "import \"./seamAuditCycleA.js\";"),
                ...virtual("seamAuditCycleA.js", "import \"./seamAuditCycleB.js\";\nimport \"./controlPlaneFailure.js\";\n"),
                ...virtual("seamAuditCycleB.js", "import \"./seamAuditCycleA.js\";\n") }
        };
        const controlResults = Object.entries(n7Controls).map(([name, overlay]) => {
            const valid = Object.values(overlay).every((s) => typeof s === "string");
            const changed = valid && Object.entries(overlay).every(([rel, s]) => s !== original(rel));
            const result = valid ? auditSeamImports(SEAM, overlayRead(overlay)) : { ok: false, problems: [] };
            return { name, valid, changed, ok: result.ok, files: result.closure ? result.closure.files.length : 0 };
        });
        check("G133b and N7 is source-aware, not a text search: an import " +
            "written in a comment, a string, a template or a regex is not " +
            "one, and a cycle of support modules ends and passes",
            controlResults.every((r) => r.valid && r.changed && r.ok) &&
                controlResults[2].files === 5,
            JSON.stringify(controlResults));

        // ---- G133c / G133d: N5b refuses every unprovable connection ----
        const POOL_ONE = "Pool({ ...disposableConnection(),\n        database, max: 4 });";
        const add = (text) => insertAfter(seam, IMPORT_DC, text);
        const ctor = (callee, args) => "const rogue = new " + callee + "(" + args + ");";
        const n5bMutants = [
            { name: "missing database", injected: "Pool({ ...disposableConnection(),\n        max: 4 });",
                expect: ["NO_DATABASE"] },
            { name: "empty database",
                injected: "Pool({ ...disposableConnection(),\n        database: undefined, max: 4 });",
                expect: ["DATABASE_EMPTY"] },
            { name: "configuration without disposableConnection()",
                injected: "Pool({ host: \"127.0.0.1\",\n        database, max: 4 });",
                expect: ["CONNECTION_KEY", "NO_DISPOSABLE_SPREAD"] },
            { name: "a connection key overriding the spread",
                injected: "Pool({ ...disposableConnection(), host: \"elsewhere\",\n        database, max: 4 });",
                expect: ["CONNECTION_KEY"] },
            { name: "disposableConnection() handed its own environment",
                injected: "Pool({ ...disposableConnection({ TEST_DB_HOST: \"elsewhere\" }),\n        database, max: 4 });",
                expect: ["DISPOSABLE_ARGUMENTS"] }
        ].map((m) => ({ ...m, fixture: replaceFirst(seam, POOL_ONE, m.injected) }));
        n5bMutants.push(...[
            { name: "direct Pool construction",
                injected: ctor("Pool", "{ ...disposableConnection(), database: \"scratch\" }"),
                expect: ["BARE_CONSTRUCTOR"] },
            { name: "pg.Pool with direct host and credentials",
                injected: ctor("pg.Pool", "{ host: \"127.0.0.1\", user: \"app\", password: \"x\", database: \"scratch\" }"),
                expect: ["CONNECTION_KEY", "NO_DISPOSABLE_SPREAD"] },
            { name: "Pool destructured from the pg binding",
                injected: "const { Pool } = pg;\n" + ctor("Pool", "{ ...disposableConnection(), database: \"scratch\" }"),
                expect: ["BARE_CONSTRUCTOR", "PG_ESCAPE"] },
            { name: "constructor aliased from the pg binding",
                injected: "const Conn = pg.Pool;\n" + ctor("Conn", "{ host: \"elsewhere\", database: \"scratch\" }"),
                expect: ["PG_ESCAPE"] },
            { name: "pg.native reached through the binding",
                injected: ctor("pg.native.Pool", "{ ...disposableConnection(), database: \"scratch\" }"),
                expect: ["PG_ESCAPE"] },
            { name: "unsafe configuration in a variable",
                injected: "const cfg = { host: \"elsewhere\", database: \"scratch\" };\n" + ctor("pg.Pool", "cfg"),
                expect: ["CONFIG_NOT_LITERAL"] },
            { name: "safe-looking configuration in a variable (unprovable)",
                injected: "const cfg = { ...disposableConnection(), database: \"scratch\" };\n" + ctor("pg.Pool", "cfg"),
                expect: ["CONFIG_NOT_LITERAL"] },
            { name: "an environment read", injected: "const leaked = process.env.DB_HOST;",
                expect: ["ENV_READ"] },
            { name: "a dynamic import", injected: "const late = await import(\"pg\");",
                expect: ["DYNAMIC_IMPORT"] },
            { name: "an unaudited support import",
                injected: "import { scratchPool } from \"./scratchDatabase.js\";",
                expect: ["IMPORT_NOT_AUDITED"] }
        ].map((m) => ({ ...m, fixture: add(m.injected) })));
        n5bMutants.push(
            { name: "Pool destructured in the pg import",
                injected: "import pg, { Pool } from \"pg\";",
                fixture: (() => {
                    const swapped = replaceFirst(seam, IMPORT_PG, "import pg, { Pool } from \"pg\";");
                    return swapped && insertAfter(swapped, IMPORT_DC,
                        ctor("Pool", "{ ...disposableConnection(), database: \"scratch\" }"));
                })(),
                expect: ["BARE_CONSTRUCTOR", "PG_NAMED_IMPORT"] },
            { name: "constructor aliased in the pg import",
                injected: "import { Pool as Conn } from \"pg\";",
                fixture: (() => {
                    const added = insertAfter(seam, IMPORT_PG, "import { Pool as Conn } from \"pg\";");
                    return added && insertAfter(added, IMPORT_DC,
                        ctor("Conn", "{ host: \"elsewhere\", database: \"scratch\" }"));
                })(),
                expect: ["PG_NAMED_IMPORT"] },
            { name: "disposableConnection shadowed by a local definition",
                injected: "const disposableConnection = () => ({ host: \"elsewhere\" });",
                fixture: replaceFirst(seam, IMPORT_DC, "const disposableConnection = () => ({ host: \"elsewhere\" });"),
                expect: ["DISPOSABLE_PROVENANCE", "DISPOSABLE_SHADOWED"] });
        const n5bResults = n5bMutants.map((m) => {
            if (typeof m.fixture !== "string") {
                return { name: m.name, changed: false, introduced: false, rejected: false, codes: ["NOT APPLIED"] };
            }
            const result = auditSeamConnections(m.fixture);
            const codes = codesOf(result);
            return { name: m.name, changed: m.fixture !== seam,
                introduced: m.fixture.includes(m.injected) && !seam.includes(m.injected),
                rejected: !result.ok && exactly(codes, m.expect), codes };
        });
        n5bResults.forEach((r) => console.log("        N5b mutant " +
            (effective(r) ? "REFUSED " : "MISSED  ") + r.name + "  [" + r.codes.join(", ") + "]"));
        check("G133c N5b refuses a missing or empty database, a config without " +
            "disposableConnection() or overriding it, direct Pool and pg.Pool " +
            "constructions, destructured and aliased constructors, pg.native, " +
            "variable configs (unsafe AND safe-looking), an environment read, " +
            "a dynamic import, an unaudited import and a shadowed " +
            "disposableConnection - each applied, present, and refused for " +
            "exactly its reason",
            n5bResults.length === 18 && n5bResults.every(effective),
            JSON.stringify(n5bResults.filter((r) => !effective(r))));

        const safeClient = add(ctor("pg.Client", "{ ...disposableConnection(), database: \"scratch\" }"));
        const mentions = add("// " + ctor("Pool", "{ host: \"elsewhere\" }") +
            "\nconst note = \"process.env.DB_HOST\";");
        const safeAudit = safeClient && auditSeamConnections(safeClient);
        const mentionAudit = mentions && auditSeamConnections(mentions);
        check("G133d and N5b still ACCEPTS what is provably safe - one more " +
            "pg.Client from ...disposableConnection() naming its database is " +
            "counted and passes, and a Pool or process.env written in a " +
            "comment or a string is not code",
            Boolean(safeAudit && safeAudit.ok &&
                safeAudit.connections === realConnections.connections + 1 &&
                mentionAudit && mentionAudit.ok &&
                mentionAudit.connections === realConnections.connections),
            JSON.stringify({ safeAudit, mentionAudit }));

        // B1 / B2 / M1: the disposition closure, walked over an overlay.
        const ENTRIES = [
            "server/reconciliation/DepositDispositionContract.js",
            "server/reconciliation/DepositReconciliation.js",
            "server/reconciliation/ReconciliationDiscrepancyStore.js",
            "server/reconciliation/ReconciliationReviewService.js",
            "server/reconciliation/ReviewIntegrityContract.js",
            "server/reconciliation/ReconciliationAuthority.js",
            "server/reconciliation/ReconciliationAuditStore.js",
            "server/auth/OperatorAuthorityService.js"
        ];
        const EXPECTED_15 = [
            "server/auth/OperatorAuthorityService.js", "server/config/database.js",
            "server/config/deployment.js", "server/config/environment.js",
            "server/config/loadEnvFile.js", "server/payments/PaymentEventRecovery.js",
            "server/payments/PayoutObservability.js", "server/payments/WithdrawalStateMachine.js",
            "server/reconciliation/DepositDispositionContract.js",
            "server/reconciliation/DepositReconciliation.js",
            "server/reconciliation/ReconciliationAuditStore.js",
            "server/reconciliation/ReconciliationAuthority.js",
            "server/reconciliation/ReconciliationDiscrepancyStore.js",
            "server/reconciliation/ReconciliationReviewService.js",
            "server/reconciliation/ReviewIntegrityContract.js"
        ];
        const LEDGER = ["server/services/WalletService.js", "server/wallet/EscrowService.js",
            "server/payments/PaymentCreditProcessor.js", "server/payments/WithdrawalService.js",
            "server/payments/payoutProvider.js", "server/compliance/ExecutionComplianceGate.js"];
        const closureOver = (overlay = {}) => {
            const seen = new Set();
            const walk = (rel) => {
                if (seen.has(rel)) return;
                seen.add(rel);
                let src;
                try { src = exec(overlay[rel] ?? read(rel)); } catch { return; }
                for (const m of src.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
                    if (!m[1].startsWith(".")) continue;
                    let p = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1]));
                    if (!p.endsWith(".js")) p += ".js";
                    walk(p);
                }
            };
            ENTRIES.forEach(walk);
            return [...seen].sort();
        };
        const real = closureOver();
        // The removed import must be a module's ONLY edge into the path -
        // ReconciliationAuthority, say, is itself an entry point, so
        // dropping an import of it changes nothing. PaymentEventRecovery
        // (deposit recovery) is reached only through DepositReconciliation.
        const dr = read("server/reconciliation/DepositReconciliation.js");
        const dbc = read("server/config/database.js");
        const closureMutants = {
            ledgerImported: closureOver({ "server/config/database.js":
                dbc.replace('import pg from "pg";',
                    'import pg from "pg";\nimport WalletService from "../services/WalletService.js";') }),
            criticalImportRemoved: closureOver({ "server/reconciliation/DepositReconciliation.js":
                dr.replace(/import\s*\{[^}]*\}\s*from\s*"\.\.\/payments\/PaymentEventRecovery\.js";/, "") })
        };
        check("G134 the disposition closure is exactly the evidenced fifteen - " +
            "CP258's thirteen plus b2537b5's two configuration loaders - and " +
            "no ledger writer is in it",
            JSON.stringify(real) === JSON.stringify(EXPECTED_15) &&
                LEDGER.every((f) => !real.includes(f)),
            JSON.stringify(real.filter((f) => !EXPECTED_15.includes(f))));
        check("G135 and the exact-list check BITES on a ledger writer imported " +
            "into the path and on a critical import removed from it",
            JSON.stringify(closureMutants.ledgerImported) !== JSON.stringify(EXPECTED_15) &&
                closureMutants.ledgerImported.includes("server/services/WalletService.js") &&
                JSON.stringify(closureMutants.criticalImportRemoved) !== JSON.stringify(EXPECTED_15) &&
                !closureMutants.criticalImportRemoved.includes("server/payments/PaymentEventRecovery.js"),
            JSON.stringify({ ledger: closureMutants.ledgerImported.length,
                removed: closureMutants.criticalImportRemoved.length }));
    }

    // ---- CP534X.24: the fifteen previously unused shared pools ----
    //
    // CP534X.23 measured 0 acquisitions in each, and each left the pool
    // unclosed. Now: captured right after the redirect, proven, and ended
    // through runTeardownSteps before the single drop. Thirteen have a
    // plain teardown; two liveness suites keep theirs time-bounded but
    // no longer swallow a failure.
    {
        const FIFTEEN = ["AddressValidatorBoundaryTest", "CommercialMoneyRailReadinessTest",
            "PaymentEventStateMachineTest", "ProductionActivationChainIntegrityTest",
            "ProductionActivationExecutionTest", "ProductionActivationHandoffTest",
            "ProductionApprovalAuditTest", "ProductionApprovalAuthorityPersistenceTest",
            "ProductionApprovalAuthorityTest", "ProductionApprovalDecisionTest",
            "ProductionApprovalProvisioningAuthorityTest", "ProductionApprovalVerificationTest",
            "ProductionControlPlaneRecoveryTest", "ProductionValidatorRegistrationTest",
            "RecoveryFailurePathLivenessTest"];

        const poolContract = (source) => {
            const src = source.replace(/\r\n/g, "\n")
                .split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
            const redirect = src.indexOf("redirectProcessToScratch(scratch)");
            const capture = src.indexOf('appPool = (await import("../config/database.js"))');
            const firstApp = src.search(/await import\("\.\.\/(?!config\/database\.js")/);
            const declared = src.search(/^let appPool = null;/m);
            const guardAt = src.indexOf("if (!testProof.ok || !appProof.ok)");
            const order = teardownOrder(src, "db");
            const finallyAt = src.lastIndexOf("} finally {");
            const tail = finallyAt > 0 ? src.slice(finallyAt) : "";
            return {
                capturedFirst: declared >= 0 && redirect > 0 && capture > redirect &&
                    (firstApp < 0 || capture < firstApp) &&
                    !/const appPool\b/.test(src),
                proven: src.includes("scratchConnectionProof(db, scratch)") &&
                    src.includes("scratchConnectionProof(appPool, scratch)") && guardAt > 0 &&
                    /throw new Error\(\s*"REFUSING TO CONTINUE: a pool is not on the scratch database\."\s*\)/
                        .test(blockAfter(src, guardAt)),
                ordered: order !== null && order.testPool >= 0 &&
                    order.testPool < order.appPool && order.appPool < order.drop,
                singleDrop: (tail.match(/cleanupScratchDatabase\(scratch\)/g) || []).length === 1,
                notSwallowed: tail.length > 0 && !SWALLOWED_CLOSE.test(tail) &&
                    !/\.catch\(\s*\(\)\s*=>\s*\{\s*\}\s*\)/.test(tail),
                insideSteps: closesOnlyInSteps(source.replace(/\r\n/g, "\n")),
                reported: /check\("T2 the application pool was closed BEFORE the drop began"/.test(src) &&
                    /check\("T3 every teardown step completed"/.test(src)
            };
        };

        const results = Object.fromEntries(FIFTEEN.map((n) =>
            [n, poolContract(read(`server/tests/${n}.js`))]));
        const failing = Object.entries(results)
            .filter(([, r]) => !Object.values(r).every(Boolean))
            .map(([n, r]) => [n, Object.keys(r).filter((k) => !r[k])]);
        check("G136 all fifteen capture the application pool right after the " +
            "redirect, prove it, and end it inside runTeardownSteps after the " +
            "test pool and before the single drop - with failures reported",
            failing.length === 0, JSON.stringify(failing));

        // Mutants on one plain suite and one liveness suite.
        const plain = read("server/tests/ProductionApprovalAuditTest.js");
        const live = read("server/tests/PaymentEventStateMachineTest.js");
        const APP_STEP_PLAIN =
            '        { name: "end the application pool", run: () => endPool(appPool) },\n';
        const mutate = (src, from, to) => {
            const out = src.replace(from, to);
            return out === src ? null : poolContract(out);
        };
        const m = {
            noClose: mutate(plain, APP_STEP_PLAIN, ""),
            closeOutside: mutate(plain, "    const teardown = await runTeardownSteps([",
                "    await appPool.end();\n\n    const teardown = await runTeardownSteps(["),
            closeAfterDrop: (() => {
                const without = plain.replace(APP_STEP_PLAIN, "");
                return without === plain ? null : poolContract(without.replace(
                    "    section(\"T. teardown\");", "    await endPool(appPool);\n\n    section(\"T. teardown\");"));
            })(),
            secondDrop: mutate(plain, "    section(\"T. teardown\");",
                "    await cleanupScratchDatabase(scratch);\n\n    section(\"T. teardown\");"),
            wrongIdentity: mutate(plain, "scratchConnectionProof(appPool, scratch)", "({ ok: true, problems: [] })"),
            swallowedLive: mutate(live, '            run: () => within(endPool(appPool), 5000, "application pool")',
                '            run: () => within(endPool(appPool).catch(() => {}), 5000, "application pool")'),
            lateCapture: mutate(plain, '    appPool = (await import("../config/database.js")).default;\n', "")
        };
        check("G137 the pool contract BITES on a missing close, a close outside " +
            "runTeardownSteps, a close after the drop, a second drop, a fake " +
            "identity proof, a swallowed close in a liveness suite, and a " +
            "missing capture",
            Object.values(m).every((r) => r !== null) &&
                m.noClose.ordered === false &&
                m.closeOutside.insideSteps === false &&
                m.closeAfterDrop.ordered === false && m.closeAfterDrop.insideSteps === false &&
                m.secondDrop.singleDrop === false &&
                m.wrongIdentity.proven === false &&
                m.swallowedLive.notSwallowed === false &&
                m.lateCapture.capturedFirst === false,
            JSON.stringify(Object.fromEntries(Object.entries(m).map(([k, r]) =>
                [k, r === null ? "NOT APPLIED" : Object.keys(r).filter((f) => !r[f])]))));
    }
}

// ============================================================
section("H. a failure before the main try (CP534X.15)");
// ============================================================

{
    // ---- the helper, driven with fake pools and a recording drop ----
    const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

    const slowPool = (journal, label, { endFails = false } = {}) => {
        const p = fakePool(journal, label, { endFails });
        const end = p.end;
        p.end = async () => { await tick(); await end(); journal.push(`ended ${label}`); };
        return p;
    };

    const run = async ({ test = null, app = null, dropped = true, dropThrows = false } = {}) => {
        const journal = [];
        const lines = [];
        let drops = 0;
        const pools = {
            test: test && slowPool(journal, "test pool", test),
            app: app && slowPool(journal, "app pool", app)
        };
        const outcome = await bootstrapCleanup({
            pools: [["the test pool", () => pools.test],
                ["the application pool", () => pools.app]],
            drop: async () => {
                drops += 1;
                journal.push("drop");
                if (dropThrows) throw new Error("drop threw");
                return dropped ? { dropped: true }
                    : { dropped: false, error: new Error("drop refused") };
            },
            log: (line) => lines.push(line)
        });
        return { outcome, journal, lines, drops, pools };
    };

    const stepOk = (r, name) => r.outcome.results.find((s) => s.name === name)?.ok;

    // PostgreSQL unreachable: both pools were built (the test pool's
    // connect failed), neither is open by intent - both must be ended.
    const unreachable = await run({ test: {}, app: {} });
    check("H1 unreachable skip: both built pools are ended, test pool " +
        "first, and the drop runs once, LAST",
        unreachable.outcome.ok === true && unreachable.drops === 1 &&
            unreachable.pools.test.ends === 1 && unreachable.pools.app.ends === 1 &&
            unreachable.journal.join(",") ===
                "end test pool,ended test pool,end app pool,ended app pool,drop",
        unreachable.journal.join(","));

    // After scratch creation, before any pool was built.
    const early = await run();
    check("H2 a failure after creation, before any pool exists: no pool " +
        "is touched, and the drop still runs exactly once",
        early.outcome.ok === true && early.drops === 1 &&
            early.journal.join(",") === "drop" && early.lines.length === 0,
        early.journal.join(","));

    // Partway: the application pool was built, the test pool was not.
    const partway = await run({ app: {} });
    check("H3 a failure partway through: only the pool that exists is " +
        "ended, before the drop",
        partway.outcome.ok === true && partway.pools.app.ends === 1 &&
            partway.journal.join(",") === "end app pool,ended app pool,drop",
        partway.journal.join(","));

    const testFails = await run({ test: { endFails: true }, app: {} });
    check("H4 the TEST pool's end() fails: it is reported by name, the " +
        "application pool is still ended, and the drop still runs after it",
        testFails.outcome.ok === false &&
            stepOk(testFails, "end the test pool") === false &&
            stepOk(testFails, "end the application pool") === true &&
            stepOk(testFails, "drop the scratch database") === true &&
            testFails.journal.join(",") ===
                "end test pool,end app pool,ended app pool,drop" &&
            testFails.lines.length === 1 &&
            /"end the test pool" failed - test pool end\(\) failed/.test(testFails.lines[0]),
        JSON.stringify({ journal: testFails.journal, lines: testFails.lines }));

    const appFails = await run({ test: {}, app: { endFails: true } });
    check("H5 the APPLICATION pool's end() fails: reported by name, and " +
        "the drop still runs - after both ends have settled",
        appFails.outcome.ok === false &&
            stepOk(appFails, "end the application pool") === false &&
            appFails.drops === 1 &&
            appFails.journal.indexOf("drop") === appFails.journal.length - 1 &&
            appFails.lines.length === 1 &&
            /"end the application pool" failed - app pool end\(\) failed/.test(appFails.lines[0]),
        JSON.stringify({ journal: appFails.journal, lines: appFails.lines }));

    const bothFail = await run({ test: { endFails: true }, app: { endFails: true },
        dropped: false });
    check("H6 every step failing still runs every step, reports each, and " +
        "never rejects",
        bothFail.outcome.ok === false && bothFail.drops === 1 &&
            bothFail.outcome.results.every((s) => s.ok === false) &&
            bothFail.lines.length === 3,
        JSON.stringify(bothFail.lines));

    const notDropped = await run({ test: {}, app: {}, dropped: false });
    const dropThrew = await run({ dropThrows: true });
    check("H7 a drop that is not VERIFIED is a reported failure, not a " +
        "silent success - whether it returns dropped:false or throws",
        notDropped.outcome.ok === false &&
            stepOk(notDropped, "drop the scratch database") === false &&
            /drop refused/.test(notDropped.lines.join("\n")) &&
            dropThrew.outcome.ok === false && /drop threw/.test(dropThrew.lines.join("\n")));

    // The bootstrapFailed shape: the ORIGINAL error escapes, not a
    // cleanup error, even when cleanup fails too.
    {
        const original = new Error("service import failed");
        const lines = [];
        const failing = fakePool([], "test pool", { endFails: true });
        const bootstrapFailedShape = async (error) => {
            await bootstrapCleanup({
                pools: [["the test pool", () => failing]],
                drop: async () => ({ dropped: false, error: new Error("refused") }),
                log: (line) => lines.push(line)
            });
            throw error;
        };
        let escaped = null;
        try { await bootstrapFailedShape(original); } catch (e) { escaped = e; }
        check("H8 a bootstrap failure rethrows the ORIGINAL error after " +
            "cleanup, even when every cleanup step failed",
            escaped === original && lines.length === 2, JSON.stringify(lines));
    }

    // ---- fail closed: the real cleanup with no disposable server ----
    //
    // Driven through the REAL cleanupScratchDatabase with an empty
    // environment: it must refuse before any client connects, and the
    // helper must report that, not claim a drop.
    {
        const { cleanupScratchDatabase } =
            await import("./support/scratchDatabase.js");
        const connect = pg.Client.prototype.connect;
        let connects = 0;
        pg.Client.prototype.connect = function () {
            connects += 1;
            return Promise.reject(new Error("H9: no connection may be opened"));
        };
        const lines = [];
        let outcome;
        try {
            outcome = await bootstrapCleanup({
                pools: [["the test pool", () => null]],
                drop: () => cleanupScratchDatabase("8ball_integration_1_1",
                    { env: {}, log: (line) => lines.push(line) }),
                log: (line) => lines.push(line)
            });
        } finally {
            pg.Client.prototype.connect = connect;
        }
        check("H9 without the disposable configuration the drop is REFUSED " +
            "before any connection, and reported as not dropped",
            outcome.ok === false && connects === 0 &&
                /DISPOSABLE DATABASE REFUSED/.test(lines.join("\n")) &&
                /LEFT BEHIND/.test(lines.join("\n")),
            JSON.stringify({ connects, lines: lines.map((l) => l.slice(0, 90)) }));
    }

    // ---- the two suites, read as source ----
    const bootstrapRegion = (source) => {
        const src = source
            .split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
        const from = src.indexOf("const bootstrapFailed");
        const mainTry = src.lastIndexOf("try {",
            src.indexOf('section("0. both pools are on the scratch database")'));
        return { src, from, mainTry, region: from > 0 && mainTry > from
            ? src.slice(from, mainTry) : "" };
    };

    const BOTH_POOLS = /pools: \[\["the test pool", \(\) => pool\],\s*\["the application pool", \(\) => appPool\]\]/;

    const bootstrapContract = (source) => {
        const { src, from, region } = bootstrapRegion(source);
        const failedBody = region.slice(0, region.indexOf("};") + 2);
        const skip = region.slice(region.indexOf('pool.query("SELECT 1")'));
        const skipCatch = skip.slice(skip.indexOf("catch"), skip.indexOf("process.exit(") + 40);
        return {
            declaredFirst: /let appPool = null;\s*let pool = null;/.test(src) &&
                src.indexOf("let appPool = null;") < from &&
                src.indexOf("let pool = null;") < from,
            failedReleases: BOTH_POOLS.test(failedBody) &&
                /bootstrapCleanup\(/.test(failedBody) &&
                /drop: \(\) => cleanupScratchDatabase\(scratch\)/.test(failedBody) &&
                /throw error;/.test(failedBody),
            skipReleases: BOTH_POOLS.test(skipCatch) &&
                /bootstrapCleanup\(/.test(skipCatch) &&
                /process\.exit\(released\.ok \? 2 : 1\)/.test(skipCatch),
            noSwallowedClose: region.length > 0 && !/\.end\(\)\s*\.catch\(/.test(region),
            dropsOnlyThroughHelper:
                (region.match(/cleanupScratchDatabase\(scratch\)/g) || []).length === 2 &&
                (region.match(/drop: \(\) => cleanupScratchDatabase\(scratch\)/g) || [])
                    .length === 2,
            notAfterMainTry: src.indexOf("bootstrapFailed", src.lastIndexOf("try {",
                src.indexOf('section("0. both pools are on the scratch database")'))) < 0
        };
    };

    let n = 10;
    for (const rel of ["server/tests/SettlementStatusGuardTest.js",
        "server/tests/DoubleAbandonmentTest.js"]) {
        const name = rel.replace(/^.*\//, "").replace(/\.js$/, "");
        const c = bootstrapContract(read(rel));
        check(`H${n} ${name} declares both pools before bootstrapFailed`,
            c.declaredFirst);
        check(`H${n}b its bootstrapFailed ends both pools, test first, then ` +
            "drops through the helper and rethrows", c.failedReleases);
        check(`H${n}c its unreachable skip ends both pools before the drop, ` +
            "and SKIPs only when every cleanup step succeeded", c.skipReleases);
        check(`H${n}d nothing before its main try swallows a pool close, and ` +
            "every drop there goes through the helper - none on its own",
            c.noSwallowedClose && c.dropsOnlyThroughHelper,
            JSON.stringify(c));
        check(`H${n}e bootstrapFailed is never reachable once the main try ` +
            "has begun - so the bootstrap drop and the finally drop cannot " +
            "both run", c.notAfterMainTry);
        n += 1;
    }

    // The contract BITES on the CP534X.14 shapes, planted back.
    const settle = read("server/tests/SettlementStatusGuardTest.js");
    const OLD_SKIP = "    await pool.end().catch(() => {});\n" +
        "    await cleanupScratchDatabase(scratch);\n    process.exit(2);\n";
    const NEW_SKIP = settle.slice(
        settle.indexOf("    // CP534X.15: both pools ended before the drop"),
        settle.indexOf("    process.exit(released.ok ? 2 : 1);\n") +
            "    process.exit(released.ok ? 2 : 1);\n".length);
    const oldSkip = settle.replace(NEW_SKIP, OLD_SKIP);
    const OLD_FAILED_BODY = "    await cleanupScratchDatabase(scratch);\n    throw error;\n";
    const NEW_FAILED_BODY = settle.slice(
        settle.indexOf("    await bootstrapCleanup({",
            settle.indexOf("const bootstrapFailed")),
        settle.indexOf("    throw error;\n", settle.indexOf("const bootstrapFailed")) +
            "    throw error;\n".length);
    const oldFailed = settle.replace(NEW_FAILED_BODY, OLD_FAILED_BODY);
    const noAppGetter = settle.replace(
        '\n            ["the application pool", () => appPool]]', "]");
    const constPools = settle.replace("let appPool = null;\nlet pool = null;\n", "")
        .replace("\nappPool = (await import", "\nconst appPool = (await import")
        .replace("\npool = await (async", "\nconst pool = await (async");

    check("H12 and the contract BITES on the CP534X.14 skip (a swallowed " +
        "close, no application-pool end, exit 2 whatever happened)",
        NEW_SKIP.length > 0 && oldSkip !== settle &&
            bootstrapContract(oldSkip).skipReleases === false &&
            bootstrapContract(oldSkip).noSwallowedClose === false);
    check("H12b ...on the CP534X.14 bootstrapFailed (a drop with every " +
        "pool still open)",
        NEW_FAILED_BODY.length > 0 && oldFailed !== settle &&
            bootstrapContract(oldFailed).failedReleases === false &&
            bootstrapContract(oldFailed).dropsOnlyThroughHelper === false);
    check("H12c ...on a missing application-pool getter, and on pools " +
        "declared only at their construction",
        noAppGetter !== settle && constPools !== settle &&
            bootstrapContract(noAppGetter).failedReleases === false &&
            bootstrapContract(constPools).declaredFirst === false);
}

// ============================================================

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
