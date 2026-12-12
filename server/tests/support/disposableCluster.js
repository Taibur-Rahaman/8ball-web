// ============================================================
// DISPOSABLE CLUSTER RESTART GATE (CP534U)
// ============================================================
//
// Three control-plane suites restart PostgreSQL to prove that
// findings, migrations and constraints survive an outage. They used
// to do it whenever a hard-coded /tmp/pg14/.../pg_ctl existed,
// against PGDATA or /tmp/pgdata, with the parent's whole
// environment. Nothing tied that cluster to the database the suite
// was testing: on a machine with that layout it would have bounced
// whatever server lived there, the developer's included.
//
// Now a restart happens only when ALL of these hold, checked in this
// order, and nothing is spawned until every one has:
//
//   1. ALLOW_DISPOSABLE_CLUSTER_RESTART=1 from the invoking process
//      (absent: the restart is reported as NOT RUN - a skip)
//   2. TEST_PG_CTL - an absolute path to an existing pg_ctl binary
//      TEST_PGDATA - an absolute path to an existing data directory
//      (PG_VERSION present), not a well-known service location and
//      not the inherited PGDATA
//      neither declared in .env
//   3. the disposable DATABASE opt-in and TEST_DB_* are valid
//      (CP534S), and TEST_DB_HOST is local - pg_ctl controls only a
//      cluster on this machine
//   4. TEST_PGDATA/postmaster.pid names TEST_PGDATA as its data
//      directory and the disposable server's port, and the cluster's
//      configuration declares the expected cluster_name
//   5. the live server passes the full CP534S identity check on a
//      fresh maintenance connection - same cluster_name, same port,
//      dedicated non-superuser role, no foreign databases
//
// With the opt-in present, any failure of 2-5 THROWS: a run that
// asked for a restart and was misconfigured fails, it does not
// quietly become a skip. Without the opt-in the answer is
// { available: false, reason } and the suite reports SKIP.
//
// pg_ctl is spawned with -D TEST_PGDATA and a minimal environment:
// PATH, the Windows system root, and the optional library path. No
// DB_*, no PG*, no password - pg_ctl needs none - and nothing on its
// command line but the binary, the data directory and the mode.
//
// Every dependency is injectable so each refusal is testable without
// a real pg_ctl, data directory or server. Values are never printed.

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { readEnvFileValues } from "./disposableDatabase.js";
import {
    disposableDatabaseConfig,
    verifyDisposableServer
} from "./scratchDatabase.js";

export const CLUSTER_OPT_IN = "ALLOW_DISPOSABLE_CLUSTER_RESTART";

/** Variables that must come from the invoking process. */
export const CLUSTER_KEYS = Object.freeze([
    CLUSTER_OPT_IN,
    "TEST_PG_CTL",
    "TEST_PGDATA",
    "TEST_PG_LIBRARY_PATH"
]);

/**
 * Data directories that belong to an installed PostgreSQL service.
 * A disposable cluster is created somewhere else, on purpose.
 */
export const SERVICE_DATA_DIRECTORIES = Object.freeze([
    /^\/var\/lib\/postgres(?:ql)?(?:\/|$)/i,
    /^\/var\/lib\/pgsql(?:\/|$)/i,
    /^\/usr\/local\/var\/postgres(?:ql)?(?:@\d+)?(?:\/|$)/i,
    /^\/opt\/homebrew\/var\/postgres(?:ql)?(?:@\d+)?(?:\/|$)/i,
    /^\/usr\/local\/pgsql\/data(?:\/|$)/i,
    /^\/library\/postgresql(?:\/|$)/i,
    /^[a-z]:\/program files(?: \(x86\))?\/postgresql(?:\/|$)/i,
    /^[a-z]:\/programdata\/postgresql(?:\/|$)/i
]);

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const ENV_FILES = [...new Set([
    path.join(REPO_ROOT, ".env"),
    path.resolve(process.cwd(), ".env")
])];

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

const present = (value) =>
    typeof value === "string" && value.trim() !== "";

/** A comparable form of a path: forward slashes, no trailing slash. */
export function normalisePath(p, platform = process.platform) {
    const isWin = platform === "win32";
    const resolved = isWin
        ? path.win32.resolve(String(p))
        : path.posix.resolve(String(p));
    const forward = resolved.split("\\").join("/").replace(/\/+$/, "");
    return isWin ? forward.toLowerCase() : forward;
}

const isAbsolute = (p, platform) =>
    platform === "win32" ? path.win32.isAbsolute(p) : path.posix.isAbsolute(p);

const statOf = (fsApi, p) => {
    try {
        return fsApi.statSync(p);
    } catch {
        return null;
    }
};

/**
 * CP535: the CANONICAL identity of an existing path - every symlink
 * and junction resolved by the filesystem itself (realpathSync.native
 * where the API offers it, else realpathSync). Returns the real path
 * as the filesystem reports it; callers compare normalisePath() forms.
 *
 * There is NO lexical fallback: if the filesystem cannot say what the
 * path really is - no realpath in the API, ENOENT, EACCES, ELOOP,
 * anything - the answer is { ok: false, code } and every caller treats
 * that as "identity not established", i.e. a refusal.
 *
 * @returns {{ok: true, real: string} | {ok: false, code: string}}
 */
export function canonicalPath(p, fsApi = fs) {
    const realpath = fsApi && fsApi.realpathSync;
    const impl = realpath && typeof realpath.native === "function"
        ? realpath.native
        : realpath;
    if (typeof impl !== "function") {
        return { ok: false, code: "NO_REALPATH" };
    }
    try {
        const real = impl.call(fsApi, String(p));
        if (typeof real !== "string" || real === "") {
            return { ok: false, code: "NO_RESULT" };
        }
        return { ok: true, real };
    } catch (error) {
        return {
            ok: false,
            code: (error && typeof error.code === "string")
                ? error.code : "UNKNOWN"
        };
    }
}

const isServiceDirectory = (p, platform) =>
    SERVICE_DATA_DIRECTORIES.some((re) => re.test(normalisePath(p, platform)));

/** .env declarations of the restart variables - each one a refusal. */
export function envFileDeclarationProblems(envFiles) {
    const problems = [];
    for (const file of envFiles) {
        const declared = CLUSTER_KEYS.filter((k) => k in file);
        if (declared.length > 0) {
            problems.push(
                `.env declares ${declared.join(", ")} - these must ` +
                "come from the invoking process, never from .env");
        }
    }
    return problems;
}

/**
 * Validates the restart configuration WITHOUT touching a server or
 * spawning anything. `optedIn` separates "not asked for" (skip) from
 * "asked for and wrong" (refuse).
 */
export function validateClusterRestartConfig(env, {
    envFiles = [],
    fsApi = fs,
    platform = process.platform
} = {}) {

    if (env[CLUSTER_OPT_IN] !== "1") {
        return {
            ok: false,
            optedIn: false,
            problems: [
                `${CLUSTER_OPT_IN} is not "1" - a PostgreSQL restart ` +
                "runs only against a disposable cluster the invoking " +
                "process names explicitly"],
            config: null
        };
    }

    const problems = [...envFileDeclarationProblems(envFiles)];

    const pathApi = platform === "win32" ? path.win32 : path.posix;
    const PG_CTL_NAME = /^pg_ctl(?:\.exe)?$/i;

    const pgCtl = present(env.TEST_PG_CTL) ? env.TEST_PG_CTL.trim() : null;
    let realPgCtl = null;

    if (!pgCtl) {
        problems.push("TEST_PG_CTL is not set");
    } else if (!isAbsolute(pgCtl, platform)) {
        problems.push("TEST_PG_CTL is not an absolute path");
    } else if (!PG_CTL_NAME.test(pathApi.basename(pgCtl))) {
        problems.push("TEST_PG_CTL does not name a pg_ctl binary");
    } else if (!statOf(fsApi, pgCtl)?.isFile?.()) {
        problems.push("TEST_PG_CTL does not exist");
    } else {

        // CP535: what the name ACTUALLY is. A pg_ctl symlink to some
        // other program is that other program.
        const canon = canonicalPath(pgCtl, fsApi);

        if (!canon.ok) {
            problems.push("TEST_PG_CTL could not be resolved to a canonical " +
                `path (${canon.code}) - its identity is not established`);
        } else if (!PG_CTL_NAME.test(pathApi.basename(canon.real))) {
            problems.push("TEST_PG_CTL resolves to a file that is not a " +
                "pg_ctl binary");
        } else {
            const real = statOf(fsApi, canon.real);
            if (!real?.isFile?.()) {
                problems.push("TEST_PG_CTL's canonical target is not an " +
                    "existing file");
            } else if (platform !== "win32" &&
                typeof real.mode === "number" && (real.mode & 0o111) === 0) {
                problems.push("TEST_PG_CTL's canonical target is not " +
                    "executable");
            } else {
                realPgCtl = canon.real;
            }
        }

    }

    const pgdata = present(env.TEST_PGDATA) ? env.TEST_PGDATA.trim() : null;
    let realPgdata = null;

    if (!pgdata) {
        problems.push("TEST_PGDATA is not set");
    } else if (!isAbsolute(pgdata, platform)) {
        problems.push("TEST_PGDATA is not an absolute path");
    } else {

        const normal = normalisePath(pgdata, platform);

        // The name as given - refused even before it is resolved.
        if (isServiceDirectory(pgdata, platform)) {
            problems.push(
                "TEST_PGDATA is an installed PostgreSQL service's data " +
                "directory - a disposable cluster lives elsewhere");
        }

        if (!statOf(fsApi, pgdata)?.isDirectory?.()) {

            problems.push("TEST_PGDATA does not exist");

            // Nothing to resolve; the lexical comparison still refuses
            // an inherited PGDATA spelled the same way.
            if (present(env.PGDATA) &&
                normalisePath(env.PGDATA, platform) === normal) {
                problems.push(
                    "TEST_PGDATA is the inherited PGDATA - the default " +
                    "cluster is never the disposable one");
            }

        } else {

            const canon = canonicalPath(pgdata, fsApi);

            if (!canon.ok) {
                problems.push("TEST_PGDATA could not be resolved to a " +
                    `canonical path (${canon.code}) - its identity is not ` +
                    "established");
            } else {

                realPgdata = canon.real;
                const realNormal = normalisePath(canon.real, platform);

                // The name as RESOLVED: a symlink into a service's data
                // directory is that service's data directory.
                if (isServiceDirectory(canon.real, platform)) {
                    problems.push(
                        "TEST_PGDATA resolves to an installed PostgreSQL " +
                        "service's data directory - a disposable cluster " +
                        "lives elsewhere");
                }

                if (!statOf(fsApi, pathApi.join(canon.real, "PG_VERSION"))) {
                    problems.push(
                        "TEST_PGDATA is not a PostgreSQL data directory");
                }

                if (present(env.PGDATA)) {

                    const inherited = canonicalPath(env.PGDATA.trim(), fsApi);

                    if (inherited.ok) {
                        if (normalisePath(inherited.real, platform) ===
                            realNormal) {
                            problems.push(
                                "TEST_PGDATA is the inherited PGDATA - the " +
                                "default cluster is never the disposable " +
                                "one (same canonical directory)");
                        }
                    } else if (inherited.code === "ENOENT") {
                        // An inherited PGDATA that does not exist cannot
                        // BE the existing target; the spelling is still
                        // compared, and an identical one refused.
                        if (normalisePath(env.PGDATA, platform) === normal) {
                            problems.push(
                                "TEST_PGDATA is the inherited PGDATA - the " +
                                "default cluster is never the disposable one");
                        }
                    } else {
                        problems.push(
                            "the inherited PGDATA could not be resolved to a " +
                            `canonical path (${inherited.code}) - it cannot ` +
                            "be shown to differ from TEST_PGDATA");
                    }

                }

            }

        }

    }

    let libraryPath = null;

    if (present(env.TEST_PG_LIBRARY_PATH)) {
        libraryPath = env.TEST_PG_LIBRARY_PATH.trim();
        if (!isAbsolute(libraryPath, platform) ||
            !statOf(fsApi, libraryPath)?.isDirectory?.()) {
            problems.push(
                "TEST_PG_LIBRARY_PATH is not an existing absolute directory");
        }
    }

    if (problems.length > 0) {
        return { ok: false, optedIn: true, problems, config: null };
    }

    return {
        ok: true,
        optedIn: true,
        problems: [],
        config: Object.freeze({
            pgCtl, pgdata, libraryPath, realPgCtl, realPgdata
        })
    };

}

/** cluster_name as the cluster's own configuration declares it. */
function declaredClusterName(text) {
    let found = null;
    for (const line of String(text).split(/\r?\n/)) {
        const m = line.match(
            /^\s*cluster_name\s*=?\s*(?:'([^']*)'|"([^"]*)"|([^\s#]+))/);
        if (m) found = m[1] ?? m[2] ?? m[3];
    }
    return found;
}

/**
 * What the data directory says about the cluster running from it:
 * postmaster.pid (line 2 data directory, line 4 port) and
 * cluster_name from postgresql.conf, overridden by
 * postgresql.auto.conf as PostgreSQL itself applies them.
 */
export function readClusterDataDirectory(pgdata, fsApi = fs) {

    const read = (name) => {
        try {
            return String(fsApi.readFileSync(path.join(pgdata, name)));
        } catch {
            return null;
        }
    };

    const pid = read("postmaster.pid");
    const lines = pid === null ? [] : pid.split(/\r?\n/);

    const conf = declaredClusterName(read("postgresql.conf") ?? "");
    const auto = declaredClusterName(read("postgresql.auto.conf") ?? "");

    const dataDirectory = lines[1] ?? null;

    // CP535: the directory postmaster.pid names, resolved by the
    // filesystem. null when it cannot be - verifyClusterTarget then
    // refuses; there is no lexical fallback.
    const canon = dataDirectory ? canonicalPath(dataDirectory, fsApi) : null;

    return {
        running: pid !== null,
        dataDirectory,
        realDataDirectory: canon && canon.ok ? canon.real : null,
        realDataDirectoryProblem: canon && !canon.ok ? canon.code : null,
        port: lines[3] !== undefined && /^\d+$/.test(lines[3].trim())
            ? Number(lines[3].trim()) : null,
        clusterName: auto ?? conf
    };

}

/**
 * Ties the data directory pg_ctl would act on to the disposable
 * server the suite is connected to. Pure.
 */
export function verifyClusterTarget({
    config, databaseConfig, dataDirectory, platform = process.platform
}) {

    const problems = [];

    const host = String(databaseConfig.host);

    if (!LOOPBACK.has(host.toLowerCase()) && !host.startsWith("/")) {
        problems.push(
            "TEST_DB_HOST is not local - pg_ctl can only control a " +
            "cluster on this machine, so it cannot be the one connected to");
    }

    if (!dataDirectory.running) {
        problems.push(
            "TEST_PGDATA has no postmaster.pid - no cluster is running " +
            "from it to be the connected one");
    } else {

        // CP535: compared by CANONICAL identity on both sides. Either
        // side unresolved is a refusal, never a lexical comparison.
        if (!dataDirectory.dataDirectory) {
            problems.push(
                "postmaster.pid names another data directory than " +
                "TEST_PGDATA (it names none)");
        } else if (!dataDirectory.realDataDirectory) {
            problems.push(
                "postmaster.pid names another data directory than " +
                "TEST_PGDATA (its canonical path could not be established" +
                (dataDirectory.realDataDirectoryProblem
                    ? `: ${dataDirectory.realDataDirectoryProblem}` : "") +
                ")");
        } else if (!config.realPgdata) {
            problems.push(
                "postmaster.pid names another data directory than " +
                "TEST_PGDATA (TEST_PGDATA's canonical path is not known)");
        } else if (normalisePath(dataDirectory.realDataDirectory, platform) !==
            normalisePath(config.realPgdata, platform)) {
            problems.push(
                "postmaster.pid names another data directory than " +
                "TEST_PGDATA");
        }

        if (dataDirectory.port !== databaseConfig.expectedServerPort) {
            problems.push(
                "the cluster in TEST_PGDATA listens on another port than " +
                "the disposable server");
        }

    }

    if (dataDirectory.clusterName !== databaseConfig.expectedClusterName) {
        problems.push(
            "the cluster in TEST_PGDATA does not declare " +
            "TEST_DB_EXPECTED_CLUSTER_NAME as its cluster_name");
    }

    return problems;

}

/** The only environment pg_ctl is given. */
export function clusterControlEnvironment(config, env = process.env) {
    const out = {};
    for (const key of ["PATH", "Path", "SystemRoot", "SYSTEMROOT"]) {
        if (env[key] !== undefined) out[key] = env[key];
    }
    if (config.libraryPath) {
        out.LD_LIBRARY_PATH = config.libraryPath;
        out.DYLD_LIBRARY_PATH = config.libraryPath;
    }
    return out;
}

const refused = (problems) =>
    new Error("CLUSTER RESTART REFUSED: " + problems.join("; "));

/**
 * Restarts the disposable cluster - or explains why not.
 *
 * Gate order (CP535), each one able only to REFUSE:
 *   1. the invoking-process opt-in (absent: a skip, nothing read)
 *   2. the explicit paths, by canonical identity
 *   3. the .env declarations - an unreadable .env is a refusal
 *   4. the disposable database configuration
 *   5. the data directory's identity
 *   6. the live server's identity
 * and only then is pg_ctl spawned, once.
 *
 * @param {object} [options]
 * @param {Array<object>|Function} [options.envFiles] - parsed .env
 *        contents, or a function returning them. The default reads
 *        the real .env files, and only after the opt-in is seen.
 * @returns {Promise<{available: false, reason: string} |
 *          {available: true, code: number|null, signal: string|null,
 *           ok: boolean, failure: string|null, errorCode: string|null}>}
 *          available:false only when the opt-in is absent (a skip);
 *          every refusal throws before anything is spawned. Once
 *          spawned, ok is true ONLY for a pg_ctl that exited 0; a
 *          launch failure, a child 'error', a non-zero exit or a
 *          timeout is ok:false with failure naming which.
 */
export async function restartDisposableCluster({
    env = process.env,
    fsApi = fs,
    platform = process.platform,
    envFiles = () => readEnvFileValues(ENV_FILES),
    databaseConfig = () => disposableDatabaseConfig(env),
    verifyServer = () => verifyDisposableServer(env),
    spawnImpl = spawn,
    settleMs = 1200,
    timeoutMs = 60_000
} = {}) {

    // 1 + 2: opt-in, then the explicit paths. Nothing is read from
    // .env until the invoking process has asked for a restart.
    const validated = validateClusterRestartConfig(env,
        { envFiles: [], fsApi, platform });

    if (!validated.optedIn) {
        return {
            available: false,
            reason: "NOT RUN - " + validated.problems.join("; ")
        };
    }

    if (!validated.ok) {
        throw refused(validated.problems);
    }

    // 3: the .env declarations. A file that exists but cannot be read
    // could declare anything - refused, never treated as empty.
    let parsedEnvFiles;

    try {
        parsedEnvFiles = typeof envFiles === "function"
            ? envFiles() : envFiles;
    } catch (error) {
        throw refused([
            "the .env files could not be inspected: " +
            ((error && error.message) || "unknown error")]);
    }

    if (!Array.isArray(parsedEnvFiles)) {
        throw refused(["the .env files could not be inspected: no result"]);
    }

    const declared = envFileDeclarationProblems(parsedEnvFiles);

    if (declared.length > 0) {
        throw refused(declared);
    }

    let dbConfig;

    try {
        dbConfig = databaseConfig();
    } catch (error) {
        throw refused([error.message]);
    }

    const targetProblems = verifyClusterTarget({
        config: validated.config,
        databaseConfig: dbConfig,
        dataDirectory: readClusterDataDirectory(
            validated.config.pgdata, fsApi),
        platform
    });

    if (targetProblems.length > 0) {
        throw refused(targetProblems);
    }

    const server = await verifyServer();

    if (!server || server.ok !== true) {
        throw refused((server && server.problems) ||
            ["server identity could not be established"]);
    }

    // CP535: a launch that throws is a FAILED restart, reported - not
    // an exception that escapes half-way, and never a success.
    let child;

    try {
        child = spawnImpl(validated.config.pgCtl,
            ["-D", validated.config.pgdata, "-m", "fast", "-w", "-t", "30",
                "restart"],
            {
                stdio: ["ignore", "pipe", "pipe"],
                env: clusterControlEnvironment(validated.config, env)
            });
    } catch (error) {
        return failedLaunch("SPAWN_THROWN", error);
    }

    if (!child || typeof child.on !== "function") {
        return failedLaunch("SPAWN_INVALID", null);
    }

    const outcome = await awaitChild(child, timeoutMs);

    if (outcome.code !== null && settleMs > 0) {
        await new Promise((r) => setTimeout(r, settleMs));
    }

    return {
        available: true,
        code: outcome.code,
        signal: outcome.signal,
        ok: outcome.failure === null && outcome.code === 0,
        failure: outcome.failure,
        errorCode: outcome.errorCode
    };

}

/** A pg_ctl that never started. Only the error CODE is kept. */
function failedLaunch(failure, error) {
    return {
        available: true,
        code: null,
        signal: null,
        ok: false,
        failure,
        errorCode: error && typeof error.code === "string"
            ? error.code : null
    };
}

/**
 * Waits for a spawned pg_ctl. CP535: exactly one of 'error', 'exit'
 * or the timeout settles it - whichever comes first; anything after is
 * ignored. The timer is cleared on every path. stdout and stderr are
 * drained and DISCARDED (never buffered, never printed - they could
 * echo a path or a setting), so a chatty child cannot block on a full
 * pipe. A stream error is swallowed with the stream, not raised.
 */
function awaitChild(child, timeoutMs) {

    for (const stream of [child.stdout, child.stderr]) {
        if (stream && typeof stream.on === "function") {
            stream.on("error", () => {});
            stream.on("data", () => {});
            if (typeof stream.resume === "function") {
                stream.resume();
            }
        }
    }

    return new Promise((resolve) => {

        let settled = false;
        let timer = null;

        const settle = (result) => {
            if (settled) return;
            settled = true;
            if (timer !== null) {
                clearTimeout(timer);
                timer = null;
            }
            resolve(result);
        };

        const kill = () => {
            try { child.kill("SIGKILL"); } catch {}
        };

        child.on("error", (error) => {
            if (!settled) kill();
            settle({
                code: null,
                signal: null,
                failure: "CHILD_ERROR",
                errorCode: error && typeof error.code === "string"
                    ? error.code : null
            });
        });

        child.on("exit", (exitCode, signal) => {
            const code = typeof exitCode === "number" ? exitCode : null;
            settle({
                code,
                signal: typeof signal === "string" ? signal : null,
                failure: code === 0 ? null
                    : (code === null ? "EXIT_SIGNAL" : "EXIT_NONZERO"),
                errorCode: null
            });
        });

        timer = setTimeout(() => {
            kill();
            settle({
                code: null, signal: null, failure: "TIMEOUT", errorCode: null
            });
        }, timeoutMs);

    });

}
