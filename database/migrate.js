import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import pool from "../server/config/database.js";

// ============================================================
// MIGRATION RUNNER
// ============================================================
//
// Exists so migrations can be applied without psql on PATH,
// which is the usual situation on a default Windows PostgreSQL
// install. Uses the same DB_* settings from .env as the server.
//
//   npm run migrate            -> run every pending migration
//   npm run migrate 001_auth   -> run one by name
//
// Applied migrations are recorded in schema_migrations, so
// re-running is safe: anything already applied is skipped.

const __dirname = path.dirname(
    fileURLToPath(import.meta.url)
);

const MIGRATIONS_DIR = path.join(
    __dirname,
    "migrations"
);

async function ensureMigrationsTable() {

    await pool.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            name TEXT PRIMARY KEY,
            applied_at TIMESTAMP NOT NULL DEFAULT NOW()
        )
    `);

}

async function appliedMigrations() {

    const result = await pool.query(
        `SELECT name FROM schema_migrations`
    );

    return new Set(
        result.rows.map((row) => row.name)
    );

}

/**
 * Which migration files have not been applied yet.
 *
 * READ ONLY. It creates nothing, applies nothing and alters
 * nothing - it reads schema_migrations and compares it with the
 * directory listing.
 *
 * ---- WHY THIS IS SEPARATE FROM run() ----
 * Production needs to ASK the question without answering it.
 * Applying migrations automatically at boot is the obvious idea
 * and a bad one here: with more than one instance, N processes
 * race the same DDL on startup, and a migration that fails
 * half-way does so while the server is already accepting
 * traffic.
 *
 * So the deploy applies migrations as its own explicit step
 * (`npm run migrate`), and the server merely refuses to pretend
 * everything is fine when the schema is behind the code. See
 * assertSchemaCurrent() in server.js.
 *
 * @param {object} [deps]
 * @returns {Promise<string[]>} pending file names, sorted
 */
export async function pendingMigrations({ db = pool } = {}) {

    if (!fs.existsSync(MIGRATIONS_DIR)) {
        return [];
    }

    // A database that has never been migrated has no
    // schema_migrations table at all. That is "everything is
    // pending", not an error.
    const exists = await db.query(
        `SELECT to_regclass('public.schema_migrations') AS t`
    );

    const files = fs
        .readdirSync(MIGRATIONS_DIR)
        .filter((name) => name.endsWith(".sql"))
        .sort();

    if (!exists.rows[0].t) {
        return files;
    }

    const result = await db.query(
        `SELECT name FROM schema_migrations`
    );

    const applied = new Set(result.rows.map((row) => row.name));

    return files.filter((name) => !applied.has(name));

}

async function run() {

    if (!fs.existsSync(MIGRATIONS_DIR)) {

        console.error(
            "No migrations directory at",
            MIGRATIONS_DIR
        );

        process.exit(1);

    }

    await ensureMigrationsTable();

    const applied = await appliedMigrations();

    const filter = process.argv[2];

    const files = fs
        .readdirSync(MIGRATIONS_DIR)
        .filter((name) => name.endsWith(".sql"))
        .filter(
            (name) =>
                !filter || name.includes(filter)
        )
        .sort();

    if (files.length === 0) {

        console.log("No migration files matched.");

        return;

    }

    let ran = 0;

    for (const file of files) {

        if (applied.has(file)) {

            console.log("skip    ", file, "(already applied)");

            continue;

        }

        const sql = fs.readFileSync(
            path.join(MIGRATIONS_DIR, file),
            "utf8"
        );

        process.stdout.write(`applying ${file} ... `);

        try {

            // Each migration file manages its own
            // BEGIN/COMMIT, so it is sent as one statement
            // batch rather than wrapped again here.
            await pool.query(sql);

            await pool.query(
                `
                INSERT INTO schema_migrations (name)
                VALUES ($1)
                ON CONFLICT (name) DO NOTHING
                `,
                [file]
            );

            ran += 1;

            console.log("ok");

        } catch (error) {

            console.log("FAILED");
            console.error("\n", error.message, "\n");

            process.exit(1);

        }

    }

    console.log(
        `\nDone. ${ran} migration(s) applied.`
    );

}

// ============================================================
// CLI ENTRY POINT - GUARDED
// ============================================================
//
// ---- WHY THIS GUARD EXISTS ----
// These four lines used to run unconditionally at module scope,
// which made this file a CLI that could not be imported.
//
// Phase 6M added `import { pendingMigrations } from
// "../database/migrate.js"` to server.js for the boot-time
// schema check. ESM fully evaluates an imported module, so that
// single import turned a FUNCTION import into "run the migration
// CLI inside the server process" - and then `pool.end()` closed
// the application's shared PostgreSQL pool while the server was
// still starting. Every service that queried afterwards failed
// with:
//
//     Cannot use a pool after calling end on the pool
//
// It looked like seven unrelated bugs because it is a race: the
// first service to query after run() resolves is the one that
// reports it. Only suites that import server.js were affected.
//
// ---- IT WAS ALSO A PRODUCTION DEFECT ----
// `npm start` -> start-production.js -> server.js -> here meant
// production silently APPLIED migrations at boot and then ended
// its own pool. That contradicts DEPLOYMENT.md, and defeats
// reportSchemaStatus(), which exists to ASK rather than apply
// precisely because N instances would otherwise race the same
// DDL.
//
// ---- WHY argv[1] ----
// There is no `require.main` in ESM. Comparing the resolved
// entry path against this module's own path is the standard
// equivalent, and it holds for both ways this file is legitimately
// executed:
//
//   npm run migrate              node database/migrate.js
//   migrateScratchDatabase()     spawn(node, ["database/migrate.js"],
//                                      { cwd: REPO_ROOT })
//
// Both pass a path relative to the repository root, and
// path.resolve() is evaluated against that same cwd. Both sides
// are resolved so a Windows drive-letter or separator difference
// cannot produce a false negative - which would silently disable
// the CLI rather than the import.
const isCli =
    Boolean(process.argv[1]) &&
    path.resolve(process.argv[1]) ===
        path.resolve(fileURLToPath(import.meta.url));

if (isCli) {

    // Unchanged from what ran before, including ending the pool:
    // when this file IS the process, it owns the pool and closing
    // it is what lets node exit.
    run()
        .then(() => pool.end())
        .catch((error) => {

            console.error(error);

            pool.end();

            process.exit(1);

        });

}
