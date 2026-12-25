import "dotenv/config";

import { spawn } from "child_process";
import fs from "fs";
import path from "path";

// ============================================================
// DATABASE BACKUP - OPERATOR TOOL, RUN BY A HUMAN
// ============================================================
//
// CP199. The repository had no backup tooling of any kind: no
// pg_dump, no pg_restore, no retention policy, no verification.
// This is the smallest thing that changes that.
//
// ---- IT IS NEVER RUN BY THE SERVER ----
//
// Nothing imports this file. server.js does not reference it,
// package.json does not run it on install or start, and it has no
// side effect on import - the work happens only when it is
// invoked directly. A backup that a process triggers on its own
// is a backup nobody is watching.
//
// ---- IT NEVER SEES A PASSWORD ----
//
// pg_dump is given PGPASSWORD through the CHILD PROCESS
// ENVIRONMENT, never on the command line. A password in argv is
// visible to every other process on the box via `ps`, and it ends
// up in shell history. Nothing here prints it, and the connection
// string is never assembled as a single URL that could be logged
// by accident.
//
//     node scripts/backup-database.mjs --database pool_platform
//     node scripts/backup-database.mjs --database pool_platform \
//         --out /secure/backups
//
// ---- FORMAT ----
//
// pg_dump custom format (-Fc). Chosen over plain SQL because it
// is compressed, it is what pg_restore consumes directly, and it
// allows selective restore - which is what an operator actually
// needs at 3am when only one table is in question.

const UTC_STAMP = () =>
    new Date().toISOString().replace(/[:.]/g, "-").replace("Z", "Z");

/**
 * Arguments, parsed strictly.
 *
 * The same shape grant-operator-authority.mjs uses, and for the
 * same reason: no positional arguments and no abbreviations,
 * because a database command is read by somebody under pressure.
 */
export function parseBackupArgs(argv) {

    const args = { database: null, out: "backups", dryRun: false };

    for (let i = 0; i < argv.length; i += 1) {

        const flag = argv[i];

        if (flag === "--dry-run") {
            args.dryRun = true;
            continue;
        }

        const value = argv[i + 1];

        if (flag === "--database") {
            args.database = value; i += 1; continue;
        }

        if (flag === "--out") {
            args.out = value; i += 1; continue;
        }

    }

    return args;

}

/**
 * Validates, or explains why not.
 *
 * ---- THE TARGET IS ALWAYS EXPLICIT ----
 *
 * There is no default database and no fallback to DB_NAME. An
 * operator must name what they are dumping, because the failure
 * mode of a default is backing up the wrong thing and believing
 * you are covered.
 *
 * @returns {{ok: boolean, error?: string}}
 */
export function validateBackupArgs(args) {

    if (!args || typeof args !== "object") {
        return { ok: false, error: "No arguments." };
    }

    if (typeof args.database !== "string" ||
        args.database.trim() === "") {

        return {
            ok: false,
            error: "--database is required. There is no default: " +
                "a backup of the wrong database is worse than none."
        };

    }

    // A database name is an identifier, not free text. This is a
    // value that becomes a process argument, so it is bounded to
    // the shape PostgreSQL itself accepts unquoted.
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(args.database)) {

        return {
            ok: false,
            error: "--database must be a plain PostgreSQL " +
                "identifier."
        };

    }

    if (typeof args.out !== "string" || args.out.trim() === "") {
        return { ok: false, error: "--out must be a directory." };
    }

    return { ok: true };

}

/** Where this backup will be written. Timestamped, never reused. */
export function backupFilename(database, at = UTC_STAMP()) {
    return `${database}-${at}.dump`;
}

/**
 * The connection settings, WITHOUT the password.
 *
 * Returned separately from the secret so that anything printing
 * this object cannot print a credential.
 */
export function connectionFlags(env = process.env) {

    return [
        "--host", env.DB_HOST || "localhost",
        "--port", String(env.DB_PORT || 5432),
        "--username", env.DB_USER || "postgres"
    ];

}

const invokedDirectly =
    process.argv[1] &&
    process.argv[1].endsWith("backup-database.mjs");

if (invokedDirectly) {

    const args = parseBackupArgs(process.argv.slice(2));
    const valid = validateBackupArgs(args);

    if (!valid.ok) {
        console.error(`\n  REFUSED: ${valid.error}\n`);
        process.exit(1);
    }

    // Step407: dry-run connects to nothing, needs no credential.
    if (!args.dryRun && !process.env.DB_PASSWORD) {
        console.error(
            "\n  REFUSED: DB_PASSWORD is not set. Fail closed " +
            "rather than prompting.\n");
        process.exit(1);
    }

    const target = path.resolve(args.out);
    const file = path.join(target, backupFilename(args.database));

    // Says WHICH database, every time, before doing anything.
    console.log(`\n  database : ${args.database}`);
    console.log(`  host     : ${process.env.DB_HOST || "localhost"}`);
    console.log(`  output   : ${file}`);

    // ---- NEVER SILENTLY OVERWRITE ----
    //
    // The filename is timestamped so a collision means two
    // backups started in the same second - but if it somehow
    // happens, refusing is the only safe answer. Overwriting a
    // backup is destroying the thing you were protecting.
    if (fs.existsSync(file)) {
        console.error(
            "\n  REFUSED: that backup file already exists. " +
            "Refusing to overwrite it.\n");
        process.exit(1);
    }

    if (args.dryRun) {
        console.log("\n  DRY RUN - nothing was written.\n");
        process.exit(0);
    }

    fs.mkdirSync(target, { recursive: true });

    // PGPASSWORD goes in the CHILD ENVIRONMENT, never in argv.
    const child = spawn("pg_dump", [
        ...connectionFlags(),
        "--dbname", args.database,
        "--format", "custom",
        "--no-owner",
        "--no-privileges",
        "--file", file
    ], {
        env: { ...process.env, PGPASSWORD: process.env.DB_PASSWORD },
        stdio: ["ignore", "inherit", "inherit"]
    });

    child.on("error", (error) => {
        // The message is pg_dump's, not a connection string.
        console.error(`\n  FAILED to start pg_dump: ${error.message}`);
        console.error("  Is the PostgreSQL client installed?\n");
        process.exit(1);
    });

    child.on("exit", (code) => {

        if (code !== 0) {
            console.error(`\n  FAILED: pg_dump exited ${code}.\n`);
            process.exit(1);
        }

        const bytes = fs.statSync(file).size;

        console.log(`\n  OK: ${bytes} bytes written.`);
        console.log(
            "  Verify it before relying on it:\n" +
            `      node scripts/verify-database-backup.mjs --file ${file}\n`);

    });

}

export default parseBackupArgs;
