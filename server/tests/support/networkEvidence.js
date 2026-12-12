/**
 * ---- CP534X.29: CHILD NETWORK EVIDENCE - THE PARENT'S SIDE ----
 *
 * withNetworkEvidence() adds networkEvidencePreload.js to a child's
 * environment (NODE_OPTIONS --import, appended to any existing value)
 * and names the directory and role it writes under. readNetworkEvidence()
 * reads every process's record back; judgeNetworkEvidence() is the pure
 * verdict a suite asserts on. Nothing here connects anywhere, and
 * nothing here reads or prints an environment value.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const EVIDENCE_PRELOAD = path.join(HERE, "networkEvidencePreload.js");

/** Names a lookup may target without being flagged: loopback only. */
export const LOOPBACK_NAMES = Object.freeze(["localhost", "127.0.0.1", "::1"]);

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/** A fresh, private directory for one run's evidence. */
export function createEvidenceDir(prefix = "8ball-net-evidence-") {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/**
 * The environment `env` plus the evidence preload. Never weakens any
 * other variable: the result is `env` with three keys set.
 */
export function withNetworkEvidence(env, { dir, role }) {
    if (typeof dir !== "string" || dir === "" || !fs.existsSync(dir)) {
        throw new Error("withNetworkEvidence: the evidence directory does not exist");
    }
    const existing = typeof env.NODE_OPTIONS === "string" ? env.NODE_OPTIONS.trim() : "";
    const flag = `--import=${pathToFileURL(EVIDENCE_PRELOAD).href}`;
    return {
        ...env,
        NODE_OPTIONS: existing ? `${existing} ${flag}` : flag,
        NETWORK_EVIDENCE_DIR: dir,
        NETWORK_EVIDENCE_ROLE: String(role || "unnamed")
    };
}

/**
 * Every process's evidence in `dir`, by pid.
 *
 * @returns {{processes: Map<number, {role: string|null, ppid: number|null,
 *     entry: string|null, events: object[]}>, problems: string[]}}
 */
export function readNetworkEvidence(dir) {
    const processes = new Map();
    const problems = [];
    let files = [];
    try {
        files = fs.readdirSync(dir).filter((f) => /^evidence-\d+\.jsonl$/.test(f));
    } catch (error) {
        return { processes, problems: [`evidence directory unreadable: ${error.code || "error"}`] };
    }
    for (const file of files) {
        const pid = Number(/\d+/.exec(file)[0]);
        const events = [];
        const lines = fs.readFileSync(path.join(dir, file), "utf8").split("\n").filter(Boolean);
        for (const line of lines) {
            try {
                events.push(JSON.parse(line));
            } catch {
                problems.push(`pid ${pid}: an unreadable evidence line`);
            }
        }
        const start = events.find((e) => e.kind === "start");
        processes.set(pid, {
            role: start ? start.role : null,
            ppid: start ? start.ppid : null,
            entry: start ? start.entry : null,
            events
        });
    }
    return { processes, problems };
}

/**
 * The verdict. A child is covered only if it left a start record as its
 * FIRST event; every connect must go to a loopback host on an allowed
 * port (5432 never, a pipe never); every lookup must be a loopback name.
 *
 * @param {ReturnType<typeof readNetworkEvidence>} evidence
 * @param {{expected?: Array<{pid: number, role: string}>,
 *          allowedPorts?: number[]}} rules
 */
export function judgeNetworkEvidence(evidence, { expected = [], allowedPorts = [] } = {}) {
    const problems = [...evidence.problems];
    const allowed = new Set(allowedPorts.map(Number));
    for (const { pid, role } of expected) {
        const record = evidence.processes.get(pid);
        if (!record) {
            problems.push(`NO EVIDENCE from ${role} (pid ${pid}) - it was not instrumented`);
            continue;
        }
        if (record.role !== role) {
            problems.push(`pid ${pid} recorded role ${record.role}, expected ${role}`);
        }
    }
    for (const [pid, record] of evidence.processes) {
        const who = `${record.role} (pid ${pid})`;
        if (!record.events.length || record.events[0].kind !== "start") {
            problems.push(`${who}: the start record is not first`);
        }
        const main = record.events.find((e) => e.kind === "main");
        const firstConnect = record.events.find((e) => e.kind === "connect");
        if (main && firstConnect && firstConnect.seq < main.seq) {
            problems.push(`${who}: a connect preceded the main entry`);
        }
        for (const event of record.events) {
            if (event.kind === "connect") {
                if (event.pipe) {
                    problems.push(`${who}: a pipe connection (${event.name})`);
                } else if (event.port === 5432) {
                    problems.push(`${who}: PostgreSQL's DEFAULT port ${event.host}:5432`);
                } else if (!LOOPBACK_HOSTS.has(event.host)) {
                    problems.push(`${who}: a NON-LOCAL destination ${event.host}:${event.port}`);
                } else if (!allowed.has(Number(event.port))) {
                    problems.push(`${who}: an unexpected destination ${event.host}:${event.port}`);
                }
            } else if (event.kind === "lookup" && !LOOPBACK_NAMES.includes(event.host)) {
                problems.push(`${who}: a DNS lookup of ${event.host}`);
            }
        }
    }
    return { ok: problems.length === 0, problems };
}

/** Summary per process, for a report: destinations, lookups, how it ended. */
export function summariseNetworkEvidence(evidence) {
    return [...evidence.processes].map(([pid, record]) => ({
        pid, role: record.role, ppid: record.ppid,
        connects: record.events.filter((e) => e.kind === "connect")
            .map((e) => (e.pipe ? `pipe:${e.name}` : `${e.host}:${e.port}`)),
        outcomes: record.events.filter((e) => e.kind === "outcome")
            .map((e) => e.outcome === "error" ? e.code : e.outcome),
        lookups: record.events.filter((e) => e.kind === "lookup").map((e) => e.host),
        exit: (record.events.find((e) => e.kind === "exit") || {}).code ?? null
    }));
}

/** True if `needle` occurs in any evidence file. Reports a boolean only. */
export function evidenceContains(dir, needle) {
    if (typeof needle !== "string" || needle === "") return false;
    try {
        return fs.readdirSync(dir).some((f) =>
            fs.readFileSync(path.join(dir, f), "utf8").includes(needle));
    } catch {
        return false;
    }
}

/** Removes the directory; true once it is gone. */
export function removeEvidenceDir(dir) {
    try {
        fs.rmSync(dir, { recursive: true, force: true });
    } catch { /* reported below */ }
    return !fs.existsSync(dir);
}
