// STEP413 — launch performance bounds (Lane 9, 2026-12-25).
// Four safe bounds, no behaviour change on the happy path:
//   A. nginx: stable-name design art/sounds/icons are NOT
//      pinned immutable for a year under /assets/; sw.js and
//      the manifest revalidate; hashed assets stay immutable.
//   B. pg pool: bounded checkout/idle/statement time; pool
//      SIZE still unset (DuplicatePathPoolSafetyTest C5).
//   C. Socket.IO: one inbound packet capped at 100 kB.
//   D. Client idle prefetch: skipped on Save-Data/2G and
//      sequential otherwise, never all-at-once.
// Money OFF: nothing here touches a wallet/escrow/rail.
// Run: node server/tests/Step413PerfLaunchTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? `- ${detail}` : "");
    }
}

console.log("\nSTEP413 PERF LAUNCH BOUNDS\n");

const nginx = read("deploy/nginx.conf.example");
const block = (head) => {
    const i = nginx.indexOf(head);
    if (i < 0) return "";
    const j = nginx.indexOf("\n    }", i);
    return nginx.slice(i, j < 0 ? undefined : j);
};

{
    const design = block("location /assets/design/ {");
    check("A1 design art carved out of /assets/ immutable",
        design.includes("max-age=86400") &&
        design.includes("stale-while-revalidate") &&
        !design.includes("immutable"));
    check("A2 sounds + icons bounded, not immutable",
        block("location /sounds/ {").includes("max-age=604800") &&
        block("location /icons/ {").includes("max-age=604800"));
    check("A3 sw.js + manifest revalidate (no-cache)",
        block("location = /sw.js {").includes('"no-cache"') &&
        block("location = /manifest.webmanifest {")
            .includes('"no-cache"'));
    check("A4 hashed /assets/ still immutable 1y",
        block("location /assets/ {").includes("immutable") &&
        block("location /assets/ {").includes("expires 1y"));
    check("A5 every new location repeats security headers",
        ["/assets/design/", "/sounds/", "/icons/",
            "= /sw.js", "= /manifest.webmanifest"]
            .every((h) => block(`location ${h} {`)
                .includes("X-Content-Type-Options")));
    check("A6 gzip level 5 + Vary, wasm type kept",
        nginx.includes("gzip_comp_level 5;") &&
        nginx.includes("gzip_vary on;") &&
        nginx.includes("application/wasm"));
}

{
    const db = read("server/config/database.js");
    // Step410 merge: bounds are env-tunable (load lane) with
    // these defaults; intent (10s/30s) unchanged.
    check("B1 pool checkout bounded at 10s default",
        /connectionTimeoutMillis: poolInt\(\s*process\.env\.DB_POOL_CONNECT_TIMEOUT_MS, 10_000/
            .test(db));
    check("B2 idle reap 30s default, statement ceiling 60s",
        /idleTimeoutMillis: poolInt\(\s*process\.env\.DB_POOL_IDLE_TIMEOUT_MS, 30_000/
            .test(db) &&
        db.includes("statement_timeout: 60_000"));
    check("B3 pool size still unset (C5 pin intact)",
        !/\bmax\s*:/.test(db));
}

{
    const server = read("server/server.js");
    // Step410 merge: security lane's 64KB is strictest of the
    // three lane caps and wins; intent (bounded) unchanged.
    check("C1 socket inbound packet capped at 64KB",
        /new Server\(server, \{[\s\S]{0,900}maxHttpBufferSize: 64 \* 1024/
            .test(server));
}

{
    const main = read("src/game3d/main3d.js");
    const fn = main.slice(main.indexOf(
        "function scheduleLazyViewPrefetch()"));
    const body = fn.slice(0, fn.indexOf("\n}\n"));
    check("D1 prefetch skipped on Save-Data / 2G",
        body.includes("connection.saveData") &&
        body.includes('"slow-2g"') && body.includes('"2g"'));
    check("D2 prefetch sequential (awaited), not all-at-once",
        body.includes("await lazy.preload()") &&
        !/for \(const lazy of lazyViewsToPrefetch\) \{\s*lazy\.preload\(\)/
            .test(body));
    check("D3 idle scheduling kept",
        body.includes("requestIdleCallback"));
}

check("E1 money stays OFF (no rail touched by this step)",
    !/deposit|withdraw|escrow/i.test(
        read("server/config/database.js")
            .split("BOUNDED WAITS")[1] || ""));

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
