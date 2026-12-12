import "dotenv/config";

import fs from "fs";
import path from "path";

// ============================================================
// BACKUP VERIFICATION - A BACKUP NOBODY RESTORED IS A GUESS
// ============================================================
//
// CP199. Creating a dump is the easy half. This is the half that
// decides whether the dump is worth anything, and it is the half
// that gets skipped.
//
// Two modes, because they answer different questions:
//
//   --file <dump>       is this FILE plausible? Exists, non-empty,
//                       and carries the PostgreSQL custom-format
//                       magic header. Cheap, and catches a
//                       truncated or empty dump immediately.
//
//   --database <name>   did a RESTORE actually produce a working
//                       schema? Checks migration state and the
//                       tables that matter. This is the one that
//                       counts, and it is why the restore script
//                       prints this command on success.
//
// ---- IT IS READ ONLY ----
//
// SELECT only. It never writes, never migrates and never repairs.
// A verification step that fixed what it found would be unable to
// tell you what was wrong.
//
// ---- IT REPORTS COUNTS, NEVER MONEY ----
//
// It asserts that wallets and wallet_transactions EXIST and are
// readable. It does not print a balance, and it does not sum one:
// whether the money is correct is reconciliation's question, and
// this is not a second reconciliation.

/** pg_dump custom format begins with the ASCII magic "PGDMP". */
const CUSTOM_FORMAT_MAGIC = "PGDMP";

/** Tables a restored database must have to be worth promoting. */
export const REQUIRED_TABLES = Object.freeze([
    "schema_migrations",
    "users",
    "wallets",
    "wallet_transactions",
    "escrows",
    "matches",
    "withdrawals",
    "reconciliation_discrepancies",
    "reconciliation_runs",
    "reconciliation_review_audit"
]);

export function parseVerifyArgs(argv) {

    const args = { file: null, database: null };

    for (let i = 0; i < argv.length; i += 1) {
        const value = argv[i + 1];
        if (argv[i] === "--file") { args.file = value; i += 1; }
        if (argv[i] === "--database") { args.database = value; i += 1; }
    }

    return args;

}

/**
 * Is this file a plausible custom-format dump?
 *
 * Header + size only. It deliberately does NOT claim the contents
 * are restorable - only a restore proves that, which is what the
 * --database mode is for.
 */
export function inspectDumpFile(file) {

    if (!fs.existsSync(file)) {
        return { ok: false, reason: "NOT_FOUND" };
    }

    const { size } = fs.statSync(file);

    if (size === 0) {
        return { ok: false, reason: "EMPTY" };
    }

    const head = Buffer.alloc(5);
    const fd = fs.openSync(file, "r");

    try {
        fs.readSync(fd, head, 0, 5, 0);
    } finally {
        fs.closeSync(fd);
    }

    if (head.toString("ascii") !== CUSTOM_FORMAT_MAGIC) {
        return { ok: false, reason: "NOT_CUSTOM_FORMAT", size };
    }

    return { ok: true, size };

}

const invokedDirectly =
    process.argv[1] &&
    process.argv[1].endsWith("verify-database-backup.mjs");

if (invokedDirectly) {

    const args = parseVerifyArgs(process.argv.slice(2));

    if (!args.file && !args.database) {
        console.error(
            "\n  REFUSED: give --file <dump> or --database <name>.\n");
        process.exit(1);
    }

    let failed = false;

    if (args.file) {

        const file = path.resolve(args.file);
        const result = inspectDumpFile(file);

        console.log(`\n  file   : ${file}`);
        console.log(`  format : ${result.ok
            ? `custom (PGDMP), ${result.size} bytes`
            : result.reason}`);

        if (!result.ok) {
            failed = true;
        }

        console.log(
            "\n  NOTE: a readable header is not a restorable " +
            "backup.\n  Only a restore into a scratch database " +
            "proves that.");

    }

    if (args.database) {

        const pg = await import("pg");

        const client = new pg.default.Client({
            host: process.env.DB_HOST || "localhost",
            port: Number(process.env.DB_PORT) || 5432,
            user: process.env.DB_USER,
            password: process.env.DB_PASSWORD,
            database: args.database
        });

        console.log(`\n  database : ${args.database}`);

        try {

            await client.connect();

            const migrations = await client.query(
                "SELECT COUNT(*)::int AS n, MAX(name) AS latest " +
                "FROM schema_migrations");

            console.log(
                `  migrations applied : ${migrations.rows[0].n}`);
            console.log(
                `  latest             : ${migrations.rows[0].latest}`);

            const present = (await client.query(
                `SELECT tablename FROM pg_tables
                 WHERE schemaname = 'public'`)).rows
                .map((r) => r.tablename);

            const missing = REQUIRED_TABLES
                .filter((t) => !present.includes(t));

            console.log(`  tables present     : ${present.length}`);
            console.log(`  required missing   : ${missing.length}` +
                (missing.length ? ` ${JSON.stringify(missing)}` : ""));

            if (missing.length > 0) {
                failed = true;
            }

            // Readability, not arithmetic. No balance is printed
            // and none is summed.
            for (const t of ["wallets", "wallet_transactions",
                "reconciliation_review_audit"]) {

                if (!present.includes(t)) {
                    continue;
                }

                const n = (await client.query(
                    `SELECT COUNT(*)::int AS n FROM ${t}`)).rows[0].n;

                console.log(`  ${t.padEnd(30)} ${n} row(s)`);

            }

            // The append-only protection must survive a restore.
            const triggers = (await client.query(
                `SELECT COUNT(*)::int AS n FROM pg_trigger
                 WHERE tgrelid = to_regclass($1) AND NOT tgisinternal`,
                ["reconciliation_review_audit"])).rows[0].n;

            console.log(
                `  audit append-only triggers : ${triggers} ` +
                `${triggers === 3 ? "" : "<-- EXPECTED 3"}`);

            if (triggers !== 3) {
                failed = true;
            }

        } catch (error) {
            // The code, not the message: a `pg` error names hosts,
            // databases and roles.
            console.error(
                `  FAILED to verify: ${error.code || "connection error"}`);
            failed = true;
        } finally {
            await client.end().catch(() => {});
        }

    }

    console.log(failed
        ? "\n  RESULT: VERIFICATION FAILED\n"
        : "\n  RESULT: verification passed\n");

    process.exit(failed ? 1 : 0);

}

export default inspectDumpFile;
