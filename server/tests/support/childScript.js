// ============================================================
// A CHILD SCRIPT, ITS PROCESSES, AND THEIR CLEANUP (CP534X.23)
// ============================================================
//
// A suite that races real processes writes a small module, spawns
// node on it a few times, and reads one JSON line back from each.
// ControlPlaneRecoveryLongRunTest did that with a FIXED name in the
// repository root, removed it only on its success path, and gave its
// children no timeout: an exception between the write and the
// unlink left the file behind, a hung child hung the suite, and a
// child still running at the drop was still connected to it.
//
// createChildScript() owns all three:
//
//   - the file gets a name unique to this process and moment, and is
//     written with the `wx` flag, so it can never overwrite - and
//     cleanup can therefore never delete - a file it did not create;
//   - every child it spawns is tracked until it has exited, and each
//     run has a timeout that kills its child;
//   - cleanup() kills every live child and WAITS for it to exit,
//     then removes the file. It is idempotent, never throws, and
//     reports what it could not do - so a suite's finally can call
//     it before the drop and fail loudly on a bad result.
//
// Node built-ins only, so ScratchCleanupAndSweepTest drives it with
// real processes and no database.

import fs from "node:fs";
import path from "node:path";
import { spawn as nodeSpawn } from "node:child_process";

const wait = (ms) => new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === "function") timer.unref();
});

/**
 * @param {object} options
 * @param {string} options.dir - where the file lives (it resolves its
 *        own relative imports from here)
 * @param {string} options.prefix - file-name prefix, e.g. "_cp246_child"
 * @param {string} options.source - the module's text
 * @param {number} [options.timeoutMs] - per run; the child is killed after
 * @param {string} [options.name] - exact file name (tests only)
 * @param {Function} [options.spawn] - injectable for tests
 * @returns {{file: string, name: string, run: Function, cleanup: Function,
 *          liveCount: () => number}}
 */
export function createChildScript({
    dir, prefix, source, timeoutMs = 120_000, name = null, spawn = nodeSpawn
}) {

    const fileName = name || `${prefix}_${process.pid}_${Date.now()}.mjs`;
    const file = path.join(dir, fileName);

    // Throws EEXIST rather than replace anything already there.
    fs.writeFileSync(file, source, { encoding: "utf8", flag: "wx" });

    const live = new Set();
    let removed = false;

    /**
     * Spawns `node <file> ...args` and resolves - never rejects - with
     * its exit code, its last JSON stdout line, and whether it timed out.
     */
    const run = (args = [], { env = process.env, cwd = dir } = {}) =>
        new Promise((resolve) => {

            if (removed) {
                resolve({ code: null, signal: null, parsed: null, timedOut: false,
                    stderr: "", error: "CHILD_SCRIPT_REMOVED" });
                return;
            }

            let child;
            try {
                child = spawn(process.execPath, [fileName, ...args], { cwd, env });
            } catch (error) {
                resolve({ code: null, signal: null, parsed: null, timedOut: false,
                    stderr: String(error && error.message), error: "SPAWN_FAILED" });
                return;
            }

            live.add(child);

            let out = "";
            let err = "";
            let timedOut = false;
            let settled = false;

            const timer = setTimeout(() => {
                timedOut = true;
                try { child.kill(); } catch { /* already gone */ }
            }, timeoutMs);

            const settle = (code, signal) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                live.delete(child);
                const line = out.split("\n")
                    .filter((l) => l.trim().startsWith("{")).pop();
                let parsed = null;
                try { parsed = JSON.parse(line); } catch { /* none */ }
                resolve({ code, signal, parsed, timedOut,
                    stderr: err.slice(0, 300) });
            };

            child.stdout?.on("data", (d) => { out += d; });
            child.stderr?.on("data", (d) => { err += d; });
            child.on("error", (error) => {
                err += String(error && error.message);
                // A child that never started emits no close.
                if (child.pid === undefined) settle(null, null);
            });
            child.on("close", settle);

        });

    /**
     * Kills every live child and waits for each to exit (escalating to
     * SIGKILL), then removes the file. Idempotent; never throws.
     *
     * @returns {Promise<{ok: boolean, killed: number, removed: boolean,
     *          errors: string[]}>}
     */
    const cleanup = async ({ graceMs = 5000 } = {}) => {

        const errors = [];
        let killed = 0;

        for (const child of [...live]) {
            killed += 1;
            const exited = new Promise((resolve) => {
                if (child.exitCode !== null || child.signalCode !== null) resolve(true);
                else child.once("close", () => resolve(true));
            });
            for (const signal of ["SIGTERM", "SIGKILL"]) {
                try { child.kill(signal); } catch { /* gone */ }
                if (await Promise.race([exited, wait(graceMs).then(() => false)])) break;
                if (signal === "SIGKILL") {
                    errors.push(`child ${child.pid} did not exit`);
                }
            }
        }

        if (!removed) {
            try {
                fs.unlinkSync(file);
                removed = true;
            } catch (error) {
                if (error && error.code === "ENOENT") removed = true;
                else errors.push(`remove ${fileName}: ${error && error.message}`);
            }
        }

        return { ok: errors.length === 0, killed, removed, errors };

    };

    return { file, name: fileName, run, cleanup, liveCount: () => live.size };

}
