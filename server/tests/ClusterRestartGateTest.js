// ============================================================
// CLUSTER RESTART GATE AND SKIP REPORTING (CP534U)
// ============================================================
//
// A. validateClusterRestartConfig - every refusal, no I/O
// B. readClusterDataDirectory - postmaster.pid and cluster_name
// C. verifyClusterTarget - the data directory IS the tested server
// D. restartDisposableCluster - nothing is spawned, and the server
//    is not even asked, until every earlier gate has passed
// E. no suite restarts PostgreSQL any other way
// F. a skipped assertion can never be reported as PASS
// G. canonical filesystem identity (CP535) - symlinks resolved, no
//    lexical fallback
// H. environment file failures (CP535) - an unreadable .env refuses
// I. child-process lifecycle failures (CP535) - one settlement, no
//    false success, no leaked output
//
// ---- CP535: SYMLINKS ARE MODELLED, NOT CREATED ----
// G uses the injected filesystem's realpathSync (links, realpath
// errors, case-folded spellings) rather than real symlinks: creating
// symlinks needs privileges on Windows and would make the suite's
// result depend on the platform it runs on. The real fs.realpathSync
// is what the gate uses outside this suite.
//
// ---- NO pg_ctl, NO DATA DIRECTORY, NO SERVER ----
// Every call to restartDisposableCluster here injects a recording
// spawn, a fake filesystem and a stub server check. Nothing real is
// executed. The cluster and database opt-ins are DELETED from this
// process's environment before anything runs.
//
// Run: node server/tests/ClusterRestartGateTest.js

import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    CLUSTER_KEYS,
    CLUSTER_OPT_IN,
    canonicalPath,
    clusterControlEnvironment,
    readClusterDataDirectory,
    restartDisposableCluster,
    validateClusterRestartConfig,
    verifyClusterTarget
} from "./support/disposableCluster.js";
import {
    DISPOSABLE_KEYS,
    EnvFileReadError,
    readEnvFileValues
} from "./support/disposableDatabase.js";
import { STATUS, classifySuiteStatus } from "../../scripts/run-tests.mjs";

for (const key of [...CLUSTER_KEYS, ...DISPOSABLE_KEYS]) {
    delete process.env[key];
}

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

function section(title) {
    console.log(`\n  -- ${title} --`);
}

// ---- a fake filesystem, POSIX-shaped ----

const PG_CTL = "/srv/disposable/pg/bin/pg_ctl";
const PGDATA = "/srv/disposable/pgdata";
const LIBS = "/srv/disposable/pg/lib";

const file = (contents = "") => ({ type: "file", contents });
const dir = () => ({ type: "dir" });

const PID = (datadir = PGDATA, port = 55439) =>
    `4242\n${datadir}\n1700000000\n${port}\n/tmp\n127.0.0.1\n  1234 5\nready\n`;

// CP535: the fake also answers realpathSync, so canonical identity can
// be tested without creating real symlinks. An entry may be
//   { type: "link", target }        - a symlink, resolved at any depth
//   { ..., realpathError: "EACCES" } - stat works, realpath refuses
//   { ..., readError: "EACCES" }     - stat works, reading refuses
//   { ..., mode: 0o644 }             - a mode for the executable check
// Paths are compared with forward slashes and no trailing slash, as
// before; lookups are case-sensitive (a case-folding filesystem is
// modelled with a link from the folded spelling to the real one).
const fsError = (code) => Object.assign(new Error(code), { code });

const normKey = (p) => {
    const s = String(p).split("\\").join("/");
    return s.length > 1 ? s.replace(/\/+$/, "") : s;
};

const fakeFs = (entries) => {
    const map = new Map(Object.entries(entries)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [normKey(k), v]));
    const walk = (p, { strict }) => {
        const parts = normKey(p).split("/");
        let cur = parts[0];
        let hops = 0;
        for (let i = 1; i < parts.length; i += 1) {
            cur = `${cur}/${parts[i]}`;
            let e = map.get(cur);
            while (e && e.type === "link") {
                hops += 1;
                if (hops > 32) throw fsError("ELOOP");
                cur = normKey(e.target);
                e = map.get(cur);
            }
            if (strict && e && e.realpathError) throw fsError(e.realpathError);
        }
        if (!map.has(cur)) throw fsError("ENOENT");
        return cur;
    };
    return {
        statSync(p) {
            const e = map.get(walk(p, { strict: false }));
            return {
                isFile: () => e.type === "file",
                isDirectory: () => e.type === "dir",
                mode: e.mode
            };
        },
        readFileSync(p) {
            const e = map.get(walk(p, { strict: false }));
            if (e.readError) throw fsError(e.readError);
            if (e.type !== "file") throw fsError("EISDIR");
            return e.contents;
        },
        realpathSync(p) {
            return walk(p, { strict: true });
        }
    };
};

const GOOD_FS = {
    [PG_CTL]: file(),
    [PGDATA]: dir(),
    [`${PGDATA}/PG_VERSION`]: file("16\n"),
    [`${PGDATA}/postmaster.pid`]: file(PID()),
    [`${PGDATA}/postgresql.conf`]: file("cluster_name = 'main'\n"),
    [`${PGDATA}/postgresql.auto.conf`]:
        file("# ALTER SYSTEM\ncluster_name = '8ball_disposable_cp534u'\n"),
    [LIBS]: dir()
};

const GOOD_ENV = Object.freeze({
    [CLUSTER_OPT_IN]: "1",
    TEST_PG_CTL: PG_CTL,
    TEST_PGDATA: PGDATA,
    PATH: "/usr/bin",
    DB_PASSWORD: "application-password",
    PGPASSWORD: "libpq-password",
    TEST_DB_PASSWORD: "disposable-password"
});

const DB_CONFIG = Object.freeze({
    host: "127.0.0.1",
    port: 55439,
    user: "cp534u_role",
    password: "disposable-password",
    expectedClusterName: "8ball_disposable_cp534u",
    expectedServerPort: 55439
});

const validate = (env, fsEntries = GOOD_FS, extra = {}) =>
    validateClusterRestartConfig(env, {
        fsApi: fakeFs(fsEntries), platform: "linux", ...extra
    });

const refusedFor = (r, re) =>
    r.ok === false && r.optedIn === true &&
    r.problems.some((p) => re.test(p));

// ============================================================
section("A. the restart configuration is refused without I/O");
// ============================================================

for (const value of [undefined, "", "0", "true", "yes", " 1"]) {
    const env = { ...GOOD_ENV };
    if (value === undefined) delete env[CLUSTER_OPT_IN];
    else env[CLUSTER_OPT_IN] = value;
    const r = validate(env);
    check(`A1 opt-in ${JSON.stringify(value ?? null)} is "not asked ` +
        `for" - a skip, never a restart`,
        r.ok === false && r.optedIn === false && r.config === null);
}

for (const [label, overrides, re] of [
    ["missing TEST_PG_CTL", { TEST_PG_CTL: undefined }, /TEST_PG_CTL is not set/],
    ["missing TEST_PGDATA", { TEST_PGDATA: undefined }, /TEST_PGDATA is not set/],
    ["a relative pg_ctl", { TEST_PG_CTL: "pg_ctl" }, /not an absolute path/],
    ["a relative data directory", { TEST_PGDATA: "pgdata" }, /not an absolute path/],
    ["a binary that is not pg_ctl", { TEST_PG_CTL: "/usr/bin/rm" },
        /does not name a pg_ctl binary/],
    ["a pg_ctl that does not exist",
        { TEST_PG_CTL: "/nowhere/bin/pg_ctl" }, /TEST_PG_CTL does not exist/],
    ["a data directory that does not exist",
        { TEST_PGDATA: "/nowhere/pgdata" }, /TEST_PGDATA does not exist/],
    ["a bad library path", { TEST_PG_LIBRARY_PATH: "/nowhere/lib" },
        /TEST_PG_LIBRARY_PATH/],
    ["the inherited PGDATA", { PGDATA: PGDATA + "/" },
        /inherited PGDATA/]
]) {
    const env = { ...GOOD_ENV, ...overrides };
    for (const [k, v] of Object.entries(overrides)) {
        if (v === undefined) delete env[k];
    }
    check(`A2 ${label} is refused`, refusedFor(validate(env), re),
        JSON.stringify(validate(env).problems));
}

check("A3 a directory without PG_VERSION is not a data directory",
    refusedFor(validate(GOOD_ENV, { ...GOOD_FS,
        [`${PGDATA}/PG_VERSION`]: undefined }), /not a PostgreSQL data/));

for (const service of ["/var/lib/postgresql/16/main", "/var/lib/pgsql/data",
    "/usr/local/var/postgres", "/opt/homebrew/var/postgresql@16",
    "/usr/local/pgsql/data", "/Library/PostgreSQL/16/data"]) {
    check(`A4 the service directory ${service} is refused`,
        refusedFor(validate({ ...GOOD_ENV, TEST_PGDATA: service },
            { ...GOOD_FS, [service]: dir(),
                [`${service}/PG_VERSION`]: file() }),
            /installed PostgreSQL service/));
}

check("A4b ...and the Windows service directory is refused on Windows",
    refusedFor(validateClusterRestartConfig(
        { ...GOOD_ENV,
            TEST_PG_CTL: "C:\\Program Files\\PostgreSQL\\16\\bin\\pg_ctl.exe",
            TEST_PGDATA: "C:\\Program Files\\PostgreSQL\\16\\data" },
        { fsApi: fakeFs({}), platform: "win32" }),
        /installed PostgreSQL service/));

for (const key of [CLUSTER_OPT_IN, "TEST_PG_CTL", "TEST_PGDATA"]) {
    check(`A5 .env may not declare ${key}`,
        refusedFor(validate(GOOD_ENV, GOOD_FS,
            { envFiles: [{ [key]: "x" }] }), /\.env declares/));
}

check("A6 a complete configuration is accepted",
    (() => {
        const r = validate({ ...GOOD_ENV, TEST_PG_LIBRARY_PATH: LIBS });
        return r.ok === true && r.config.pgCtl === PG_CTL &&
            r.config.pgdata === PGDATA && r.config.libraryPath === LIBS;
    })(), JSON.stringify(validate(GOOD_ENV).problems));

check("A7 no refusal carries a password",
    [{ TEST_PG_CTL: undefined }, { TEST_PGDATA: "rel" }].every((o) =>
        !validate({ ...GOOD_ENV, ...o }).problems.join(" ")
            .match(/application-password|libpq-password|disposable-password/)));

// ============================================================
section("B. what the data directory says");
// ============================================================

{
    const d = readClusterDataDirectory(PGDATA, fakeFs(GOOD_FS));
    check("B1 postmaster.pid gives the data directory and port",
        d.running === true && d.dataDirectory === PGDATA && d.port === 55439);
    check("B2 postgresql.auto.conf overrides postgresql.conf, as " +
        "PostgreSQL applies them",
        d.clusterName === "8ball_disposable_cp534u");

    const quoted = readClusterDataDirectory(PGDATA, fakeFs({
        [`${PGDATA}/postgresql.conf`]:
            file("cluster_name=\"x\"\n#cluster_name = 'y'\ncluster_name = z # c\n")
    }));
    check("B3 the last uncommented assignment wins; comments are not " +
        "settings", quoted.clusterName === "z" && quoted.running === false);
}

// ============================================================
section("C. the data directory must be the connected server");
// ============================================================

const CLUSTER_CONFIG = validate(GOOD_ENV).config;

const target = (fsEntries, dbOverrides = {}) => verifyClusterTarget({
    config: CLUSTER_CONFIG,
    databaseConfig: { ...DB_CONFIG, ...dbOverrides },
    dataDirectory: readClusterDataDirectory(PGDATA, fakeFs(fsEntries)),
    platform: "linux"
});

check("C1 the matching cluster is accepted",
    target(GOOD_FS).length === 0, JSON.stringify(target(GOOD_FS)));

for (const [label, entries, db, re] of [
    ["a remote TEST_DB_HOST", GOOD_FS, { host: "db.example" }, /not local/],
    ["no running cluster", { ...GOOD_FS, [`${PGDATA}/postmaster.pid`]: undefined },
        {}, /no postmaster\.pid/],
    ["a pid file naming another data directory",
        { ...GOOD_FS, [`${PGDATA}/postmaster.pid`]: file(PID("/var/lib/postgresql/16/main")) },
        {}, /another data directory/],
    ["another port", { ...GOOD_FS, [`${PGDATA}/postmaster.pid`]: file(PID(PGDATA, 5432)) },
        {}, /another port/],
    ["another cluster_name", { ...GOOD_FS,
        [`${PGDATA}/postgresql.auto.conf`]: file("cluster_name = 'main'\n") },
        {}, /cluster_name/],
    ["no cluster_name at all", { ...GOOD_FS,
        [`${PGDATA}/postgresql.conf`]: file(""),
        [`${PGDATA}/postgresql.auto.conf`]: file("") }, {}, /cluster_name/]
]) {
    const problems = target(entries, db);
    check(`C2 ${label} is refused`, problems.some((p) => re.test(p)),
        JSON.stringify(problems));
}

// ============================================================
section("D. nothing is spawned until every gate has passed");
// ============================================================

const harness = (overrides = {}) => {
    const calls = { spawn: [], verify: 0 };
    const child = new EventEmitter();
    child.kill = () => { calls.killed = true; };
    const opts = {
        env: GOOD_ENV,
        fsApi: fakeFs(GOOD_FS),
        platform: "linux",
        envFiles: [],
        databaseConfig: () => DB_CONFIG,
        verifyServer: async () => {
            calls.verify += 1;
            return { ok: true, problems: [] };
        },
        spawnImpl: (cmd, args, options) => {
            calls.spawn.push({ cmd, args, options });
            if (!overrides.hang) setImmediate(() => child.emit("exit", 0));
            return child;
        },
        settleMs: 0,
        timeoutMs: 200,
        ...overrides
    };
    return { calls, opts };
};

const outcome = async (overrides) => {
    const { calls, opts } = harness(overrides);
    try {
        return { calls, result: await restartDisposableCluster(opts) };
    } catch (error) {
        return { calls, error: error.message };
    }
};

{
    const env = { ...GOOD_ENV };
    delete env[CLUSTER_OPT_IN];
    const r = await outcome({ env });
    check("D1 without the opt-in: available:false, a reason, nothing " +
        "spawned, the server not asked",
        r.result?.available === false && /NOT RUN/.test(r.result.reason) &&
            r.calls.spawn.length === 0 && r.calls.verify === 0);
}

for (const [label, overrides, re] of [
    ["opted in but TEST_PG_CTL missing",
        { env: { ...GOOD_ENV, TEST_PG_CTL: "" } }, /TEST_PG_CTL/],
    ["opted in against a service data directory",
        { env: { ...GOOD_ENV, TEST_PGDATA: "/var/lib/postgresql/16/main" } },
        /installed PostgreSQL service/],
    ["opted in without the disposable database configuration",
        { databaseConfig: () => {
            throw new Error("DISPOSABLE DATABASE REFUSED: x"); } },
        /DISPOSABLE DATABASE REFUSED/],
    ["opted in, but the data directory is another server's",
        { fsApi: fakeFs({ ...GOOD_FS,
            [`${PGDATA}/postmaster.pid`]: file(PID(PGDATA, 5432)) }) },
        /another port/],
    ["opted in, but the live server fails its identity check",
        { verifyServer: async () => ({ ok: false,
            problems: ["cluster_name does not match"] }) },
        /cluster_name does not match/],
    ["opted in, but the identity check cannot run",
        { verifyServer: async () => undefined },
        /could not be established/]
]) {
    const r = await outcome(overrides);
    check(`D2 ${label}: REFUSED, nothing spawned`,
        /^CLUSTER RESTART REFUSED/.test(r.error ?? "") &&
            re.test(r.error) && r.calls.spawn.length === 0,
        r.error ?? JSON.stringify(r.result));
}

{
    const r = await outcome({
        fsApi: fakeFs({ ...GOOD_FS,
            [`${PGDATA}/postmaster.pid`]: file(PID("/elsewhere")) })
    });
    check("D3 a target mismatch is refused BEFORE the server is asked",
        /another data directory/.test(r.error ?? "") && r.calls.verify === 0);
}

{
    const r = await outcome({
        verifyServer: async () => { throw new Error("connect failed"); }
    });
    check("D4 a server check that throws spawns nothing",
        typeof r.error === "string" && r.calls.spawn.length === 0);
}

{
    const r = await outcome({
        env: { ...GOOD_ENV, TEST_PG_LIBRARY_PATH: LIBS }
    });
    const call = r.calls.spawn[0];
    check("D5 every gate passed: pg_ctl runs exactly once",
        r.result?.available === true && r.result.code === 0 &&
            r.calls.spawn.length === 1 && r.calls.verify === 1);
    check("D5b against TEST_PGDATA, with nothing else on its command line",
        call && call.cmd === PG_CTL &&
            JSON.stringify(call.args) === JSON.stringify(
                ["-D", PGDATA, "-m", "fast", "-w", "-t", "30", "restart"]));
    check("D5c with a minimal environment: no DB_*, no PG*, no password",
        call && Object.keys(call.options.env).every((k) =>
            ["PATH", "Path", "SystemRoot", "SYSTEMROOT",
                "LD_LIBRARY_PATH", "DYLD_LIBRARY_PATH"].includes(k)) &&
            !JSON.stringify(call.options.env)
                .match(/password/i) &&
            call.options.env.LD_LIBRARY_PATH === LIBS,
        call ? JSON.stringify(Object.keys(call.options.env)) : "no call");
}

{
    const r = await outcome({ hang: true });
    check("D6 a pg_ctl that never exits is killed and reported, not " +
        "awaited forever",
        r.result?.available === true && r.result.code === null &&
            r.calls.killed === true);
}

check("D7 clusterControlEnvironment copies nothing secret",
    Object.keys(clusterControlEnvironment({ libraryPath: null },
        { PATH: "/bin", DB_PASSWORD: "x", PGPASSWORD: "y",
            TEST_DB_PASSWORD: "z", PGDATA: "/d" }))
        .join(",") === "PATH");

{
    // The real defaults, in this process - which has no opt-in.
    const r = await restartDisposableCluster({
        spawnImpl: () => { throw new Error("must not spawn"); }
    });
    check("D8 with this process's real environment the gate says " +
        "NOT RUN", r.available === false);
}

// ============================================================
section("E. no suite restarts PostgreSQL any other way");
// ============================================================

const SELF = "server/tests/ClusterRestartGateTest.js";
const GATE = "server/tests/support/disposableCluster.js";

const listJs = (dir) => fs.existsSync(path.join(ROOT, dir))
    ? fs.readdirSync(path.join(ROOT, dir))
        .filter((f) => /\.m?js$/.test(f)).map((f) => `${dir}/${f}`)
    : [];

const executable = (src) => src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// Wave 16 (2026-12-15): + src/game3d/balls/tests, mirroring the
// runner's TEST_DIRS - CueBallDotsTest was orphaned outside them.
const TEST_DIRS = ["server/tests", "server/tests/support", "src/game3d/tests",
    "src/game3d/balls/tests",
    "src/game3d/network/tests", "src/game3d/ui/tests", "src/network/tests",
    "src/match/tests", "src/game3d/table/tests", "src/ranking/tests",
    "src/tournament/tests", "e2e/support", "scripts"];

const ALL = TEST_DIRS.flatMap(listJs).filter((f) => f !== SELF && f !== GATE);

{
    const pgCtl = ALL.filter((f) =>
        /pg_ctl|\/tmp\/pg\d|PGDATA\s*\?\?/.test(executable(read(f))));
    check("E1 no file outside the gate names pg_ctl, a hard-coded " +
        "PostgreSQL path, or a PGDATA fallback",
        pgCtl.length === 0, JSON.stringify(pgCtl));

    const fallback = ALL.filter((f) =>
        /\?\?\s*["']postgres["']/.test(executable(read(f))));
    check("E2 no file falls back to \"postgres\" credentials",
        fallback.length === 0, JSON.stringify(fallback));

    const argvSecret = ALL.filter((f) =>
        /password:\s*\$\{/.test(read(f)));
    check("E3 no child script interpolates a password into its source " +
        "or command line", argvSecret.length === 0, JSON.stringify(argvSecret));

    const restarters = [
        "server/tests/ControlPlaneRecoveryLongRunTest.js",
        "server/tests/ControlPlaneRecoveryReconciliationTest.js",
        "server/tests/ProductionControlPlaneRecoveryTest.js"
    ];
    check("E4 the three restart suites go through restartDisposableCluster",
        restarters.every((f) =>
            /restartDisposableCluster\(\)/.test(executable(read(f)))));

    const gate = executable(read(GATE));
    check("E5 the gate spawns exactly once, after verifyServer",
        (gate.match(/spawnImpl\(/g) || []).length === 1 &&
            gate.indexOf("await verifyServer()") <
                gate.indexOf("spawnImpl(validated.config.pgCtl"));
}

// ============================================================
section("F. a skipped assertion is never a PASS");
// ============================================================

check("F1 the runner contract: ran + exit 2 is PARTIAL",
    classifySuiteStatus({ code: 2, ran: true, failed: 0 }) === STATUS.PARTIAL);
check("F1b ran + exit 0 is PASS",
    classifySuiteStatus({ code: 0, ran: true, failed: 0 }) === STATUS.PASS);
check("F1c a failure is FAIL whatever the exit code",
    classifySuiteStatus({ code: 2, ran: true, failed: 1 }) === STATUS.FAIL &&
        classifySuiteStatus({ code: 0, ran: true, failed: 1 }) === STATUS.FAIL);
check("F1d nothing ran + exit 2 is SKIP",
    classifySuiteStatus({ code: 2, ran: false, failed: 0 }) === STATUS.SKIP);

const SUITES = ALL.filter((f) => f.endsWith("Test.js"));

{
    const literal = SUITES.filter((f) =>
        /check\(\s*(["`])[^"`]*(?:SKIPPED|skipped|not reachable|did not run|NOT RUN)[^"`]*\1\s*,\s*true\s*[,)]/
            .test(executable(read(f))));
    check("F2 no suite records an unrun assertion as check(..., true)",
        literal.length === 0, JSON.stringify(literal));

    const blind = SUITES.filter((f) => {
        const src = executable(read(f));
        if (!/function skip\(|let skipped = 0/.test(src)) return false;
        const exits = [...src.matchAll(
            /process\.(?:exit\(([^;]*)\)|exitCode\s*=\s*([^;]*));/g)];
        if (exits.length === 0) return false;
        const last = exits[exits.length - 1];
        const tail = src.slice(Math.max(0, last.index - 300),
            last.index + last[0].length);
        return !/skipped/.test(tail);
    });
    check("F3 every suite that counts skips exits on them",
        blind.length === 0, JSON.stringify(blind));

    check("F3b NON-VACUITY: suites that count skips were found",
        SUITES.filter((f) => /function skip\(|let skipped = 0/
            .test(read(f))).length >= 10);

    const fixed = [
        "server/tests/ControlPlaneRecoveryLongRunTest.js",
        "server/tests/ControlPlaneRecoveryReconciliationTest.js",
        "server/tests/ProductionControlPlaneRecoveryTest.js",
        "server/tests/MatchApiSecurityTest.js",
        "src/game3d/network/tests/ReconnectTest.js",
        "server/tests/LaunchEnvironmentPolicyTest.js"
    ];
    check("F4 the six suites fixed in CP534U exit 2 on any skip",
        fixed.every((f) => /skipped > 0 \? 2 : 0/.test(read(f))));

    check("F5 and the planted pattern F2 looks for really is caught",
        /check\(\s*(["`])[^"`]*(?:SKIPPED|skipped|not reachable|did not run|NOT RUN)[^"`]*\1\s*,\s*true\s*[,)]/
            .test('check("X9 SKIPPED - no secret", true);'));
}

// ============================================================
// CP535 - a gate run with every dependency counted
// ============================================================
//
// `gated` is the D harness with three more counters: how often the
// .env reader, the database configuration and the server check were
// reached. Every refusal below asserts that NOTHING after the failing
// gate ran - in particular that spawnImpl was never called.

const makeChild = ({ streams = true } = {}) => {
    const child = new EventEmitter();
    child.killed = [];
    child.kill = (sig) => { child.killed.push(sig); return true; };
    if (streams) {
        for (const name of ["stdout", "stderr"]) {
            const s = new EventEmitter();
            s.resumed = 0;
            s.resume = () => { s.resumed += 1; return s; };
            child[name] = s;
        }
    }
    return child;
};

const gated = async (overrides = {}, { onSpawn = null } = {}) => {
    const calls = { spawn: [], verify: 0, dbConfig: 0, envReads: 0 };
    const child = overrides.child || makeChild();
    const opts = {
        env: GOOD_ENV,
        fsApi: fakeFs(GOOD_FS),
        platform: "linux",
        envFiles: () => { calls.envReads += 1; return []; },
        databaseConfig: () => { calls.dbConfig += 1; return DB_CONFIG; },
        verifyServer: async () => {
            calls.verify += 1;
            return { ok: true, problems: [] };
        },
        spawnImpl: (cmd, args, options) => {
            calls.spawn.push({ cmd, args, options });
            if (onSpawn) return onSpawn(child);
            setImmediate(() => child.emit("exit", 0, null));
            return child;
        },
        settleMs: 0,
        timeoutMs: 200,
        ...overrides
    };
    delete opts.child;
    try {
        return { calls, child, result: await restartDisposableCluster(opts) };
    } catch (error) {
        return { calls, child, error: error.message };
    }
};

const refusedBeforeSpawn = (r, re) =>
    /^CLUSTER RESTART REFUSED/.test(r.error ?? "") && re.test(r.error) &&
    r.calls.spawn.length === 0 && r.calls.verify === 0;

const SECRETS = /application-password|libpq-password|disposable-password|super-secret/;

// ============================================================
section("G. canonical filesystem identity (CP535)");
// ============================================================

const SERVICE = "/var/lib/postgresql/16/main";
const SERVICE_FS = {
    [SERVICE]: dir(),
    [`${SERVICE}/PG_VERSION`]: file("16\n")
};

{
    // G1: a symlink whose NAME is innocent and whose TARGET is a
    // service's data directory.
    const LINK = "/srv/disposable/pgdata-link";
    const entries = { ...GOOD_FS, ...SERVICE_FS,
        [LINK]: { type: "link", target: SERVICE } };
    const r = validate({ ...GOOD_ENV, TEST_PGDATA: LINK }, entries);
    check("G1 a TEST_PGDATA symlink into a service data directory is " +
        "refused by its canonical target",
        refusedFor(r, /resolves to an installed PostgreSQL service/) &&
            !r.problems.some((p) =>
                /^TEST_PGDATA is an installed PostgreSQL service/.test(p)),
        JSON.stringify(r.problems));

    const g = await gated({ env: { ...GOOD_ENV, TEST_PGDATA: LINK },
        fsApi: fakeFs(entries) });
    check("G1b ...and the gate refuses it before .env, the database " +
        "configuration, the server or a spawn",
        refusedBeforeSpawn(g, /resolves to an installed PostgreSQL service/) &&
            g.calls.envReads === 0 && g.calls.dbConfig === 0,
        g.error ?? JSON.stringify(g.result));
}

{
    // G2: the inherited PGDATA spelled differently - a symlink to the
    // very directory TEST_PGDATA names.
    const ALIAS = "/home/dev/pgdata-alias";
    const entries = { ...GOOD_FS, [ALIAS]: { type: "link", target: PGDATA } };
    const r = validate({ ...GOOD_ENV, PGDATA: ALIAS }, entries);
    check("G2 an inherited PGDATA symlink to the same canonical " +
        "directory is refused",
        refusedFor(r, /inherited PGDATA.*same canonical directory/),
        JSON.stringify(r.problems));

    const g = await gated({ env: { ...GOOD_ENV, PGDATA: ALIAS },
        fsApi: fakeFs(entries) });
    check("G2b ...and nothing is spawned for it",
        refusedBeforeSpawn(g, /inherited PGDATA/) && g.calls.dbConfig === 0,
        g.error ?? JSON.stringify(g.result));

    const other = "/srv/other/pgdata";
    const r2 = validate({ ...GOOD_ENV, PGDATA: other },
        { ...GOOD_FS, [other]: dir() });
    check("G2c an inherited PGDATA that is a DIFFERENT directory is not " +
        "a refusal",
        r2.ok === true, JSON.stringify(r2.problems));

    const r3 = validate({ ...GOOD_ENV, PGDATA: "/nowhere/pgdata" });
    check("G2d an inherited PGDATA that does not exist cannot be the " +
        "target and is not a refusal",
        r3.ok === true, JSON.stringify(r3.problems));
}

{
    // G3: postmaster.pid names the cluster by ANOTHER spelling of the
    // same directory.
    const ALIAS = "/srv/alias/pgdata";
    const entries = { ...GOOD_FS,
        [ALIAS]: { type: "link", target: PGDATA },
        [`${PGDATA}/postmaster.pid`]: file(PID(ALIAS)) };
    const problems = verifyClusterTarget({
        config: validate(GOOD_ENV, entries).config,
        databaseConfig: DB_CONFIG,
        dataDirectory: readClusterDataDirectory(PGDATA, fakeFs(entries)),
        platform: "linux"
    });
    check("G3 a postmaster.pid path that is a different spelling of the " +
        "same canonical directory is accepted",
        problems.length === 0, JSON.stringify(problems));

    const g = await gated({ fsApi: fakeFs(entries) });
    const call = g.calls.spawn[0];
    check("G3b ...the restart proceeds, and pg_ctl is still given the " +
        "explicitly validated TEST_PGDATA",
        g.result?.ok === true && g.calls.spawn.length === 1 &&
            call && call.args[1] === PGDATA,
        g.error ?? JSON.stringify(g.result));

    // TEST_PGDATA itself given through a symlink: the command line is
    // still exactly what the invoking process named.
    const viaLink = { ...GOOD_FS, [ALIAS]: { type: "link", target: PGDATA } };
    const g2 = await gated({ env: { ...GOOD_ENV, TEST_PGDATA: ALIAS },
        fsApi: fakeFs(viaLink) });
    check("G3c a TEST_PGDATA symlink to the running cluster is accepted " +
        "by identity and passed to pg_ctl as given",
        g2.result?.ok === true && g2.calls.spawn[0]?.args[1] === ALIAS,
        g2.error ?? JSON.stringify(g2.result));

    // ...and a spelling that resolves ELSEWHERE is refused.
    const ELSE = "/srv/alias/other";
    const elsewhere = { ...GOOD_FS,
        "/srv/other/pgdata": dir(),
        [ELSE]: { type: "link", target: "/srv/other/pgdata" },
        [`${PGDATA}/postmaster.pid`]: file(PID(ELSE)) };
    const g3 = await gated({ fsApi: fakeFs(elsewhere) });
    check("G3d a postmaster.pid symlink that resolves to ANOTHER directory " +
        "is refused before the server or a spawn",
        refusedBeforeSpawn(g3, /another data directory/),
        g3.error ?? JSON.stringify(g3.result));
}

{
    // G4: identity that cannot be established is a refusal - never a
    // lexical comparison.
    const denied = { ...GOOD_FS,
        [PGDATA]: { type: "dir", realpathError: "EACCES" } };
    const r = validate(GOOD_ENV, denied);
    check("G4 TEST_PGDATA whose canonical path cannot be established " +
        "(EACCES) is refused",
        refusedFor(r, /TEST_PGDATA could not be resolved to a canonical path \(EACCES\)/),
        JSON.stringify(r.problems));

    const g = await gated({ fsApi: fakeFs(denied) });
    check("G4b ...and nothing is spawned",
        refusedBeforeSpawn(g, /canonical path/) && g.calls.dbConfig === 0,
        g.error ?? JSON.stringify(g.result));

    const noRealpath = (() => {
        const f = fakeFs(GOOD_FS);
        delete f.realpathSync;
        return f;
    })();
    const r2 = validateClusterRestartConfig(GOOD_ENV,
        { fsApi: noRealpath, platform: "linux" });
    check("G4c a filesystem with no realpath at all is refused " +
        "(NO_REALPATH) - there is no lexical fallback",
        refusedFor(r2, /NO_REALPATH/), JSON.stringify(r2.problems));

    const ALIAS = "/home/dev/pgdata-alias";
    const r3 = validate({ ...GOOD_ENV, PGDATA: ALIAS },
        { ...GOOD_FS, [ALIAS]: { type: "dir", realpathError: "ELOOP" } });
    check("G4d an inherited PGDATA that cannot be canonicalised (ELOOP) " +
        "is refused - it cannot be shown to differ",
        refusedFor(r3, /inherited PGDATA could not be resolved.*ELOOP/),
        JSON.stringify(r3.problems));

    const PIDLINK = "/srv/locked/pgdata";
    const pidDenied = { ...GOOD_FS,
        [PIDLINK]: { type: "dir", realpathError: "EACCES" },
        [`${PGDATA}/postmaster.pid`]: file(PID(PIDLINK)) };
    const g4 = await gated({ fsApi: fakeFs(pidDenied) });
    check("G4e a postmaster.pid directory whose canonical path cannot be " +
        "established is refused before the server or a spawn",
        refusedBeforeSpawn(g4, /another data directory.*could not be established/),
        g4.error ?? JSON.stringify(g4.result));

    const c = canonicalPath("/srv/missing", fakeFs({}));
    check("G4f canonicalPath reports a failure with its code, never a " +
        "guessed path",
        c.ok === false && c.code === "ENOENT" && !("real" in c),
        JSON.stringify(c));
}

{
    // G5: a pg_ctl NAME is not a pg_ctl.
    const fakeCtl = { ...GOOD_FS,
        "/usr/bin/rm": file(),
        [PG_CTL]: { type: "link", target: "/usr/bin/rm" } };
    const r = validate(GOOD_ENV, fakeCtl);
    check("G5 a pg_ctl symlink to another executable is refused",
        refusedFor(r, /resolves to a file that is not a pg_ctl binary/),
        JSON.stringify(r.problems));

    const g = await gated({ fsApi: fakeFs(fakeCtl) });
    check("G5b ...and nothing is spawned",
        refusedBeforeSpawn(g, /not a pg_ctl binary/) && g.calls.dbConfig === 0,
        g.error ?? JSON.stringify(g.result));

    const REAL = "/opt/pg16/bin/pg_ctl";
    const realCtl = { ...GOOD_FS, [REAL]: file(),
        [PG_CTL]: { type: "link", target: REAL } };
    const r2 = validate(GOOD_ENV, realCtl);
    check("G5c a pg_ctl symlink to a real pg_ctl is accepted, its " +
        "canonical target recorded",
        r2.ok === true && r2.config.realPgCtl === REAL &&
            r2.config.pgCtl === PG_CTL,
        JSON.stringify(r2.problems));

    const r3 = validate(GOOD_ENV,
        { ...GOOD_FS, [PG_CTL]: { type: "file", contents: "", mode: 0o100644 } });
    check("G5d a pg_ctl that is not executable is refused on POSIX",
        refusedFor(r3, /not executable/), JSON.stringify(r3.problems));

    const r4 = validate(GOOD_ENV,
        { ...GOOD_FS, [PG_CTL]: { type: "file", contents: "", mode: 0o100755 } });
    check("G5e ...and an executable one is accepted",
        r4.ok === true, JSON.stringify(r4.problems));
}

{
    // G6: the normal case, canonical paths recorded.
    const r = validate(GOOD_ENV);
    check("G6 valid canonical paths are accepted and recorded as their " +
        "real paths",
        r.ok === true && r.config.realPgdata === PGDATA &&
            r.config.realPgCtl === PG_CTL && r.config.pgdata === PGDATA,
        JSON.stringify(r.problems));
}

{
    // G7: Windows - drive-letter case, separators and a case-folded
    // spelling resolved to the real one.
    const W_REAL = "D:/Disposable/PgData";
    const W_CTL = "D:/Disposable/pg/bin/pg_ctl.exe";
    const winFs = {
        [W_CTL]: file(),
        [W_REAL]: dir(),
        "d:/disposable/pgdata": { type: "link", target: W_REAL },
        [`${W_REAL}/PG_VERSION`]: file("16\n"),
        [`${W_REAL}/postmaster.pid`]:
            file(PID("D:\\Disposable\\PgData", 55439)),
        [`${W_REAL}/postgresql.auto.conf`]:
            file("cluster_name = '8ball_disposable_cp534u'\n"),
        "E:/fast/pg": { type: "link",
            target: "C:/Program Files/PostgreSQL/16/data" },
        "C:/Program Files/PostgreSQL/16/data": dir(),
        "C:/Program Files/PostgreSQL/16/data/PG_VERSION": file("16\n")
    };
    const env = { ...GOOD_ENV,
        TEST_PG_CTL: "D:\\Disposable\\pg\\bin\\pg_ctl.exe",
        TEST_PGDATA: "d:\\disposable\\pgdata" };
    const r = validateClusterRestartConfig(env,
        { fsApi: fakeFs(winFs), platform: "win32" });
    check("G7 Windows: a lower-case, backslashed TEST_PGDATA resolves to " +
        "its real spelling and is accepted",
        r.ok === true && r.config.realPgdata === W_REAL,
        JSON.stringify(r.problems));

    const problems = r.ok ? verifyClusterTarget({
        config: r.config,
        databaseConfig: DB_CONFIG,
        dataDirectory: readClusterDataDirectory(env.TEST_PGDATA,
            fakeFs(winFs)),
        platform: "win32"
    }) : ["not validated"];
    check("G7b ...and a postmaster.pid naming it with another drive-letter " +
        "case and backslashes is the same directory",
        problems.length === 0, JSON.stringify(problems));

    const svc = validateClusterRestartConfig(
        { ...env, TEST_PGDATA: "E:\\fast\\pg" },
        { fsApi: fakeFs(winFs), platform: "win32" });
    check("G7c Windows: a link into Program Files\\PostgreSQL is refused " +
        "by its canonical target",
        refusedFor(svc, /resolves to an installed PostgreSQL service/),
        JSON.stringify(svc.problems));
}

// ============================================================
section("H. environment file failures (CP535)");
// ============================================================

const ENV_PATH = "/repo/.env";

{
    check("H1 a missing optional .env contributes nothing",
        JSON.stringify(readEnvFileValues([ENV_PATH], { fsApi: fakeFs({}) })) ===
            "[]");

    const valid = readEnvFileValues([ENV_PATH], { fsApi: fakeFs({
        [ENV_PATH]: file("PORT=3000\nDB_NAME=app\n# comment\n") }) });
    check("H2 a valid .env is parsed exactly as before",
        valid.length === 1 && valid[0].PORT === "3000" &&
            valid[0].DB_NAME === "app" && Object.keys(valid[0]).length === 2,
        JSON.stringify(valid));

    const g = await gated({ envFiles: () => {
        return readEnvFileValues([ENV_PATH], { fsApi: fakeFs({
            [ENV_PATH]: file("PORT=3000\n") }) });
    } });
    check("H2b ...and a .env with no restart declarations lets the gate " +
        "continue to the restart",
        g.result?.ok === true && g.calls.spawn.length === 1,
        g.error ?? JSON.stringify(g.result));

    let forbiddenReads = 0;
    const forbidden = await gated({ envFiles: () => {
        forbiddenReads += 1;
        return readEnvFileValues([ENV_PATH], { fsApi: fakeFs({
            [ENV_PATH]: file("TEST_PGDATA=/srv/elsewhere\n") }) });
    } });
    check("H3 a .env declaring a restart variable is refused before the " +
        "database configuration, the server or a spawn",
        refusedBeforeSpawn(forbidden, /\.env declares TEST_PGDATA/) &&
            forbidden.calls.dbConfig === 0 && forbiddenReads === 1,
        forbidden.error ?? JSON.stringify(forbidden.result));
}

for (const code of ["EACCES", "EPERM"]) {
    const deniedFs = fakeFs({ [ENV_PATH]: { type: "file",
        contents: "DB_PASSWORD=super-secret\n", readError: code } });
    let thrown = null;
    try {
        readEnvFileValues([ENV_PATH], { fsApi: deniedFs });
    } catch (error) {
        thrown = error;
    }
    check(`H4 an existing .env that cannot be read (${code}) THROWS - ` +
        "it is not treated as empty, and the message carries no contents",
        thrown instanceof EnvFileReadError &&
            thrown.code === "ENV_FILE_UNREADABLE" &&
            thrown.causeCode === code && thrown.message.includes(code) &&
            !SECRETS.test(thrown.message),
        thrown ? thrown.message : "did not throw");

    const g = await gated({ envFiles: () =>
        readEnvFileValues([ENV_PATH], { fsApi: deniedFs }) });
    check(`H4b ...and the gate refuses (${code}) before the database ` +
        "configuration, the server or a spawn",
        refusedBeforeSpawn(g, new RegExp(`\\.env files could not be inspected.*${code}`)) &&
            g.calls.dbConfig === 0 && !SECRETS.test(g.error ?? ""),
        g.error ?? JSON.stringify(g.result));
}

for (const code of ["EIO", "EISDIR", "EMFILE"]) {
    const brokenFs = fakeFs({ [ENV_PATH]: { type: "file", contents: "",
        readError: code } });
    let thrown = null;
    try {
        readEnvFileValues([ENV_PATH], { fsApi: brokenFs });
    } catch (error) {
        thrown = error;
    }
    check(`H5 an unexpected read error (${code}) is not swallowed`,
        thrown instanceof EnvFileReadError && thrown.causeCode === code,
        thrown ? thrown.message : "did not throw");
}

{
    const g = await gated({ envFiles: () => { throw new Error("boom"); } });
    check("H6 any failure of the .env inspection refuses before the " +
        "database configuration, the server or a spawn",
        refusedBeforeSpawn(g, /could not be inspected: boom/) &&
            g.calls.dbConfig === 0,
        g.error ?? JSON.stringify(g.result));

    const notArray = await gated({ envFiles: () => null });
    check("H6b an .env inspection that returns nothing is a refusal, not " +
        "an empty list",
        refusedBeforeSpawn(notArray, /could not be inspected/),
        notArray.error ?? JSON.stringify(notArray.result));

    const env = { ...GOOD_ENV };
    delete env[CLUSTER_OPT_IN];
    const skipped = await gated({ env,
        envFiles: () => { throw new Error("must not be read"); } });
    check("H7 without the opt-in the .env files are never read - a skip " +
        "stays a skip",
        skipped.result?.available === false && skipped.calls.spawn.length === 0,
        skipped.error ?? JSON.stringify(skipped.result));

    const order = await gated({ env: { ...GOOD_ENV, TEST_PG_CTL: "" } });
    check("H8 the explicit paths are checked BEFORE .env is read",
        /TEST_PG_CTL/.test(order.error ?? "") && order.calls.envReads === 0 &&
            order.calls.spawn.length === 0,
        order.error ?? JSON.stringify(order.result));
}

// ============================================================
section("I. child-process lifecycle failures (CP535)");
// ============================================================

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

{
    const g = await gated();
    check("I1 exit 0 is a successful restart: ok, code 0, no failure",
        g.result?.available === true && g.result.ok === true &&
            g.result.code === 0 && g.result.failure === null &&
            g.calls.spawn.length === 1 && g.calls.verify === 1,
        g.error ?? JSON.stringify(g.result));
}

{
    const g = await gated({}, { onSpawn: (child) => {
        setImmediate(() => child.emit("exit", 3, null));
        return child;
    } });
    check("I2 a non-zero exit is reported as a failure, never as success",
        g.result?.ok === false && g.result.code === 3 &&
            g.result.failure === "EXIT_NONZERO",
        g.error ?? JSON.stringify(g.result));
}

{
    const g = await gated({ spawnImpl: () => {
        throw Object.assign(new Error("spawn /secret/disposable-password"),
            { code: "ENOENT" });
    } });
    check("I3 a spawn that throws synchronously is a reported failed " +
        "launch - not a success, not an escaped exception - and its " +
        "message is not repeated",
        g.result?.available === true && g.result.ok === false &&
            g.result.code === null && g.result.failure === "SPAWN_THROWN" &&
            g.result.errorCode === "ENOENT" &&
            !SECRETS.test(JSON.stringify(g.result)),
        g.error ?? JSON.stringify(g.result));
}

{
    const g = await gated({}, { onSpawn: (child) => {
        setImmediate(() => child.emit("error",
            Object.assign(new Error("EACCES libpq-password"), { code: "EACCES" })));
        return child;
    } });
    check("I4 a child 'error' is a failed restart with its code, and the " +
        "child is killed",
        g.result?.ok === false && g.result.failure === "CHILD_ERROR" &&
            g.result.errorCode === "EACCES" && g.result.code === null &&
            g.child.killed.includes("SIGKILL") &&
            !SECRETS.test(JSON.stringify(g.result)),
        g.error ?? JSON.stringify(g.result));
}

{
    const g = await gated({}, { onSpawn: (child) => {
        setImmediate(() => {
            child.emit("error", Object.assign(new Error("x"), { code: "EPIPE" }));
            child.emit("exit", 0, null);
        });
        return child;
    } });
    check("I5 an 'exit' AFTER 'error' does not turn the failure into a " +
        "success - the first event settles it",
        g.result?.ok === false && g.result.failure === "CHILD_ERROR" &&
            g.result.code === null,
        g.error ?? JSON.stringify(g.result));
}

{
    const started = Date.now();
    const g = await gated({ timeoutMs: 50 }, { onSpawn: (child) => child });
    check("I6 a child that never exits times out, is killed, and the " +
        "restart resolves as a TIMEOUT failure within the bound",
        g.result?.ok === false && g.result.failure === "TIMEOUT" &&
            g.result.code === null && g.child.killed.includes("SIGKILL") &&
            Date.now() - started < 5000,
        g.error ?? JSON.stringify(g.result));
}

{
    const g = await gated({ timeoutMs: 60 }, { onSpawn: (child) => {
        setImmediate(() => {
            child.emit("exit", 0, null);
            child.emit("exit", 1, null);
            child.emit("error", Object.assign(new Error("late"), { code: "X" }));
        });
        return child;
    } });
    await pause(120);
    check("I7 duplicate and late events are ignored: the first exit 0 " +
        "stands, a late 'error' raises nothing, and the cleared timer " +
        "never fires a kill",
        g.result?.ok === true && g.result.code === 0 &&
            g.child.killed.length === 0,
        g.error ?? JSON.stringify(g.result) + JSON.stringify(g.child.killed));
}

{
    const g = await gated({}, { onSpawn: (child) => {
        setImmediate(() => {
            child.stdout.emit("data", "PGPASSWORD=libpq-password\n");
            child.stderr.emit("data", "password=disposable-password\n");
            child.stderr.emit("error", new Error("stream broke"));
            child.emit("exit", 0, null);
        });
        return child;
    } });
    check("I8 stdout and stderr are drained (resumed) and discarded: " +
        "nothing they said reaches the result, and a stream error is " +
        "contained",
        g.result?.ok === true && g.child.stdout.resumed === 1 &&
            g.child.stderr.resumed === 1 &&
            !SECRETS.test(JSON.stringify(g.result)),
        g.error ?? JSON.stringify(g.result));
}

{
    const g = await gated({ spawnImpl: () => null });
    check("I9 a spawn that returns no child is a failed launch",
        g.result?.ok === false && g.result.failure === "SPAWN_INVALID",
        g.error ?? JSON.stringify(g.result));

    const g2 = await gated({}, { onSpawn: (child) => {
        setImmediate(() => child.emit("exit", 0, null));
        return child;
    }, child: makeChild({ streams: false }) });
    check("I9b a child with no output streams still completes normally",
        g2.result?.ok === true, g2.error ?? JSON.stringify(g2.result));
}

{
    // The restricted environment and the exact arguments are unchanged
    // by the lifecycle work.
    const g = await gated({ env: { ...GOOD_ENV, PGDATA: "/elsewhere/pg",
        PGHOST: "db.example", DB_HOST: "db.example" } });
    const call = g.calls.spawn[0];
    check("I10 pg_ctl still gets only PATH-class variables and exactly " +
        "-D TEST_PGDATA -m fast -w -t 30 restart",
        call && Object.keys(call.options.env).every((k) =>
            ["PATH", "Path", "SystemRoot", "SYSTEMROOT",
                "LD_LIBRARY_PATH", "DYLD_LIBRARY_PATH"].includes(k)) &&
            JSON.stringify(call.args) === JSON.stringify(
                ["-D", PGDATA, "-m", "fast", "-w", "-t", "30", "restart"]),
        call ? JSON.stringify({ env: Object.keys(call.options.env),
            args: call.args }) : (g.error ?? "no call"));
}

// ============================================================

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);
