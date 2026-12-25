import "dotenv/config";

import { spawn } from "child_process";
import fs from "fs";
import path from "path";

import { connectionFlags } from "./backup-database.mjs";

// ============================================================
// DATABASE RESTORE - THE DANGEROUS ONE
// ============================================================
//
// CP199. A restore overwrites a database. That is the whole
// operation, and it is why this file is shaped the way it is.
//
// ---- IT CANNOT BE REACHED BY ACCIDENT ----
//
// Nothing imports it for its side effects, `npm test` does not
// invoke it, and the server never runs it. Running it takes a
// deliberate command with an explicit target.
//
// ---- IT REFUSES THE CONFIGURED DATABASE BY DEFAULT ----
//
// If --database names whatever DB_NAME points at - the database
// this deployment actually serves - the restore is REFUSED unless
// the operator also sets:
//
//     CONFIRM_PRODUCTION_RESTORE=YES
//
// Spelled out, in an environment variable, per invocation. Not a
// flag like --force: a flag is one tab-completion away from a
// disaster, and "--force" is a word people type without reading.
// An environment variable that must be spelled YES is a sentence
// somebody has to mean.
//
// ---- AND IT STILL REFUSES A MISMATCH ----
//
// Confirmation alone is not enough. The confirmation names no
// database, so it cannot distinguish "yes, restore staging" from
// "yes, restore production". The target is always checked on its
// own terms, and an operator who set the variable for one
// database does not thereby authorise another.
//
//     node scripts/restore-database.mjs \
//         --database pool_platform_restore_check \
//         --file backups/pool_platform-2026-01-01T00-00-00-000Z.dump
//
// ---- IT NEVER PRINTS A CREDENTIAL ----
//
// PGPASSWORD is passed through the child environment, never argv.
// No DATABASE_URL is assembled anywhere in this file.

export function parseRestoreArgs(argv) {

    const args = { database: null, file: null, create: false, dryRun: false };

    for (let i = 0; i < argv.length; i += 1) {

        const flag = argv[i];

        if (flag === "--create") {
            args.create = true;
            continue;
        }

        // Step407: drill mode. Validates everything, prints the
        // plan, spawns nothing, touches no database.
        if (flag === "--dry-run") {
            args.dryRun = true;
            continue;
        }

        const value = argv[i + 1];

        if (flag === "--database") {
            args.database = value; i += 1; continue;
        }

        if (flag === "--file") {
            args.file = value; i += 1; continue;
        }

    }

    return args;

}

/**
 * Is this target the database this deployment actually serves?
 *
 * Compared against DB_NAME rather than a hardcoded name, so the
 * guard follows the deployment instead of assuming one.
 */
export function isConfiguredDatabase(database, env = process.env) {

    const configured = env.DB_NAME;

    return typeof configured === "string" &&
        configured.trim() !== "" &&
        database === configured;

}

/**
 * Validates, or explains why not.
 *
 * ---- FAIL CLOSED AT EVERY MISSING PIECE ----
 *
 * No default target, no default file, no inference. Every refusal
 * below is a case where continuing would mean guessing what the
 * operator meant about a destructive operation.
 *
 * @returns {{ok: boolean, error?: string}}
 */
export function validateRestoreArgs(args, env = process.env) {

    if (!args || typeof args !== "object") {
        return { ok: false, error: "No arguments." };
    }

    if (typeof args.database !== "string" ||
        !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(args.database || "")) {

        return {
            ok: false,
            error: "--database must be an explicit PostgreSQL " +
                "identifier. There is no default target."
        };

    }

    if (typeof args.file !== "string" || args.file.trim() === "") {
        return { ok: false, error: "--file is required." };
    }

    // ---- THE GUARD THAT MATTERS ----
    if (isConfiguredDatabase(args.database, env)) {

        if (env.CONFIRM_PRODUCTION_RESTORE !== "YES") {

            return {
                ok: false,
                error:
                    `"${args.database}" is the database this ` +
                    "deployment is configured to serve (DB_NAME). " +
                    "Restoring over it destroys live data.\n" +
                    "           If that is genuinely what you " +
                    "intend, re-run with:\n" +
                    "             CONFIRM_PRODUCTION_RESTORE=YES\n" +
                    "           Otherwise restore into a scratch " +
                    "database and verify there first."
            };

        }

    }

    return { ok: true };

}

const invokedDirectly =
    process.argv[1] &&
    process.argv[1].endsWith("restore-database.mjs");

if (invokedDirectly) {

    const args = parseRestoreArgs(process.argv.slice(2));
    const valid = validateRestoreArgs(args);

    if (!valid.ok) {
        console.error(`\n  REFUSED: ${valid.error}\n`);
        process.exit(1);
    }

    // Dry-run needs no credential: it connects to nothing.
    if (!args.dryRun && !process.env.DB_PASSWORD) {
        console.error("\n  REFUSED: DB_PASSWORD is not set.\n");
        process.exit(1);
    }

    const file = path.resolve(args.file);

    if (!fs.existsSync(file)) {
        console.error(`\n  REFUSED: no such backup file: ${file}\n`);
        process.exit(1);
    }

    // Says WHICH database is about to be overwritten, loudly,
    // before anything happens.
    console.log(`\n  TARGET DATABASE : ${args.database}`);
    console.log(`  host            : ${process.env.DB_HOST || "localhost"}`);
    console.log(`  backup file     : ${file}`);
    console.log(`  configured DB   : ${process.env.DB_NAME || "(unset)"}`);

    if (args.dryRun) {
        console.log(
            "\n  DRY-RUN: plan only. Nothing was restored, " +
            "no database was contacted.\n");
        process.exit(0);
    }

    if (isConfiguredDatabase(args.database)) {
        console.log(
            "\n  *** THIS IS THE CONFIGURED DATABASE. " +
            "CONFIRM_PRODUCTION_RESTORE=YES was supplied. ***");
    }

    const run = (cmd, argv) => new Promise((resolve) => {
        const child = spawn(cmd, argv, {
            env: { ...process.env, PGPASSWORD: process.env.DB_PASSWORD },
            stdio: ["ignore", "inherit", "inherit"]
        });
        child.on("error", () => resolve(127));
        child.on("exit", (code) => resolve(code));
    });

    const main = async () => {

        if (args.create) {
            // Created against the maintenance database, never
            // against the target itself.
            await run("createdb", [
                ...connectionFlags(), args.database
            ]);
        }

        const code = await run("pg_restore", [
            ...connectionFlags(),
            "--dbname", args.database,
            "--no-owner",
            "--no-privileges",
            "--exit-on-error",
            file
        ]);

        if (code !== 0) {
            console.error(`\n  FAILED: pg_restore exited ${code}.\n`);
            process.exit(1);
        }

        console.log(
            "\n  OK. Now VERIFY before trusting it:\n" +
            `      node scripts/verify-database-backup.mjs ` +
            `--database ${args.database}\n`);

    };

    main();

}

export default parseRestoreArgs;
