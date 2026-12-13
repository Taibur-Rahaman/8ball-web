import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
    PRODUCTION,
    DEVELOPMENT,
    DEFAULT_DEV_LISTEN_HOST,
    checkDeclaredNodeEnv,
    devMoneyEndpointsEnabled,
    readDeclaredNodeEnv,
    resolveListenHost,
    testHooksEnabled
} from "../config/environment.js";
import { loadEnvFile } from "../config/loadEnvFile.js";

// ============================================================
// CP534L - WHERE NODE_ENV COMES FROM, AND WHERE DEV LISTENS
// ============================================================
//
// Two gaps CP534K measured on the CP532A gate:
//
//   1. .env could set NODE_ENV. config/database.js runs dotenv
//      while server.js is still importing, before the routers
//      snapshot it, so a NODE_ENV=development in .env opened all
//      thirteen development money routes on a server started as
//      `node server/server.js`.
//   2. Outside production the server bound every interface, so
//      those routes were on the LAN.
//
// This suite proves the fix at three levels - pure decisions, the
// real routers and server.js in child processes, and the two real
// entry points - for every NODE_ENV case CP534L names.
//
// ---- ISOLATION ----
// Every child runs in a temporary directory holding a SYNTHETIC
// .env: random token secrets and a database on 127.0.0.1:1, which
// nothing listens on. The developer's real .env is never read,
// copied or printed, and no request carries a token, so no handler
// past devOnly/authenticate can run. No database is touched.

let passed = 0;
let failed = 0;
let skipped = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.error(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }
}

function skip(name, reason) {
    skipped += 1;
    console.log(`  SKIP  ${name}  (${reason})`);
}

function section(title) {
    console.log(`\n-- ${title} --\n`);
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const url = (relative) => pathToFileURL(path.join(ROOT, relative)).href;

// ---- synthetic configuration ----

const secret = () => crypto.randomBytes(48).toString("hex");

const SYNTHETIC_ENV_LINES = [
    `ACCESS_TOKEN_SECRET=${secret()}`,
    `REFRESH_TOKEN_SECRET=${secret()}`,
    "DB_HOST=127.0.0.1",
    "DB_PORT=1",
    "DB_NAME=cp534l_no_such_db",
    "DB_USER=cp534l_nobody",
    "DB_PASSWORD=cp534l_not_a_password",
    "BCRYPT_ROUNDS=4"
];

const tempDirs = [];

/** A working directory whose .env is synthetic plus `extra` lines. */
function workdir(extra = []) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cp534l-"));
    tempDirs.push(dir);
    fs.writeFileSync(path.join(dir, ".env"),
        [...SYNTHETIC_ENV_LINES, ...extra].join("\n") + "\n");
    return dir;
}

// The child sees only what Node needs to run, plus `vars`. Nothing
// inherited from the developer's shell can decide a case.
const PASSTHROUGH = ["PATH", "Path", "SystemRoot", "SYSTEMROOT",
    "windir", "ComSpec", "TEMP", "TMP", "HOME", "USERPROFILE",
    "APPDATA", "LOCALAPPDATA"];

function childEnv(vars) {
    const env = {};
    for (const key of PASSTHROUGH) {
        if (process.env[key] !== undefined) {
            env[key] = process.env[key];
        }
    }
    for (const [key, value] of Object.entries(vars)) {
        if (value !== undefined) {
            env[key] = value;
        }
    }
    return env;
}

const UNSET = undefined;
const label = (v) => (v === UNSET ? "<unset>" : JSON.stringify(v));

const children = new Set();

/**
 * Runs `node <args>` in `cwd`. Resolves on exit, on timeout, or as
 * soon as `until(output)` is true (the child is then killed).
 */
function run(args, { cwd, vars = {}, timeoutMs = 60000, until } = {}) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, args, {
            cwd, env: childEnv(vars), stdio: ["ignore", "pipe", "pipe"]
        });
        children.add(child);
        let out = "";
        let settled = false;
        const finish = (code, early) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            children.delete(child);
            resolve({ code, out, early });
        };
        const onData = (chunk) => {
            out += chunk;
            if (until && until(out)) {
                finish(null, true);
                child.kill();
            }
        };
        child.stdout.on("data", onData);
        child.stderr.on("data", onData);
        child.on("exit", (code) => finish(code, false));
        const timer = setTimeout(() => {
            finish("TIMEOUT", false);
            child.kill();
        }, timeoutMs);
    });
}

const resultLine = (out) => {
    const line = out.split("\n").find((l) => l.startsWith("RESULT "));
    return line ? JSON.parse(line.slice(7)) : null;
};

// ---- child programs (inline, imported by absolute URL) ----

// Mounts the REAL routers and sends one unauthenticated request to
// each development money route and each ordinary /me route. Closed
// = 404 from devOnly. Open = 401 from authenticate.
const ROUTE_PROBE = `
import http from "node:http";
import express from ${JSON.stringify(url("node_modules/express/index.js"))};
const wallet = (await import(${JSON.stringify(url("server/routes/wallet.routes.js"))})).default;
const match = (await import(${JSON.stringify(url("server/routes/match.routes.js"))})).default;
const app = express();
app.use(express.json());
app.use("/api/wallet", wallet);
app.use("/api/match", match);
const server = http.createServer(app);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const dev = [
  ["POST", "/api/wallet/1/create"], ["POST", "/api/wallet/1/test-credit"],
  ["POST", "/api/wallet/1/test-debit"], ["POST", "/api/wallet/1/test-lock"],
  ["POST", "/api/wallet/test-settle"], ["POST", "/api/wallet/test-refund"],
  ["POST", "/api/match/test-create"], ["POST", "/api/match/m1/test-add-player"],
  ["GET", "/api/match/m1"], ["POST", "/api/match/m1/test-ready"],
  ["POST", "/api/match/m1/test-paid-join"], ["POST", "/api/match/m1/test-ready-paid"],
  ["POST", "/api/match/test-matchmaking-1v1"]
];
const ordinary = [["GET", "/api/wallet/me"], ["GET", "/api/wallet/me/transactions"]];
const hit = (method, p) => new Promise((resolve) => {
  const req = http.request({ host: "127.0.0.1", port, method, path: p,
    headers: { "content-type": "application/json" } }, (res) => {
      res.resume(); res.on("end", () => resolve(res.statusCode)); });
  req.on("error", () => resolve("ERR"));
  req.end(method === "POST" ? "{}" : undefined);
});
const devCodes = [];
for (const [m, p] of dev) devCodes.push(await hit(m, p));
const ordinaryCodes = [];
for (const [m, p] of ordinary) ordinaryCodes.push(await hit(m, p));
console.log("RESULT " + JSON.stringify({
  nodeEnv: process.env.NODE_ENV ?? null, devCodes, ordinaryCodes }));
server.close();
process.exit(0);
`;

// Imports the REAL server.js (autostart suppressed outside
// production) and asks for __testInternals.
const INTERNALS_PROBE = `
const mod = await import(${JSON.stringify(url("server/server.js"))});
let testInternals;
try { mod.__testInternals(); testInternals = "available"; }
catch { testInternals = "refused"; }
console.log("RESULT " + JSON.stringify({
  nodeEnv: process.env.NODE_ENV ?? null, testInternals }));
process.exit(0);
`;

const probe = (program, cwd, vars) =>
    run(["--input-type=module", "-e", program], { cwd, vars })
        .then((r) => ({ ...r, result: resultLine(r.out) }));

const DEV_ROUTE_COUNT = 13;
const allEqual = (codes, value) =>
    Array.isArray(codes) && codes.length > 0 &&
    codes.every((c) => c === value);

try {

    // ========================================================
    section("A. pure decisions");
    // ========================================================

    // Truly unset: passing `undefined` would fall through to the
    // default parameter, which reads process.env.NODE_ENV - "test"
    // under the runner.
    const classify = (fn, value) => {
        if (value !== UNSET) {
            return fn(value);
        }
        const saved = process.env.NODE_ENV;
        delete process.env.NODE_ENV;
        try {
            return fn();
        } finally {
            if (saved !== undefined) {
                process.env.NODE_ENV = saved;
            }
        }
    };

    for (const [value, money, hooks] of [
        [UNSET, false, false], ["", false, false],
        ["development", true, false], ["test", true, true],
        ["production", false, false], ["staging", false, false],
        ["prod", false, false], ["Production", false, false]
    ]) {
        check(`A1 ${label(value)}: dev money ${money ? "OPEN" : "closed"}, ` +
            `test hooks ${hooks ? "OPEN" : "closed"}`,
            classify(devMoneyEndpointsEnabled, value) === money &&
            classify(testHooksEnabled, value) === hooks);
    }

    const declaredCases = [
        // [target, declared, ok]
        [PRODUCTION, null, true], [PRODUCTION, "production", true],
        [PRODUCTION, "development", false], [PRODUCTION, "test", false],
        [PRODUCTION, "staging", false],
        [DEVELOPMENT, null, true], [DEVELOPMENT, "development", true],
        [DEVELOPMENT, "production", false], [DEVELOPMENT, "test", false],
        [DEVELOPMENT, "staging", false]
    ];
    for (const [target, declared, ok] of declaredCases) {
        check(`A2 ${target} entry point + .env ${label(declared ?? undefined)} ` +
            `-> ${ok ? "allowed" : "REFUSED"}`,
            checkDeclaredNodeEnv(target, declared).ok === ok);
    }

    {
        const dir = workdir();
        const file = (name, body) => {
            const p = path.join(dir, name);
            fs.writeFileSync(p, body);
            return p;
        };
        check("A3 readDeclaredNodeEnv: a missing file declares nothing",
            readDeclaredNodeEnv(path.join(dir, "absent.env")) === null);
        check("A3 readDeclaredNodeEnv: no NODE_ENV line declares nothing",
            readDeclaredNodeEnv(file("a.env", "FOO=1\n")) === null);
        check("A3 readDeclaredNodeEnv: NODE_ENV= (empty) declares nothing",
            readDeclaredNodeEnv(file("b.env", "NODE_ENV=\n")) === null);
        check("A3 readDeclaredNodeEnv: NODE_ENV=production is read",
            readDeclaredNodeEnv(file("c.env", "NODE_ENV=production\n")) ===
                "production");
    }

    {
        const host = (env) => resolveListenHost(env);
        check("A4 production binds every interface (unchanged)",
            host({ NODE_ENV: "production" }).host === undefined);
        check("A4 production ignores DEV_LISTEN_HOST",
            host({ NODE_ENV: "production", DEV_LISTEN_HOST: "127.0.0.1" })
                .host === undefined);
        for (const value of [UNSET, "", "development", "test", "staging"]) {
            const r = host({ NODE_ENV: value });
            check(`A4 NODE_ENV=${label(value)} defaults to ${DEFAULT_DEV_LISTEN_HOST}`,
                r.host === "127.0.0.1" && r.remote === false);
        }
        check("A4 an empty DEV_LISTEN_HOST is the default, not 'everything'",
            host({ NODE_ENV: "development", DEV_LISTEN_HOST: "  " }).host ===
                "127.0.0.1");
        for (const value of ["127.0.0.1", "127.0.0.2", "::1", "localhost"]) {
            const r = host({ NODE_ENV: "development", DEV_LISTEN_HOST: value });
            check(`A4 DEV_LISTEN_HOST=${value} is loopback`,
                r.host === value && r.remote === false);
        }
        for (const value of ["0.0.0.0", "::", "192.168.0.186"]) {
            const r = host({ NODE_ENV: "development", DEV_LISTEN_HOST: value });
            check(`A4 DEV_LISTEN_HOST=${value} is an explicit REMOTE bind`,
                r.host === value && r.remote === true);
        }
        for (const value of ["*", "my-laptop", "0.0.0.0:3000", "true"]) {
            let threw = false;
            try {
                host({ NODE_ENV: "development", DEV_LISTEN_HOST: value });
            } catch {
                threw = true;
            }
            check(`A4 DEV_LISTEN_HOST=${JSON.stringify(value)} is REFUSED`, threw);
        }
    }

    // ========================================================
    section("B. loadEnvFile never applies NODE_ENV");
    // ========================================================

    {
        const dir = workdir();
        const p = path.join(dir, "policy.env");
        fs.writeFileSync(p,
            "NODE_ENV=development\nCP534L_A=from-file\nCP534L_B=from-file\n");
        const target = { CP534L_B: "already-set" };
        const warnings = [];
        const r = loadEnvFile({ env: target, file: p,
            warn: (line) => warnings.push(line) });
        check("B1 NODE_ENV from the file is NOT applied",
            !("NODE_ENV" in target));
        check("B2 it is reported as ignored",
            r.loaded && r.ignored.length === 1 && r.ignored[0] === "NODE_ENV");
        check("B3 every other key IS applied",
            target.CP534L_A === "from-file");
        check("B4 an existing value is never overridden (dotenv semantics)",
            target.CP534L_B === "already-set");
        const empty = path.join(dir, "empty.env");
        fs.writeFileSync(empty, "NODE_ENV=\n");
        check("B5 NODE_ENV= (empty) is not reported as a declaration",
            loadEnvFile({ env: {}, file: empty }).ignored.length === 0);
        check("B6 a missing file is not an error",
            loadEnvFile({ env: {}, file: path.join(dir, "nope.env") })
                .loaded === false);
    }

    // ========================================================
    section("C. the real routers, over HTTP, per environment");
    // ========================================================

    const routeCases = [
        // [description, shell NODE_ENV, .env extra lines, open?]
        ["production", "production", [], false],
        ["development", "development", [], true],
        ["test", "test", [], true],
        ["unset", UNSET, [], false],
        ["empty", "", [], false],
        ["staging", "staging", [], false],
        ["prod", "prod", [], false],
        ["Production", "Production", [], false],
        ["shell unset + .env development", UNSET, ["NODE_ENV=development"], false],
        ["shell unset + .env test", UNSET, ["NODE_ENV=test"], false],
        ["shell production + .env development", "production",
            ["NODE_ENV=development"], false],
        ["shell development + .env production", "development",
            ["NODE_ENV=production"], true]
    ];

    for (const [name, nodeEnv, extra, open] of routeCases) {
        const { result, out } = await probe(ROUTE_PROBE, workdir(extra),
            { NODE_ENV: nodeEnv });
        if (!result) {
            check(`C ${name}: probe produced a result`, false, out.slice(-400));
            continue;
        }
        check(`C ${name}: all ${DEV_ROUTE_COUNT} dev money routes ` +
            (open ? "reachable (401 - auth still enforced)" : "CLOSED (404)"),
            result.devCodes.length === DEV_ROUTE_COUNT &&
            allEqual(result.devCodes, open ? 401 : 404),
            JSON.stringify(result.devCodes));
        check(`C ${name}: ordinary /me routes answer 401, not 404`,
            allEqual(result.ordinaryCodes, 401),
            JSON.stringify(result.ordinaryCodes));
    }

    // ========================================================
    section("D. __testInternals in the real server.js");
    // ========================================================

    for (const [name, nodeEnv, extra, available] of [
        ["test", "test", [], true],
        ["development", "development", [], false],
        ["unset", UNSET, [], false],
        ["empty", "", [], false],
        ["staging", "staging", [], false],
        ["shell unset + .env test", UNSET, ["NODE_ENV=test"], false]
    ]) {
        const { result, out } = await probe(INTERNALS_PROBE, workdir(extra),
            { NODE_ENV: nodeEnv, POOL_SERVER_NO_AUTOSTART: "1", PORT: "0" });
        check(`D ${name}: __testInternals ${available ? "available" : "REFUSED"}`,
            result !== null &&
            result.testInternals === (available ? "available" : "refused"),
            result ? JSON.stringify(result) : out.slice(-400));
    }

    // ========================================================
    section("E. the entry points");
    // ========================================================

    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    check("E1 npm start -> server/start-production.js",
        pkg.scripts.start === "node server/start-production.js");
    check("E2 npm run server -> server/start-development.js",
        pkg.scripts.server === "node server/start-development.js");
    // The runner builds each suite's environment in the exported
    // testSuiteEnvironment(), so E3 asserts what it returns rather
    // than one spelling of it: a parent NODE_ENV - unset, empty or
    // hostile - must never reach a suite. E3b pins the wiring, so a
    // spawn that stops using the helper fails here too.
    const { testSuiteEnvironment } = await import(url("scripts/run-tests.mjs"));
    const runnerSource = fs.readFileSync(path.join(ROOT, "scripts", "run-tests.mjs"), "utf8");
    check("E3 the test runner gives every suite NODE_ENV=test, whatever the parent had",
        [UNSET, "", "development", "production", "staging", "TEST"].every((v) => {
            const parent = { DB_NAME: "x", CP534O_KEEP: "kept" };
            if (v !== UNSET) { parent.NODE_ENV = v; }
            const env = testSuiteEnvironment(parent);
            return env.NODE_ENV === "test" && env.CP534O_KEEP === "kept";
        }));
    check("E3b every suite is spawned with testSuiteEnvironment()",
        /env:\s*testSuiteEnvironment\(\)/.test(runnerSource) &&
        (runnerSource.match(/\benv:/g) || []).length === 1);

    const DEV_ENTRY = path.join(ROOT, "server", "start-development.js");
    const PROD_ENTRY = path.join(ROOT, "server", "start-production.js");

    // Arming only: autostart suppressed, so nothing binds.
    for (const [name, nodeEnv, extra, armed] of [
        ["shell unset", UNSET, [], true],
        ["shell empty", "", [], true],
        ["shell development", "development", [], true],
        ["shell test (overridden, out loud)", "test", [], true],
        ["shell production", "production", [], false],
        ["shell staging", "staging", [], false],
        ["shell prod", "prod", [], false],
        [".env development", UNSET, ["NODE_ENV=development"], true],
        [".env production", UNSET, ["NODE_ENV=production"], false],
        [".env test", UNSET, ["NODE_ENV=test"], false],
        [".env staging", UNSET, ["NODE_ENV=staging"], false],
        ["DEV_LISTEN_HOST invalid", UNSET, ["DEV_LISTEN_HOST=my-laptop"], false]
    ]) {
        const r = await run([DEV_ENTRY], {
            cwd: workdir(extra),
            vars: { NODE_ENV: nodeEnv, POOL_SERVER_NO_AUTOSTART: "1", PORT: "0" }
        });
        if (armed) {
            check(`E4 npm run server, ${name}: arms development`,
                r.code === 0 && /development mode armed/.test(r.out) &&
                !/FATAL/.test(r.out),
                `code=${r.code}`);
        } else {
            check(`E4 npm run server, ${name}: REFUSES before loading the server`,
                r.code === 1 && /FATAL/.test(r.out) &&
                !/development mode armed/.test(r.out) &&
                !/Server running/.test(r.out),
                `code=${r.code}`);
        }
    }

    {
        const r = await run([DEV_ENTRY], {
            cwd: workdir(), vars: { NODE_ENV: "test",
                POOL_SERVER_NO_AUTOSTART: "1", PORT: "0" }
        });
        check("E5 an inherited test is overridden OUT LOUD",
            /overridden to "development"/.test(r.out));
    }

    // Production refusals exit before the server loads.
    for (const [name, extra] of [
        [".env development", ["NODE_ENV=development"]],
        [".env test", ["NODE_ENV=test"]],
        [".env staging", ["NODE_ENV=staging"]]
    ]) {
        const r = await run([PROD_ENTRY], {
            cwd: workdir(extra), vars: { NODE_ENV: UNSET, PORT: "0" }
        });
        check(`E6 npm start, ${name}: REFUSES before loading the server`,
            r.code === 1 && /FATAL/.test(r.out) &&
            !/production mode armed/.test(r.out) &&
            !/Server running/.test(r.out),
            `code=${r.code}`);
    }

    // Production that is allowed really comes up armed, on every
    // interface as before. It is stopped once it says so.
    for (const [name, nodeEnv, extra] of [
        ["no .env declaration", UNSET, []],
        [".env production", UNSET, ["NODE_ENV=production"]],
        ["shell development (overridden)", "development", []]
    ]) {
        const r = await run([PROD_ENTRY], {
            cwd: workdir(extra), vars: { NODE_ENV: nodeEnv, PORT: "0" },
            until: (out) => /\[boot\] listening on/.test(out)
        });
        check(`E7 npm start, ${name}: arms production, listens on all interfaces`,
            r.early === true && /production mode armed/.test(r.out) &&
            /listening on all interfaces \(production\)/.test(r.out),
            `code=${r.code}`);
    }

    // ========================================================
    section("F. where a development server listens");
    // ========================================================

    const lanAddress = Object.values(os.networkInterfaces())
        .flat()
        .find((a) => a && a.family === "IPv4" && !a.internal)?.address;

    const canConnect = (host, port) => new Promise((resolve) => {
        const socket = net.connect({ host, port });
        const done = (ok) => { socket.destroy(); resolve(ok); };
        socket.once("connect", () => done(true));
        socket.once("error", () => done(false));
        socket.setTimeout(3000, () => done(false));
    });

    // F3 (13 Dec 2026): a raw TCP connect is NOT proof this server
    // answers. This sandbox intercepts ALL outbound TCP: a connect
    // to 198.19.0.2:59998, to 8.8.8.8 and even to TEST-NET 192.0.2.1
    // "succeeds" with nothing listening, and an HTTP GET to the LAN
    // address comes back as non-HTTP proxy bytes, never from our
    // server. So F3 asks the LAN address for /healthz and accepts
    // only a real 200 with this server's {"status":"ok"} body - the
    // liveness endpoint, which touches no database. A connect that
    // succeeds but answers nothing of ours is not this server
    // answering. F2/F5 keep the TCP probe: F5 cannot be checked this
    // way here, because the same interception means no HTTP request
    // to a non-loopback address can ever reach the server from
    // inside this sandbox.
    const httpAnswers = (host, port) => new Promise((resolve) => {
        const req = http.get(
            { host, port, path: "/healthz", timeout: 3000 },
            (res) => {
                let body = "";
                res.on("data", (c) => { body += c; });
                res.on("end", () =>
                    resolve(res.statusCode === 200 &&
                        body.trim() === '{"status":"ok"}'));
            });
        req.on("error", () => resolve(false));
        req.on("timeout", () => { req.destroy(); resolve(false); });
    });

    // Launches `npm run server` for real, waits until it is
    // listening, probes, then stops it.
    async function devServer(extra) {
        const cwd = workdir(extra);
        return new Promise((resolve) => {
            const child = spawn(process.execPath, [DEV_ENTRY], {
                cwd, env: childEnv({ NODE_ENV: UNSET, PORT: "0" }),
                stdio: ["ignore", "pipe", "pipe"]
            });
            children.add(child);
            let out = "";
            let done = false;
            const finish = (value) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                resolve({ ...value, out, stop: () => {
                    children.delete(child);
                    child.kill();
                } });
            };
            const timer = setTimeout(() => finish({ port: null }), 45000);
            const onData = (chunk) => {
                out += chunk;
                const port = /Server running on port (\d+)/.exec(out);
                if (port && /\[boot\] listening on/.test(out)) {
                    finish({ port: Number(port[1]) });
                }
            };
            child.stdout.on("data", onData);
            child.stderr.on("data", onData);
            child.on("exit", () => finish({ port: null }));
        });
    }

    {
        const s = await devServer([]);
        try {
            check("F1 by default npm run server announces loopback only",
                s.port !== null &&
                /listening on 127\.0\.0\.1 \(loopback only\)/.test(s.out),
                s.port === null ? s.out.slice(-400) : "");
            if (s.port !== null) {
                check("F2 it answers on 127.0.0.1",
                    await canConnect("127.0.0.1", s.port));
                if (lanAddress) {
                    check(`F3 it does NOT answer on the LAN address (${lanAddress})`,
                        !(await httpAnswers(lanAddress, s.port)));
                } else {
                    skip("F3 LAN address refused", "no non-internal IPv4 interface");
                }
            }
        } finally {
            s.stop();
        }
    }

    {
        const s = await devServer(["DEV_LISTEN_HOST=0.0.0.0"]);
        try {
            check("F4 DEV_LISTEN_HOST=0.0.0.0 is announced as a REMOTE bind",
                s.port !== null &&
                /WARNING: DEV_LISTEN_HOST=0\.0\.0\.0 exposes/.test(s.out) &&
                /listening on 0\.0\.0\.0/.test(s.out),
                s.port === null ? s.out.slice(-400) : "");
            if (s.port !== null && lanAddress) {
                check(`F5 and only then answers on the LAN address (${lanAddress})`,
                    await canConnect(lanAddress, s.port));
            } else if (s.port !== null) {
                skip("F5 LAN address reachable", "no non-internal IPv4 interface");
            }
        } finally {
            s.stop();
        }
    }

    // ========================================================
    section("G. a .env NODE_ENV that the process does not share");
    // ========================================================
    //
    // Started directly as `node server/server.js`, bypassing both
    // entry points. .env can no longer arm anything, and a
    // declaration that disagrees with the process refuses to start
    // rather than booting as something the deployment did not ask
    // for (e.g. a "production" host with secure cookies off).

    const SERVER = path.join(ROOT, "server", "server.js");
    const started = (out) =>
        /failed to start|\[boot\] listening on/.test(out);

    for (const [name, nodeEnv, extra, starts] of [
        ["shell unset + .env production", UNSET, ["NODE_ENV=production"], false],
        ["shell unset + .env development", UNSET, ["NODE_ENV=development"], false],
        ["shell development + .env production", "development",
            ["NODE_ENV=production"], false],
        ["shell production + .env development", "production",
            ["NODE_ENV=development"], false],
        ["shell unset, nothing declared", UNSET, [], true],
        ["shell production + .env production", "production",
            ["NODE_ENV=production"], true]
    ]) {
        const r = await run([SERVER], {
            cwd: workdir(extra), vars: { NODE_ENV: nodeEnv, PORT: "0" },
            until: started
        });
        if (starts) {
            check(`G1 node server/server.js, ${name}: starts`,
                /\[boot\] listening on/.test(r.out) &&
                !/failed to start/.test(r.out),
                r.out.slice(-300));
        } else {
            check(`G1 node server/server.js, ${name}: REFUSES to start`,
                /failed to start: \.env declares NODE_ENV/.test(r.out) &&
                !/Server running/.test(r.out),
                r.out.slice(-300));
        }
    }

    // database/fund-dev-users.js loads .env through the server's
    // config and decides on NODE_ENV itself. Its decision must not
    // change: shell first, then the .env declaration, then
    // "development". It refuses before any database call, and the
    // database here is unreachable anyway.
    const FUND = path.join(ROOT, "database", "fund-dev-users.js");

    for (const [name, nodeEnv, extra, refuses] of [
        [".env production, shell unset", UNSET, ["NODE_ENV=production"], true],
        ["shell production", "production", [], true],
        ["shell staging", "staging", [], true],
        ["nothing declared (its documented default)", UNSET, [], false],
        ["shell development", "development", [], false]
    ]) {
        const r = await run([FUND], {
            cwd: workdir(extra), vars: { NODE_ENV: nodeEnv }
        });
        check(`G2 fund-dev-users, ${name}: ` +
            (refuses ? "REFUSES" : "passes its environment guard"),
            /Refusing to run: NODE_ENV/.test(r.out) === refuses,
            r.out.slice(-300));
    }

} finally {

    for (const child of children) {
        child.kill();
    }

    for (const dir of tempDirs) {
        fs.rmSync(dir, { recursive: true, force: true });
    }

}

console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);

// CP534U: F3/F5 skip when this machine has no LAN address; a skip
// is not a pass, so it exits 2 and the runner reports PARTIAL.
process.exit(failed > 0 ? 1 : (skipped > 0 ? 2 : 0));
