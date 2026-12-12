// ============================================================
// FULL SCHEMA INSPECTOR - STRICTLY READ ONLY
// ============================================================
//
// database/inspect.js reports only four fields per column
// (name, data_type, is_nullable, column_default). It cannot see
// varchar LENGTHS, primary keys, foreign keys, UNIQUE, CHECK,
// indexes or triggers - which is why the money tables could not
// be reproduced in a migration, and why that gap went unnoticed.
//
// This prints everything needed to write
// database/migrations/002_money_tables.sql from the live
// database rather than from guesswork.
//
// ---- READ ONLY ----
// Every statement below is a SELECT against information_schema
// or the pg_catalog. There is no INSERT, UPDATE, DELETE, CREATE,
// ALTER, DROP, TRUNCATE, COPY or explicit transaction anywhere in
// this file, and no application table is read - only metadata
// about them.
//
// The one non-SELECT is `SET default_transaction_read_only = on`.
// It changes nothing but this session's own settings and writes
// no row; its purpose is to make an accidental write IMPOSSIBLE
// rather than merely absent - PostgreSQL will reject any write
// this connection attempts. If you would rather the script issue
// literally nothing but SELECTs, delete that one line; the
// queries are unaffected either way.
//
// Run: node server/tests/InspectFullSchema.js
//
// Suggested capture on Windows PowerShell:
//   node server/tests/InspectFullSchema.js > full-schema.txt

import "dotenv/config";
import pg from "pg";

// Same environment variables the application uses, read through
// the same names as server/config/database.js. A separate Pool
// rather than the shared one so this cannot disturb anything the
// app has open.
const pool = new pg.Pool({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    connectionTimeoutMillis: 5000,
    max: 1
});

const MONEY_TABLES = [
    "users",
    "wallets",
    "wallet_transactions",
    "matches",
    "match_players",
    "escrows"
];

function header(title) {
    console.log(`\n=== ${title} ===\n`);
}

/** Prints rows as aligned pipe-separated text, easy to paste. */
function table(rows, columns) {

    if (rows.length === 0) {
        console.log("(none)");
        return;
    }

    const widths = columns.map((c) =>
        Math.max(
            c.length,
            ...rows.map((r) => String(r[c] ?? "").length)
        )
    );

    const line = (cells) =>
        cells.map((v, i) => String(v ?? "").padEnd(widths[i]))
            .join(" | ")
            .replace(/\s+$/, "");

    console.log(line(columns));
    console.log(widths.map((w) => "-".repeat(w)).join("-+-"));

    for (const row of rows) {
        console.log(line(columns.map((c) => row[c])));
    }

    console.log(`\n(${rows.length} rows)`);

}

async function main() {

    try {
        await pool.query("SELECT 1");
    } catch (error) {
        console.log("\nFULL SCHEMA INSPECTOR\n");
        console.log(
            "  SKIPPED - PostgreSQL unreachable " +
            `(${error.code || error.message})`
        );
        console.log(
            "  Nothing was read. Run this on the machine that " +
            "hosts the database.\n"
        );
        await pool.end().catch(() => {});
        process.exit(2);
    }

    // Belt and braces: any write from this connection now errors.
    await pool.query("SET default_transaction_read_only = on");

    console.log(
        "\nFULL SCHEMA INSPECTOR - read only\n" +
        `database: ${process.env.DB_NAME}` +
        `  host: ${process.env.DB_HOST}:${process.env.DB_PORT}\n` +
        `generated: ${new Date().toISOString()}`
    );

    // --------------------------------------------------------
    header("COLUMNS");
    // --------------------------------------------------------

    const columns = await pool.query(
        `
        SELECT table_name, column_name, data_type,
               is_nullable, column_default,
               character_maximum_length
        FROM information_schema.columns
        WHERE table_schema = 'public'
        AND table_name = ANY($1::text[])
        ORDER BY table_name, ordinal_position
        `,
        [MONEY_TABLES]
    );

    table(columns.rows, [
        "table_name", "column_name", "data_type",
        "is_nullable", "column_default",
        "character_maximum_length"
    ]);

    // --------------------------------------------------------
    header("VARCHAR_LENGTHS");
    // --------------------------------------------------------
    //
    // Every varchar in the schema, not just the money tables -
    // a length that surprises us elsewhere is worth seeing too.

    const lengths = await pool.query(
        `
        SELECT table_name, column_name, character_maximum_length
        FROM information_schema.columns
        WHERE table_schema = 'public'
        AND data_type = 'character varying'
        ORDER BY table_name, ordinal_position
        `
    );

    table(lengths.rows, [
        "table_name", "column_name", "character_maximum_length"
    ]);

    // --------------------------------------------------------
    header("CONSTRAINTS");
    // --------------------------------------------------------
    //
    // contype: p = primary key, f = foreign key, u = unique,
    //          c = check, x = exclusion, t = constraint trigger.
    // pg_get_constraintdef() returns the exact text PostgreSQL
    // would use to recreate it, so the migration can copy it
    // verbatim instead of paraphrasing.

    const constraints = await pool.query(
        `
        SELECT conrelid::regclass::text AS tbl,
               conname,
               contype,
               pg_get_constraintdef(oid) AS def
        FROM pg_constraint
        WHERE connamespace = 'public'::regnamespace
        ORDER BY conrelid::regclass::text, contype, conname
        `
    );

    table(constraints.rows, ["tbl", "conname", "contype", "def"]);

    // --------------------------------------------------------
    header("INDEXES");
    // --------------------------------------------------------

    const indexes = await pool.query(
        `
        SELECT tablename, indexname, indexdef
        FROM pg_indexes
        WHERE schemaname = 'public'
        ORDER BY tablename, indexname
        `
    );

    table(indexes.rows, ["tablename", "indexname", "indexdef"]);

    // --------------------------------------------------------
    header("TRIGGERS");
    // --------------------------------------------------------
    //
    // tgisinternal excludes the triggers PostgreSQL creates for
    // foreign keys itself; those are already covered by the
    // constraint definitions above. "(none)" here means every
    // updated_at is written explicitly by the application, which
    // is what the services appear to do.

    const triggers = await pool.query(
        `
        SELECT c.relname AS tbl,
               t.tgname,
               pg_get_triggerdef(t.oid) AS def
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        WHERE NOT t.tgisinternal
        AND c.relnamespace = 'public'::regnamespace
        ORDER BY c.relname, t.tgname
        `
    );

    table(triggers.rows, ["tbl", "tgname", "def"]);

    // --------------------------------------------------------
    header("END");
    // --------------------------------------------------------

    console.log(
        "Nothing was written. Paste the whole output back to " +
        "have 002_money_tables.sql written from it.\n"
    );

}

try {
    await main();
} catch (error) {
    console.error("\nInspection failed:", error.message);
    process.exitCode = 1;
} finally {
    await pool.end().catch(() => {});
}
