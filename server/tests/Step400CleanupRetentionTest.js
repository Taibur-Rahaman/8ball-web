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
// nothing; branding-data/repo/other files untouched. Also
// pins that deploy.sh runs retention only after health OK,
// warn-only.
//
// Step494 (2027-01-01, deploy-cleanup audit): keep-set is
// built current-first by timestamp name (not mtime), so a
// rollback to an old release still prunes while preserving
// current+newest others; missing backups/ is a note, not a
// refusal; candidates holding the only .env copy, or a
// branding-data/.env symlink resolving into a candidate,
// refuse everything; deploy.sh invokes the installed
// app-root copy (release copy fallback) via bash, so a lost
// exec bit in git archive cannot silently skip retention.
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

function run(app, args, extraEnv = {}) {
    try {
        const out = execFileSync("bash",
            [SCRIPT, ...args, "--app-dir", app],
            { encoding: "utf8",
              env: { ...process.env, CLEANUP_ALLOW_TEST_ROOT: "1",
                     ...extraEnv } });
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

// --- rollback: current oldest still prunes, current kept ---
// Step494 supersedes the Step400 refuse-all pin: the
// keep-set is current first, then newest others, so a
// rollback preserves current+previous and disk still prunes.
{
    const app = makeApp();
    rmSync(path.join(app, "current"));
    symlinkSync(path.join(app, "releases", "20261221-000000"),
        path.join(app, "current")); // oldest = rollback
    writeFileSync(path.join(app, "releases",
        "20261221-000000", ".env"), "x");
    const r = run(app, ["--apply"]);
    const rel = (n) => existsSync(path.join(app, "releases", n));
    check("C11 rollback apply exits 0 (no refuse-all)",
        r.code === 0, r.out);
    check("C12 rollback keeps current + newest 2, prunes middle",
        rel("20261221-000000") && rel("20261226-000000") &&
        rel("20261225-000000") && !rel("20261224-000000") &&
        !rel("20261223-000000") && !rel("20261222-000000") &&
        existsSync(path.join(app, "releases",
            "20261221-000000", ".env")) &&
        existsSync(path.join(app, "branding-data", "keep.txt")));
    rmSync(app, { recursive: true, force: true });
}

// --- release order is timestamp name, not mtime ---
{
    const app = makeApp();
    const future = Date.now() / 1000 + 100000;
    // Touching the oldest release must not make it "newest".
    utimesSync(path.join(app, "releases", "20261221-000000"),
        future, future);
    const r = run(app, ["--apply"]);
    const rel = (n) => existsSync(path.join(app, "releases", n));
    check("C18 touched-old release still pruned by name order",
        r.code === 0 && !rel("20261221-000000") &&
        rel("20261226-000000") && rel("20261224-000000"), r.out);
    rmSync(app, { recursive: true, force: true });
}

// --- missing backups/ is a note, releases still prune ---
{
    const app = makeApp();
    rmSync(path.join(app, "backups"), { recursive: true });
    const r = run(app, ["--apply"]);
    const rel = (n) => existsSync(path.join(app, "releases", n));
    check("C19 missing backups/ noted, not a refusal",
        r.code === 0 && r.out.includes("no backups/ dir"), r.out);
    check("C20 releases prune without backups/",
        rel("20261226-000000") && rel("20261224-000000") &&
        !rel("20261221-000000"));
    rmSync(app, { recursive: true, force: true });
}

// --- candidates holding the only .env copy refuse all ---
{
    const app = makeApp(); // current = newest, no env anywhere
    writeFileSync(path.join(app, "releases",
        "20261221-000000", ".env"), "x"); // candidate-only env
    const r = run(app, ["--apply"]);
    check("C21 refuses when candidates hold the only .env",
        r.code !== 0 && r.out.includes("only .env"), r.out);
    check("C22 env refusal deleted nothing",
        existsSync(path.join(app, "releases", "20261221-000000")) &&
        existsSync(path.join(app, "releases", "20261226-000000")) &&
        existsSync(path.join(app, "backups",
            "predeploy-aaa1-20261221-000000-full.tar.gz")));
    // An app-root .env lifts the refusal (kept copy exists).
    writeFileSync(path.join(app, ".env"), "x");
    const r2 = run(app, ["--apply"]);
    check("C23 app-root .env allows pruning, itself untouched",
        r2.code === 0 &&
        !existsSync(path.join(app, "releases", "20261221-000000")) &&
        existsSync(path.join(app, ".env")), r2.out);
    rmSync(app, { recursive: true, force: true });
}

// --- branding-data symlink into a candidate refuses all ---
{
    const app = makeApp();
    rmSync(path.join(app, "branding-data"), { recursive: true });
    symlinkSync(path.join(app, "releases", "20261221-000000"),
        path.join(app, "branding-data"));
    const r = run(app, ["--apply"]);
    check("C24 refuses branding-data symlink into candidate",
        r.code !== 0 && r.out.includes("branding-data") &&
        r.out.includes("refusing"), r.out);
    check("C25 branding refusal deleted nothing",
        existsSync(path.join(app, "releases", "20261221-000000")) &&
        existsSync(path.join(app, "releases", "20261226-000000")));
    rmSync(app, { recursive: true, force: true });
}

// --- app-root .env symlink into a candidate refuses all ---
{
    const app = makeApp();
    writeFileSync(path.join(app, "releases",
        "20261226-000000", ".env"), "x"); // kept release has env
    symlinkSync(path.join(app, "releases",
        "20261221-000000", ".env"), path.join(app, ".env"));
    const r = run(app, ["--apply"]);
    check("C26 refuses .env symlink into candidate",
        r.code !== 0 && r.out.includes("refusing") &&
        existsSync(path.join(app, "releases", "20261221-000000")),
        r.out);
    rmSync(app, { recursive: true, force: true });
}

// --- keep floor: KEEP_RELEASES below 2 refuses ---
{
    const app = makeApp();
    const r = run(app, ["--apply"], { KEEP_RELEASES: "1" });
    check("C27 KEEP_RELEASES=1 refused (current+previous floor)",
        r.code !== 0 && r.out.includes("KEEP_RELEASES") &&
        existsSync(path.join(app, "releases", "20261221-000000")),
        r.out);
    rmSync(app, { recursive: true, force: true });
}

// --- non-production app dir refused without test flag ---
{
    const app = makeApp();
    let code = 0;
    const envNoFlag = { ...process.env };
    delete envNoFlag.CLEANUP_ALLOW_TEST_ROOT;
    try {
        execFileSync("bash", [SCRIPT, "--apply", "--app-dir", app],
            { encoding: "utf8", env: envNoFlag });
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
    // Step494: installed app-root copy first, release copy
    // fallback, bash-invoked — never gated on the exec bit
    // (git archive of a 100644 snapshot push loses it).
    check("C28 installed copy first, release copy fallback",
        deploy.includes(
            'CLEANUP_SCRIPT="$APP_DIR/cleanup-old-releases.sh"') &&
        deploy.includes(
            'CLEANUP_SCRIPT="$RELEASE_DIR/deploy/cleanup-old-releases.sh"'));
    check("C29 cleanup invoked via bash, existence-gated",
        deploy.includes('bash "$CLEANUP_SCRIPT"') &&
        deploy.includes('[ -f "$CLEANUP_SCRIPT" ]'));
    check("C30 no exec-bit gate on cleanup script",
        !deploy.includes('-x "$RELEASE_DIR/deploy/cleanup-old-releases.sh"') &&
        !deploy.includes('-x "$CLEANUP_SCRIPT"'));
}

console.log(`\nStep400CleanupRetentionTest: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
