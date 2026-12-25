// ============================================================
// DISPOSABLE TEST DATABASE - OPT-IN AND IDENTITY (CP534S)
// ============================================================
//
// CP534R found that the scratch harness isolated by database NAME
// only: every scratch database was created on whatever server
// DB_HOST/DB_PORT named, with whatever credentials DB_USER and
// DB_PASSWORD held - in practice the production server and the
// application's own role, loaded from .env.
//
// This module is the SERVER half of the isolation. Nothing in the
// harness may open a connection until:
//
//   1. the invoking process has opted in explicitly:
//        ALLOW_DISPOSABLE_TEST_DATABASE=1
//   2. it names the disposable server and a dedicated role in
//      their OWN variables, never DB_*:
//        TEST_DB_HOST, TEST_DB_PORT, TEST_DB_USER, TEST_DB_PASSWORD
//   3. it names the identity that server must report:
//        TEST_DB_EXPECTED_CLUSTER_NAME   (8ball_disposable_<suffix>)
//        TEST_DB_EXPECTED_SERVER_PORT    (optional; the port the
//                                         server reports for itself,
//                                         e.g. 5432 inside a container
//                                         published on 55432)
//
// and, once connected, the server must PROVE it is that server
// (verifyDisposableServerIdentity) before anything is created.
//
// ---- WHY THE VARIABLES ARE NOT DB_* ----
// Every suite and the runner load .env, and dotenv fills in any
// DB_* the shell left unset. A check on DB_HOST could therefore be
// satisfied by .env without anyone choosing a server. The TEST_DB_*
// names are refused outright if .env declares them, so they can
// only come from the process that launched the run.
//
// ---- WHY cluster_name ----
// current_setting('cluster_name') is readable by any role, unlike
// pg_control_system(). A disposable server is provisioned with
// cluster_name = 8ball_disposable_<suffix>; a production server is
// never given that prefix, so a misdirected connection fails here.
//
// ---- NOTHING SECRET IS EVER PRINTED ----
// Problems name VARIABLES, never their values. Passwords are only
// ever compared.
//
// Pure apart from readEnvFileValues(), so every rejection can be
// tested without PostgreSQL.

import fs from "node:fs";
import dotenv from "dotenv";

export const DISPOSABLE_OPT_IN = "ALLOW_DISPOSABLE_TEST_DATABASE";

/**
 * CP534X.23: true ONLY when the opt-in was never given - unset, or set
 * to nothing. That and only that is a reason to SKIP a database-backed
 * suite before it does anything. Any other value - "0", "yes", a "1"
 * beside a forbidden port, a "1" that came from .env - is someone
 * TRYING to opt in, and must reach the validator and fail closed
 * there, never be quietly reported as a skip.
 *
 * @param {object} [env]
 * @returns {boolean}
 */
export function disposableOptInAbsent(env = process.env) {
    const value = env[DISPOSABLE_OPT_IN];
    return value === undefined || value === null || String(value).trim() === "";
}

/** Variables that must come from the invoking process. */
export const DISPOSABLE_KEYS = Object.freeze([
    DISPOSABLE_OPT_IN,
    "TEST_DB_HOST",
    "TEST_DB_PORT",
    "TEST_DB_USER",
    "TEST_DB_PASSWORD",
    "TEST_DB_EXPECTED_CLUSTER_NAME",
    "TEST_DB_EXPECTED_SERVER_PORT"
]);

/**
 * PostgreSQL's default port. A disposable server must not sit on
 * it: the default is where a developer's real server already is,
 * and "nothing set" must never resolve to "the real one".
 */
export const PROHIBITED_PORTS = Object.freeze([5432]);

/** Roles a dedicated test role may not be. */
export const PROHIBITED_ROLES = Object.freeze(["postgres"]);

/** cluster_name a disposable server must report. */
export const DISPOSABLE_CLUSTER_RE = /^8ball_disposable_[a-z0-9_]+$/;

/** Databases that may exist on a disposable server. */
const SYSTEM_DATABASES = new Set(["postgres", "template0", "template1"]);
const SCRATCH_RE = /^8ball_integration_[0-9]+_[0-9]+$/;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

const normaliseHost = (host) => {
    const h = String(host).trim().toLowerCase();
    return LOOPBACK.has(h) ? "loopback" : h;
};

const present = (value) =>
    typeof value === "string" && value.trim() !== "";

/**
 * An .env file that EXISTS but could not be read (CP535). Its
 * declarations are unknown, so every gate that consults .env must
 * refuse rather than proceed as if the file were empty. The message
 * names the file and the error code only - never any contents.
 */
export class EnvFileReadError extends Error {
    constructor(file, cause) {
        const causeCode = (cause && typeof cause.code === "string")
            ? cause.code : "UNKNOWN";
        super(`ENV FILE UNREADABLE: ${file} exists but could not be read ` +
            `(${causeCode}) - its declarations are unknown, so this is a ` +
            "refusal, not an empty file");
        this.name = "EnvFileReadError";
        this.code = "ENV_FILE_UNREADABLE";
        this.file = file;
        this.causeCode = causeCode;
    }
}

/**
 * Key/value pairs declared in .env files, parsed but never applied.
 *
 * CP535: FAIL CLOSED. Only a file that genuinely does not exist
 * (ENOENT) contributes nothing - an absent optional .env. Any other
 * failure - permission denied, a directory where the file should be,
 * an I/O error - throws EnvFileReadError: a file that is there but
 * unreadable may declare exactly what a gate must refuse, and treating
 * it as empty would let that declaration through unseen.
 *
 * @param {string[]} files
 * @param {object} [options]
 * @param {object} [options.fsApi] - injectable filesystem (tests)
 * @returns {Array<object>}
 * @throws {EnvFileReadError}
 */
export function readEnvFileValues(files, { fsApi = fs } = {}) {
    return files.flatMap((file) => {
        let raw;
        try {
            raw = fsApi.readFileSync(file);
        } catch (error) {
            if (error && error.code === "ENOENT") {
                return [];
            }
            throw new EnvFileReadError(file, error);
        }
        return [dotenv.parse(raw)];
    });
}

/**
 * The connections this run must never be pointed at: what .env
 * declares, plus what the process held before any redirect.
 *
 * @param {object} args
 * @param {Array<object>} [args.envFiles] - parsed .env contents
 * @param {object} [args.snapshot] - {DB_HOST, DB_PORT, DB_USER,
 *        DB_PASSWORD, CENSUS_DB_USER} captured at import
 */
export function productionConnections({ envFiles = [], snapshot = {} } = {}) {
    return [...envFiles, snapshot]
        .map((source) => ({
            host: present(source.DB_HOST) ? source.DB_HOST : null,
            port: present(source.DB_PORT) ? Number(source.DB_PORT) : null,
            users: [source.DB_USER, source.CENSUS_DB_USER].filter(present),
            password: typeof source.DB_PASSWORD === "string" &&
                source.DB_PASSWORD !== "" ? source.DB_PASSWORD : null,
            declaredKeys: Object.keys(source)
        }));
}

/**
 * Validates the disposable-database configuration WITHOUT
 * connecting. Every problem is collected, not just the first, so a
 * misconfigured run says everything that is wrong at once.
 *
 * @param {object} env - the process environment (or a test double)
 * @param {object} [options]
 * @param {Array} [options.production] - productionConnections()
 * @param {Array<object>} [options.envFiles] - parsed .env contents
 * @returns {{ok: boolean, problems: string[], config: object|null}}
 */
export function validateDisposableDatabaseConfig(
    env, { production = [], envFiles = [] } = {}
) {

    const problems = [];

    if (env[DISPOSABLE_OPT_IN] !== "1") {
        problems.push(
            `${DISPOSABLE_OPT_IN} is not "1" - database-backed tests ` +
            "run only against a disposable server the invoking " +
            "process names explicitly");
        // Nothing else is meaningful without the opt-in, and the
        // remaining checks would only add noise.
        return { ok: false, problems, config: null };
    }

    for (const file of envFiles) {
        const declared = DISPOSABLE_KEYS.filter((k) => k in file);
        if (declared.length > 0) {
            problems.push(
                `.env declares ${declared.join(", ")} - these must ` +
                "come from the invoking process, never from .env");
        }
    }

    for (const key of ["TEST_DB_HOST", "TEST_DB_PORT", "TEST_DB_USER",
        "TEST_DB_EXPECTED_CLUSTER_NAME"]) {
        if (!present(env[key])) {
            problems.push(`${key} is not set`);
        }
    }

    if (!present(env.TEST_DB_PASSWORD)) {
        problems.push("TEST_DB_PASSWORD is not set");
    }

    const port = Number(env.TEST_DB_PORT);
    const portValid = present(env.TEST_DB_PORT) &&
        /^[0-9]+$/.test(env.TEST_DB_PORT.trim()) &&
        port >= 1024 && port <= 65535;

    if (present(env.TEST_DB_PORT) && !portValid) {
        problems.push("TEST_DB_PORT is not an integer from 1024 to 65535");
    }

    if (portValid && PROHIBITED_PORTS.includes(port)) {
        problems.push(
            `TEST_DB_PORT is ${port}, PostgreSQL's default - a ` +
            "disposable server must listen on a port of its own");
    }

    let serverPort = portValid ? port : null;

    if (present(env.TEST_DB_EXPECTED_SERVER_PORT)) {
        const raw = env.TEST_DB_EXPECTED_SERVER_PORT.trim();
        serverPort = Number(raw);
        if (!/^[0-9]+$/.test(raw) || serverPort < 1 || serverPort > 65535) {
            problems.push(
                "TEST_DB_EXPECTED_SERVER_PORT is not an integer port");
            serverPort = null;
        }
    }

    const user = present(env.TEST_DB_USER) ? env.TEST_DB_USER.trim() : null;

    if (user && PROHIBITED_ROLES.includes(user.toLowerCase())) {
        problems.push(
            "TEST_DB_USER is a built-in superuser role - use a " +
            "dedicated test role");
    }

    const cluster = present(env.TEST_DB_EXPECTED_CLUSTER_NAME)
        ? env.TEST_DB_EXPECTED_CLUSTER_NAME.trim() : null;

    if (cluster && !DISPOSABLE_CLUSTER_RE.test(cluster)) {
        problems.push(
            "TEST_DB_EXPECTED_CLUSTER_NAME must match " +
            "8ball_disposable_<suffix> (lowercase letters, digits, _)");
    }

    const host = present(env.TEST_DB_HOST) ? env.TEST_DB_HOST.trim() : null;

    for (const prod of production) {

        if (host && portValid && prod.host !== null &&
            normaliseHost(prod.host) === normaliseHost(host) &&
            (prod.port ?? 5432) === port) {
            problems.push(
                "TEST_DB_HOST/TEST_DB_PORT name the configured " +
                "application database server (DB_HOST/DB_PORT)");
        }

        if (user && prod.users.some((u) =>
            u.toLowerCase() === user.toLowerCase())) {
            problems.push(
                "TEST_DB_USER is the application or census role " +
                "(DB_USER/CENSUS_DB_USER) - use a dedicated test role");
        }

        if (present(env.TEST_DB_PASSWORD) && prod.password !== null &&
            prod.password === env.TEST_DB_PASSWORD) {
            problems.push(
                "TEST_DB_PASSWORD is the application database " +
                "password (DB_PASSWORD)");
        }

    }

    if (problems.length > 0) {
        return { ok: false, problems: [...new Set(problems)], config: null };
    }

    return {
        ok: true,
        problems: [],
        config: Object.freeze({
            host,
            port,
            user,
            password: env.TEST_DB_PASSWORD,
            expectedClusterName: cluster,
            expectedServerPort: serverPort
        })
    };

}

/** One round trip; every column is readable by an ordinary role. */
export const IDENTITY_SQL = `
    SELECT current_user::text                   AS role_name,
           current_database()::text             AS database_name,
           inet_server_port()                   AS server_port,
           current_setting('cluster_name')      AS cluster_name,
           r.rolsuper                           AS rolsuper,
           r.rolcreatedb                        AS rolcreatedb,
           ARRAY(SELECT datname::text FROM pg_database
                 ORDER BY datname)              AS databases
    FROM pg_roles r
    WHERE r.rolname = current_user
`;

/**
 * Proves that a CONNECTED maintenance client is talking to the
 * disposable server as the dedicated role, and that the server
 * holds nothing but system and scratch databases. Run before any
 * CREATE or DROP.
 *
 * Fails closed: a query error, a missing row or a missing column
 * is "identity could not be established", never a pass.
 *
 * @param {{query: Function}} client - connected to "postgres"
 * @param {object} config - validateDisposableDatabaseConfig().config
 * @param {object} [options]
 * @param {string[]} [options.forbiddenDatabaseNames] - production
 *        names, refused by name even if the allowlist changed
 * @returns {Promise<{ok: boolean, problems: string[]}>}
 */
export async function verifyDisposableServerIdentity(
    client, config, { forbiddenDatabaseNames = [] } = {}
) {

    let row;

    try {
        const result = await client.query(IDENTITY_SQL);
        row = result && result.rows && result.rows[0];
    } catch (error) {
        return {
            ok: false,
            problems: [
                "server identity could not be established " +
                `(${(error && error.code) || "query failed"})`]
        };
    }

    if (!row) {
        return {
            ok: false,
            problems: [
                "server identity could not be established " +
                "(no pg_roles row for current_user)"]
        };
    }

    const problems = [];

    if (row.role_name !== config.user) {
        problems.push("current_user is not TEST_DB_USER");
    }

    if (row.database_name !== "postgres") {
        problems.push(
            "current_database() is not the maintenance database");
    }

    // A Unix-socket connection has no server port to report.
    if (row.server_port === null || row.server_port === undefined) {
        if (!String(config.host).startsWith("/")) {
            problems.push(
                "inet_server_port() is unavailable over TCP - the " +
                "server address cannot be verified");
        }
    } else if (Number(row.server_port) !== config.expectedServerPort) {
        problems.push(
            "inet_server_port() does not match " +
            "TEST_DB_EXPECTED_SERVER_PORT (or TEST_DB_PORT)");
    }

    if (row.cluster_name !== config.expectedClusterName) {
        problems.push(
            "cluster_name does not match TEST_DB_EXPECTED_CLUSTER_NAME");
    }

    if (row.rolsuper !== false) {
        problems.push(
            "TEST_DB_USER is a superuser - the dedicated test role " +
            "needs CREATEDB only");
    }

    if (row.rolcreatedb !== true) {
        problems.push("TEST_DB_USER lacks CREATEDB");
    }

    const databases = Array.isArray(row.databases) ? row.databases : null;

    if (databases === null) {
        problems.push(
            "server identity could not be established " +
            "(database list unavailable)");
    } else {

        const forbidden = new Set(
            forbiddenDatabaseNames
                .filter(present)
                .map((n) => n.trim().toLowerCase()));

        if (databases.some((d) => forbidden.has(String(d).toLowerCase()))) {
            problems.push(
                "this server holds the configured production " +
                "database - it is not disposable");
        }

        const foreign = databases.filter((d) =>
            !SYSTEM_DATABASES.has(d) && !SCRATCH_RE.test(d));

        if (foreign.length > 0) {
            problems.push(
                `this server holds ${foreign.length} database(s) that ` +
                "are neither system nor 8ball_integration_* - a " +
                "disposable server holds no other data");
        }

    }

    return { ok: problems.length === 0, problems };

}

/**
 * A copy of `env` whose DB_* point at the disposable server, for
 * child processes and for redirecting this process.
 */
export function withDisposableConnection(env, config) {
    return {
        ...env,
        DB_HOST: config.host,
        DB_PORT: String(config.port),
        DB_USER: config.user,
        DB_PASSWORD: config.password
    };
}

/**
 * DB_* that cannot reach any server (CP534T). Used by
 * severApplicationDatabase.js and by any launcher whose child must
 * not connect at all.
 *
 * CP534X.26A: the host is the loopback IP literal, not a name. The
 * former "application-database.invalid" never resolved, but asking
 * still sent a DNS query to whatever resolver the machine uses. An
 * IP literal is never looked up, so nothing leaves the machine. Port
 * 1 is privileged (below 1024), never a PostgreSQL port, and nothing
 * is EXPECTED to listen on it, so a stray connection is refused at
 * once - it cannot reach the server .env names. That last part is an
 * assumption about the machine, not a guarantee: TestHarnessDatabase-
 * AccessTest F5e proves the port closed before relying on it, and if
 * something did listen there it would receive only the placeholder
 * role, database and password below - never a real credential.
 */
export const SEVERED_CONNECTION = Object.freeze({
    DB_HOST: "127.0.0.1",
    DB_PORT: "1",
    DB_NAME: "8ball_application_database_severed",
    DB_USER: "application_database_severed",
    DB_PASSWORD: "application_database_severed",
    DB_POOL_CONNECT_TIMEOUT_MS: "10000",
    DB_POOL_IDLE_TIMEOUT_MS: "30000"
});

/** The message every refusal carries, so callers can match it. */
export function refusal(problems) {
    return "DISPOSABLE DATABASE REFUSED: " + problems.join("; ");
}
