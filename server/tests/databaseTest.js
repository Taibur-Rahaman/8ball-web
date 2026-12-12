import pool from "../config/database.js";

async function testDatabase() {

    console.log("Testing PostgreSQL connection...");

    try {

        const result = await pool.query(
            "SELECT NOW() AS current_time"
        );

        console.log(
            "✅ PostgreSQL connected successfully!"
        );

        console.log(
            "Database time:",
            result.rows[0].current_time
        );

    } catch (error) {

        console.error(
            "❌ PostgreSQL connection failed:"
        );

        console.error(
            error.message
        );

    } finally {

        await pool.end();

    }

}

testDatabase();