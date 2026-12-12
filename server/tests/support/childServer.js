// ============================================================
// A CHILD SERVER ON ITS OWN PORT (CP534V)
// ============================================================
//
// ProductionSecurityGateTest booted the real production entry point
// on a hard-coded port 3000 and then sent HTTP requests to
// 127.0.0.1:3000. Anything else already on 3000 - a developer's own
// server - would either have made the boot sections skip or, worse,
// answered those requests itself.
//
// Now:
//   - the port is chosen by the operating system (listen on 0) and
//     handed to the child as PORT, which server.js honours
//     (config/deployment.js resolvePort)
//   - the child counts as listening only when ITS OWN output says
//     "Server running on port <that port>", which server.js prints
//     only after listen() succeeded - a different port, an exit or a
//     timeout is a failure, never "close enough"
//   - stopping waits for the exit, so the caller can then prove the
//     port is free again: the child was what held it
//
// Everything takes injectable children and network so it can be
// tested without starting a backend.

import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** What server.js prints once listen() has succeeded. */
export const LISTENING_LINE = /Server running on port (\d+)\b/;

/**
 * An operating-system-assigned free port on 127.0.0.1. The probe
 * is closed before resolving, so the caller can hand the port on.
 */
export function reserveEphemeralPort({
    host = "127.0.0.1", netImpl = net
} = {}) {
    return new Promise((resolve, reject) => {
        const probe = netImpl.createServer();
        probe.once("error", reject);
        probe.listen(0, host, () => {
            const address = probe.address();
            const port = address && typeof address === "object"
                ? address.port : null;
            probe.close(() => {
                if (Number.isInteger(port) && port > 0) resolve(port);
                else reject(new Error("no ephemeral port was assigned"));
            });
        });
    });
}

/** True if nothing currently holds the port on `host`. */
export function portIsFree(port, { host = "127.0.0.1", netImpl = net } = {}) {
    return new Promise((resolve) => {
        const probe = netImpl.createServer();
        probe.once("error", () => resolve(false));
        probe.once("listening", () => probe.close(() => resolve(true)));
        probe.listen(port, host);
    });
}

/**
 * Waits until `child` itself reports listening on exactly `port`.
 *
 * @returns {Promise<{ok: boolean, reason?: string, log: string}>}
 */
export function waitForChildListening(child, port, { timeoutMs = 25_000 } = {}) {

    return new Promise((resolve) => {

        let log = "";
        let settled = false;

        const finish = (result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            child.stdout?.off?.("data", onData);
            child.stderr?.off?.("data", onData);
            child.off?.("exit", onExit);
            resolve({ ...result, log });
        };

        const onData = (d) => {
            log += String(d);
            const m = log.match(LISTENING_LINE);
            if (m) {
                if (Number(m[1]) === port) finish({ ok: true });
                else finish({ ok: false,
                    reason: `the child listened on port ${m[1]}, not ${port}` });
            }
        };

        const onExit = (code) =>
            finish({ ok: false, reason: `the child exited (code ${code}) ` +
                "before listening" });

        const timer = setTimeout(() =>
            finish({ ok: false, reason: `no listening line within ${timeoutMs}ms` }),
        timeoutMs);

        child.stdout?.on("data", onData);
        child.stderr?.on("data", onData);
        child.once("exit", onExit);

        if (child.exitCode !== null && child.exitCode !== undefined) {
            onExit(child.exitCode);
        }

    });

}

/**
 * Kills the child if it is still running and waits for it to exit.
 *
 * @returns {Promise<{stopped: boolean}>}
 */
export function stopChild(child, { timeoutMs = 5_000 } = {}) {

    if (!child) return Promise.resolve({ stopped: true });

    if (child.exitCode !== null && child.exitCode !== undefined) {
        return Promise.resolve({ stopped: true });
    }

    return new Promise((resolve) => {
        const timer = setTimeout(() => resolve({ stopped: false }), timeoutMs);
        child.once("exit", () => {
            clearTimeout(timer);
            resolve({ stopped: true });
        });
        try {
            child.kill("SIGKILL");
        } catch {
            clearTimeout(timer);
            resolve({ stopped: false });
        }
    });

}

// ============================================================
// CP534X.30: GRACEFUL SHUTDOWN, WITH A BOUNDED FALLBACK
// ============================================================
//
// stopChild() above sends SIGKILL and waits: the child's own shutdown
// - for the server, stopServer({ closePool: true }) - never runs. And a
// parent cannot send SIGTERM instead on Windows: child.kill("SIGTERM")
// terminates outright there too. So a child started with
// withGracefulShutdown() and the IPC stdio below carries
// gracefulShutdownPreload.js, which, asked over the parent's private
// IPC channel, emits SIGTERM IN-PROCESS - the application's existing
// handler does the work.
//
// shutdownChild() then has one bounded lifecycle:
//
//   already exited   report that exit; send nothing, kill nothing
//   graceful         ask; wait up to graceMs for the exit; GRACEFUL only
//                    if it exited by itself with code 0 and no signal
//   fallback         no IPC channel, or no exit in time: SIGKILL, then
//                    wait up to killMs for the ACTUAL exit
//
// It reports what happened - never "stopped" without an exit observed -
// and says nothing about descendants: a grandchild is not killed by
// this, and the result does not claim otherwise.

const CHILD_SERVER_HERE = path.dirname(fileURLToPath(import.meta.url));

/** The test-only preload that turns an IPC request into SIGTERM. */
export const GRACEFUL_SHUTDOWN_PRELOAD =
    path.join(CHILD_SERVER_HERE, "gracefulShutdownPreload.js");

/** Must match gracefulShutdownPreload.js SHUTDOWN_MESSAGE. */
export const GRACEFUL_SHUTDOWN_MESSAGE = "8ball:test-graceful-shutdown";

/** stdio for a child that can be asked to shut down: stdout/stderr piped, plus IPC. */
export const GRACEFUL_STDIO = Object.freeze(["ignore", "pipe", "pipe", "ipc"]);

/** `env` plus the shutdown preload, recording under `dir`. Nothing else changes. */
export function withGracefulShutdown(env, { dir }) {
    if (typeof dir !== "string" || dir === "" || !fs.existsSync(dir)) {
        throw new Error("withGracefulShutdown: the record directory does not exist");
    }
    const existing = typeof env.NODE_OPTIONS === "string" ? env.NODE_OPTIONS.trim() : "";
    const flag = `--import=${pathToFileURL(GRACEFUL_SHUTDOWN_PRELOAD).href}`;
    return {
        ...env,
        NODE_OPTIONS: existing ? `${existing} ${flag}` : flag,
        TEST_GRACEFUL_SHUTDOWN_DIR: dir
    };
}

/**
 * Ask `child` to shut down, and wait - with a bounded SIGKILL fallback.
 *
 * @returns {Promise<{stopped: boolean, alreadyExited: boolean,
 *   requested: boolean, graceful: boolean, forced: boolean,
 *   timedOut: boolean, exitCode: number|null, signal: string|null,
 *   reason: string|null, ms: number}>}
 */
export async function shutdownChild(child, { graceMs = 15_000, killMs = 5_000 } = {}) {

    const started = Date.now();
    const base = { alreadyExited: false, requested: false, graceful: false,
        forced: false, timedOut: false, reason: null };

    if (!child) {
        return { ...base, stopped: true, alreadyExited: true, exitCode: null,
            signal: null, reason: "no child", ms: 0 };
    }
    if (child.exitCode !== null || child.signalCode !== null) {
        return { ...base, stopped: true, alreadyExited: true,
            exitCode: child.exitCode, signal: child.signalCode,
            reason: "already exited", ms: 0 };
    }

    const exited = new Promise((resolve) =>
        child.once("exit", (code, signal) => resolve({ code, signal })));
    const within = (ms) => Promise.race([exited, new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), ms);
        if (typeof timer.unref === "function") timer.unref();
    })]);

    let requested = false;
    let reason = null;
    if (child.connected) {
        try {
            child.send({ type: GRACEFUL_SHUTDOWN_MESSAGE });
            requested = true;
        } catch (error) {
            reason = `the shutdown request could not be sent: ${error.message}`;
        }
    } else {
        reason = "no IPC channel - graceful shutdown could not be requested";
    }

    if (requested) {
        const result = await within(graceMs);
        if (result !== null) {
            const graceful = result.code === 0 && result.signal === null;
            return { ...base, stopped: true, requested, graceful,
                exitCode: result.code, signal: result.signal,
                reason: graceful ? null
                    : `exited with code ${result.code}` +
                      (result.signal ? ` and signal ${result.signal}` : ""),
                ms: Date.now() - started };
        }
        reason = `no exit within ${graceMs}ms of the graceful request`;
    }

    try {
        child.kill("SIGKILL");
    } catch { /* the wait below decides */ }
    const killed = await within(killMs);

    return { ...base, stopped: killed !== null, requested, forced: true,
        timedOut: requested, exitCode: killed ? killed.code : null,
        signal: killed ? killed.signal : null,
        reason: killed ? reason : `${reason}; and no exit within ${killMs}ms of SIGKILL`,
        ms: Date.now() - started };

}

/**
 * The shutdown record a child wrote under `dir`, by pid.
 *
 * @returns {{events: object[], requested: object|null, exit: object|null,
 *            database: string|null, problems: string[]}}
 */
export function readShutdownRecord(dir, pid) {
    const problems = [];
    const events = [];
    const file = path.join(dir, `shutdown-${pid}.jsonl`);
    let text = "";
    try {
        text = fs.readFileSync(file, "utf8");
    } catch {
        return { events, requested: null, exit: null, database: null,
            problems: [`no shutdown record for pid ${pid}`] };
    }
    for (const line of text.split("\n").filter(Boolean)) {
        try {
            events.push(JSON.parse(line));
        } catch {
            problems.push(`pid ${pid}: an unreadable shutdown record line`);
        }
    }
    if (!events.length || events[0].kind !== "armed") {
        problems.push(`pid ${pid}: the armed record is not first`);
    }
    const module = events.find((e) => e.kind === "database-module");
    return {
        events,
        requested: events.find((e) => e.kind === "requested") || null,
        exit: events.find((e) => e.kind === "exit") || null,
        database: module ? module.module : null,
        problems
    };
}

/**
 * Did the child's application pool close before it exited? True only if
 * the exit record holds a snapshot of the pool the APPLICATION loaded,
 * showing it ended with no client left. A missing snapshot is false.
 */
export function poolClosedAtExit(record) {
    const pool = record && record.exit ? record.exit.pool : null;
    return pool !== null && pool !== undefined && pool.ended === true &&
        pool.total === 0 && pool.idle === 0 && pool.waiting === 0;
}
