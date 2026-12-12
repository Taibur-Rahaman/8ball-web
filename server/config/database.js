import pg from "pg";
import { loadEnvFile } from "./loadEnvFile.js";

import { resolveDatabaseSsl } from "./deployment.js";

loadEnvFile();

const { Pool } = pg;

// ---- TLS ----
//
// Off unless DB_SSL says otherwise, which is correct for the
// local socket this is developed against and wrong for a managed
// database reached across a network - where, without it, the
// password and every row travel in clear.
//
// resolveDatabaseSsl THROWS on an unrecognised value rather than
// falling back to false. A typo in DB_SSL must not silently
// downgrade the connection to plaintext; failing to boot is the
// louder and safer outcome.
const ssl = resolveDatabaseSsl(process.env);

const pool = new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,

    // `pg` treats false and undefined alike, so passing it
    // unconditionally keeps the development behaviour identical.
    ssl
});

pool.on("error", (error) => {
    console.error(
        "Unexpected PostgreSQL pool error:",
        error
    );
});

export default pool;