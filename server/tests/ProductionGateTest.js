// ============================================================
// PRODUCTION GATE - IS IT ACTUALLY ARMED?
// ============================================================
//
// The distinction this file exists to make:
//
//   WalletApiSecurityTest / MatchApiSecurityTest set
//   process.env.NODE_ENV = "production" themselves and then
//   assert the routers 404. They prove the GATE WORKS.
//
//   Phase 17.9 found nothing set NODE_ENV in the real project -
//   not package.json, not .env, not any container or process
//   manager (there are none). The gate worked and was never
//   ARMED. Every dev money endpoint was live.
//
// So this suite is forbidden from assigning NODE_ENV. Instead it
// spawns REAL CHILD PROCESSES with NODE_ENV deliberately DELETED
// from their environment, and lets production code be the only
// thing that can set it. If armProduction() stops working, or
// start-production.js stops calling it, or package.json stops
// pointing at start-production.js, something here fails.
//
// What is and is not proven:
//   PROVEN  - package.json's start script names the production
//             entry point.
//   PROVEN  - that entry point arms the environment before the
//             server can load, and does so via a dynamic import
//             so ESM hoisting cannot beat it.
//   PROVEN  - in a real child process with no inherited
//             NODE_ENV, the production arming module sets
//             production and the REAL routers then 404 every
//             money endpoint over REAL HTTP.
//   NOT     - booting server.js itself. That binds port 3000,
//             opens Postgres and fires the stale-match reaper
//             against live rows. A test must not do that.
//
// Run: node server/tests/ProductionGateTest.js

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

import {
    armProduction,
    describeEnvironmentPosture,
    environmentBannerLines,
    PRODUCTION
} from "../config/environment.js";

// CP534X.31: a child given the whole parent environment inherits .env's
// DB_HOST/PORT/USER/PASSWORD (the runner passes them to every suite).
// SEVERED_CONNECTION goes beneath the test's own overrides, so the child's
// application pool can never be built for .env's server.
import { SEVERED_CONNECTION } from "./support/disposableDatabase.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(HERE, "..");
const ROOT = path.resolve(SERVER_DIR, "..");

const read = (rel) =>
    readFile(path.join(ROOT, rel), "utf8").catch(() => "");

/**
 * Runs an ESM snippet in a fresh node process.
 *
 * NODE_ENV is deleted from the child's environment, so anything
 * that reports production came from production code, not from
 * this test and not from the shell.
 */
function runChild(source) {

    return new Promise((resolve) => {

        const env = { ...process.env, ...SEVERED_CONNECTION };

        delete env.NODE_ENV;

        const child = spawn(
            process.execPath,
            ["--input-type=module", "--eval", source],
            { cwd: ROOT, env }
        );

        let stdout = "";
        let stderr = "";

        child.stdout.on("data", (d) => { stdout += d; });
        child.stderr.on("data", (d) => { stderr += d; });

        child.on("close", (code) => {
            resolve({ code, stdout, stderr });
        });

    });

}

/** Pulls the one JSON line a probe prints, ignoring dotenv noise. */
function parseProbe(stdout) {

    for (const line of stdout.split("\n")) {

        const trimmed = line.trim();

        if (trimmed.startsWith("{") && trimmed.endsWith("}")) {

            try {
                return JSON.parse(trimmed);
            } catch {
                // keep looking
            }

        }

    }

    return null;

}

const envUrl = JSON.stringify(
    new URL("../config/environment.js", import.meta.url).href
);

const walletUrl = JSON.stringify(
    new URL("../routes/wallet.routes.js", import.meta.url).href
);

const matchUrl = JSON.stringify(
    new URL("../routes/match.routes.js", import.meta.url).href
);

console.log("\nPRODUCTION GATE\n");

// ============================================================
section("1-4. the start path is declared");
// ============================================================

const pkgRaw = await read("package.json");
const pkg = JSON.parse(pkgRaw || "{}");
const startScript = (pkg.scripts || {}).start || "";

check(
    "1  package.json defines a start script",
    startScript.length > 0,
    JSON.stringify(pkg.scripts)
);

check(
    "2  start runs the production entry point",
    /node\s+server[/\\]start-production\.js/.test(startScript),
    startScript
);

const entry = await read("server/start-production.js");

check(
    "3  the production entry point exists",
    entry.length > 0
);

// CP532A: development is now armed EXPLICITLY by its own entry
// point, the mirror of start-production.js - an unset NODE_ENV no
// longer opens anything.
check(
    "4  dev start is available through the explicit development entry",
    (pkg.scripts || {}).server === "node server/start-development.js" &&
        (await read("server/start-development.js")).length > 0,
    (pkg.scripts || {}).server
);

// ============================================================
section("5-8. the entry point arms BEFORE the server loads");
// ============================================================
//
// The ordering is the whole point. A static `import "./server.js"`
// would be hoisted above armProduction() and the routers would
// snapshot NODE_ENV as undefined - the exact hoisting bug that
// broke WalletApiSecurityTest's first run.

const armIndex = entry.indexOf("armProduction()");
const importIndex = entry.indexOf("await import(\"./server.js\")");

check(
    "5  entry calls armProduction()",
    armIndex > -1
);

check(
    "6  entry imports the server DYNAMICALLY",
    importIndex > -1 &&
    !/^\s*import\s+["']\.\/server\.js["']/m.test(entry),
    "a static import of server.js would hoist above the arming"
);

check(
    "7  arming happens before the server import",
    armIndex > -1 && importIndex > armIndex,
    `arm@${armIndex} import@${importIndex}`
);

check(
    "8  entry refuses to continue if arming failed",
    /process\.exit\(1\)/.test(entry) &&
    /!posture\.armed/.test(entry)
);

// ============================================================
section("9-12. arming works in a real process, NODE_ENV unset");
// ============================================================

{
    const probe = await runChild(`
        const before = process.env.NODE_ENV ?? null;
        const m = await import(${envUrl});
        const armed = m.armProduction();
        console.log(JSON.stringify({
            before,
            after: process.env.NODE_ENV ?? null,
            armed,
            posture: m.describeEnvironmentPosture()
        }));
    `);

    const out = parseProbe(probe.stdout);

    check(
        "9  child started with NODE_ENV genuinely unset",
        Boolean(out) && out.before === null,
        JSON.stringify(out) + probe.stderr
    );

    check(
        "10 production code set NODE_ENV=production",
        Boolean(out) && out.after === "production",
        JSON.stringify(out)
    );

    check(
        "11 posture reports armed",
        Boolean(out) &&
        out.posture.armed === true &&
        out.posture.devEndpointsLive === false,
        JSON.stringify(out && out.posture)
    );

    check(
        "12 arming reports it was not overriding anything",
        Boolean(out) && out.armed.overridden === false,
        JSON.stringify(out && out.armed)
    );
}

// ============================================================
section("13. a stale NODE_ENV cannot beat the start path");
// ============================================================
//
// A developer's shell exporting NODE_ENV=development must not be
// able to open the money endpoints on a production host.

{
    const probe = await runChild(`
        process.env.NODE_ENV = "development";
        const m = await import(${envUrl});
        const armed = m.armProduction();
        console.log(JSON.stringify({
            after: process.env.NODE_ENV,
            armed
        }));
    `);

    const out = parseProbe(probe.stdout);

    check(
        "13 inherited development is overridden, not respected",
        Boolean(out) &&
        out.after === "production" &&
        out.armed.overridden === true &&
        out.armed.previous === "development",
        JSON.stringify(out)
    );
}

// ============================================================
section("14-21. REAL routers 404 after REAL arming");
// ============================================================
//
// End to end within one child process: production code arms the
// environment, the real routers load and snapshot it, a real HTTP
// server serves them, and every money endpoint is requested over
// a real socket. The test never touches NODE_ENV.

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

{
    const probe = await runChild(`
        const env = await import(${envUrl});

        // Production code arms it. Nothing else in this process
        // assigns NODE_ENV.
        env.armProduction();

        const express = (await import("express")).default;
        const http = await import("node:http");

        const wallet = (await import(${walletUrl})).default;
        const match  = (await import(${matchUrl})).default;

        const app = express();
        app.use(express.json());
        app.use("/api/wallet", wallet);
        app.use("/api/match", match);

        const server = http.createServer(app);
        await new Promise((r) => server.listen(0, r));

        const base = "http://127.0.0.1:" + server.address().port;
        const routes = ${JSON.stringify(MONEY_ROUTES)};
        const results = {};

        for (const [method, p] of routes) {
            const res = await fetch(base + p, {
                method,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ amount: 1, matchId: "x" })
            });
            let body = "";
            try { body = await res.text(); } catch {}
            results[method + " " + p] = {
                status: res.status,
                body: body.slice(0, 200)
            };
        }

        server.close();

        console.log(JSON.stringify({
            nodeEnv: process.env.NODE_ENV,
            results
        }));
    `);

    const out = parseProbe(probe.stdout);

    check(
        "14 probe ran with production armed by real code",
        Boolean(out) && out.nodeEnv === "production",
        probe.stderr.slice(0, 400)
    );

    if (out) {

        for (const [method, p] of MONEY_ROUTES) {

            const key = `${method} ${p}`;
            const r = out.results[key];

            check(
                `15 ${key} -> 404`,
                Boolean(r) && r.status === 404,
                r ? `got ${r.status} ${r.body}` : "missing"
            );

        }

        // 404, not 401: an endpoint that does not exist in
        // production must not advertise itself by demanding a
        // token first. devOnly is mounted ahead of authenticate.
        const settle = out.results["POST /api/wallet/test-settle"];
        const refund = out.results["POST /api/wallet/test-refund"];

        check(
            "16 test-settle is CONCEALED (404), not merely 401",
            Boolean(settle) && settle.status === 404,
            JSON.stringify(settle)
        );

        check(
            "17 test-refund is CONCEALED (404), not merely 401",
            Boolean(refund) && refund.status === 404,
            JSON.stringify(refund)
        );

        check(
            "18 no settlement or escrow detail leaked",
            Boolean(settle) && Boolean(refund) &&
            !/escrow|winner|pot|balance/i.test(
                settle.body + refund.body
            ),
            settle.body + " | " + refund.body
        );

    } else {

        check("15 router probe produced output", false,
            probe.stderr.slice(0, 600));

    }
}

// ============================================================
section("19-23. posture reporting is honest when NOT armed");
// ============================================================
//
// The banner is the only thing standing between a developer and
// an unarmed deployment, so its content is asserted, not assumed.

{
    // Truly unset: passing `undefined` would fall through to the
    // default parameter, which reads process.env.NODE_ENV - and the
    // runner now sets that to "test" (CP532A).
    const savedNodeEnv = process.env.NODE_ENV;
    delete process.env.NODE_ENV;
    const unset = describeEnvironmentPosture();
    if (savedNodeEnv !== undefined) {
        process.env.NODE_ENV = savedNodeEnv;
    }

    const dev = describeEnvironmentPosture("development");
    const prod = describeEnvironmentPosture(PRODUCTION);

    // CP532A: unset is still critical (nothing is armed), but the
    // dev money endpoints are now CLOSED, not live.
    check(
        "19 unset NODE_ENV is classified critical, dev endpoints CLOSED",
        unset.armed === false &&
        unset.nodeEnv === null &&
        unset.devEndpointsLive === false &&
        unset.severity === "critical",
        JSON.stringify(unset)
    );

    check(
        "20 a non-production value is still not armed",
        dev.armed === false && dev.devEndpointsLive === true,
        JSON.stringify(dev)
    );

    check(
        "21 near-miss values are NOT accepted as production",
        ["prod", "Production", "PRODUCTION", "live", ""]
            .every((v) => describeEnvironmentPosture(v)
                .armed === false)
    );

    check(
        "22 production is armed",
        prod.armed === true && prod.devEndpointsLive === false
    );

    // CP532A: the money endpoints are exposed only under an
    // explicit development/test environment, so THAT is the banner
    // that must name them. Unset now exposes nothing, and its banner
    // must say so rather than claim they are live.
    const banner = environmentBannerLines(dev).join("\n");

    check(
        "23 the banner names the exposed money endpoints",
        banner.includes("test-credit") &&
        banner.includes("test-settle") &&
        banner.includes("test-refund") &&
        banner.includes("npm start"),
        banner
    );

    const unsetBanner = environmentBannerLines(unset).join("\n");

    check(
        "23a the unset banner says DISABLED and how to start each mode",
        unsetBanner.includes("NODE_ENV IS NOT SET") &&
        unsetBanner.includes("DISABLED") &&
        !unsetBanner.includes("MOVE REAL MONEY") &&
        unsetBanner.includes("npm start") &&
        unsetBanner.includes("npm run server"),
        unsetBanner
    );

    check(
        "23b armed posture prints no banner",
        environmentBannerLines(prod).length === 0
    );
}

// ============================================================
section("24. arming is not a module side effect");
// ============================================================
//
// If importing environment.js armed production, then any test or
// script that touched it would silently 404 a developer's own dev
// endpoints. Arming must be an explicit call.

{
    const probe = await runChild(`
        await import(${envUrl});
        console.log(JSON.stringify({
            after: process.env.NODE_ENV ?? null
        }));
    `);

    const out = parseProbe(probe.stdout);

    check(
        "24 importing environment.js changes nothing",
        Boolean(out) && out.after === null,
        JSON.stringify(out)
    );
}

// This process must be unaffected too - armProduction was called
// with an injected object above, never on process.env.
{
    const fake = { NODE_ENV: "test" };
    const r = armProduction(fake);

    check(
        "24b armProduction accepts an injected env",
        fake.NODE_ENV === "production" &&
        r.previous === "test" &&
        r.overridden === true
    );
}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
