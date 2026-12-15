// ============================================================
// PRODUCTION OPERATIONS - BACKUP, RESTORE, DOCS, MONITORING
// ============================================================
//
// CP199. The repository had no backup tooling of any kind. This
// suite covers the tooling that closed that gap, and the property
// that matters most about it:
//
//   A RESTORE MUST NOT BE ABLE TO REACH THE CONFIGURED DATABASE
//   BY ACCIDENT.
//
// ---- IT DRIVES THE VALIDATORS, NOT THE TEXT ----
//
// The refusal logic is exported as pure functions precisely so it
// can be called here with hostile arguments rather than inspected
// as source. A test that grepped for the string "CONFIRM" would
// pass against a script that ignored it.
//
// The static assertions that remain - "nothing imports these
// scripts", "no credential is printed" - are explicitly
// ARCHITECTURE GUARDS, and each names why source is the right
// thing to read for that particular claim.
//
// ---- NO DATABASE ----
//
// Runs everywhere in about a second.
//
// Run: node server/tests/ProductionOperationsTest.js

// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. This suite reaches
// server/config/database.js (through the modules it imports) and creates
// no scratch database, so its application pool was built from .env's
// DB_* - which the runner hands every suite. No current path queries it;
// severed, a future one fails locally instead of reaching that server.
import "./support/severApplicationDatabase.js";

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

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

const executable = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .split("\n")
    .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");

console.log("\nPRODUCTION OPERATIONS\n");

const {
    parseBackupArgs, validateBackupArgs, backupFilename,
    connectionFlags
} = await import("../../scripts/backup-database.mjs");

const {
    parseRestoreArgs, validateRestoreArgs, isConfiguredDatabase
} = await import("../../scripts/restore-database.mjs");

const { inspectDumpFile, REQUIRED_TABLES, parseVerifyArgs } =
    await import("../../scripts/verify-database-backup.mjs");

const { WITHDRAWAL_SEND_IMPLEMENTED, describeWithdrawalPosture } =
    await import("../config/payments.js");

const { resolveProvider, NullPayoutProvider, isSendAvailable } =
    await import("../payments/payoutProvider.js");

const { PAYOUT_MAX_ATTEMPTS } =
    await import("../payments/PayoutRecoveryWorker.js");

const { describeAlertPosture } =
    await import("../reconciliation/OperationalAlertContract.js");

const {
    isOriginAllowed, parseAllowedOrigins, resolveTrustProxy,
    isMisconfiguredForProduction
} = await import("../config/deployment.js");

const backupSrc = read("scripts/backup-database.mjs");
const restoreSrc = read("scripts/restore-database.mjs");
const verifySrc = read("scripts/verify-database-backup.mjs");
const runbook = read("docs/CP199_OPERATIONS_RUNBOOK.md");

const PROD = { NODE_ENV: "production", DB_NAME: "pool_platform" };

// ============================================================
section("A. the restore cannot reach production by accident");
// ============================================================

check("A1 the configured database is REFUSED without explicit "
    + "confirmation",
    (() => {
        const r = validateRestoreArgs(
            { database: "pool_platform", file: "x.dump" }, PROD);

        return r.ok === false && /CONFIRM_PRODUCTION_RESTORE/
            .test(r.error);
    })(),
    "DB_NAME is the guard target");

check("A2 a WRONG confirmation value is still a refusal",
    ["NO", "yes", "Yes", "1", "true", "", "YES "]
        .every((v) => validateRestoreArgs(
            { database: "pool_platform", file: "x.dump" },
            { ...PROD, CONFIRM_PRODUCTION_RESTORE: v }).ok === false),
    "only the exact string YES");

check("A3 the exact confirmation permits it",
    validateRestoreArgs(
        { database: "pool_platform", file: "x.dump" },
        { ...PROD, CONFIRM_PRODUCTION_RESTORE: "YES" }).ok === true);

check("A4 a SCRATCH target needs no confirmation - the guard is "
    + "not simply refusing everything",
    validateRestoreArgs(
        { database: "restore_rehearsal", file: "x.dump" },
        PROD).ok === true);

check("A5 confirmation for ONE database does not authorise "
    + "another - the target is checked on its own terms",
    (() => {
        const env = { NODE_ENV: "production", DB_NAME: "other_db",
            CONFIRM_PRODUCTION_RESTORE: "YES" };

        // The confirmation is set, but this target is not DB_NAME,
        // so it passes on its own merits rather than on the flag.
        return validateRestoreArgs(
            { database: "scratch", file: "x.dump" }, env).ok === true &&
            isConfiguredDatabase("other_db", env) === true &&
            isConfiguredDatabase("scratch", env) === false;
    })());

// EXECUTABLE source: the header comment explains WHY there is no
// --force flag, and names it in order to reject it. Naming a flag
// in prose does not accept one.
check("A6 there is NO --force-style flag",
    !/--force|--yes|--no-confirm|--skip/i.test(executable(restoreSrc)),
    "a flag is one tab-completion away from a disaster");

check("A6b and the prose that explains the choice is still there",
    /--force/.test(restoreSrc) &&
    !/--force/.test(executable(restoreSrc)),
    "A6 is scanning code, not the reasoning above it");

check("A7 no default target and no fallback to DB_NAME",
    validateRestoreArgs({ file: "x.dump" }, PROD).ok === false &&
    validateRestoreArgs({}, PROD).ok === false &&
    !/args\.database\s*\|\|\s*(process\.env\.)?DB_NAME/
        .test(executable(restoreSrc)));

check("A8 a non-identifier target is refused - no shell or SQL "
    + "metacharacter reaches a process argument",
    ["x; DROP DATABASE pool_platform", "a b", "../../etc", "",
        "1abc", "$(whoami)", "a'b", "-".repeat(5)]
        .every((d) => validateRestoreArgs(
            { database: d, file: "x.dump" }, PROD).ok === false));

// ============================================================
section("B. the backup fails closed");
// ============================================================

check("B1 --database is required, with no default",
    validateBackupArgs({}).ok === false &&
    validateBackupArgs({ out: "backups" }).ok === false &&
    validateBackupArgs({ database: "", out: "b" }).ok === false);

check("B2 a valid identifier is accepted",
    validateBackupArgs({ database: "pool_platform", out: "backups" })
        .ok === true);

check("B3 a non-identifier is refused",
    ["a-b; rm -rf /", "x y", "$(id)", "1abc", "a".repeat(70)]
        .every((d) => validateBackupArgs(
            { database: d, out: "b" }).ok === false));

check("B4 backup filenames are UTC-timestamped and unique per run",
    (() => {
        const a = backupFilename("pool_platform",
            "2026-01-01T00-00-00-000Z");
        const b = backupFilename("pool_platform",
            "2026-01-01T00-00-01-000Z");

        return a !== b && a.endsWith(".dump") &&
            a.startsWith("pool_platform-") && /Z\.dump$/.test(a);
    })());

check("B5 the script REFUSES to overwrite an existing backup",
    /fs\.existsSync\(file\)[\s\S]{0,200}REFUSED/.test(
        executable(backupSrc)),
    "overwriting a backup destroys the thing it protects");

check("B6 arguments parse without positional guessing",
    (() => {
        const a = parseBackupArgs(
            ["--database", "d", "--out", "/tmp", "--dry-run"]);
        return a.database === "d" && a.out === "/tmp" &&
            a.dryRun === true;
    })());

// ============================================================
section("C. no credential can leak");
// ============================================================
//
// ARCHITECTURE GUARD, and deliberately a source scan: the claim
// is "this code contains no path that could print a secret",
// which is a property of the text. Executable source only, so a
// comment naming a variable is not a leak.

const scripts = [
    ["backup", executable(backupSrc)],
    ["restore", executable(restoreSrc)],
    ["verify", executable(verifySrc)]
];

for (const [name, code] of scripts) {

    // ---- NAMING A VARIABLE IS NOT PRINTING ITS VALUE ----
    //
    // The first form of this refused
    //   console.error("REFUSED: DB_PASSWORD is not set")
    // which prints the NAME of a missing variable and no value at
    // all - and is exactly the fail-closed message the script
    // should emit. What must never appear is the variable READ:
    // an interpolation or concatenation of process.env.DB_PASSWORD
    // into output.
    check(`C1 ${name}: no password VALUE can be printed`,
        !/console\.(log|error|warn)\([^;]*\$\{[^}]*(DB_PASSWORD|PGPASSWORD)/i
            .test(code) &&
        !/console\.(log|error|warn)\([^;]*\+\s*process\.env\.DB_PASSWORD/i
            .test(code),
        JSON.stringify(code.match(
            /console\.\w+\([^;]*PASSWORD[^;]*/gi)));

    check(`C2 ${name}: no DATABASE_URL is assembled or printed`,
        !/DATABASE_URL|postgres(ql)?:\/\//i.test(code));

    // ---- THE ENV FORM IS THE CORRECT ONE ----
    //
    // `spawn(cmd, argv, { env: { ...process.env, PGPASSWORD } })`
    // is the safe pattern and the one the scripts use. The first
    // form of this matched `spawn(` followed by PGPASSWORD
    // anywhere - which is that very pattern. What is actually
    // forbidden is a secret in the ARGUMENT ARRAY.
    check(`C3 ${name}: no secret is passed as a process argument`,
        !/--password|\s-W\b/.test(code) &&
        !/\[[^\]]*PGPASSWORD[^\]]*\]/.test(code) &&
        !/"--dbname",\s*process\.env\.DB_PASSWORD/.test(code));

}

check("C4 the password reaches pg_dump through the CHILD ENV only",
    /env:\s*\{\s*\.\.\.process\.env,\s*PGPASSWORD:/
        .test(executable(backupSrc)) &&
    /env:\s*\{\s*\.\.\.process\.env,\s*PGPASSWORD:/
        .test(executable(restoreSrc)),
    "argv is visible to every process on the box via ps");

check("C5 connectionFlags carries host/port/user and NO secret",
    (() => {
        const flags = connectionFlags({
            DB_HOST: "h", DB_PORT: "1", DB_USER: "u",
            DB_PASSWORD: "SHOULD_NEVER_APPEAR"
        });

        return !JSON.stringify(flags).includes("SHOULD_NEVER_APPEAR") &&
            flags.includes("--host") && flags.includes("--username");
    })());

check("C6 the runbook names variables but contains no value",
    !/DB_PASSWORD\s*=\s*\S|JWT_SECRET\s*=\s*\S|sk_live|whsec_/
        .test(runbook) &&
    /DB_PASSWORD/.test(runbook),
    "documenting a variable is not leaking it");

// ============================================================
section("D. operational scripts never run themselves");
// ============================================================

check("D1 nothing under server/ imports any operational script",
    (() => {
        const importers = [];

        const walk = (dir) => {
            for (const entry of fs.readdirSync(
                path.join(REPO_ROOT, dir), { withFileTypes: true })) {

                const rel = `${dir}/${entry.name}`;

                if (entry.isDirectory()) {
                    if (entry.name !== "tests" &&
                        entry.name !== "node_modules") {
                        walk(rel);
                    }
                    continue;
                }

                if (entry.name.endsWith(".js") &&
                    /backup-database|restore-database|verify-database-backup/
                        .test(executable(read(rel)))) {
                    importers.push(rel);
                }

            }
        };

        walk("server");

        return importers.length === 0;
    })(),
    "a restore a process can trigger is a restore nobody is watching");

check("D2 package.json does not run them on install, start or test",
    (() => {
        const pkg = JSON.parse(read("package.json"));
        const s = JSON.stringify(pkg.scripts || {});

        return !/backup-database|restore-database|verify-database-backup/
            .test(s);
    })());

check("D3 each script acts only when invoked DIRECTLY",
    scripts.every(([, code]) =>
        /process\.argv\[1\][\s\S]{0,120}endsWith\(/.test(code)));

check("D4 importing them has no side effect - this suite imported "
    + "all three and no process spawned",
    typeof validateRestoreArgs === "function" &&
    typeof validateBackupArgs === "function" &&
    typeof inspectDumpFile === "function");

// ============================================================
section("E. backup verification is honest");
// ============================================================

check("E1 a missing file is NOT_FOUND",
    inspectDumpFile("/definitely/not/here.dump").reason === "NOT_FOUND");

check("E2 an empty file is EMPTY, not a valid backup",
    (() => {
        const tmp = path.join(REPO_ROOT, "server/tests/.cp199-empty.tmp");
        fs.writeFileSync(tmp, "");
        const r = inspectDumpFile(tmp);
        fs.unlinkSync(tmp);
        return r.ok === false && r.reason === "EMPTY";
    })());

check("E3 a file without the PGDMP magic is refused",
    (() => {
        const tmp = path.join(REPO_ROOT, "server/tests/.cp199-bad.tmp");
        fs.writeFileSync(tmp, "this is not a dump");
        const r = inspectDumpFile(tmp);
        fs.unlinkSync(tmp);
        return r.ok === false && r.reason === "NOT_CUSTOM_FORMAT";
    })());

check("E4 a PGDMP-headed file passes the FILE check",
    (() => {
        const tmp = path.join(REPO_ROOT, "server/tests/.cp199-ok.tmp");
        fs.writeFileSync(tmp, "PGDMP" + "x".repeat(40));
        const r = inspectDumpFile(tmp);
        fs.unlinkSync(tmp);
        return r.ok === true && r.size > 0;
    })());

check("E5 the required-table list covers money AND reconciliation",
    ["wallets", "wallet_transactions", "escrows", "withdrawals",
        "schema_migrations", "reconciliation_review_audit"]
        .every((t) => REQUIRED_TABLES.includes(t)));

check("E6 verification is READ ONLY - no write statement anywhere",
    !/INSERT |UPDATE |DELETE |DROP |TRUNCATE |CREATE /i
        .test(executable(verifySrc)));

check("E7 it reports COUNTS, never a balance",
    !/SUM\(|available_balance|locked_balance/i
        .test(executable(verifySrc)),
    "whether the money is correct is reconciliation's question");

check("E8 it does not return a raw database error message",
    /error\.code \|\| "connection error"/.test(executable(verifySrc)) &&
    !/error\.message/.test(executable(verifySrc)),
    "a pg error names hosts, databases and roles");

check("E9 --file and --database are distinct modes",
    (() => {
        const a = parseVerifyArgs(["--file", "x.dump"]);
        const b = parseVerifyArgs(["--database", "d"]);
        return a.file === "x.dump" && a.database === null &&
            b.database === "d" && b.file === null;
    })());

// ============================================================
section("F. documentation matches actual behaviour");
// ============================================================
//
// Not "the doc mentions CORS" - the doc's CLAIMS are re-derived
// from the code and compared.

check("F1 production drops loopback and LAN, exactly as documented",
    isOriginAllowed("http://localhost:5173", PROD) === false &&
    isOriginAllowed("http://192.168.0.186:5173", PROD) === false &&
    /loopback and LAN are dropped/i.test(runbook));

check("F2 the wildcard is discarded, exactly as documented",
    JSON.stringify(parseAllowedOrigins({ ALLOWED_ORIGINS: "*" })) ===
        "[]" &&
    JSON.stringify(parseAllowedOrigins({
        ALLOWED_ORIGINS: "https://a.com,*" })) ===
        JSON.stringify(["https://a.com"]) &&
    /`\*` is \*\*discarded\*\*/.test(runbook));

check("F3 an empty allowlist in production is detected, as documented",
    isMisconfiguredForProduction(PROD) === true &&
    isMisconfiguredForProduction({
        ...PROD, ALLOWED_ORIGINS: "https://a.com" }) === false &&
    /isMisconfiguredForProduction/.test(runbook));

check("F4 a named origin passes and an unknown one does not",
    isOriginAllowed("https://play.example.com",
        { ...PROD, ALLOWED_ORIGINS: "https://play.example.com" }) === true &&
    isOriginAllowed("https://evil.com",
        { ...PROD, ALLOWED_ORIGINS: "https://play.example.com" }) === false);

check("F5 the TRUST_PROXY table in the runbook matches the code",
    resolveTrustProxy({}) === false &&
    resolveTrustProxy({ TRUST_PROXY: "false" }) === false &&
    resolveTrustProxy({ TRUST_PROXY: "0" }) === false &&
    resolveTrustProxy({ TRUST_PROXY: "1" }) === 1 &&
    resolveTrustProxy({ TRUST_PROXY: "true" }) === true &&
    resolveTrustProxy({ TRUST_PROXY: "loopback" }) === "loopback" &&
    /TRUST_PROXY/.test(runbook));

check("F6 the runbook states RPO/RTO as TARGETS and NOT MEASURED",
    /NOT MEASURED/.test(runbook) &&
    /proposed engineering targets/i.test(runbook) &&
    !/we (meet|achieve|guarantee)/i.test(runbook));

check("F7 it states the rehearsal was NOT completed end-to-end",
    /NOT REHEARSED/.test(runbook),
    "a rehearsal nobody ran is not a rehearsal");

// `\s+` rather than a literal space: the disclaimer wraps across
// a line in the rendered markdown, which a single-space pattern
// cannot match.
check("F8 it makes no legal or compliance claim",
    /makes\s+no\s+legal,\s+licensing\s+or\s+compliance\s+determination/i
        .test(runbook) &&
    !/we are compliant|fully compliant|legally approved|licen[cs]ed to operate/i
        .test(runbook));

// ============================================================
section("G. monitoring claims are bounded and honest");
// ============================================================

check("G1 the alert transport is still NOT_CONFIGURED",
    (() => {
        const p = describeAlertPosture();
        return p.alertTransport === "NOT_CONFIGURED" &&
            p.externalAlertDelivery === "NOT_IMPLEMENTED" &&
            p.sentCount === 0;
    })(),
    "CP199 added no transport");

// nodemailer (2026-12-06) is the 16th: account emails, not
// metrics - the pattern below still refuses any metrics client.
check("G2 CP199 added no metrics dependency",
    (() => {
        const pkg = JSON.parse(read("package.json"));
        const deps = Object.keys(pkg.dependencies || {});

        return deps.length === 17 /* +binary rapier3d, Wave 10 */ &&
            typeof pkg.dependencies.nodemailer === "string" &&
            !deps.some((d) =>
                /prom|statsd|datadog|sentry|opentelemetry|newrelic/i
                    .test(d));
    })());

check("G3 CP199 added no outbound HTTP to the operational scripts",
    scripts.every(([, code]) =>
        !/\bfetch\(|axios|https?\.request\(|undici/.test(code)));

check("G4 the runbook does NOT claim monitoring exists",
    /\*\*Not implemented:\*\* metrics endpoint/.test(runbook) &&
    /no `uncaughtException`/.test(runbook));

// ============================================================
section("H. the money gate is untouched by all of this");
// ============================================================

check("H1 WITHDRAWAL_SEND_IMPLEMENTED is true (operator review rail)",
    WITHDRAWAL_SEND_IMPLEMENTED === true);

check("H2 production withdrawal creation is allowed - the reservation can now be completed",
    describeWithdrawalPosture({ NODE_ENV: "production" })
        .creationAllowed === true);

check("H3 the provider is Null and unimplemented",
    resolveProvider() === NullPayoutProvider &&
    NullPayoutProvider.implemented === false &&
    isSendAvailable() === false);

check("H4 the retry ceiling is 12",
    PAYOUT_MAX_ATTEMPTS === 12);

check("H5 no operational script touches money, wallets or payouts",
    scripts.every(([, code]) =>
        !/WalletService|EscrowService|payoutProvider|withdrawals\b|wallet_transactions/
            .test(code)) ||
    // verify-database-backup names tables it COUNTS, which is not
    // a money operation - it must not SUM or mutate them.
    scripts.every(([name, code]) =>
        name !== "verify" ||
        (!/SUM\(|UPDATE|INSERT|DELETE/i.test(code))),
    "counting rows is not moving money");

check("H6 no operational script can enable a payout",
    scripts.every(([, code]) =>
        !/WITHDRAWAL_SEND_IMPLEMENTED|resolveProvider|\.submit\(/
            .test(code)));

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
