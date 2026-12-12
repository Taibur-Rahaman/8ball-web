// ============================================================
// DISPOSABLE POSTGRESQL DATABASE
// ============================================================
//
// Creates a throwaway database, migrates it from the repository
// migrations, and drops it again. Built so a real Socket.IO
// integration test can run against genuine PostgreSQL without
// going anywhere near the developer's live data.
//
// ---- THE ONE RULE ----
// The scratch database must never BE the production database.
// assertNotProduction() below is the tripwire, and it must run
// BEFORE anything imports server/config/database.js - because
// that module reads DB_NAME once, at load, and caches a Pool
// pointed at it. After that import there is no taking it back.
//
// Deliberately, this file imports `pg` and its own sibling
// disposableDatabase.js, and nothing else. No application module,
// no config/database.js, no service.
//
// ---- CP534S: WHICH SERVER, NOT JUST WHICH NAME ----
// The name rules below keep a scratch database from BEING
// production, but until CP534S every scratch database was created
// on whatever server DB_HOST named, as DB_USER - from .env, the
// production server and the application role. Now every function
// that opens a connection first requires the explicit
// ALLOW_DISPOSABLE_TEST_DATABASE=1 opt-in and the TEST_DB_*
// connection (see disposableDatabase.js), and CREATE and DROP
// first prove the server's identity. Without them nothing
// connects: checkCreateDatabasePermission() reports not-ok, so a
// suite skips, and every other entry point throws.
//
// ---- HOW DB_NAME REDIRECTION WORKS ----
// config/database.js calls dotenv.config() and then reads
// process.env.DB_NAME. dotenv does NOT overwrite variables that
// are already set, so a caller that assigns process.env.DB_NAME
// before the import wins over .env. That is the whole mechanism -
// no production file is modified to support it.
//
// Migrations are run in a CHILD PROCESS with DB_NAME overridden
// in its environment rather than by importing migrate.js here.
// Two reasons: the real runner is exercised exactly as a human
// would run it, and the parent process never loads a Pool
// pointed at anything, so there is no module-registry state to
// get wrong.
//
// ---- WHAT IT DOES NOT DO ----
// No data is copied, dumped or cloned from production. The
// scratch database starts empty and gets its shape from
// 000_baseline_users.sql, 001_auth.sql and 002_money_tables.sql
// only.

import pg from "pg";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

import {
    productionConnections,
    readEnvFileValues,
    refusal,
    validateDisposableDatabaseConfig,
    verifyDisposableServerIdentity,
    withDisposableConnection
} from "./disposableDatabase.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..", "..");

/** The .env files the runner, the suites and config/ may load. */
const ENV_FILES = [...new Set([
    path.join(REPO_ROOT, ".env"),
    path.resolve(process.cwd(), ".env")
])];

/**
 * Names that may never be used as a scratch database, whatever
 * else happens.
 *
 * "pool_platform" is named explicitly because it is the known
 * production database, but the check is not limited to it - the
 * value of DB_NAME in the environment is refused too, whatever it
 * is. Renaming the production database must not defeat this.
 */
export const FORBIDDEN_DATABASE_NAMES = ["pool_platform"];

/**
 * DB_NAME as it was BEFORE this module was loaded - i.e. the real
 * production database from .env.
 *
 * Captured once, at import, and never re-read. This is the fix
 * for a bug that only appears at cleanup time:
 * redirectProcessToScratch() sets process.env.DB_NAME to the
 * scratch name, so a guard that consults the LIVE DB_NAME would
 * later decide the scratch database is "the configured
 * production database" and refuse to drop it - leaving a
 * database behind after every run.
 *
 * The guard therefore compares against this frozen value. A
 * redirect cannot move it, because nothing writes to it.
 */
// ---- CP399: PRODUCTION_DB_NAME IS CONSULTED FIRST ----
//
// scripts/run-tests.mjs (Tripwire A) now spawns every suite with
// DB_NAME set to a deliberately unusable sentinel, so that a suite
// which forgets redirectProcessToScratch() cannot bind the shared
// application pool to the production database.
//
// If this guard still read only DB_NAME it would learn the
// sentinel instead of the production name, and the "refuse the
// configured database" half of the check would quietly lose its
// teeth - the two tripwires would stop being independent, which
// is the one thing CP399 says they must remain.
//
// So the runner passes the real name through separately and this
// reads that in preference. Outside the runner - a developer
// invoking one suite directly - PRODUCTION_DB_NAME is unset and
// DB_NAME is the real thing, so behaviour is unchanged.
//
// Still captured ONCE, at import, for the original CP-era reason:
// redirectProcessToScratch() rewrites DB_NAME, and a guard that
// re-read it live would later decide the scratch database was
// "the configured production database" and refuse to drop it.
const ORIGINAL_DB_NAME = (() => {

    const declared = process.env.PRODUCTION_DB_NAME;

    if (typeof declared === "string" && declared.trim() !== "") {
        return declared.trim().toLowerCase();
    }

    return typeof process.env.DB_NAME === "string"
        ? process.env.DB_NAME.trim().toLowerCase()
        : "";

})();

/** The production database name this process started with. */
export function originalDatabaseName() {
    return ORIGINAL_DB_NAME;
}

/** A scratch name must look exactly like this. */
const SCRATCH_NAME_RE = /^8ball_integration_[0-9]+_[0-9]+$/;

/**
 * The SHAPE rule on its own - CP275.
 *
 * assertNotProduction() below is for the process that CREATES a
 * scratch database: it also refuses the database this process
 * started on, which is the right question there and the wrong
 * one for a process that has ALREADY been pointed at a scratch
 * database and is only asking "is this a scratch name at all".
 * scripts/browser-gameplay-qa.mjs is the second kind, and
 * without this it would be told that the scratch database it was
 * handed is "the configured database".
 *
 * Exported so that caller composes this with the production-name
 * list rather than writing a second copy of the pattern. There
 * is still exactly one definition of the shape, and
 * assertNotProduction uses it too.
 *
 * @param {*} name
 * @returns {boolean}
 */
export function isScratchDatabaseName(name) {
    return typeof name === "string" && SCRATCH_NAME_RE.test(name);
}

// ---- CP534S: THE CONNECTION THIS PROCESS STARTED WITH ----
//
// Frozen at import for the same reason as ORIGINAL_DB_NAME:
// redirectProcessToScratch() rewrites DB_*, and the disposable
// server must keep being compared against the ORIGINAL one. A
// process whose DB_NAME is already a scratch name was redirected by
// its parent, so what it holds is the disposable server and is not
// recorded as production. .env is consulted separately on every
// check, so that case loses nothing.
const ORIGINAL_CONNECTION = isScratchDatabaseName(process.env.DB_NAME)
    ? {}
    : Object.freeze({
        DB_HOST: process.env.DB_HOST,
        DB_PORT: process.env.DB_PORT,
        DB_USER: process.env.DB_USER,
        DB_PASSWORD: process.env.DB_PASSWORD,
        CENSUS_DB_USER: process.env.CENSUS_DB_USER
    });

/**
 * The disposable server this process may use - or a thrown
 * "DISPOSABLE DATABASE REFUSED" before anything connects.
 *
 * @param {object} [env]
 * @returns {object} host, port, user, password and expected identity
 */
export function disposableDatabaseConfig(env = process.env) {

    const envFiles = readEnvFileValues(ENV_FILES);

    const result = validateDisposableDatabaseConfig(env, {
        envFiles,
        production: productionConnections({
            envFiles, snapshot: ORIGINAL_CONNECTION
        })
    });

    if (!result.ok) {
        throw new Error(refusal(result.problems));
    }

    return result.config;

}

// ---- CP534T: ONE SOURCE FOR EVERY TEST CONNECTION ----
//
// A suite that builds its own pg.Pool/Client must take host, port,
// role and password from here - never from process.env.DB_*, which
// .env fills in with the application's server and role. A child
// process gets its whole connection from disposableChildEnv(), and
// a launched process checks it with assertProcessOnDisposableServer()
// before it opens anything.

/**
 * host/port/user/password of the verified-configured disposable
 * server, for spreading into a pg config. Throws "DISPOSABLE
 * DATABASE REFUSED" when the opt-in or TEST_DB_* are missing.
 */
export function disposableConnection(env = process.env) {

    const config = disposableDatabaseConfig(env);

    return {
        host: config.host,
        port: config.port,
        user: config.user,
        password: config.password
    };

}

/**
 * The environment for a child that must reach the scratch database:
 * the inherited environment with DB_NAME set to the scratch name and
 * DB_HOST/DB_PORT/DB_USER/DB_PASSWORD set to the disposable server.
 * Setting DB_NAME alone would leave .env's server and role in place.
 */
export function disposableChildEnv(name, env = process.env) {

    assertNotProduction(name, env);

    return {
        ...withDisposableConnection(env, disposableDatabaseConfig(env)),
        DB_NAME: name
    };

}

/**
 * For a process LAUNCHED onto a scratch database: refuses unless the
 * opt-in is valid, DB_NAME is a scratch name, and DB_HOST, DB_PORT,
 * DB_USER and DB_PASSWORD are exactly the disposable server's. Call
 * before anything loads config/database.js. Never prints values.
 */
export function assertProcessOnDisposableServer(env = process.env) {

    const config = disposableDatabaseConfig(env);

    const problems = [];

    if (!isScratchDatabaseName(env.DB_NAME)) {
        problems.push("DB_NAME is not a scratch database name");
    }

    for (const [key, expected] of [
        ["DB_HOST", config.host],
        ["DB_PORT", String(config.port)],
        ["DB_USER", config.user],
        ["DB_PASSWORD", config.password]
    ]) {
        if (env[key] !== expected) {
            problems.push(`${key} is not the disposable server's (TEST_DB_*)`);
        }
    }

    if (problems.length > 0) {
        throw new Error(refusal(problems));
    }

    return true;

}

/**
 * Evidence that a connection really landed on the scratch database
 * of the disposable server - what the production census used to
 * stand in for. One read-only query on the TEST connection; nothing
 * is ever asked of the application database.
 *
 * @param {{query: Function}} queryable - a scratch pool or client
 * @param {string} name - the scratch database it should be on
 * @returns {Promise<{ok: boolean, problems: string[]}>}
 */
export async function scratchConnectionProof(
    queryable, name, env = process.env
) {

    const config = disposableDatabaseConfig(env);

    let row;

    try {
        const result = await queryable.query(
            "SELECT current_database()::text AS database_name, " +
            "current_setting('cluster_name') AS cluster_name, " +
            "inet_server_port() AS server_port");
        row = result && result.rows && result.rows[0];
    } catch (error) {
        return {
            ok: false,
            problems: [
                "connection identity could not be established " +
                `(${(error && error.code) || "query failed"})`]
        };
    }

    const problems = [];

    if (!row) {
        problems.push("connection identity could not be established");
    } else {
        if (row.database_name !== name || !isScratchDatabaseName(name)) {
            problems.push("the connection is not on the scratch database");
        }
        if (row.cluster_name !== config.expectedClusterName) {
            problems.push("the connection is not on the disposable server");
        }
        if (row.server_port !== null && row.server_port !== undefined &&
            Number(row.server_port) !== config.expectedServerPort) {
            problems.push("the connection reports another server port");
        }
    }

    return { ok: problems.length === 0, problems };

}

/**
 * CP534U: proves - on a fresh maintenance connection - that the
 * configured server IS the disposable one (identity, role, cluster
 * name, port, no foreign databases). For callers that must decide
 * something about the SERVER, not a database on it: the cluster
 * restart gate in disposableCluster.js. Never throws; an
 * unconfigured or unreachable server is { ok: false }.
 *
 * @returns {Promise<{ok: boolean, problems: string[]}>}
 */
export async function verifyDisposableServer(env = process.env) {

    let maintenance;

    try {
        maintenance = maintenanceClient(env);
    } catch (error) {
        return { ok: false, problems: [error.message] };
    }

    const { client, config } = maintenance;

    try {
        await client.connect();
        return await verifyDisposableServerIdentity(client, config, {
            forbiddenDatabaseNames: productionDatabaseNames(env)
        });
    } catch (error) {
        return {
            ok: false,
            problems: [
                "server identity could not be established " +
                `(${(error && error.code) || "connection failed"})`]
        };
    } finally {
        await client.end().catch(() => {});
    }

}

/** Every name the disposable server must not be holding. */
function productionDatabaseNames(env) {

    const configured =
        typeof env.DB_NAME === "string" && !isScratchDatabaseName(env.DB_NAME)
            ? [env.DB_NAME]
            : [];

    return [
        ...FORBIDDEN_DATABASE_NAMES,
        ORIGINAL_DB_NAME,
        ...configured,
        ...readEnvFileValues(ENV_FILES).map((f) => f.DB_NAME)
    ];

}

/** Throws unless a CONNECTED maintenance client is the disposable server. */
async function assertDisposableServer(client, config, env) {

    const identity = await verifyDisposableServerIdentity(client, config, {
        forbiddenDatabaseNames: productionDatabaseNames(env)
    });

    if (!identity.ok) {
        throw new Error(refusal(identity.problems));
    }

}

/**
 * Refuses to proceed unless `name` is a well-formed scratch
 * database name that is not, and cannot be confused with, the
 * production database.
 *
 * Throws rather than returning false. A caller that forgets to
 * check a boolean would be exactly the failure this exists to
 * prevent.
 *
 * @param {string} name
 * @param {object} [env] - injectable for tests.
 */
export function assertNotProduction(name, env = process.env) {

    if (typeof name !== "string" || name.length === 0) {
        throw new Error(
            "SCRATCH DATABASE REFUSED: no database name given."
        );
    }

    // Shape first. This also makes the name safe to interpolate
    // into DDL below, where PostgreSQL does not accept
    // parameters.
    if (!isScratchDatabaseName(name)) {
        throw new Error(
            `SCRATCH DATABASE REFUSED: "${name}" is not a ` +
            "scratch database name. Expected " +
            "8ball_integration_<pid>_<timestamp>."
        );
    }

    const forbidden = new Set(
        FORBIDDEN_DATABASE_NAMES.map((n) => n.toLowerCase())
    );

    // The production database this process started with, frozen
    // at import so a redirect cannot erase it.
    if (ORIGINAL_DB_NAME) {
        forbidden.add(ORIGINAL_DB_NAME);
    }

    // The CURRENT DB_NAME too - unless it is itself a scratch
    // name, which means redirectProcessToScratch() has already
    // run. Without this exception the guard would refuse to drop
    // the very database it just created and pointed the process
    // at. A production name can never match SCRATCH_NAME_RE, so
    // this cannot be used to smuggle one through.
    const configured =
        typeof env.DB_NAME === "string"
            ? env.DB_NAME.trim().toLowerCase()
            : "";

    if (configured && !SCRATCH_NAME_RE.test(configured)) {
        forbidden.add(configured);
    }

    if (forbidden.has(name.toLowerCase())) {
        throw new Error(
            `SCRATCH DATABASE REFUSED: "${name}" is the ` +
            "configured or a known production database. " +
            "Refusing to run integration tests against it."
        );
    }

    return true;

}

/** 8ball_integration_<pid>_<timestamp> */
export function scratchDatabaseName() {
    return `8ball_integration_${process.pid}_${Date.now()}`;
}

/**
 * A connection to the maintenance database.
 *
 * CREATE DATABASE and DROP DATABASE cannot run inside a
 * transaction and cannot run while connected to the database
 * being created or dropped, so they go through `postgres`.
 */
function maintenanceClient(env = process.env) {

    // CP534S: throws before a client exists unless the disposable
    // server is configured. Never DB_*, which .env can supply.
    const config = disposableDatabaseConfig(env);

    const client = new pg.Client({
        host: config.host,
        port: config.port,
        user: config.user,
        password: config.password,
        database: "postgres",
        connectionTimeoutMillis: 5000
    });

    return { client, config };

}

/**
 * Checks that the configured user may CREATE DATABASE, without
 * creating one.
 *
 * Reported separately so a permission problem surfaces as a
 * clear message rather than as a confusing failure halfway
 * through a test run.
 *
 * @returns {Promise<{ok: boolean, user: string, reason?: string}>}
 */
export async function checkCreateDatabasePermission(
    env = process.env
) {

    // CP534S: an unconfigured or unsafe target is reported exactly
    // like an unreachable one - not ok, with the reason - so every
    // suite skips WITHOUT having opened a connection.
    let maintenance;

    try {
        maintenance = maintenanceClient(env);
    } catch (error) {
        return { ok: false, user: undefined, reason: error.message };
    }

    const { client, config } = maintenance;

    try {

        await client.connect();

        const identity = await verifyDisposableServerIdentity(
            client, config,
            { forbiddenDatabaseNames: productionDatabaseNames(env) });

        if (!identity.ok) {
            return {
                ok: false,
                user: config.user,
                reason: refusal(identity.problems)
            };
        }

        const result = await client.query(
            `
            SELECT current_user AS usr,
                   rolcreatedb,
                   rolsuper
            FROM pg_roles
            WHERE rolname = current_user
            `
        );

        const row = result.rows[0] || {};

        const allowed =
            row.rolcreatedb === true || row.rolsuper === true;

        return {
            ok: allowed,
            user: row.usr || config.user,
            rolcreatedb: row.rolcreatedb === true,
            rolsuper: row.rolsuper === true,
            reason: allowed
                ? undefined
                : `PostgreSQL role "${row.usr}" has neither ` +
                  "CREATEDB nor SUPERUSER. It cannot create or " +
                  "drop a scratch database. Grant it with:  " +
                  `ALTER ROLE "${row.usr}" CREATEDB;`
        };

    } catch (error) {

        return {
            ok: false,
            user: config.user,
            reason:
                "Could not reach the maintenance database " +
                `"postgres" (${error.code || error.message}).`
        };

    } finally {

        await client.end().catch(() => {});

    }

}

/**
 * Creates an empty scratch database.
 *
 * @returns {Promise<string>} the database name
 */
export async function createScratchDatabase(
    name = scratchDatabaseName(),
    env = process.env
) {

    assertNotProduction(name, env);

    const { client, config } = maintenanceClient(env);

    try {

        await client.connect();

        // CP534S: no CREATE until the server proves it is the
        // disposable one.
        await assertDisposableServer(client, config, env);

        // Name is regex-validated above; PostgreSQL takes no
        // parameters in DDL, so quoting is the protection. The
        // quotes are also REQUIRED because the name starts with
        // a digit.
        await client.query(`CREATE DATABASE "${name}"`);

        // CP534V: registered the instant it exists, before control
        // returns to a caller that might exit before its finally.
        // CP44W-R11Q: registered OWNED_UNVERIFIED here, BEFORE the OID
        // is read, so a failed or unusable OID read can never leave a
        // database this process created looking unowned.
        registerCreated(name);

        // CP44W-R11P (OPT-1): capture the OID on the SAME connection, the
        // instant the database exists, so teardown can prove by OID that it is
        // dropping THIS instance and not a same-name replacement.
        // CP44W-R11Q: anything but exactly one well-formed OID fails closed -
        // the database stays OWNED_UNVERIFIED and registered, and this
        // process will neither terminate its sessions nor drop it.
        const created = await readDatabaseOid(client, name);

        if (created.status !== OID_PRESENT) {
            throw new Error(
                `OWNERSHIP UNVERIFIED: "${name}" was created but its OID ` +
                `could not be captured (${describeOidRead(created)}) - it ` +
                "will not be terminated or dropped by this process; drop " +
                "it by hand");
        }

        markOwnershipVerified(name, created.oid);

        return name;

    } catch (error) {

        if (error.code === "42501") {
            throw new Error(
                "SCRATCH DATABASE REFUSED: insufficient " +
                `privilege - the role "${config.user}" may not ` +
                "CREATE DATABASE. Grant it with:  " +
                `ALTER ROLE "${config.user}" CREATEDB;`
            );
        }

        throw error;

    } finally {

        await client.end().catch(() => {});

    }

}

/**
 * Runs the repository migrations against the scratch database.
 *
 * Uses the real runner in a child process with DB_NAME
 * overridden, so the migrations applied are exactly the ones a
 * human would apply, in the same order, recorded the same way in
 * schema_migrations.
 */
export function migrateScratchDatabase(name, inheritedEnv = process.env) {

    assertNotProduction(name, inheritedEnv);

    // CP534S: the child's DB_* name the disposable server, so
    // config/database.js in migrate.js cannot take them from .env.
    const env = withDisposableConnection(
        inheritedEnv, disposableDatabaseConfig(inheritedEnv));

    return new Promise((resolve, reject) => {

        const child = spawn(
            process.execPath,
            [path.join("database", "migrate.js")],
            {
                cwd: REPO_ROOT,
                env: { ...env, DB_NAME: name }
            }
        );

        let stdout = "";
        let stderr = "";

        child.stdout.on("data", (d) => { stdout += d; });
        child.stderr.on("data", (d) => { stderr += d; });

        child.on("close", (code) => {

            if (code === 0) {
                resolve({ code, stdout, stderr });
                return;
            }

            reject(new Error(
                `migrate.js exited ${code} for "${name}":\n` +
                stdout + stderr
            ));

        });

    });

}

// ---- CP534X.16: WHICH BACKENDS A DROP MAY END ----
//
// The drop used to pg_terminate_backend() EVERY backend on the
// scratch database. On PostgreSQL 18 that includes any autovacuum
// worker that started after a suite deleted its fixtures, and a
// non-superuser may not signal one - "permission denied to terminate
// process" - so the whole drop failed and the database was left
// behind. Verified on 18.4: to the test role such a worker shows its
// datname but a NULL backend_type and usesysid, and a plain DROP
// DATABASE with it present succeeds, the server ending it
// ("terminating autovacuum process due to administrator command").
//
// So the inventory is read here and the choice made in code: only
// 'client backend' sessions of this very role are terminated.
// Anything else on the database - a worker, another role's session -
// is left to DROP DATABASE, which ends a worker itself and refuses
// ("being accessed by other users") for anything it should not.

/** Every other backend on the database, with what the choice needs. */
export const BACKENDS_SQL =
    "SELECT pid, backend_type, " +
    "usesysid = (SELECT oid FROM pg_roles WHERE rolname = current_user) " +
    "AS own_role " +
    "FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()";

/** Terminates one backend and waits (ms) for it to exit. */
export const TERMINATE_SQL =
    "SELECT pg_terminate_backend($1::integer, $2::bigint) AS terminated";

export const TERMINATE_WAIT_MS = 5000;

// ---- CP44W-R11S: A VERIFIED-OWNED DROP ENDS SESSIONS BY OID ----
//
// BACKENDS_SQL resolves the NAME to whichever database holds it when
// it runs, and TERMINATE_SQL signals a bare pid. Between the first OID
// check and the inventory, a same-name replacement's sessions could be
// listed and ended. For a database this process created and verified,
// both statements are pinned to the recorded OID instead, and the
// termination re-checks every restriction in the same statement - a
// pid that is no longer this role's client backend on THAT database
// instance returns no row and is not signalled. UNOWNED databases (the
// orphan sweep) keep BACKENDS_SQL / TERMINATE_SQL unchanged.

/** Sessions on ONE database instance ($1 = recorded OID), never our own. */
export const OWNED_BACKENDS_SQL =
    "SELECT pid, backend_type, " +
    "usesysid = (SELECT oid FROM pg_roles WHERE rolname = current_user) " +
    "AS own_role, datid::text AS datid " +
    "FROM pg_stat_activity WHERE datid = $1::oid AND pid <> pg_backend_pid()";

/**
 * Terminates pid $1 only if it is still this role's client backend on
 * database instance $2 and not our own backend; waits $3 ms. Zero rows
 * means nothing was signalled. Not atomic: the pg_stat_activity
 * snapshot and the signal are one statement apart, not one instant.
 * CP44W-R11U-AN: the row names the session it acted on (pid, datid), so
 * the caller can confirm it is exactly the one it asked for.
 */
export const OWNED_TERMINATE_SQL =
    "SELECT pid, datid::text AS datid, " +
    "pg_terminate_backend(pid, $3::bigint) AS terminated " +
    "FROM pg_stat_activity " +
    "WHERE pid = $1::integer AND datid = $2::oid " +
    "AND usesysid = (SELECT oid FROM pg_roles WHERE rolname = current_user) " +
    "AND backend_type = 'client backend' AND pid <> pg_backend_pid()";

const isPid = (n) => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;

/**
 * CP44W-R11S: the inventory of one verified database instance, or a
 * thrown CLEANUP FAILED for anything unexpected - a row from another
 * database, a malformed or duplicated pid, no row array.
 */
async function ownedBackends(client, name, oid) {

    const r = await client.query(OWNED_BACKENDS_SQL, [oid]);

    const rows = r && r.rows;
    const problem =
        !Array.isArray(rows) ? "no row array" :
        rows.some((row) => !row || !isPid(Number(row.pid))) ? "a malformed pid" :
        rows.some((row) => String(row.datid) !== oid) ? "a session on another database" :
        new Set(rows.map((row) => Number(row.pid))).size !== rows.length
            ? "a duplicated pid" : null;

    if (problem) {
        throw new Error(
            `CLEANUP FAILED: the session inventory for "${name}" (OID ${oid}) ` +
            `returned ${problem} - not terminating or dropping`);
    }

    return rows.map((row) => ({ ...row, pid: Number(row.pid) }));

}

/**
 * CP44W-R11S: ends this role's client sessions on the verified instance
 * and requires none to be left. Throws CLEANUP FAILED otherwise.
 *
 * CP44W-R11U-AN: every termination must POSITIVELY confirm it ended the
 * session it was sent for - exactly one row, for that pid on that
 * database instance, terminated = true. Zero rows (nothing signalled),
 * false (not ended within the wait), several rows, another pid or
 * database, a malformed row or a query error all stop the cleanup at
 * that session: no further termination, no DROP. A later empty
 * inventory is never accepted in place of that confirmation. The
 * database stays registered and is left for a separately authorised
 * recovery.
 */
async function endOwnedSessions(client, name, oid) {

    for (const pid of terminableBackends(await ownedBackends(client, name, oid))) {

        const r = await client.query(
            OWNED_TERMINATE_SQL, [pid, oid, TERMINATE_WAIT_MS]);

        const rows = r && r.rows;

        if (Array.isArray(rows) && rows.length === 0) {
            throw new Error(
                `CLEANUP FAILED: terminating session ${pid} on "${name}" ` +
                "returned no row - it was not confirmed terminated (not " +
                `signalled: no longer this role's client backend on OID ${oid}) ` +
                "- not dropping");
        }

        const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
        const problem =
            !Array.isArray(rows) ? "no row array" :
            rows.length > 1 ? "more than one row" :
            !row || typeof row !== "object" ? "a malformed row" :
            Number(row.pid) !== pid ? "a row for another session" :
            String(row.datid) !== oid ? "a row for another database" :
            typeof row.terminated !== "boolean" ? "a malformed row" : null;

        if (problem) {
            throw new Error(
                `CLEANUP FAILED: terminating session ${pid} on "${name}" ` +
                `returned an unexpected result (${problem}) - not dropping`);
        }

        if (row.terminated !== true) {
            throw new Error(
                `CLEANUP FAILED: 1 client session(s) on "${name}" did not ` +
                `end within the termination wait (session ${pid}) - not ` +
                "dropping it");
        }

    }

    const lingering = terminableBackends(await ownedBackends(client, name, oid));

    if (lingering.length > 0) {
        throw new Error(
            `CLEANUP FAILED: ${lingering.length} client session(s) on ` +
            `"${name}" did not end - not dropping it`);
    }

}

/**
 * The pids a drop may terminate: this role's own client sessions,
 * and nothing else - never an autovacuum or other background worker.
 *
 * @param {Array<{pid: number, backend_type: string|null,
 *        own_role: boolean|null}>} rows - BACKENDS_SQL rows
 * @returns {number[]}
 */
export function terminableBackends(rows) {
    return (rows || [])
        .filter((row) => row.backend_type === "client backend" &&
            row.own_role === true)
        .map((row) => row.pid);
}

/**
 * Drops the scratch database.
 *
 * Open connections are terminated first: a single leaked client
 * makes DROP DATABASE fail, and a scratch database left behind
 * after every failed run accumulates quickly.
 *
 * Safe to call when the database was never created.
 */
export async function dropScratchDatabase(name, env = process.env) {

    assertNotProduction(name, env);

    // CP44W-R11Q: a database this process created is never handled by
    // name alone. Without a verified OID there is no way to tell our
    // instance from a same-name replacement, so nothing connects.
    const owned = OWNERSHIP.get(name);

    if (owned && !(owned.state === OWNED_VERIFIED && isOid(owned.oid))) {
        throw new Error(
            `CLEANUP REFUSED: "${name}" was created by this process but its ` +
            `ownership is ${owned.state} (no verified OID) - not ` +
            "terminating or dropping; drop it by hand");
    }

    const { client, config } = maintenanceClient(env);

    try {

        await client.connect();

        // CP534S: no termination and no DROP until the server
        // proves it is the disposable one.
        await assertDisposableServer(client, config, env);

        // CP44W-R11P (OPT-1): if THIS process created the database, prove by OID
        // that the name still refers to our instance BEFORE terminating or
        // dropping. A same-name replacement (different OID) is refused, never
        // dropped. Only a database this process never created (UNOWNED - e.g.
        // the orphan sweep) keeps the name-based path. RESIDUAL (documented,
        // NOT eliminated): DROP DATABASE is by name, so a same-role recreate
        // between the final OID read and the DROP is still possible.
        // CP44W-R11Q: only a successful query returning NO row is "absent";
        // an error, a malformed OID or several rows refuse.
        if (owned && await confirmOwnedInstance(
            client, name, owned.oid, "before termination") === OID_ABSENT) {
            recordOwnedAbsent(name);
            return true;
        }

        // CP534X.16: only this role's own CLIENT sessions are ended.
        // An autovacuum worker on the scratch database is never sent a
        // termination: the test role may not signal one (PostgreSQL 18
        // reserves that to pg_signal_autovacuum_worker), and DROP
        // DATABASE stops it by itself.
        if (owned) {

            // CP44W-R11S: verified-owned - by recorded OID, never by name.
            await endOwnedSessions(client, name, owned.oid);

        } else {

            // UNOWNED (the orphan sweep): unchanged, by name.
            for (const pid of terminableBackends(
                (await client.query(BACKENDS_SQL, [name])).rows)) {
                await client.query(TERMINATE_SQL, [pid, TERMINATE_WAIT_MS]);
            }

            // The gate is what is LEFT, not what each call returned: a
            // session that ended on its own reports false, and one that
            // did not end within the wait is still listed here.
            const lingering = terminableBackends(
                (await client.query(BACKENDS_SQL, [name])).rows);

            if (lingering.length > 0) {
                throw new Error(
                    `CLEANUP FAILED: ${lingering.length} client session(s) on ` +
                    `"${name}" did not end - not dropping it`);
            }

        }

        // CP44W-R11P (OPT-1): re-read the OID immediately before DROP. If our
        // instance vanished or was replaced since the check above, refuse rather
        // than drop a different same-name database. (The sub-statement window
        // before the by-name DROP itself remains - documented residual.)
        if (owned && await confirmOwnedInstance(
            client, name, owned.oid, "before DROP") === OID_ABSENT) {
            recordOwnedAbsent(name);
            return true;
        }

        await client.query(`DROP DATABASE IF EXISTS "${name}"`);

        // CP534V: a drop is only reported when it can be seen to
        // have happened. "No error" is not proof - ask.
        const still = await client.query(
            "SELECT 1 FROM pg_database WHERE datname = $1", [name]);

        if (still.rows.length > 0) {
            throw new Error(
                `CLEANUP FAILED: "${name}" still exists after DROP DATABASE`);
        }

        // CP44W-R11Q: the ownership record is deliberately KEPT. If it
        // were deleted, a later drop of this name would be UNOWNED and
        // take the name-based path against whatever now holds the name.
        PENDING_CLEANUP.delete(name);
        VERIFIED_DROPPED.add(name);

        return true;

    } finally {

        await client.end().catch(() => {});

    }

}

// ---- CP534V: NOTHING IS LEFT BEHIND SILENTLY ----
//
// Every database createScratchDatabase() makes is registered the
// moment CREATE succeeds and unregistered only by a VERIFIED drop.
// If the process ends with anything still registered - a suite
// exited early, a drop failed, a finally never ran - the 'exit'
// listener names each database and sets the exit code to 1, so the
// runner reports FAIL instead of the PASS or SKIP the suite was
// about to claim. (An 'exit' listener cannot run async code; it can
// only report. A process killed outright gets no listener at all -
// that is what scripts/sweep-scratch-databases.mjs is for.)

const PENDING_CLEANUP = new Set();

/** CP534V.1: verified drops, so a second cleanup is a no-op. */
const VERIFIED_DROPPED = new Set();

/** CP534V.1: one attempt per database at a time. */
const CLEANUP_IN_FLIGHT = new Map();

// ---- CP44W-R11Q: OWNERSHIP IS EXPLICIT, AND FAILS CLOSED ----
//
// R11P kept name -> OID only when the OID read succeeded, so a CREATE
// whose OID read failed or came back unusable looked exactly like a
// database this process never made - and was dropped by name. Now:
//
//   UNOWNED           no entry: this process did not create it. The
//                     orphan sweep's name-based path, unchanged.
//   OWNED_UNVERIFIED  CREATE succeeded; no usable OID (yet). Recorded
//                     BEFORE the OID is read. Never terminated or
//                     dropped by this process.
//   OWNED_VERIFIED    CREATE succeeded and exactly one valid OID was
//                     captured. Dropped only while that OID still
//                     holds the name.
//
// An entry is never removed - not on a verified drop, not when the
// database is found absent, not on any error - so a name this process
// created can never fall back to UNOWNED.

export const UNOWNED = "UNOWNED";
export const OWNED_UNVERIFIED = "OWNED_UNVERIFIED";
export const OWNED_VERIFIED = "OWNED_VERIFIED";

/** name -> { state, oid } for every database this process created. */
const OWNERSHIP = new Map();

/** What this process knows about owning `name` - a copy. */
export function scratchDatabaseOwnership(name) {
    const entry = OWNERSHIP.get(name);
    return entry ? { ...entry } : { state: UNOWNED, oid: null };
}

function markOwnershipVerified(name, oid) {
    OWNERSHIP.set(name, { state: OWNED_VERIFIED, oid });
}

/** Our instance is verifiably gone: nothing is left to clean up. */
function recordOwnedAbsent(name) {
    PENDING_CLEANUP.delete(name);
    VERIFIED_DROPPED.add(name);
}

/** CP44W-R11P: a database OID is a positive 32-bit integer, carried as text. */
function isOid(s) {
    return typeof s === "string" && /^[1-9][0-9]{0,9}$/.test(s) &&
        Number(s) <= 4294967295;
}

// CP44W-R11Q: the outcomes of one OID read, never conflated. Only
// OID_ABSENT - a successful query that returned no row - means the
// database is not there.
const OID_PRESENT = "PRESENT";
const OID_ABSENT = "ABSENT";
const OID_MALFORMED = "MALFORMED";
const OID_MULTIPLE = "MULTIPLE";
const OID_ERROR = "ERROR";

/**
 * Reads one database's current OID. Never throws.
 *
 * @returns {Promise<{status: string, oid?: string, error?: *}>}
 */
async function readDatabaseOid(client, name) {

    let r;

    try {
        r = await client.query(
            "SELECT oid::text AS oid FROM pg_database WHERE datname = $1", [name]);
    } catch (error) {
        return { status: OID_ERROR, error };
    }

    if (!r || !Array.isArray(r.rows)) return { status: OID_MALFORMED };
    if (r.rows.length === 0) return { status: OID_ABSENT };
    if (r.rows.length > 1) return { status: OID_MULTIPLE };

    const oid = r.rows[0] && r.rows[0].oid;

    return isOid(oid) ? { status: OID_PRESENT, oid } : { status: OID_MALFORMED };

}

function describeOidRead(read) {
    if (read.status === OID_ERROR) {
        return `OID query failed: ${(read.error && read.error.code) ||
            String((read.error && read.error.message) || read.error).split("\n")[0]}`;
    }
    if (read.status === OID_MULTIPLE) return "OID query returned several rows";
    if (read.status === OID_MALFORMED) return "OID query returned a malformed OID";
    if (read.status === OID_ABSENT) return "OID query returned no row";
    return `OID ${read.oid}`;
}

/**
 * CP44W-R11Q: proves `name` still holds the OID this process recorded.
 * Returns OID_PRESENT (ours) or OID_ABSENT (gone); throws CLEANUP
 * REFUSED for anything else.
 */
async function confirmOwnedInstance(client, name, expectedOid, when) {

    const read = await readDatabaseOid(client, name);

    if (read.status === OID_ABSENT) return OID_ABSENT;

    if (read.status === OID_PRESENT && read.oid === expectedOid) {
        return OID_PRESENT;
    }

    throw new Error(
        `CLEANUP REFUSED: "${name}" ${when}: ${describeOidRead(read)}, ` +
        `recorded OID ${expectedOid} - ownership not proven; not ` +
        (when === "before DROP" ? "dropping" : "terminating or dropping"));

}

let exitNetInstalled = false;

/** CP534V + CP44W-R11Q: registered pending AND owned (unverified). */
function registerCreated(name) {

    PENDING_CLEANUP.add(name);
    VERIFIED_DROPPED.delete(name);
    OWNERSHIP.set(name, { state: OWNED_UNVERIFIED, oid: null });

    if (!exitNetInstalled) {
        exitNetInstalled = true;
        process.on("exit", reportLeftBehind);
    }

}

function reportLeftBehind() {

    if (PENDING_CLEANUP.size === 0) return;

    for (const name of PENDING_CLEANUP) {
        const unverified =
            scratchDatabaseOwnership(name).state === OWNED_UNVERIFIED
                ? " Its OID was never captured, so it was not dropped " +
                  "automatically."
                : "";
        console.error(
            `\n  SCRATCH DATABASE LEFT BEHIND: "${name}" was created ` +
            `and never verifiably dropped.${unverified}\n` +
            `  Drop it by hand:  DROP DATABASE "${name}";  or run ` +
            "node scripts/sweep-scratch-databases.mjs");
    }

    process.exitCode = 1;

}

/** Scratch databases this process created and has not yet dropped. */
export function scratchDatabasesPendingCleanup() {
    return [...PENDING_CLEANUP];
}

/**
 * Drops a scratch database for a suite's finally - and NEVER throws,
 * so it cannot replace the error that sent the suite into its
 * finally. Success is printed only for a verified drop; a failure is
 * printed with the name to drop by hand, and the database stays
 * registered, so the process still exits 1.
 *
 * @returns {Promise<{dropped: boolean, error?: Error}>}
 */
export async function cleanupScratchDatabase(
    name, { env = process.env, log = console.log } = {}
) {

    // CP534V.1: at most one drop per database. A repeat call after a
    // verified drop neither reconnects nor reports "dropped" again,
    // and concurrent calls share one attempt. A FAILED attempt is not
    // remembered, so a later call may retry - and until one succeeds
    // the database stays registered and the process exits 1.
    if (VERIFIED_DROPPED.has(name)) {
        return { dropped: true, repeated: true };
    }

    if (CLEANUP_IN_FLIGHT.has(name)) {
        return { ...(await CLEANUP_IN_FLIGHT.get(name)), repeated: true };
    }

    const attempt = (async () => {
        try {
            await dropScratchDatabase(name, env);
            log(`  CLEANUP: scratch database dropped (${name})`);
            return { dropped: true };
        } catch (error) {
            log(`  CLEANUP: FAILED - ` +
                `${String((error && error.message) || error).split("\n")[0]}\n` +
                `  "${name}" is LEFT BEHIND - DROP DATABASE "${name}"; ` +
                "or run node scripts/sweep-scratch-databases.mjs");
            return { dropped: false, error };
        }
    })();

    CLEANUP_IN_FLIGHT.set(name, attempt);

    try {
        return await attempt;
    } finally {
        CLEANUP_IN_FLIGHT.delete(name);
    }

}

/**
 * Every database on the VERIFIED disposable server, for the orphan
 * sweep. The identity check runs on this same connection first, so
 * nothing is listed from any other server.
 *
 * @returns {Promise<Array<{name: string, is_template: boolean,
 *          connections: number}>>}
 */
export async function listDisposableServerDatabases(env = process.env) {

    const { client, config } = maintenanceClient(env);

    try {

        await client.connect();

        await assertDisposableServer(client, config, env);

        const result = await client.query(
            `SELECT d.datname::text AS name,
                    d.datistemplate AS is_template,
                    (SELECT count(*)::int FROM pg_stat_activity a
                     WHERE a.datname = d.datname) AS connections
             FROM pg_database d
             ORDER BY d.datname`);

        return result.rows;

    } finally {

        await client.end().catch(() => {});

    }

}

/**
 * True when a database of this name exists - on the VERIFIED
 * disposable server. CP547: the identity check runs on this same
 * connection first, exactly as in listDisposableServerDatabases, so an
 * existence answer can never come from another server; a mismatch or
 * a failed identity query throws before pg_database is read.
 */
export async function scratchDatabaseExists(
    name, env = process.env
) {

    const { client, config } = maintenanceClient(env);

    try {

        await client.connect();

        await assertDisposableServer(client, config, env);

        const result = await client.query(
            "SELECT 1 FROM pg_database WHERE datname = $1",
            [name]
        );

        return result.rows.length > 0;

    } finally {

        await client.end().catch(() => {});

    }

}

/** A pg.Pool pointed at the scratch database. */
export function scratchPool(name, env = process.env) {

    assertNotProduction(name, env);

    const config = disposableDatabaseConfig(env);

    const pool = new pg.Pool({
        host: config.host,
        port: config.port,
        user: config.user,
        password: config.password,
        database: name,
        connectionTimeoutMillis: 5000
    });

    // ---- CP498: THE TEARDOWN RACE, CLOSED ONCE ----
    //
    // 57P01 is PostgreSQL's admin_shutdown - "terminating
    // connection due to administrator command". On a scratch pool
    // it has exactly one cause: dropScratchDatabase() runs
    // pg_terminate_backend() against every backend on this
    // database before dropping it. An IDLE client that receives
    // that notice makes pg-pool re-emit it on the POOL
    // (Client.idleListener), and a pool with no listener turns it
    // into an unhandled 'error' event that kills the process -
    // after the last assertion and before the summary line, so the
    // runner sees no summary and reports the suite FAILED with
    // every assertion passed. CP496 reproduced exactly that in
    // PaymentCreditProcessorTest, and CP497 found 91 of 105
    // callers equally exposed.
    //
    // This covers idle clients only. An error raised while a
    // client is checked out still rejects that query or surfaces
    // on the client, so nothing a test asserts on is masked.
    //
    // Narrow on purpose: 57P01 returns, EVERY other code is
    // rethrown. A genuine connection fault still fails the suite
    // loudly rather than being swallowed.
    pool.on("error", (error) => {

        if (error && error.code === "57P01") {
            return;
        }

        throw error;

    });

    return pool;

}

/**
 * Points the CURRENT PROCESS at the scratch database.
 *
 * MUST be called before importing server.js, any service, or
 * anything else that reaches config/database.js. After that
 * import the Pool is already built and this has no effect.
 *
 * Returns the previous value so a caller can restore it, though
 * in a test process there is rarely a reason to.
 */
export function redirectProcessToScratch(name, env = process.env) {

    assertNotProduction(name, env);

    // CP534S: the whole connection moves, not only the name - the
    // application pool and any later child must reach the
    // disposable server, never .env's.
    const config = disposableDatabaseConfig(env);

    const previous = env.DB_NAME;

    Object.assign(env, withDisposableConnection({}, config));

    env.DB_NAME = name;

    return previous;

}

/**
 * The whole lifecycle, with cleanup guaranteed.
 *
 * The finally block runs whether the body passed, failed or
 * threw, so a failing test never leaves a database behind.
 *
 * @param {Function} body - async (name) => any
 */
export async function withScratchDatabase(body, env = process.env) {

    const permission = await checkCreateDatabasePermission(env);

    if (!permission.ok) {
        throw new Error(permission.reason);
    }

    const name = scratchDatabaseName();

    assertNotProduction(name, env);

    console.log(`SCRATCH DATABASE: ${name}`);
    console.log("PRODUCTION DATABASE: REFUSED");

    await createScratchDatabase(name, env);

    try {

        await migrateScratchDatabase(name, env);

        return await body(name);

    } finally {

        // CP534V.2: the one authoritative path - never throws, so the
        // body's error survives, and never drops a second time.
        await cleanupScratchDatabase(name, { env });

    }

}
