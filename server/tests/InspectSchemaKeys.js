// ============================================================
// KEY INSPECTOR - FOREIGN KEYS AND PRIMARY KEYS
// ============================================================
//
// The one gap left before database/migrations/002_money_tables.sql
// can be finished.
//
// 002 currently declares NO foreign keys, because the exact
// definitions were never captured - and an invented ON DELETE
// rule would be worse than none. A wrong CASCADE in a test
// database silently deletes rows the live database would keep,
// which is the sort of divergence that produces a green suite and
// a false sense of safety.
//
// It also assumes PRIMARY KEY (id) on all five tables. That is
// near-certain given every one has `id uuid NOT NULL DEFAULT
// gen_random_uuid()`, but it is an assumption, and this confirms
// or refutes it.
//
// pg_get_constraintdef() returns the exact text PostgreSQL itself
// would use to recreate each constraint, so 002 can copy it
// verbatim rather than paraphrase it.
//
// ---- READ ONLY ----
// Two SELECT statements against pg_catalog. Nothing else. No
// INSERT, UPDATE, DELETE, ALTER, CREATE, DROP, TRUNCATE, COPY,
// GRANT, REVOKE, BEGIN, COMMIT or SET - not even the
// `SET default_transaction_read_only` guard the previous
// inspector used, because this run was asked for SELECTs and
// nothing but SELECTs. No application table is read; only
// metadata about them.
//
// Run: node server/tests/InspectSchemaKeys.js

import "dotenv/config";
import pg from "pg";

// Same environment variables and same shape as
// server/tests/InspectFullSchema.js and
// server/config/database.js. Its own single connection, so it
// cannot disturb anything the application has open.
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
    "match_players",
    "wallets",
    "wallet_transactions",
    "matches",
    "escrows"
];

function header(title) {
    console.log(`\n=== ${title} ===\n`);
}

/** Aligned pipe-separated rows, easy to paste back. */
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
        console.log("\nSCHEMA KEY INSPECTOR\n");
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

    console.log(
        "\nSCHEMA KEY INSPECTOR - read only\n" +
        `database: ${process.env.DB_NAME}` +
        `  host: ${process.env.DB_HOST}:${process.env.DB_PORT}\n` +
        `tables:   ${MONEY_TABLES.join(", ")}\n` +
        `generated: ${new Date().toISOString()}`
    );

    // --------------------------------------------------------
    header("FOREIGN_KEYS");
    // --------------------------------------------------------
    //
    // contype 'f'. The `def` column is what 002 will copy.
    // "(none)" for a table means it genuinely has no foreign key
    // in the live database, and 002 must NOT invent one - the
    // same decision 000_baseline_users.sql recorded when it
    // deliberately omitted FKs to these tables.

    const foreignKeys = await pool.query(
        `
        SELECT
            conrelid::regclass AS tbl,
            conname,
            contype,
            pg_get_constraintdef(oid) AS def
        FROM pg_constraint
        WHERE connamespace = 'public'::regnamespace
          AND contype = 'f'
          AND conrelid::regclass::text = ANY($1::text[])
        ORDER BY conrelid::regclass::text, conname
        `,
        [MONEY_TABLES]
    );

    table(foreignKeys.rows, ["tbl", "conname", "contype", "def"]);

    // --------------------------------------------------------
    header("PRIMARY_KEYS");
    // --------------------------------------------------------

    const primaryKeys = await pool.query(
        `
        SELECT
            conrelid::regclass AS tbl,
            conname,
            contype,
            pg_get_constraintdef(oid) AS def
        FROM pg_constraint
        WHERE connamespace = 'public'::regnamespace
          AND contype = 'p'
          AND conrelid::regclass::text = ANY($1::text[])
        ORDER BY conrelid::regclass::text, conname
        `,
        [MONEY_TABLES]
    );

    table(primaryKeys.rows, ["tbl", "conname", "contype", "def"]);

    // --------------------------------------------------------
    header("COVERAGE");
    // --------------------------------------------------------
    //
    // Which of the five tables appeared in each result, so a
    // missing row is visibly a fact about the database rather
    // than a query that quietly matched nothing.

    const withFk = new Set(
        foreignKeys.rows.map((r) => String(r.tbl))
    );

    const withPk = new Set(
        primaryKeys.rows.map((r) => String(r.tbl))
    );

    table(
        MONEY_TABLES.map((t) => ({
            table: t,
            has_foreign_key: withFk.has(t) ? "yes" : "NO",
            has_primary_key: withPk.has(t) ? "yes" : "NO"
        })),
        ["table", "has_foreign_key", "has_primary_key"]
    );

    header("END");

    console.log(
        "Nothing was written. Paste the whole output back to " +
        "have the foreign keys added to 002_money_tables.sql " +
        "verbatim.\n"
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
