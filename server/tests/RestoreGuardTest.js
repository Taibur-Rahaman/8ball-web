// ============================================================
// RESTORE GUARD - THE REFUSAL MATRIX
// ============================================================
//
// CP202 Phase 11. The restore tool is the single most dangerous
// script in the repository: a successful run replaces an entire
// database. Its guard is therefore worth testing as carefully as
// the money code, and - because `validateRestoreArgs` and
// `isConfiguredDatabase` are PURE - the whole matrix can be
// proven without pg_restore, without a server, and without
// touching a database.
//
// That matters. It means this proof runs in any environment,
// including one where the restore rehearsal itself cannot.
//
// ---- WHAT IS BEING PROVEN ----
//
// Exactly one string may pass the production confirmation:
//
//     CONFIRM_PRODUCTION_RESTORE=YES
//
// Not "yes". Not "1". Not "true". Not "YES " with a trailing
// space. A confirmation that accepts near-misses is not a
// confirmation - it is a speed bump, and the one case it exists
// to stop is the tired operator at 3am who types what they think
// it wants.
//
// ---- NO DATABASE, NO NETWORK, NO CHILD PROCESS ----
//
// Run: node server/tests/RestoreGuardTest.js

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

const section = (t) => console.log(`\n  -- ${t} --\n`);

const REPO = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (r) => fs.readFileSync(path.join(REPO, r), "utf8");

const executable = (s) => s
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .split("\n")
    .map((l) => l.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");

console.log("\nRESTORE GUARD\n");

const {
    validateRestoreArgs,
    isConfiguredDatabase,
    parseRestoreArgs
} = await import("../../scripts/restore-database.mjs");

/** The deployment's own database, per DB_NAME. */
const PROD_ENV = Object.freeze({ DB_NAME: "pool_platform" });

const GOOD = Object.freeze({
    database: "restore_rehearsal",
    file: "./backups/pool_platform-2026-01-01.dump"
});

const ok = (args, env = PROD_ENV) =>
    validateRestoreArgs(args, env).ok;

// ============================================================
section("A. fail closed on anything missing");
// ============================================================

check("A1 no arguments at all is refused",
    !ok(undefined) && !ok(null) && !ok("string"));

check("A2 no --file is refused",
    !ok({ database: "restore_rehearsal" }));

check("A3 an empty or whitespace --file is refused",
    !ok({ ...GOOD, file: "" }) &&
    !ok({ ...GOOD, file: "   " }));

check("A4 no --database is refused - there is no default target",
    !ok({ file: GOOD.file }));

check("A5 a malformed database identifier is refused",
    ["", "  ", "1leading_digit", "has-dash", "has space",
        "has;semicolon", "has'quote", "a".repeat(64)]
        .every((database) => !ok({ ...GOOD, database })),
    "a name reaching SQL unquoted would be an injection surface");

check("A6 a well-formed scratch name IS accepted",
    ok(GOOD) &&
    ok({ ...GOOD, database: "restore_rehearsal" }) &&
    ok({ ...GOOD, database: "_scratch99" }),
    "NON-VACUITY: the validator is not simply always-false");

// ============================================================
section("B. the production guard - exactly one token passes");
// ============================================================

const againstProd = { ...GOOD, database: "pool_platform" };

check("B1 restoring over the CONFIGURED database is refused "
    + "with no confirmation at all",
    !ok(againstProd, { DB_NAME: "pool_platform" }));

// The near-misses. Each of these is something a real operator
// plausibly types.
const NEAR_MISSES = ["NO", "no", "yes", "Yes", "YeS", "1", "true",
    "TRUE", "y", "Y", "YES ", " YES", " YES ", "YES\n", "YES\t",
    "\"YES\"", "'YES'", "YESS", "AYES", "", "   "];

check("B2 every near-miss confirmation is refused",
    NEAR_MISSES.every((token) =>
        !ok(againstProd, {
            DB_NAME: "pool_platform",
            CONFIRM_PRODUCTION_RESTORE: token
        })),
    JSON.stringify(NEAR_MISSES.filter((token) =>
        ok(againstProd, {
            DB_NAME: "pool_platform",
            CONFIRM_PRODUCTION_RESTORE: token
        }))));

check("B3 ONLY the exact string \"YES\" passes the confirmation",
    ok(againstProd, {
        DB_NAME: "pool_platform",
        CONFIRM_PRODUCTION_RESTORE: "YES"
    }),
    "NON-VACUITY: if this failed, B2 would pass for the wrong "
    + "reason - the guard refusing everything");

check("B4 the refusal NAMES the database and the exact token "
    + "needed",
    (() => {
        const r = validateRestoreArgs(againstProd,
            { DB_NAME: "pool_platform" });

        return r.ok === false &&
            r.error.includes("pool_platform") &&
            r.error.includes("CONFIRM_PRODUCTION_RESTORE=YES");
    })(),
    "an operator must not have to read the source to proceed");

check("B5 the confirmation does NOT leak into unrelated restores "
    + "- a scratch target never needs it",
    ok(GOOD, { DB_NAME: "pool_platform" }) &&
    ok(GOOD, {
        DB_NAME: "pool_platform",
        CONFIRM_PRODUCTION_RESTORE: "NO"
    }));

// ============================================================
section("C. the guard follows DB_NAME, it does not hardcode");
// ============================================================

check("C1 whatever DB_NAME points at becomes the protected name",
    !ok({ ...GOOD, database: "some_other_live_db" },
        { DB_NAME: "some_other_live_db" }));

check("C2 a target that is NOT DB_NAME needs no confirmation",
    ok({ ...GOOD, database: "pool_platform" },
        { DB_NAME: "some_other_live_db" }),
    "protection follows the deployment, not a literal");

check("C3 an unset or blank DB_NAME protects nothing - and so "
    + "cannot accidentally protect everything",
    isConfiguredDatabase("pool_platform", {}) === false &&
    isConfiguredDatabase("pool_platform", { DB_NAME: "" }) === false &&
    isConfiguredDatabase("pool_platform", { DB_NAME: "   " }) === false);

check("C4 matching is exact - no prefix, suffix or case slippage",
    ["pool_platform_staging", "pool_platfor", "POOL_PLATFORM",
        "Pool_Platform"]
        .every((d) => isConfiguredDatabase(d, PROD_ENV) === false));

// ============================================================
section("D. no bypass exists");
// ============================================================

const src = executable(read("scripts/restore-database.mjs"));

check("D1 there is no --force, --yes or --no-confirm flag",
    !/--force|--yes\b|--no-confirm|--skip-confirm|--i-know/i.test(src));

check("D2 the confirmation is compared with strict equality",
    /CONFIRM_PRODUCTION_RESTORE\s*!==\s*["']YES["']/.test(src),
    "no toLowerCase, no trim, no truthiness test");

check("D3 the token is never lowercased, trimmed or coerced",
    !/CONFIRM_PRODUCTION_RESTORE[^\n]{0,80}(toLowerCase|toUpperCase|trim\(\)|Boolean|!!)/
        .test(src));

check("D4 no environment variable can disable the guard wholesale",
    !/FORCE_PRODUCTION|SKIP_SAFETY|DISABLE_SECURITY|ALLOW_PRODUCTION_RESTORE/
        .test(src));

// ============================================================
section("E. credential hygiene");
// ============================================================

check("E1 no password is placed in argv",
    !/--password|-W\b|PGPASSWORD=\$\{|password=/i.test(src),
    "argv is visible to any process listing");

check("E2 PGPASSWORD is passed through the CHILD ENVIRONMENT only",
    /PGPASSWORD/.test(src) &&
    /env\s*:\s*\{/.test(src));

check("E3 no password, secret or token value is printed",
    !/console\.log[^\n]{0,120}(PASSWORD|SECRET|TOKEN)/i.test(src));

check("E4 the script performs no outbound network I/O",
    !/\bfetch\(|axios|https?\.request\(|undici/.test(src));

check("E5 it touches no money code",
    !/WalletService|EscrowService|wallet_transactions|settlePaidWithdrawal/
        .test(src));

// ============================================================
section("F. argument parsing cannot be tricked");
// ============================================================

check("F1 parseRestoreArgs ignores unknown flags rather than "
    + "guessing",
    (() => {
        const a = parseRestoreArgs([
            "--database", "restore_rehearsal",
            "--file", "x.dump",
            "--force", "--confirm", "--production"]);

        return a.database === "restore_rehearsal" &&
            a.file === "x.dump" &&
            a.force === undefined &&
            a.confirm === undefined;
    })());

check("F2 a flag given without a value does not silently consume "
    + "the next flag",
    (() => {
        const a = parseRestoreArgs(["--database", "--file", "x.dump"]);
        // Whatever it parses, it must not end up valid.
        return !validateRestoreArgs(a, PROD_ENV).ok;
    })());

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
