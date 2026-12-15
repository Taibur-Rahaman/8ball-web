// ============================================================
// SIM WORKER CLIENT - flag-gated, unwired, fail-closed
// ============================================================
//
// Main-thread half of the sim-worker scaffold (see
// simWorkerEntry.js for why a worker-per-simulation, why the
// client browser is out of scope, and why this is not wired
// into PoolMatchState/server.js yet).
//
// ---- THE FLAG ----
//
// SIM_WORKER_ENABLED must be exactly "true". Unset, empty, a
// typo, "1", "TRUE" - all mean OFF, the same fail-closed
// shape as the development-facility gates (CP532A): a gate
// that fails open on a synonym is not a gate. createSimWorker
// refuses to spawn while the flag is off, so a future wiring
// change cannot accidentally run the worker path in an
// environment that never opted in; it must check
// simWorkerEnabled() and fall back to the in-process
// simulation, which remains the production path today.
//
// The one exception is { force: true }, which exists so
// SimWorkerScaffoldTest can prove determinism without
// mutating process.env for every other suite in the process.
// Nothing in production may pass it; the test pins that no
// production file imports this module at all yet.
//
// ---- FAILURE SEMANTICS ----
//
// A worker that errors, exits, or exceeds the per-request
// timeout is DEAD, and so is the match state inside it -
// there is no restore path (see the entry header). Every
// pending and future request therefore rejects with the
// original cause instead of hanging or silently retrying
// against a fresh rack, which would fabricate a board the
// players never agreed to. Deciding what a dead worker means
// for the match (void, forfeit, replay from the shot ledger)
// is part of the future wiring change, with settlement in
// the room; this scaffold only guarantees the failure is
// loud, prompt and attributed.
//
// Requests from one handle are serialized: a simulation
// answers one shot at a time, in the order asked, exactly as
// the synchronous in-process path does today.

import { Worker } from "node:worker_threads";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SIM_WORKER_FLAG = "SIM_WORKER_ENABLED";

// A shot is capped at MAX_SIMULATION_STEPS frames of stepping
// and TurnController's watchdog settles long before that; the
// wall-clock cost is measured in the scaffold test. Sixty
// seconds is therefore not a performance budget, it is a
// "this thread is wedged" detector with generous headroom for
// a loaded staging VM.
export const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;

const ENTRY = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "simWorkerEntry.js"
);

/** Exactly "true" enables. Everything else is off. */
export function simWorkerEnabled(env = process.env) {
    return !!env && env[SIM_WORKER_FLAG] === "true";
}

class SimWorkerHandle {

    constructor(worker, timeoutMs) {

        this.worker = worker;
        this.timeoutMs = timeoutMs;
        this.nextId = 1;
        this.pending = new Map();
        this.chain = Promise.resolve();
        this.dead = null;

        worker.on("message", (message) => {

            const entry = this.pending.get(message.id);

            if (!entry) {
                return;
            }

            this.pending.delete(message.id);
            clearTimeout(entry.timer);

            if (message.ok) {
                entry.resolve(message.value);
            } else {
                const error = new Error(
                    message.error && message.error.message
                        ? message.error.message
                        : "sim worker request failed");
                if (message.error && message.error.stack) {
                    error.stack = message.error.stack;
                }
                entry.reject(error);
            }

        });

        worker.on("error", (error) => this._die(error));

        worker.on("exit", (code) => {
            if (code !== 0) {
                this._die(new Error(
                    `sim worker exited with code ${code}`));
            } else if (this.pending.size > 0) {
                this._die(new Error(
                    "sim worker exited with requests pending"));
            }
        });

    }

    _die(error) {

        if (this.dead) {
            return;
        }

        this.dead = error;

        for (const entry of this.pending.values()) {
            clearTimeout(entry.timer);
            entry.reject(error);
        }

        this.pending.clear();

    }

    _request(type, payload) {

        // Serialize: the next request is only posted after the
        // previous one settles, mirroring the synchronous
        // one-shot-at-a-time contract of the in-process path.
        const run = () => new Promise((resolve, reject) => {

            if (this.dead) {
                reject(this.dead);
                return;
            }

            const id = this.nextId;
            this.nextId += 1;

            const timer = setTimeout(() => {

                this.pending.delete(id);

                const error = new Error(
                    `sim worker request "${type}" exceeded ` +
                    `${this.timeoutMs}ms - terminating worker; ` +
                    "the simulation state inside it is lost");

                // A wedged thread cannot be trusted to answer
                // later requests in order, so timeout is fatal
                // to the handle, not just to this request.
                this._die(error);
                this.worker.terminate().catch(() => {});
                reject(error);

            }, this.timeoutMs);

            this.pending.set(id, { resolve, reject, timer });

            this.worker.postMessage({ id, type, payload });

        });

        const result = this.chain.then(run, run);

        // The chain itself must survive a rejected request:
        // one refused shot does not poison the next.
        this.chain = result.catch(() => {});

        return result;

    }

    create() {
        return this._request("create");
    }

    executeShot(direction, power, englishX = 0, englishY = 0,
        calledPocket = null) {
        return this._request("executeShot", {
            direction, power, englishX, englishY, calledPocket
        });
    }

    snapshot() {
        return this._request("snapshot");
    }

    placeCueBall(x, z) {
        return this._request("placeCueBall", { x, z });
    }

    canPlaceCueBall(x, z, zone) {
        return this._request("canPlaceCueBall", { x, z, zone });
    }

    rulesState() {
        return this._request("rulesState");
    }

    reset() {
        return this._request("reset");
    }

    ping() {
        return this._request("ping");
    }

    /**
     * Ask the worker to dispose its simulation, then end the
     * thread. Safe to call on a dead handle.
     */
    async dispose() {

        if (!this.dead) {
            try {
                await this._request("dispose");
            } catch {
                // The thread is going away either way; a failed
                // polite dispose must not block termination.
            }
        }

        this._die(new Error("sim worker disposed"));
        await this.worker.terminate();

    }

}

/**
 * Spawn a sim worker handle. Refuses while SIM_WORKER_ENABLED
 * is not exactly "true", unless { force: true } (tests only).
 */
export function createSimWorker({
    force = false,
    env = process.env,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS
} = {}) {

    if (!force && !simWorkerEnabled(env)) {
        throw new Error(
            `sim worker is disabled: set ${SIM_WORKER_FLAG}=true ` +
            "to opt in (the in-process simulation remains the " +
            "production path while the flag is off)");
    }

    const worker = new Worker(ENTRY, { type: "module" });

    return new SimWorkerHandle(worker, timeoutMs);

}
