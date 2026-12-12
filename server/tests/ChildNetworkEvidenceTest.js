// Run: node server/tests/ChildNetworkEvidenceTest.js
//
// ============================================================
// CP534X.29: CHILD-PROCESS NETWORK EVIDENCE, PROVED OFFLINE
// ============================================================
//
// CP534X.28's probe wrote on exit, and the production-server children
// are stopped with SIGKILL - so their network activity was never seen.
// support/networkEvidencePreload.js writes each event the moment it
// happens. This suite proves the mechanism with REAL child processes,
// loopback only - no database, no external host, no DNS beyond
// "localhost" - and proves ProductionSecurityGateTest wires it.

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    createEvidenceDir,
    withNetworkEvidence,
    readNetworkEvidence,
    judgeNetworkEvidence,
    summariseNetworkEvidence,
    evidenceContains,
    removeEvidenceDir
} from "./support/networkEvidence.js";
import { stopChild } from "./support/childServer.js";
import { maskSource } from "./support/scratchLifecycleAudit.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

console.log("\nCHILD NETWORK EVIDENCE - CP534X.29\n");

// ---- fixtures: child scripts in a private temp directory ----
const SCRIPTS = fs.mkdtempSync(path.join(os.tmpdir(), "8ball-net-children-"));
const CANARY = `canary-${process.pid}-${Date.now()}`;
const scripts = {
    // The connection happens while an IMPORT of main is evaluated -
    // the shape of an application module that connects at load.
    "app.mjs": `import net from "node:net";
const port = Number(process.argv[2]);
await new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port });
    s.on("connect", () => s.end("payload ${CANARY}"));
    s.on("close", resolve);
    s.on("error", resolve);
});
`,
    "allowed.mjs": `import "./app.mjs";\nprocess.exit(0);\n`,
    "mixed.mjs": `import net from "node:net";
import dns from "node:dns";
const [allowed, closed] = process.argv.slice(2).map(Number);
const go = (port) => new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port });
    s.on("connect", () => s.end());
    s.on("close", resolve);
    s.on("error", () => resolve());
});
await go(allowed);
await go(closed);
await new Promise((resolve) => dns.lookup("localhost", () => resolve()));
process.exit(0);
`,
    "hang.mjs": `import net from "node:net";
const s = net.connect({ host: "127.0.0.1", port: Number(process.argv[2]) });
s.on("error", () => {});
setInterval(() => {}, 1000);
`,
    "fail.mjs": `import net from "node:net";
const s = net.connect({ host: "127.0.0.1", port: Number(process.argv[2]) });
s.on("connect", () => { s.destroy(); process.exit(1); });
s.on("error", () => process.exit(1));
`,
    "parent.mjs": `import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const child = spawn(process.execPath, [path.join(here, "allowed.mjs"), process.argv[2]], { stdio: "ignore" });
child.on("exit", (code) => { console.log("GRANDCHILD " + child.pid); process.exit(code ?? 1); });
`
};
for (const [name, source] of Object.entries(scripts)) {
    fs.writeFileSync(path.join(SCRIPTS, name), source, { flag: "wx" });
}

// An allowed loopback endpoint, and a loopback port that is closed.
const server = net.createServer((socket) => { socket.resume(); socket.on("error", () => {}); });
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const ALLOWED = server.address().port;
const CLOSED = await new Promise((resolve) => {
    const probe = net.createServer();
    probe.listen(0, "127.0.0.1", () => {
        const port = probe.address().port;
        probe.close(() => resolve(port));
    });
});

const BASE_ENV = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
    DB_PASSWORD: CANARY, TEST_DB_PASSWORD: CANARY };
const children = [];
const evidenceDirs = [];

/** Starts `script` with `env`; resolves when it exits (or is stopped). */
const start = (script, args, env) => {
    const child = spawn(process.execPath, [path.join(SCRIPTS, script), ...args.map(String)],
        { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
    children.push(child);
    const result = { child, stdout: "", stderr: "" };
    child.stdout.on("data", (d) => { result.stdout += d; });
    child.stderr.on("data", (d) => { result.stderr += d; });
    result.done = new Promise((resolve) => child.on("exit", (code, signal) => {
        result.code = code;
        result.signal = signal;
        resolve(result);
    }));
    const timer = setTimeout(() => child.kill("SIGKILL"), 30000);
    result.done.then(() => clearTimeout(timer));
    return result;
};
const instrumented = (role) => {
    const dir = createEvidenceDir();
    evidenceDirs.push(dir);
    return { dir, env: withNetworkEvidence({ ...BASE_ENV }, { dir, role }) };
};

try {

    // ========================================================
    section("A. a child's connections are captured, before its imports run");
    // ========================================================
    const a = instrumented("alpha");
    const alpha = await start("allowed.mjs", [ALLOWED], a.env).done;
    const aEv = readNetworkEvidence(a.dir);
    const aRec = aEv.processes.get(alpha.child.pid);
    const kinds = aRec ? aRec.events.map((e) => e.kind) : [];
    const seqOf = (k) => (aRec ? (aRec.events.find((e) => e.kind === k) || {}).seq : undefined);

    check("A1 an instrumented child's loopback connection is captured - " +
        "destination, outcome and normal exit",
        alpha.code === 0 && aRec && aRec.role === "alpha" &&
            JSON.stringify(kinds) === JSON.stringify(["start", "main", "connect", "outcome", "exit"]) &&
            aRec.events[2].host === "127.0.0.1" && aRec.events[2].port === ALLOWED &&
            aRec.events[3].outcome === "connected",
        JSON.stringify({ code: alpha.code, kinds }));
    check("A2 the preload was in place BEFORE the child's own code: start " +
        "(seq 0) precedes the main entry, which precedes a connect made " +
        "while an IMPORT of main was evaluated",
        seqOf("start") === 0 && seqOf("main") > 0 && seqOf("connect") > seqOf("main"));
    check("A3 the verdict accepts it when that port is allowed",
        judgeNetworkEvidence(aEv, { expected: [{ pid: alpha.child.pid, role: "alpha" }],
            allowedPorts: [ALLOWED] }).ok);
    check("A4 and the preload wrote nothing to the child's stdout - the " +
        "parent's listening-line reader is undisturbed",
        alpha.stdout === "");

    // ========================================================
    section("B. an unexpected destination is detected");
    // ========================================================
    const b = instrumented("bravo");
    const bravo = await start("mixed.mjs", [ALLOWED, CLOSED], b.env).done;
    const bEv = readNetworkEvidence(b.dir);
    const bVerdict = judgeNetworkEvidence(bEv,
        { expected: [{ pid: bravo.child.pid, role: "bravo" }], allowedPorts: [ALLOWED] });
    const bSum = summariseNetworkEvidence(bEv)[0] || {};
    check("B1 a connection to a port that is not allowed is FLAGGED, and its " +
        "refusal is recorded as the outcome",
        bravo.code === 0 && !bVerdict.ok &&
            bVerdict.problems.some((p) => p.includes(`unexpected destination 127.0.0.1:${CLOSED}`)) &&
            (bSum.outcomes || []).includes("ECONNREFUSED"),
        JSON.stringify({ problems: bVerdict.problems, outcomes: bSum.outcomes }));
    check("B2 a lookup of \"localhost\" is recorded and is NOT flagged",
        (bSum.lookups || []).includes("localhost") &&
            !bVerdict.problems.some((p) => p.includes("DNS lookup")));

    // ========================================================
    section("C. several children, and a grandchild, are told apart");
    // ========================================================
    const c = instrumented("charlie");
    const charlie = await start("parent.mjs", [ALLOWED], c.env).done;
    const grandPid = Number((/GRANDCHILD (\d+)/.exec(charlie.stdout) || [])[1]);
    const cEv = readNetworkEvidence(c.dir);
    const grand = cEv.processes.get(grandPid);
    check("C1 two separately instrumented children leave separate records " +
        "with their own pid and role",
        alpha.child.pid !== bravo.child.pid &&
            aEv.processes.size === 1 && bEv.processes.size === 1 &&
            [...aEv.processes.values()][0].role === "alpha" &&
            [...bEv.processes.values()][0].role === "bravo");
    check("C2 a grandchild that inherits the environment is instrumented " +
        "too, and names its parent",
        charlie.code === 0 && cEv.processes.size === 2 && grand &&
            grand.ppid === charlie.child.pid &&
            grand.events.some((e) => e.kind === "connect" && e.port === ALLOWED),
        JSON.stringify(summariseNetworkEvidence(cEv)));

    // ========================================================
    section("D. a child cannot silently omit its evidence");
    // ========================================================
    const d = instrumented("delta");
    const plain = await start("allowed.mjs", [ALLOWED], { ...BASE_ENV }).done;
    const dVerdict = judgeNetworkEvidence(readNetworkEvidence(d.dir),
        { expected: [{ pid: plain.child.pid, role: "delta" }], allowedPorts: [ALLOWED] });
    check("D1 a child started WITHOUT the preload leaves no evidence, and the " +
        "verdict FAILS on it - 'NO EVIDENCE', never a vacuous pass",
        plain.code === 0 && !dVerdict.ok &&
            dVerdict.problems.some((p) => p.startsWith("NO EVIDENCE from delta")),
        JSON.stringify(dVerdict.problems));
    const missing = path.join(os.tmpdir(), `8ball-no-such-dir-${process.pid}-${Date.now()}`);
    const broken = await start("allowed.mjs", [ALLOWED], {
        ...withNetworkEvidence({ ...BASE_ENV }, { dir: d.dir, role: "echo" }),
        NETWORK_EVIDENCE_DIR: missing }).done;
    check("D2 a preload that CANNOT write its evidence stops the child from " +
        "starting at all (fail-closed), and the parent can see why",
        broken.code !== 0 && broken.code !== null && !fs.existsSync(missing) &&
            /ENOENT|no such file/i.test(broken.stderr),
        `code=${broken.code}`);

    // ========================================================
    section("E. nothing sensitive is recorded");
    // ========================================================
    const ALLOWED_KEYS = new Set(["seq", "t", "pid", "kind", "role", "ppid", "entry",
        "conn", "host", "port", "pipe", "name", "outcome", "code"]);
    const allRecords = [a.dir, b.dir, c.dir].flatMap((dir) =>
        [...readNetworkEvidence(dir).processes.values()].flatMap((p) => p.events));
    check("E1 the credential canary - in the child's environment AND its " +
        "payload - appears in no evidence file, nor does any DB_ variable name",
        [a.dir, b.dir, c.dir].every((dir) => !evidenceContains(dir, CANARY) &&
            !evidenceContains(dir, "DB_PASSWORD")));
    check("E2 every record carries only destination fields - no key outside " +
        "the documented set",
        allRecords.length > 10 && allRecords.every((r) =>
            Object.keys(r).every((k) => ALLOWED_KEYS.has(k))),
        JSON.stringify([...new Set(allRecords.flatMap((r) => Object.keys(r)))]));

    // ========================================================
    section("F. a forced termination is reported accurately");
    // ========================================================
    const f = instrumented("foxtrot");
    const hang = start("hang.mjs", [ALLOWED], f.env);
    let connected = false;
    for (let i = 0; i < 100 && !connected; i += 1) {
        await sleep(50);
        const rec = readNetworkEvidence(f.dir).processes.get(hang.child.pid);
        connected = Boolean(rec && rec.events.some((e) => e.kind === "outcome"));
    }
    const stopped = await stopChild(hang.child);
    const hangDone = await hang.done;
    const fSum = summariseNetworkEvidence(readNetworkEvidence(f.dir))[0] || {};
    check("F1 a child killed with SIGKILL still has every event it made BEFORE " +
        "the kill - its connect and outcome are in the evidence",
        connected && stopped.stopped === true &&
            (fSum.connects || []).includes(`127.0.0.1:${ALLOWED}`) &&
            (fSum.outcomes || []).includes("connected"),
        JSON.stringify({ connected, stopped, fSum }));
    check("F2 and its evidence says it did NOT exit normally (no exit record), " +
        "agreeing with what the parent saw - killed, not a clean exit",
        fSum.exit === null && (hangDone.signal !== null || hangDone.code !== 0) &&
            alpha.code === 0 && summariseNetworkEvidence(aEv)[0].exit === 0,
        JSON.stringify({ evidenceExit: fSum.exit, signal: hangDone.signal, code: hangDone.code }));

    // ========================================================
    section("G. a failed child leaves nothing behind");
    // ========================================================
    const g = instrumented("golf");
    const fail = await start("fail.mjs", [ALLOWED], g.env).done;
    check("G1 a child that fails still left its evidence",
        fail.code === 1 && readNetworkEvidence(g.dir).processes.has(fail.child.pid));

    // ========================================================
    section("H. the verdict, on synthetic evidence");
    // ========================================================
    const synthetic = (events) => ({ problems: [], processes: new Map([[
        4242, { role: "synthetic", ppid: 1, entry: "x.mjs", events }]]) });
    const startEv = { seq: 0, kind: "start", role: "synthetic" };
    const mainEv = { seq: 1, kind: "main", entry: "x.mjs" };
    const cases = {
        "a non-local host": [startEv, mainEv, { seq: 2, kind: "connect", host: "203.0.113.9", port: 443 }],
        "PostgreSQL's default port": [startEv, mainEv, { seq: 2, kind: "connect", host: "127.0.0.1", port: 5432 }],
        "a pipe": [startEv, mainEv, { seq: 2, kind: "connect", pipe: true, name: "pgsql" }],
        "a named lookup": [startEv, mainEv, { seq: 2, kind: "lookup", host: "db.example" }],
        "start not first": [mainEv, startEv],
        "a connect before main": [startEv, { seq: 1, kind: "connect", host: "127.0.0.1", port: 9 },
            { seq: 2, kind: "main", entry: "x.mjs" }]
    };
    const flagged = Object.entries(cases).map(([name, events]) =>
        ({ name, ok: judgeNetworkEvidence(synthetic(events), { allowedPorts: [9] }).ok }));
    check("H1 the verdict FLAGS a non-local host, port 5432, a pipe, a named " +
        "lookup, a start that is not first and a connect before main",
        flagged.every((x) => x.ok === false), JSON.stringify(flagged));
    check("H2 ...and passes clean evidence on an allowed loopback port",
        judgeNetworkEvidence(synthetic([startEv, mainEv,
            { seq: 2, kind: "connect", host: "127.0.0.1", port: 9 }]), { allowedPorts: [9] }).ok);
    check("H3 withNetworkEvidence APPENDS to an existing NODE_OPTIONS and sets " +
        "nothing but its three keys",
        (() => {
            const before = { A: "1", NODE_OPTIONS: "--max-old-space-size=64" };
            const after = withNetworkEvidence(before, { dir: a.dir, role: "x" });
            const added = Object.keys(after).filter((k) => !(k in before));
            return after.NODE_OPTIONS.startsWith("--max-old-space-size=64 --import=") &&
                after.A === "1" && JSON.stringify(added.sort()) ===
                JSON.stringify(["NETWORK_EVIDENCE_DIR", "NETWORK_EVIDENCE_ROLE"]);
        })());

    // ========================================================
    section("I. ProductionSecurityGateTest wires it to BOTH server children");
    // ========================================================
    const PSG = fs.readFileSync(path.join(ROOT, "server/tests/ProductionSecurityGateTest.js"), "utf8");
    const wired = (src) => {
        const code = maskSource(src);
        const fin = code.lastIndexOf("} finally {");
        const steps = code.indexOf("await runTeardownSteps([", fin);
        const judge = code.indexOf("judgeNetworkEvidence(evidence", fin);
        const remove = code.indexOf("removeEvidenceDir(evidenceDir)", fin);
        return /const bootEnv = withNetworkEvidence\(disposableChildEnv\(scratch\),/.test(code) &&
            /const refuseEnv = withNetworkEvidence\(\{/.test(code) &&
            /role: "production-server"/.test(src) && /role: "g12-server"/.test(src) &&
            /serverChild && \{ pid: serverChild\.pid/.test(code) &&
            /refuseChild && \{ pid: refuseChild\.pid/.test(code) &&
            /expected\.length === 2/.test(code) &&
            fin > 0 && steps > fin && judge > steps && remove > judge;
    };
    const mutants = {
        "the G12 child not instrumented": PSG.replace(
            "const refuseEnv = withNetworkEvidence({", "const refuseEnv = ({"),
        "the server child not instrumented": PSG.replace(
            "const bootEnv = withNetworkEvidence(disposableChildEnv(scratch),\n            { dir: evidenceDir, role: \"production-server\" });",
            "const bootEnv = disposableChildEnv(scratch);"),
        "only one child expected": PSG.replace("expected.length === 2 &&", "expected.length >= 1 &&"),
        "judged before the children are stopped": (() => {
            const fin = PSG.lastIndexOf("} finally {");
            const block = PSG.indexOf("        // ---- CP534X.29: the production-server children's own network ----", fin);
            const blockEnd = PSG.indexOf("\n    }\n\n}", block);
            if (fin < 0 || block < 0 || blockEnd < 0) return PSG;
            const moved = PSG.slice(block, blockEnd);
            const without = PSG.slice(0, block) + PSG.slice(blockEnd);
            // Into the SAME finally, ahead of its runTeardownSteps.
            const at = without.lastIndexOf("} finally {\n") + "} finally {\n".length;
            return without.slice(0, at) + moved + "\n" + without.slice(at);
        })(),
        "the evidence never removed": PSG.replace(
            "removeEvidenceDir(evidenceDir), evidenceDir);", "true, evidenceDir);")
    };
    const outcome = Object.entries(mutants).map(([name, src]) =>
        ({ name, applied: src !== PSG, refused: src !== PSG && wired(src) === false }));
    check("I1 ProductionSecurityGateTest instruments BOTH production-server " +
        "children, expects evidence from both, and judges it only after " +
        "the teardown has stopped them, then removes it",
        wired(PSG));
    check("I2 ...and that contract BITES on either child left uninstrumented, " +
        "one child expected, judging before the stop, and the evidence kept",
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
    await new Promise((resolve) => server.close(resolve));
    const alive = children.filter((child) => {
        try { process.kill(child.pid, 0); return true; } catch { return false; }
    });
    const evidenceRemoved = evidenceDirs.every((dir) => removeEvidenceDir(dir));
    let scriptsRemoved = false;
    try {
        fs.rmSync(SCRIPTS, { recursive: true, force: true });
        scriptsRemoved = !fs.existsSync(SCRIPTS);
    } catch { scriptsRemoved = false; }
    check("Z1 no child process is still alive, and every evidence directory " +
        "and child script was removed",
        alive.length === 0 && evidenceRemoved && scriptsRemoved,
        JSON.stringify({ alive: alive.map((c) => c.pid), evidenceRemoved, scriptsRemoved }));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
