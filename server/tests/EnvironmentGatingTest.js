import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";

import {
    PRODUCTION,
    DEVELOPMENT,
    TEST,
    devMoneyEndpointsEnabled,
    testHooksEnabled,
    armNonProduction,
    describeEnvironmentPosture,
    environmentBannerLines,
    describeMoneyDatabasePosture
} from "../config/environment.js";

// CP534X.31: a child given the whole parent environment inherits .env's
// DB_HOST/PORT/USER/PASSWORD (the runner passes them to every suite).
// SEVERED_CONNECTION goes beneath the test's own overrides, so the child's
// application pool can never be built for .env's server.
import { SEVERED_CONNECTION } from "./support/disposableDatabase.js";

// ============================================================
// CP532A - DEVELOPMENT FACILITIES REQUIRE AN EXPLICIT ENVIRONMENT
// ============================================================
//
// Before CP532A every development facility opened on
// NODE_ENV !== "production", so unset, a typo or an unexpected
// value left /test-credit live and the only backstop was a
// database-name check. Now:
//
//   dev money endpoints   NODE_ENV exactly development or test
//   test rack hook        NODE_ENV exactly test
//   __testInternals       NODE_ENV exactly test
//
// This suite proves it for unset, development, test, production
// and unexpected values, at three levels: the pure decisions, real
// HTTP requests to the real routers, and real loads of server.js -
// each in a fresh child process whose NODE_ENV this suite sets
// explicitly (or deletes, for "unset").
//
// Everything runs without a database: the routers 404 or 401
// before any query, and server.js is loaded with
// POOL_SERVER_NO_AUTOSTART=1 so it never binds or connects.

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.error(
            `  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }
}

function section(title) {
    console.log(`\n-- ${title} --\n`);
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

const UNSET = Symbol("unset");

/** Every NODE_ENV this suite classifies, with the expected gates. */
const CASES = [
    { value: UNSET, money: false, hooks: false },
    { value: "", money: false, hooks: false },
    { value: "development", money: true, hooks: false },
    { value: "test", money: true, hooks: true },
    { value: "production", money: false, hooks: false },
    // unexpected - every one must fail closed
    { value: "staging", money: false, hooks: false },
    { value: "prod", money: false, hooks: false },
    { value: "Production", money: false, hooks: false },
    { value: "DEVELOPMENT", money: false, hooks: false },
    { value: " development", money: false, hooks: false },
    { value: "test ", money: false, hooks: false }
];

const label = (v) => (v === UNSET ? "<unset>" : JSON.stringify(v));

/** Runs an ESM snippet in a fresh node with an EXPLICIT NODE_ENV. */
function runChild(source, nodeEnv, extraEnv = {}) {

    return new Promise((resolve) => {

        const env = { ...process.env, ...SEVERED_CONNECTION, ...extraEnv };

        if (nodeEnv === UNSET) {
            delete env.NODE_ENV;
        } else {
            env.NODE_ENV = nodeEnv;
        }

        const child = spawn(process.execPath,
            ["--input-type=module", "--eval", source],
            { cwd: ROOT, env });

        let stdout = "";
        let stderr = "";

        child.stdout.on("data", (d) => { stdout += d; });
        child.stderr.on("data", (d) => { stderr += d; });

        const timer = setTimeout(() => child.kill("SIGKILL"), 60000);

        child.on("close", (code) => {
            clearTimeout(timer);
            resolve({ code, stdout, stderr });
        });
    });
}

/** Spawns a real entry point file and collects its output. */
function runEntry(file, nodeEnv, extraEnv = {}, killOn = null) {

    return new Promise((resolve) => {

        const env = { ...process.env, ...SEVERED_CONNECTION, ...extraEnv };

        if (nodeEnv === UNSET) {
            delete env.NODE_ENV;
        } else {
            env.NODE_ENV = nodeEnv;
        }

        const child = spawn(process.execPath, [file],
            { cwd: ROOT, env });

        let log = "";
        let killed = false;

        const onData = (d) => {
            log += d;
            if (killOn && killOn.test(log) && !killed) {
                killed = true;
                child.kill("SIGKILL");
            }
        };

        child.stdout.on("data", onData);
        child.stderr.on("data", onData);

        const timer = setTimeout(() => {
            killed = true;
            child.kill("SIGKILL");
        }, 30000);

        child.on("close", (code) => {
            clearTimeout(timer);
            resolve({ code, log, killed });
        });
    });
}

function parseProbe(stdout) {
    for (const line of stdout.split("\n")) {
        const t = line.trim();
        if (t.startsWith("{") && t.endsWith("}")) {
            try { return JSON.parse(t); } catch { /* keep looking */ }
        }
    }
    return null;
}

const url = (rel) => JSON.stringify(new URL(rel, import.meta.url).href);

console.log("\nCP532A ENVIRONMENT GATING\n");

// ============================================================
section("A. the pure decisions");
// ============================================================

check("A0 the constants are the exact strings",
    PRODUCTION === "production" && DEVELOPMENT === "development" &&
        TEST === "test");

for (const c of CASES) {

    const v = c.value === UNSET ? undefined : c.value;

    // `undefined` would fall through to the default parameter, so
    // the unset case is evaluated with NODE_ENV genuinely deleted.
    const evaluate = (fn) => {
        if (c.value !== UNSET) {
            return fn(v);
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

    check(`A1 devMoneyEndpointsEnabled(${label(c.value)}) === ${c.money}`,
        evaluate(devMoneyEndpointsEnabled) === c.money);

    check(`A2 testHooksEnabled(${label(c.value)}) === ${c.hooks}`,
        evaluate(testHooksEnabled) === c.hooks);

    const posture = evaluate(describeEnvironmentPosture);

    check(`A3 posture(${label(c.value)}).devEndpointsLive === ${c.money}`,
        posture.devEndpointsLive === c.money &&
            posture.armed === (c.value === PRODUCTION),
        JSON.stringify(posture));

    if (c.value !== PRODUCTION && !c.money) {
        check(`A4 posture(${label(c.value)}) is critical and the ` +
            "banner says DISABLED, never LIVE",
            posture.severity === "critical" &&
                environmentBannerLines(posture).join("\n")
                    .includes("DISABLED") &&
                !/MOVE REAL MONEY are\s*$/m.test(
                    environmentBannerLines(posture).join("\n")),
            environmentBannerLines(posture).join(" | "));
    }
}

// ============================================================
section("B. armNonProduction - the only way to arm dev/test");
// ============================================================

for (const target of [DEVELOPMENT, TEST]) {

    {
        const env = {};
        const r = armNonProduction(target, env);
        check(`B1 ${target}: unset -> armed ${target}`,
            r.ok && env.NODE_ENV === target && !r.overridden);
    }

    for (const from of [DEVELOPMENT, TEST]) {
        const env = { NODE_ENV: from };
        const r = armNonProduction(target, env);
        check(`B2 ${target}: "${from}" -> armed ${target}` +
            (from !== target ? " (logged override)" : ""),
            r.ok && env.NODE_ENV === target &&
                r.overridden === (from !== target));
    }

    {
        const env = { NODE_ENV: PRODUCTION };
        const r = armNonProduction(target, env);
        check(`B3 ${target}: production is REFUSED and left untouched`,
            r.ok === false && env.NODE_ENV === PRODUCTION &&
                /production/.test(r.reason));
    }

    for (const odd of ["staging", "prod", "Production", " test"]) {
        const env = { NODE_ENV: odd };
        const r = armNonProduction(target, env);
        check(`B4 ${target}: unexpected ${JSON.stringify(odd)} is ` +
            "REFUSED and left untouched",
            r.ok === false && env.NODE_ENV === odd);
    }
}

check("B5 a production or unknown TARGET throws - no back door",
    ["production", "staging", "", undefined].every((t) => {
        try { armNonProduction(t, {}); return false; }
        catch { return true; }
    }));

// ============================================================
section("C. real routers over real HTTP, per NODE_ENV");
// ============================================================
//
// devOnly runs BEFORE authenticate, so with no token:
//   closed -> 404 (concealed)
//   open   -> 401 (the gate let it through; auth still applies)

const MONEY_ROUTES = [
    ["POST", "/api/wallet/u/create"],
    ["POST", "/api/wallet/u/test-credit"],
    ["POST", "/api/wallet/u/test-debit"],
    ["POST", "/api/wallet/u/test-lock"],
    ["POST", "/api/wallet/test-settle"],
    ["POST", "/api/wallet/test-refund"],
    ["POST", "/api/match/test-create"],
    ["POST", "/api/match/test-matchmaking-1v1"]
];

const ROUTER_PROBE = `
    const express = (await import("express")).default;
    const http = await import("node:http");
    const wallet = (await import(${url("../routes/wallet.routes.js")})).default;
    const match  = (await import(${url("../routes/match.routes.js")})).default;

    const app = express();
    app.use(express.json());
    app.use("/api/wallet", wallet);
    app.use("/api/match", match);

    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const base = "http://127.0.0.1:" + server.address().port;

    const results = {};
    for (const [method, p] of ${JSON.stringify(MONEY_ROUTES)}) {
        const res = await fetch(base + p, {
            method,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ amount: 1, matchId: "x" })
        });
        results[method + " " + p] = res.status;
    }
    server.close();
    console.log(JSON.stringify({ nodeEnv: process.env.NODE_ENV ?? null, results }));
    process.exit(0);
`;

for (const c of CASES) {

    const probe = await runChild(ROUTER_PROBE, c.value);
    const out = parseProbe(probe.stdout);

    check(`C0 ${label(c.value)}: the router probe ran`,
        Boolean(out), probe.stderr.slice(0, 400));

    if (!out) {
        continue;
    }

    const statuses = MONEY_ROUTES.map(([m, p]) => out.results[`${m} ${p}`]);

    if (c.money) {
        check(`C1 ${label(c.value)}: every dev money route is REACHABLE ` +
            "(401 - gate open, auth still enforced)",
            statuses.every((s) => s === 401), JSON.stringify(out.results));
    } else {
        check(`C2 ${label(c.value)}: every dev money route is DENIED (404)`,
            statuses.every((s) => s === 404), JSON.stringify(out.results));
    }
}

// ============================================================
section("D. real server.js loads - test rack and __testInternals");
// ============================================================

const SERVER_PROBE = `
    const mod = await import(${url("../server.js")});
    let internals = "unknown";
    try {
        const i = mod.__testInternals();
        internals = i && typeof i === "object" ? "available" : "odd";
    } catch (error) {
        internals = "refused";
    }
    console.log(JSON.stringify({
        rack: mod.TEST_RACK_AVAILABLE,
        internals
    }));
    process.exit(0);
`;

// production is excluded here only because POOL_SERVER_NO_AUTOSTART
// is refused under production and the load would bind a port; the
// production rack value is proven by TestRackProductionSafetyTest
// (A4) and production's internals refusal by the pure gate above.
for (const c of CASES.filter((x) => x.value !== PRODUCTION)) {

    const probe = await runChild(SERVER_PROBE, c.value, {
        POOL_SERVER_NO_AUTOSTART: "1",
        PORT: "0",
        DB_NAME: "cp532a_gating_probe_does_not_exist"
    });

    const out = parseProbe(probe.stdout);

    check(`D0 ${label(c.value)}: server.js loaded`,
        Boolean(out), probe.stderr.slice(-400));

    if (!out) {
        continue;
    }

    check(`D1 ${label(c.value)}: TEST_RACK_AVAILABLE === ${c.hooks}`,
        out.rack === c.hooks, JSON.stringify(out));

    check(`D2 ${label(c.value)}: __testInternals ` +
        (c.hooks ? "available" : "REFUSED"),
        out.internals === (c.hooks ? "available" : "refused"),
        JSON.stringify(out));
}

// ============================================================
section("E. server/start-development.js");
// ============================================================

const START_DEV = path.join(ROOT, "server", "start-development.js");

for (const bad of [PRODUCTION, "staging", "prod"]) {

    const r = await runEntry(START_DEV, bad, {
        POOL_SERVER_NO_AUTOSTART: "1",
        DB_NAME: "cp532a_gating_probe_does_not_exist"
    });

    check(`E1 NODE_ENV=${JSON.stringify(bad)}: start-development ` +
        "REFUSES (exit 1) and never loads the server",
        r.code === 1 && /FATAL/.test(r.log) &&
            !/development mode armed/.test(r.log) &&
            !/Server running on port/.test(r.log),
        `code=${r.code} ${r.log.slice(0, 400)}`);
}

for (const ok of [UNSET, DEVELOPMENT, TEST]) {

    const r = await runEntry(START_DEV, ok, {
        POOL_SERVER_NO_AUTOSTART: "1",
        DB_NAME: "cp532a_gating_probe_does_not_exist"
    }, /development mode armed/);

    check(`E2 NODE_ENV=${label(ok)}: start-development arms ` +
        "development",
        /development mode armed/.test(r.log) && !/FATAL/.test(r.log),
        r.log.slice(0, 400));

    if (ok === TEST) {
        check("E3 an inherited test is overridden OUT LOUD",
            /overridden to "development"/.test(r.log), r.log.slice(0, 400));
    }
}

{
    const src = await readFile(START_DEV, "utf8");

    check("E4 the server import is dynamic and comes after arming",
        /armNonProduction\(DEVELOPMENT\)[\s\S]*await import\("\.\/server\.js"\)/
            .test(src) &&
        !/^import\s+["']\.\/server\.js["']/m.test(src));

    const pkg = JSON.parse(await readFile(
        path.join(ROOT, "package.json"), "utf8"));

    check("E5 npm run server uses the explicit development entry",
        pkg.scripts.server === "node server/start-development.js");

    check("E6 npm start is still the production entry",
        pkg.scripts.start === "node server/start-production.js");
}

// ============================================================
section("F. explicit environments elsewhere");
// ============================================================

{
    const { testSuiteEnvironment } =
        await import("../../scripts/run-tests.mjs");

    check("F1 the test runner gives every suite NODE_ENV=test, " +
        "whatever the shell had",
        [undefined, "", "production", "development", "staging"]
            .every((v) => {
                const env = { DB_NAME: "x" };
                if (v !== undefined) { env.NODE_ENV = v; }
                return testSuiteEnvironment(env).NODE_ENV === "test";
            }));

    const qa = await readFile(
        path.join(ROOT, "scripts", "browser-gameplay-qa.mjs"), "utf8");

    check("F2 the e2e launcher arms test before importing server.js",
        qa.indexOf("armNonProduction(TEST)") > 0 &&
            qa.indexOf("armNonProduction(TEST)") <
                qa.indexOf("await import(\"../server/server.js\")"));

    check("F3 the e2e launcher still refuses production first",
        qa.indexOf("if (process.env.NODE_ENV === \"production\")") > 0 &&
            qa.indexOf("if (process.env.NODE_ENV === \"production\")") <
                qa.indexOf("armNonProduction(TEST)"));
}

// ============================================================
section("G. the database-name backstop is defence in depth only");
// ============================================================

check("G1 it still refuses an unarmed process on a real-money DB",
    describeMoneyDatabasePosture({
        NODE_ENV: "development", DB_NAME: "pool_platform"
    }).refuse === true &&
    describeMoneyDatabasePosture({ DB_NAME: "pool_platform" })
        .refuse === true);

check("G2 but it is no longer the boundary: on ANY other database " +
    "name, unset NODE_ENV leaves the money routes closed (C2)",
    describeMoneyDatabasePosture({ DB_NAME: "some_prod_db" })
        .refuse === false &&
    // null, not undefined: undefined would hit the default
    // parameter (the runner's NODE_ENV=test). C2 proves the
    // genuinely-unset case over real HTTP.
    devMoneyEndpointsEnabled(null) === false);

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
