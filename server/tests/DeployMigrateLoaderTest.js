import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ============================================================
// DEPLOY MIGRATE LOADER GUARD (2026-12-14)
// ============================================================
// The 14 Dec 2026 deploy of f540ab38 printed a migrate log
// ("Loaded 21 migration(s). Already applied:
// 001_initial_schema … 021_weekly_rewards") that no code in
// this repo produces: the VM-only deploy.sh ran its own old
// loader, which would silently skip migrations 022-055 and
// any future 056+. This suite pins the fix:
//   * `npm run migrate` is node database/migrate.js;
//   * that loader reads database/migrations/*.sql, sorted;
//   * the canonical deploy/deploy.sh migrates ONLY through
//     `npm run migrate` (no second loader);
//   * the chain on disk reaches at least 055.
// Proven behaviour (disposable Postgres, 14 Dec 2026):
// fresh DB -> 55 applied (000-055, 009 absent by design);
// re-run -> 0 applied (idempotent).
//
// Run: node server/tests/DeployMigrateLoaderTest.js

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

const pkg = JSON.parse(
    await readFile(path.join(ROOT, "package.json"), "utf8"));
const migrateSrc = await readFile(
    path.join(ROOT, "database", "migrate.js"), "utf8");
const deploySrc = await readFile(
    path.join(ROOT, "deploy", "deploy.sh"), "utf8");
const migrations = (await readdir(
    path.join(ROOT, "database", "migrations")))
    .filter((name) => name.endsWith(".sql"))
    .sort();

check("M1 package migrate script is the repo loader",
    pkg.scripts.migrate === "node database/migrate.js",
    pkg.scripts.migrate);
check("M2 loader reads database/migrations",
    /"migrations"/.test(migrateSrc));
check("M3 loader takes every .sql file, sorted",
    /endsWith\("\.sql"\)/.test(migrateSrc) &&
    /\.sort\(\)/.test(migrateSrc));
check("M4 loader is idempotent via schema_migrations",
    /schema_migrations/.test(migrateSrc) &&
    /already applied/.test(migrateSrc));
check("M5 deploy.sh migrates via npm run migrate",
    /^npm run migrate$/m.test(deploySrc));
check("M6 deploy.sh has no second migration loader",
    !/001_initial_schema|021_weekly_rewards/.test(
        deploySrc.replace(/^#.*$/gm, "")) &&
    !/psql[^\n]*migrations/.test(deploySrc));
check("M7 deploy.sh sources VM env before migrate",
    deploySrc.indexOf("staging.env") <
        deploySrc.search(/^npm run migrate$/m));
check("M8 chain reaches at least 055",
    migrations.length >= 55 &&
    migrations[migrations.length - 1] >= "055",
    migrations[migrations.length - 1]);
check("M9 chain starts at 000",
    migrations[0].startsWith("000_"), migrations[0]);
// M10 (2026-12-14): deploy attempt 2 of 90e06b55 failed at
// `npm run build` — the .env copy-forward ran first, landing
// an eightball:eightball 600 .env in the release, and vite's
// loadEnv (running as the deploy user) died EACCES opening
// it. The copy must stay AFTER the build.
check("M10 .env copy-forward runs after npm run build",
    deploySrc.search(/^npm run build$/m) >= 0 &&
    deploySrc.search(/^npm run build$/m) <
        deploySrc.indexOf("install -o eightball"));

console.log(`\nDeployMigrateLoaderTest: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
