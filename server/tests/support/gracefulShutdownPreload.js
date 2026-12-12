/**
 * ---- CP534X.30: GRACEFUL SHUTDOWN OF A TEST CHILD (TEST-ONLY PRELOAD) ----
 *
 * The application already shuts down gracefully on SIGTERM/SIGINT:
 * server.js installSignalHandlers() runs stopServer({ closePool: true }),
 * which drains workers and awaits pgPool.end(). But a parent cannot
 * deliver SIGTERM to a child on Windows - child.kill("SIGTERM") there
 * terminates the process outright, exactly like SIGKILL, so that
 * handler never runs. (Measured in CP534X.30: the handler did not run.)
 *
 * This preload gives the PARENT a way to ask instead, over the private
 * IPC channel it opened when it spawned the child (stdio "ipc"). On the
 * message { type: SHUTDOWN_MESSAGE } it emits "SIGTERM" in-process, so
 * the application's OWN handler runs - no shutdown logic is duplicated,
 * no endpoint is added, and nothing outside the parent can trigger it.
 * The channel is unref'd, so it never keeps the child alive.
 *
 * ---- WHAT IT RECORDS (shutdown-<pid>.jsonl, synchronously) ----
 *
 *   armed            whether an IPC channel exists
 *   database-module  which database module the app loaded: the REAL
 *                    config/database.js, or the CP534X.26C stand-in
 *   requested        the request arrived; how many SIGTERM listeners the
 *                    app had installed (0 means nothing will shut down)
 *   no-handler       there was none - the parent's timeout decides
 *   exit             the exit code, and a snapshot of THAT module's pool
 *                    object as the process exits: ended, ending, and its
 *                    total/idle/waiting client counts
 *
 * Nothing else: no environment value, credential, SQL or payload.
 *
 * ---- FAIL-CLOSED ----
 *
 * The record file is opened with "wx" at load; if it cannot be, this
 * throws and the child does not start. A later write failure prints
 * GRACEFUL-SHUTDOWN-RECORD-FAILURE on stderr. Nothing goes to stdout.
 */

import fs from "node:fs";
import path from "node:path";
import nodeModule from "node:module";

/** The one message this preload acts on. */
export const SHUTDOWN_MESSAGE = "8ball:test-graceful-shutdown";

const DIR = process.env.TEST_GRACEFUL_SHUTDOWN_DIR;

if (DIR) {

    const fd = fs.openSync(path.join(DIR, `shutdown-${process.pid}.jsonl`), "wx");
    let seq = 0;

    const write = (record) => {
        try {
            fs.writeSync(fd, JSON.stringify({ seq: seq++, t: Date.now(),
                pid: process.pid, ...record }) + "\n");
        } catch {
            try {
                fs.writeSync(2, `\nGRACEFUL-SHUTDOWN-RECORD-FAILURE pid=${process.pid}\n`);
            } catch { /* nowhere left to report */ }
        }
    };

    const ipc = Boolean(process.channel);
    write({ kind: "armed", ipc });

    // Which database module did the application load? Observed in the
    // LOAD hook, so it sees the final URL whatever resolve hooks (such as
    // the stand-in injection) redirected it to.
    let databaseUrl = null;
    let databaseKind = null;
    nodeModule.registerHooks({
        load(url, context, nextLoad) {
            const bare = String(url).split(/[?#]/)[0];
            if (databaseUrl === null) {
                if (/\/server\/config\/database\.js$/i.test(bare)) {
                    databaseUrl = url;
                    databaseKind = "application";
                } else if (/\/server\/tests\/support\/rejectingApplicationDatabase\.js$/i.test(bare)) {
                    databaseUrl = url;
                    databaseKind = "stand-in";
                }
                if (databaseUrl !== null) {
                    write({ kind: "database-module", module: databaseKind });
                }
            }
            return nextLoad(url, context);
        }
    });

    let pool = null;
    let requested = false;

    if (ipc) {
        process.channel.unref();
        process.on("message", async (message) => {
            if (!message || message.type !== SHUTDOWN_MESSAGE || requested) {
                return;
            }
            requested = true;
            if (databaseUrl !== null) {
                try {
                    // The cached instance the application itself holds.
                    pool = (await import(databaseUrl)).default;
                } catch {
                    pool = null;
                }
            }
            const listeners = process.listenerCount("SIGTERM");
            write({ kind: "requested", sigtermListeners: listeners, database: databaseKind });
            if (listeners === 0) {
                write({ kind: "no-handler" });
                return;
            }
            process.emit("SIGTERM", "SIGTERM");
        });
    }

    process.on("exit", (code) => {
        const snapshot = pool !== null && typeof pool === "object" ? {
            ended: pool.ended === true,
            ending: pool.ending === true,
            total: Number.isFinite(pool.totalCount) ? pool.totalCount : null,
            idle: Number.isFinite(pool.idleCount) ? pool.idleCount : null,
            waiting: Number.isFinite(pool.waitingCount) ? pool.waitingCount : null
        } : null;
        write({ kind: "exit", code, requested, database: databaseKind, pool: snapshot });
    });

}
