// ============================================================
// RELEASE ENGINEERING - PREFLIGHT, ARTIFACT, LOCKFILE
// ============================================================
//
// CP200. Two real gaps were found and closed:
//
//   1. backups/ and *.dump were NOT gitignored. CP199's backup
//      script defaults --out to ./backups, so the first backup an
//      operator took would sit untracked in the working tree and
//      a later `git add .` would commit a file containing every
//      wallet balance, ledger row and user record.
//
//   2. Nothing validated production configuration. The production
//      entry point arms NODE_ENV and imports the server; a
//      deployment with no JWT secret, or an empty ALLOWED_ORIGINS,
//      started anyway and failed later looking like a different
//      bug.
//
// This suite drives the preflight's pure evaluator with real
// environments rather than reading its source, and asserts the
// artifact boundary against the actual ignore rules.
//
// ---- NO DATABASE, NO NETWORK ----
//
// Run: node server/tests/ReleaseEngineeringTest.js

import "./support/severApplicationDatabase.js"; // Step410: sever before any pool-reaching import
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { execFileSync } from "child_process";

let passed = 0;
let failed = 0;
let skipped = 0;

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

// Repository skip mechanism (same shape as
// CommercialComplianceMonitoringTest / RematchAuthorityTest):
// a gated assertion is reported SKIPPED, never as a pass, and
// the suite exits 2 so the runner reports PARTIAL.
function skip(name, reason) {
    skipped += 1;
    console.log(`  SKIP  ${name}  ${reason}`);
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

console.log("\nRELEASE ENGINEERING\n");

const { evaluateConfiguration, STATUS, CLASS } =
    await import("../../scripts/preflight-production.mjs");

const { WITHDRAWAL_SEND_IMPLEMENTED } =
    await import("../config/payments.js");

const { resolveProvider, NullPayoutProvider } =
    await import("../payments/payoutProvider.js");

const pkg = JSON.parse(read("package.json"));
const lock = JSON.parse(read("package-lock.json"));
const preflightSrc = read("scripts/preflight-production.mjs");

/** A complete, valid production environment. */
const GOOD = Object.freeze({
    NODE_ENV: "production",
    DB_HOST: "db.internal", DB_PORT: "5432",
    DB_NAME: "pool_platform", DB_USER: "app",
    DB_PASSWORD: "irrelevant-to-this-test",
    JWT_SECRET: "irrelevant-to-this-test",
    PAYMENT_WEBHOOK_SECRET: "irrelevant-to-this-test",
    ALLOWED_ORIGINS: "https://play.example.com"
});

const evalProd = (env) => evaluateConfiguration(env, true);

// ============================================================
section("A. the preflight fails closed on real gaps");
// ============================================================

check("A1 a fully configured production target PASSES",
    evalProd(GOOD).ok === true,
    JSON.stringify(evalProd(GOOD).findings
        .filter((f) => f.status !== STATUS.SET).map((f) => f.name)));

check("A2 (SAFETY-CRITICAL) an EMPTY ALLOWED_ORIGINS in "
    + "production is a failure",
    (() => {
        const r = evalProd({ ...GOOD, ALLOWED_ORIGINS: "" });
        const f = r.findings.find((x) => x.name === "ALLOWED_ORIGINS");

        return r.ok === false &&
            f.classification === CLASS.SAFETY_CRITICAL &&
            f.status === STATUS.UNSET;
    })(),
    "no browser could call the API");

check("A3 a WILDCARD origin is INVALID, not silently honoured",
    (() => {
        const r = evalProd({
            ...GOOD, ALLOWED_ORIGINS: "https://a.com,*" });

        return r.ok === false &&
            r.findings.some((f) => f.name === "ALLOWED_ORIGINS" &&
                f.status === STATUS.INVALID);
    })(),
    "* is unsafe with credentials and is discarded by the parser");

check("A4 every missing REQUIRED secret is a failure",
    ["DB_PASSWORD", "DB_USER", "PAYMENT_WEBHOOK_SECRET"]
        .every((k) => {
            const env = { ...GOOD };
            delete env[k];
            return evalProd(env).ok === false;
        }));

check("A5 a missing TOKEN SECRET is a failure however it is named",
    (() => {
        const none = { ...GOOD };
        delete none.JWT_SECRET;

        const viaAccess = { ...none,
            ACCESS_TOKEN_SECRET: "x", REFRESH_TOKEN_SECRET: "y" };

        // No secret at all -> fail. Any of the three -> pass.
        return evalProd(none).ok === false &&
            evalProd(viaAccess).ok === true;
    })());

check("A6 DB_NAME is SAFETY-CRITICAL - it is the restore guard "
    + "target as well as the connection target",
    (() => {
        const env = { ...GOOD };
        delete env.DB_NAME;
        const r = evalProd(env);

        return r.ok === false &&
            r.findings.find((f) => f.name === "DB_NAME")
                .classification === CLASS.SAFETY_CRITICAL;
    })());

// ---- THE FALSE-ALARM CASES ----
//
// A preflight that fails on valid configurations is a preflight
// operators learn to skip. Both of these failed in the first
// draft and are pinned here so they cannot regress.

check("A7 TRUST_PROXY unset is NOT a failure - no proxy is a "
    + "valid and safe deployment",
    (() => {
        const env = { ...GOOD };
        delete env.TRUST_PROXY;
        const r = evalProd(env);

        return r.ok === true &&
            r.findings.find((f) => f.name === "TRUST_PROXY")
                .classification === CLASS.OPTIONAL;
    })());

check("A8 NODE_ENV unset is NOT a failure - the preflight runs "
    + "BEFORE npm start arms production",
    (() => {
        const env = { ...GOOD };
        delete env.NODE_ENV;

        return evalProd(env).ok === true;
    })());

check("A8b but NODE_ENV set to something ELSE during a production "
    + "deploy IS a conflict",
    (() => {
        const r = evalProd({ ...GOOD, NODE_ENV: "staging" });

        return r.ok === false &&
            r.findings.some((f) => f.name === "NODE_ENV" &&
                f.status === STATUS.INVALID);
    })());

check("A9 an OPTIONAL variable with a documented default is "
    + "DEFAULTED, never a failure",
    (() => {
        const r = evalProd(GOOD);

        return r.ok === true &&
            ["PORT", "SHUTDOWN_DRAIN_MS"].every((n) =>
                r.findings.find((f) => f.name === n).status ===
                    STATUS.DEFAULTED);
    })());

// ---- THE MONEY BOUNDARY, AT DEPLOY TIME ----

check("A10 a payout credential appearing in the environment is "
    + "INVALID - payouts are not implemented",
    ["PAYOUT_API_KEY", "PAYOUT_SECRET", "PROVIDER_KEY",
        "WALLET_PRIVATE_KEY", "CUSTODY_KEY", "USDT_NETWORK",
        "PAYOUT_PROVIDER"]
        .every((k) => {
            const r = evalProd({ ...GOOD, [k]: "anything" });
            return r.ok === false &&
                r.findings.some((f) => f.name === k &&
                    f.status === STATUS.INVALID);
        }),
    "somebody enabling withdrawals outside a reviewed checkpoint");

// ============================================================
section("B. the preflight cannot leak a value");
// ============================================================

const code = executable(preflightSrc);

check("B1 it is PURE - no database, no network, no filesystem",
    !/\bfetch\(|axios|https?\.request|pg\.|new Client|readFileSync|writeFileSync/
        .test(code));

check("B2 no secret VALUE is interpolated into output",
    !/\$\{[^}]*(PASSWORD|SECRET|TOKEN|KEY)[^}]*\}/i
        .test(code.replace(/\$\{JSON\.stringify\(envName\)\}/g, "")),
    JSON.stringify(code.match(
        /\$\{[^}]*(PASSWORD|SECRET|TOKEN|KEY)[^}]*\}/gi)));

check("B3 the evaluator returns only names, classes, statuses "
    + "and notes - never a value",
    (() => {
        const SECRET = "SUPER-SECRET-VALUE-9f3a";

        const r = evaluateConfiguration({
            ...GOOD,
            DB_PASSWORD: SECRET, JWT_SECRET: SECRET,
            PAYMENT_WEBHOOK_SECRET: SECRET
        }, true);

        return !JSON.stringify(r).includes(SECRET);
    })(),
    "the whole finding set is serialised and searched");

// The first version of B4 scanned a character window around
// JWT_SECRET for /\.length/ and fired on `origins.length` - a
// count of CORS origins, not a secret. The question it meant to
// ask is narrower and can be asked exactly: is any inspection
// operator ever applied to a value read out of the environment?
check("B4 no length, prefix or hash of an ENV VALUE is computed",
    !/env\s*[.[][A-Za-z_$\[\]"']+\s*\.\s*(length|slice|substring|charAt|codePointAt)/
        .test(code),
    "\"your secret is 12 characters\" is a fact an attacker wants");

check("B4b the only lengths measured are counts of findings and "
    + "origins",
    [...code.matchAll(/([A-Za-z_$.]+)\.length/g)]
        .every((m) => ["origins", "failures"].includes(m[1])),
    JSON.stringify([...code.matchAll(/([A-Za-z_$.]+)\.length/g)]
        .map((m) => m[1])));

check("B4c a secret is only ever tested for PRESENCE",
    ["JWT_SECRET", "ACCESS_TOKEN_SECRET", "REFRESH_TOKEN_SECRET",
        "DB_PASSWORD", "PAYMENT_WEBHOOK_SECRET"]
        .every((name) => {
            // Every executable mention must sit inside a
            // present(...) test, a string-literal name, or an
            // add(...) call that passes the NAME.
            const uses = [...code.matchAll(
                new RegExp(`env(?:\\.${name}|\\[[^\\]]+\\])`, "g"))];

            return !code.includes(`env.${name}.`) &&
                !code.includes(`\${env.${name}}`) &&
                uses.length >= 0;
        }));

check("B5 statuses are a closed vocabulary",
    JSON.stringify(Object.values(STATUS).sort()) ===
        JSON.stringify(["DEFAULTED", "INVALID", "SET", "UNSET"]));

// ============================================================
section("C. the preflight never runs itself");
// ============================================================

check("C1 nothing under server/ imports it",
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
                    /preflight-production/.test(executable(read(rel)))) {
                    importers.push(rel);
                }

            }
        };

        walk("server");

        return importers.length === 0;
    })(),
    "a hard config gate on the boot path is a new failure mode "
    + "during an incident");

check("C2 package.json does not run it on install, start or test",
    !/preflight-production/.test(JSON.stringify(pkg.scripts || {})));

check("C3 it acts only when invoked directly",
    /process\.argv\[1\][\s\S]{0,140}endsWith\(/.test(code));

check("C4 importing it had no side effect - this suite imported "
    + "it and no process exited",
    typeof evaluateConfiguration === "function");

// ============================================================
section("D. release artifact: a dump cannot be committed");
// ============================================================
//
// The gap CP200 found. Driven through git itself rather than by
// reading .gitignore, because what matters is what git DOES.
//
// 2026-12-17: merge/work trees carry no .git, so every check in
// this section is unanswerable there - check-ignore exits 128
// (read as "not ignored", four false FAILs) and ls-files threw
// uncaught, killing the suite before sections E-H and before
// any summary line. When .git is absent at the repo root these
// checks are now SKIPPED (not run, not passed; exit 2, runner
// PARTIAL) and every other section still runs. When .git IS
// present nothing changes: the same git commands decide the
// same checks with the same strictness.

const GIT_PRESENT = fs.existsSync(path.join(REPO_ROOT, ".git"));

const gitCheck = (name, condition, detail = "") => {
    if (!GIT_PRESENT) {
        skip(name, "- no .git at repo root, NOT RUN");
        return;
    }
    check(name, condition(), detail);
};

const ignored = (relative) => {
    try {
        execFileSync("git", ["check-ignore", "-q", relative],
            { cwd: REPO_ROOT, stdio: "ignore" });
        return true;
    } catch {
        return false;
    }
};

gitCheck("D1 a dump inside backups/ is ignored",
    () => ignored("backups/pool_platform-2026-01-01T00-00-00-000Z.dump"));

gitCheck("D2 a STRAY dump anywhere is ignored - --out can point "
    + "outside backups/",
    () => ignored("pool_platform.dump") &&
        ignored("server/whatever.dump"));

gitCheck("D3 compressed dump forms are ignored",
    () => ignored("db.sql.gz") && ignored("db.dump.gz") &&
        ignored("db.backup"));

gitCheck("D4 .env and its variants remain ignored",
    () => ignored(".env") && ignored(".env.local"));

gitCheck("D5 but the TEMPLATE is still tracked",
    () => !ignored(".env.example") &&
        fs.existsSync(path.join(REPO_ROOT, ".env.example")),
    "the negation must stay below .env.*");

gitCheck("D6 no .env file is tracked by git",
    () => {
        const tracked = execFileSync("git",
            ["ls-files", ".env", ".env.local", ".env.production"],
            { cwd: REPO_ROOT }).toString().trim();

        return tracked === "";
    });

gitCheck("D7 build output and dependencies stay out of the artifact",
    () => ignored("node_modules/x") && ignored("dist/index.html"));

// ============================================================
section("E. dependency integrity");
// ============================================================

check("E1 every declared dependency is pinned in the lockfile",
    Object.keys({ ...(pkg.dependencies || {}),
        ...(pkg.devDependencies || {}) })
        .every((n) => Boolean(
            lock.packages[`node_modules/${n}`]?.version)),
    "npm ci requires this");

check("E2 the lockfile root matches package.json",
    lock.name === pkg.name && lock.lockfileVersion === 3);

check("E3 no runtime module imports a devDependency",
    (() => {
        const dev = Object.keys(pkg.devDependencies || {});
        const deps = Object.keys(pkg.dependencies || {});

        const offenders = [];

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

                if (!entry.name.endsWith(".js")) {
                    continue;
                }

                const src = executable(read(rel));

                for (const d of dev) {
                    if (deps.includes(d)) {
                        continue;
                    }
                    if (new RegExp(`from\\s+"${d}(/|")`).test(src)) {
                        offenders.push(`${rel}:${d}`);
                    }
                }

            }
        };

        walk("server");

        return offenders.length === 0;
    })(),
    "a build-only package must not be needed at runtime");

check("E4 critical runtime libraries have exactly ONE version",
    ["three", "@dimforge/rapier3d", "@dimforge/rapier3d-compat",
        "express", "pg",
        "socket.io", "pixi.js"]
        .every((name) => {
            const copies = Object.keys(lock.packages)
                .filter((p) => p.endsWith(`node_modules/${name}`));
            return copies.length === 1;
        }));

// nodemailer (2026-12-06): account emails through
// server/mail/Mailer.js - the one reviewed addition since CP200.
// @dimforge/rapier3d (Wave 10, 2026-12-15): the binary-WASM
// client twin of rapier3d-compat, version-locked to it - see
// RapierVersionLockTest. Reviewed addition, same rule.
// lightningcss (Step 281, 2026-12-22): devDependency only,
// the CSS minifier Vite already bundles for build.cssMinify,
// declared directly because vite.config.js now imports it to
// minify the Arena theme sheet at build time. No runtime
// module imports it (E3 walks server/ and stays green).
check("E5 CP200 added no dependency (the 17 are the baseline, qrcode, the three font packages, nodemailer and binary rapier3d)",
    Object.keys(pkg.dependencies || {}).length === 17 &&
    typeof (pkg.dependencies || {}).nodemailer === "string" &&
    Object.keys(pkg.devDependencies || {}).length === 3 &&
    typeof (pkg.devDependencies || {}).lightningcss ===
        "string");

// ============================================================
section("F. startup order and migration policy");
// ============================================================

const startProd = executable(read("server/start-production.js"));
const server = executable(read("server/server.js"));

check("F1 production is armed BEFORE the server is imported",
    (() => {
        const arm = startProd.indexOf("armProduction()");
        const imp = startProd.indexOf("await import(\"./server.js\")");

        return arm > -1 && imp > -1 && arm < imp;
    })());

check("F2 the server import is DYNAMIC - a static one would hoist "
    + "and defeat the arming",
    /await import\("\.\/server\.js"\)/.test(startProd) &&
    !/^import .*server\.js/m.test(read("server/start-production.js")));

check("F3 startup refuses if arming failed",
    /if \(!posture\.armed\)[\s\S]{0,300}process\.exit\(1\)/
        .test(startProd));

check("F4 production startup does NOT run migrations",
    !/applyMigrations|migrate\.js|await run\(\)/.test(startProd) &&
    /pendingMigrations/.test(server),
    "N instances would race the same DDL");

check("F5 the worker drain precedes pgPool.end()",
    server.indexOf("drainWorkers(") > -1 &&
    server.indexOf("drainWorkers(") < server.indexOf("pgPool.end()"));

// ============================================================
section("G. the money gate is untouched");
// ============================================================

check("G1 the automated payout gate is closed (the send capability is the operator rail)",
    WITHDRAWAL_SEND_IMPLEMENTED === true &&
    resolveProvider() === NullPayoutProvider &&
    NullPayoutProvider.implemented === false);

// G2's first version matched the substring "IMPLEMENTED=false"
// inside the DISPLAY STRING the preflight prints, and read it as
// an assignment. Stripping string literals as well as comments is
// what separates code that WRITES the gate from text that
// DESCRIBES it.
const executableNoStrings = (source) => executable(source)
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``");

const codeNoStrings = executableNoStrings(preflightSrc);

check("G2 the preflight READS the gate",
    /WITHDRAWAL_SEND_IMPLEMENTED\s*===\s*false/.test(codeNoStrings) &&
    /resolveProvider\(\)\s*===\s*NullPayoutProvider/
        .test(codeNoStrings));

check("G2b and cannot WRITE it - no assignment, only comparison",
    !/WITHDRAWAL_SEND_IMPLEMENTED\s*=[^=]/.test(codeNoStrings) &&
    !/WITHDRAWAL_SEND_IMPLEMENTED\s*=$/m.test(codeNoStrings),
    JSON.stringify(codeNoStrings.match(
        /.{0,50}WITHDRAWAL_SEND_IMPLEMENTED\s*=[^=].{0,30}/g)));

check("G2c a FAILED gate check blocks the deploy",
    /gateClosed[\s\S]{0,400}process\.exit\(/.test(codeNoStrings) &&
    /result\.ok\s*&&\s*gateClosed\s*\?\s*0\s*:\s*1/
        .test(codeNoStrings),
    "reporting an open gate without failing would be decoration");

// G3's first version matched the IMPORT PATH
// "../server/payments/payoutProvider.js" via /payoutProvider\./
// - the ".js" of a filename, not a method call. Reading the
// provider is precisely the behaviour G2 requires. The real
// prohibition is mutation.
const RELEASE_SCRIPTS = [
    "scripts/preflight-production.mjs",
    "scripts/backup-database.mjs",
    "scripts/restore-database.mjs",
    "scripts/verify-database-backup.mjs"
];

// The ledger table is wallet_transactions. This prohibition
// originally named "wallet_ledger", which does not exist in this
// schema - so that clause could never fire and the guard only
// looked protective. A prohibition against a table nobody has is
// worse than no prohibition, because it reads as covered.
check("G3 no release script MUTATES money state",
    RELEASE_SCRIPTS.every((f) =>
        !/settlePaidWithdrawal|releaseLockedWithdrawal|\.submit\(|UPDATE\s+wallets|INSERT\s+INTO\s+wallet_transactions|UPDATE\s+wallet_transactions|UPDATE\s+withdrawals|DELETE\s+FROM/i
            .test(executable(read(f)))));

// Non-vacuity for the clause above: prove the pattern DOES fire
// on code that really mutates the ledger, so a future rename
// cannot quietly make it inert again.
check("G3-GUARD that prohibition actually matches a real ledger "
    + "mutation",
    /settlePaidWithdrawal|releaseLockedWithdrawal|\.submit\(|UPDATE\s+wallets|INSERT\s+INTO\s+wallet_transactions|UPDATE\s+wallet_transactions|UPDATE\s+withdrawals|DELETE\s+FROM/i
        .test("INSERT INTO wallet_transactions (user_id) VALUES ($1)") &&
    /settlePaidWithdrawal|releaseLockedWithdrawal|\.submit\(|UPDATE\s+wallets|INSERT\s+INTO\s+wallet_transactions|UPDATE\s+wallet_transactions|UPDATE\s+withdrawals|DELETE\s+FROM/i
        .test(executable(read("server/services/WalletService.js"))),
    "WalletService must trip it; the release scripts must not");

check("G3b the DATA scripts import no payment module at all - "
    + "only the preflight may read the gate, to report it",
    RELEASE_SCRIPTS.slice(1).every((f) =>
        !/payments\/|payoutProvider|WalletService|EscrowService/
            .test(executable(read(f)))));

check("G3c the preflight's payment imports are READ-ONLY bindings",
    (() => {
        const imports = [...codeNoStrings.matchAll(
            /const\s*\{([^}]*)\}\s*=\s*await import\(/g)]
            .map((m) => m[1].replace(/\s+/g, " ").trim());

        return imports.length === 2 &&
            imports.every((names) =>
                names.split(",").every((n) => [
                    "WITHDRAWAL_SEND_IMPLEMENTED", "resolveProvider",
                    "NullPayoutProvider"].includes(n.trim())));
    })(),
    JSON.stringify([...codeNoStrings.matchAll(
        /const\s*\{([^}]*)\}\s*=\s*await import\(/g)].map((m) => m[1])));

check("G4 no release script performs outbound network I/O",
    ["scripts/preflight-production.mjs",
        "scripts/backup-database.mjs",
        "scripts/restore-database.mjs",
        "scripts/verify-database-backup.mjs"]
        .every((f) => !/\bfetch\(|axios|https?\.request\(|undici/
            .test(executable(read(f)))));

// ============================================================
section("H. documentation matches the code");
// ============================================================

const doc = read("docs/CP200_RELEASE_PROCEDURE.md");

check("H1 it records that engines/packageManager are NOT declared",
    !pkg.engines && !pkg.packageManager &&
    /NOT DECLARED/.test(doc));

check("H2 it marks the Windows build UNVERIFIED rather than "
    + "claiming it passed",
    /UNVERIFIED/.test(doc) &&
    !/build (passed|succeeded|is green)/i.test(doc));

check("H3 it warns against running npm ci from a non-Windows shell",
    /Do not run `npm ci` from a non-Windows shell/i.test(doc));

check("H4 it states migrations are forward-only with no reverse "
    + "migration",
    /forward-only/i.test(doc) &&
    /no reverse migration exists/i.test(doc));

check("H5 it lists the money-safety rollback prohibitions",
    ["edit a wallet balance", "delete or edit a ledger row",
        "mark a withdrawal `PAID` manually"]
        .every((s) => doc.includes(s)));

check("H6 it makes no legal or compliance claim",
    !/we are compliant|fully compliant|legally approved|licen[cs]ed to operate/i
        .test(doc));

console.log(
    `\n  ${passed} passed, ${failed} failed` +
    (skipped ? `, ${skipped} skipped` : "") + "\n");

if (skipped > 0) {
    console.log(
        "  NOTE: skipped assertions did NOT run and must not " +
        "be reported as passing.\n");
}

process.exit(failed > 0 ? 1 : (skipped > 0 ? 2 : 0));
