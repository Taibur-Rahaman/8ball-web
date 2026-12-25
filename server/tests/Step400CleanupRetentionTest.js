import { execFileSync } from "node:child_process";
import {
    existsSync, mkdirSync, mkdtempSync, readFileSync,
    rmSync, symlinkSync, utimesSync, writeFileSync
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ============================================================
// STEP400 CLEANUP RETENTION (2026-12-25)
// VM disk hit 90% (~2.8G free): every deploy left a release
// dir + 99M predeploy tarball, nothing deleted old ones.
// Pins deploy/cleanup-old-releases.sh behaviour on a fake
// /tmp app dir: keep current+previous 2 releases, newest 3
// predeploy tarballs, newest 5 deploy logs; dry-run deletes
// nothing; symlink target outside keep-set refuses all;
// branding-data/repo/other files untouched. Also pins that
// deploy.sh runs retention only after health OK, warn-only.
//
// Run: node server/tests/Step400CleanupRetentionTest.js

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = path.join(ROOT, "deploy", "cleanup-old-releases.sh");

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function makeApp() {
    // Step402 (2026-12-25): pin the fake app root under /tmp
    // explicitly, NOT tmpdir(). The full-suite runner exports
    // TMPDIR=/var/tmp, so tmpdir() put the fake app under
    // /var/tmp/... and the production guard in
    // deploy/cleanup-old-releases.sh correctly refused it
    // (test roots allowed only under /tmp/* with
    // CLEANUP_ALLOW_TEST_ROOT=1) — run155 sole failure 10/7.
    // Fix is test-side only; the deletion guard is NOT widened.
    const app = mkdtempSync(path.join("/tmp", "step400-app-"));
    const releases = path.join(app, "releases");
    const backups = path.join(app, "backups");
    mkdirSync(releases);
    mkdirSync(backups);
    mkdirSync(path.join(app, "branding-data"));
    mkdirSync(path.join(app, "repo"));
    writeFileSync(path.join(app, "branding-data", "keep.txt"), "x");
    writeFileSync(path.join(app, "repo", "keep.txt"), "x");
    writeFileSync(path.join(backups, "notes.txt"), "x");
    const base = Date.now() / 1000 - 100000;
    // 6 releases, oldest -> newest r1..r6, current = r6
    for (let i = 1; i <= 6; i += 1) {
        const dir = path.join(releases, `2026122${i}-000000`);
        mkdirSync(dir);
        writeFileSync(path.join(dir, "index.html"), "x");
        utimesSync(dir, base + i * 100, base + i * 100);
    }
    symlinkSync(path.join(releases, "20261226-000000"),
        path.join(app, "current"));
    // 5 predeploy tarballs, 7 deploy logs
    for (let i = 1; i <= 5; i += 1) {
        const f = path.join(backups,
            `predeploy-aaa${i}-2026122${i}-000000-full.tar.gz`);
        writeFileSync(f, "x".repeat(100));
        utimesSync(f, base + i * 100, base + i * 100);
    }
    for (let i = 1; i <= 7; i += 1) {
        const f = path.join(backups,
            `deploy-bbb${i}-2026122${i}-000000.log`);
        writeFileSync(f, "x");
        utimesSync(f, base + i * 100, base + i * 100);
    }
    return app;
}

function run(app, args) {
    try {
        const out = execFileSync("bash",
            [SCRIPT, ...args, "--app-dir", app],
            { encoding: "utf8",
              env: { ...process.env, CLEANUP_ALLOW_TEST_ROOT: "1" } });
        return { code: 0, out };
    } catch (e) {
        return { code: e.status ?? 1,
                 out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
    }
}

// --- dry-run deletes nothing, prints plan ---
{
    const app = makeApp();
    const r = run(app, []); // default = dry-run
    check("C1 dry-run exits 0", r.code === 0, r.out);
    check("C2 dry-run says would delete oldest release",
        r.out.includes("would delete") &&
        r.out.includes("20261221-000000"));
    check("C3 dry-run deleted nothing",
        existsSync(path.join(app, "releases", "20261221-000000")) &&
        existsSync(path.join(app, "backups",
            "predeploy-aaa1-20261221-000000-full.tar.gz")));
    rmSync(app, { recursive: true, force: true });
}

// --- apply keeps current+2, 3 backups, 5 logs ---
{
    const app = makeApp();
    const r = run(app, ["--apply"]);
    const rel = (n) => existsSync(path.join(app, "releases", n));
    check("C4 apply exits 0", r.code === 0, r.out);
    check("C5 keeps newest 3 releases (current+previous 2)",
        rel("20261226-000000") && rel("20261225-000000") &&
        rel("20261224-000000"));
    check("C6 deletes older releases",
        !rel("20261223-000000") && !rel("20261222-000000") &&
        !rel("20261221-000000"));
    const bak = (n) => existsSync(path.join(app, "backups", n));
    check("C7 keeps newest 3 predeploy tarballs",
        bak("predeploy-aaa5-20261225-000000-full.tar.gz") &&
        bak("predeploy-aaa4-20261224-000000-full.tar.gz") &&
        bak("predeploy-aaa3-20261223-000000-full.tar.gz") &&
        !bak("predeploy-aaa2-20261222-000000-full.tar.gz") &&
        !bak("predeploy-aaa1-20261221-000000-full.tar.gz"));
    check("C8 keeps newest 5 deploy logs",
        bak("deploy-bbb7-20261227-000000.log") &&
        bak("deploy-bbb3-20261223-000000.log") &&
        !bak("deploy-bbb2-20261222-000000.log") &&
        !bak("deploy-bbb1-20261221-000000.log"));
    check("C9 branding/repo/other files untouched",
        existsSync(path.join(app, "branding-data", "keep.txt")) &&
        existsSync(path.join(app, "repo", "keep.txt")) &&
        bak("notes.txt"));
    check("C10 logs deleted + df before/after",
        r.out.includes("deleted=") &&
        r.out.includes("disk before") &&
        r.out.includes("disk after"));
    rmSync(app, { recursive: true, force: true });
}

// --- symlink target outside keep-set refuses everything ---
{
    const app = makeApp();
    rmSync(path.join(app, "current"));
    symlinkSync(path.join(app, "releases", "20261221-000000"),
        path.join(app, "current")); // oldest = not in newest 3
    const r = run(app, ["--apply"]);
    check("C11 refuses when current not in keep-set",
        r.code !== 0 && r.out.includes("refusing"));
    check("C12 refusal deleted nothing",
        existsSync(path.join(app, "releases", "20261221-000000")) &&
        existsSync(path.join(app, "releases", "20261226-000000")) &&
        existsSync(path.join(app, "backups",
            "predeploy-aaa1-20261221-000000-full.tar.gz")));
    rmSync(app, { recursive: true, force: true });
}

// --- non-production app dir refused without test flag ---
{
    const app = makeApp();
    let code = 0;
    try {
        execFileSync("bash", [SCRIPT, "--apply", "--app-dir", app],
            { encoding: "utf8", env: { ...process.env } });
    } catch (e) { code = e.status ?? 1; }
    check("C13 refuses /tmp app dir without explicit test flag",
        code !== 0 &&
        existsSync(path.join(app, "releases", "20261221-000000")));
    rmSync(app, { recursive: true, force: true });
}

// --- deploy.sh wiring: after health OK, warn-only, flags ---
{
    const deploy = readFileSync(
        path.join(ROOT, "deploy", "deploy.sh"), "utf8");
    const healthAt = deploy.indexOf('echo "Deploy $RELEASE OK"');
    const cleanupAt = deploy.indexOf("cleanup-old-releases.sh");
    check("C14 deploy.sh runs retention after health OK",
        healthAt >= 0 && cleanupAt > healthAt);
    check("C15 cleanup failure is warn-only (deploy stays live)",
        deploy.includes("WARNING retention failed; deploy stays live"));
    check("C16 dry-run + disable env flags wired",
        deploy.includes("CLEANUP_DRY_RUN") &&
        deploy.includes("CLEANUP_DISABLE"));
    check("C17 no sudo added around cleanup",
        !/sudo[^\n]*cleanup/.test(deploy));
}

console.log(`\nStep400CleanupRetentionTest: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
