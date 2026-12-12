import pool from "../server/config/database.js";

// ============================================================
// SCHEMA INSPECTOR
// ============================================================
//
// Prints the live schema. database/schema.sql has drifted from
// what actually exists (it has no match_players, and no mode/
// status on matches), so it cannot be trusted as a reference.
//
//   npm run inspect

async function run() {

    const tables = await pool.query(`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
        ORDER BY table_name
    `);

    if (tables.rows.length === 0) {

        console.log("No tables in schema 'public'.");

        return;

    }

    for (const { table_name } of tables.rows) {

        const columns = await pool.query(
            `
            SELECT
                column_name,
                data_type,
                is_nullable,
                column_default
            FROM information_schema.columns
            WHERE table_schema = 'public'
            AND table_name = $1
            ORDER BY ordinal_position
            `,
            [table_name]
        );

        const count = await pool.query(
            `SELECT COUNT(*)::int AS n FROM "${table_name}"`
        );

        console.log(
            `\n${table_name}  (${count.rows[0].n} rows)`
        );

        for (const column of columns.rows) {

            const nullable =
                column.is_nullable === "YES" ? "" : " NOT NULL";

            const dflt = column.column_default
                ? ` DEFAULT ${column.column_default}`
                : "";

            console.log(
                `  - ${column.column_name} : ` +
                `${column.data_type}${nullable}${dflt}`
            );

        }

    }

    console.log("");

}

run()
    .then(() => pool.end())
    .catch((error) => {

        console.error(error.message);

        pool.end();

        process.exit(1);

    });
