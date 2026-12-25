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

// Step410 merge (perf + load lanes): pool SIZE deliberately not
// set (pg default stands; DuplicatePathPoolSafetyTest C5 pins
// no `max` - the load lane's explicit max was dropped here for
// that reason, same effective size). What was unbounded was
// TIME: pg defaults connectionTimeoutMillis to 0, so a request
// that cannot check out a client waits forever. Bounds below
// are env-tunable (load lane) with perf-lane defaults.
function poolInt(raw, fallback, min, max) {
    const value = Number(raw);
    if (!Number.isInteger(value) || value < min || value > max) {
        return fallback;
    }
    return value;
}

const pool = new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,

    // Checkout deadline: 10 s default, far above any healthy
    // checkout, far below a player's patience.
    connectionTimeoutMillis: poolInt(
        process.env.DB_POOL_CONNECT_TIMEOUT_MS, 10_000, 500, 60000),

    // Idle clients reaped after 30 s (pg default 10 s churns
    // reconnects under bursty lobby traffic).
    idleTimeoutMillis: poolInt(
        process.env.DB_POOL_IDLE_TIMEOUT_MS, 30_000, 1000, 600000),

    keepAlive: true,

    // Server-side ceiling on one statement; only fires on a
    // pathological plan or lock pile-up. Migrations run on
    // their own pool and are not capped by this.
    statement_timeout: 60_000,

    // `pg` treats false and undefined alike, so passing it
    // unconditionally keeps the development behaviour identical.
    // Bare ssl stays last (DeploymentReadiness F3).
    ssl
});

pool.on("error", (error) => {
    console.error(
        "Unexpected PostgreSQL pool error:",
        error
    );
});

export default pool;
