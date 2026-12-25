// ============================================================
// WORKER LIFECYCLE - SHUTDOWN DRAIN BARRIER
// ============================================================
//
// CP194. CP181b's open finding, closed and tested.
//
// ---- THE ASSERTION THIS FILE EXISTS FOR ----
//
// performShutdown drained settlements and presence writes and
// NOTHING ELSE. runReaperOnce owns five PostgreSQL-touching
// sweeps and runAbandonmentOnce forfeits and settles stranded
// matches; neither was tracked. Shutdown cleared their timers and
// closed the pool, so a sweep already running lost its connection
// mid-statement.
//
// The fix is a barrier, and a barrier is only worth the failure
// modes it survives. So this file DRIVES the tracker rather than
// reading the source: a worker that throws, a release called
// twice, a drain that times out, a shutdown that arrives while
// work is in flight, and the ordering assertion that matters -
// worker-complete before pool-end.
//
// ---- NO DATABASE, AND THAT IS DELIBERATE ----
//
// "The pool closes underneath a running sweep" is not a state a
// healthy scratch database can be asked to enter, and a test that
// booted the whole server to observe a counter would fail for
// reasons that have nothing to do with lifecycle. The tracker is
// a module with a small surface; every case below is
// deterministic against it.
//
// The WIRING - that server.js guards before it queries and
// releases in a finally - is asserted separately, from source,
// at the end.
//
// Run: node server/tests/WorkerLifecycleTest.js

// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. This suite reaches
// server/config/database.js (through the modules it imports) and creates
// no scratch database, so its application pool was built from .env's
// DB_* - which the runner hands every suite. No current path queries it;
// severed, a future one fails locally instead of reaching that server.
import "./support/severApplicationDatabase.js";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

const executable = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .split("\n")
    .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");

console.log("\nWORKER LIFECYCLE\n");

const {
    WORKER,
    DRAIN_RESULT,
    enterWorker,
    noteWorkerRejected,
    drainWorkers,
    inFlightWorkerCount,
    inFlightWorkerNames,
    describeWorkerTracker,
    __resetWorkerTracker,
    SHUTDOWN_WORKER_DRAIN_MS
} = await import("../lifecycle/WorkerTracker.js");

const { WITHDRAWAL_SEND_IMPLEMENTED } =
    await import("../config/payments.js");

const { resolveProvider, NullPayoutProvider, isSendAvailable } =
    await import("../payments/payoutProvider.js");

const { PAYOUT_MAX_ATTEMPTS } =
    await import("../payments/PayoutRecoveryWorker.js");

const tick = (ms = 0) =>
    new Promise((resolve) => setTimeout(resolve, ms));

// ============================================================
section("A. the tracker counts, and pairs");
// ============================================================

__resetWorkerTracker();

check("A1 a fresh tracker is idle",
    inFlightWorkerCount() === 0 &&
    inFlightWorkerNames().length === 0);

check("A2 (A) enter/leave returns to zero",
    (() => {
        const leave = enterWorker(WORKER.REAPER);
        const during = inFlightWorkerCount();
        leave();

        return during === 1 && inFlightWorkerCount() === 0;
    })());

check("A3 two different workers are counted separately",
    (() => {
        const a = enterWorker(WORKER.REAPER);
        const b = enterWorker(WORKER.ABANDONMENT);

        const both = inFlightWorkerCount();
        const names = inFlightWorkerNames();

        a();
        b();

        return both === 2 &&
            JSON.stringify(names) ===
                JSON.stringify(["ABANDONMENT", "REAPER"]) &&
            inFlightWorkerCount() === 0;
    })());

check("A4 the SAME worker entered twice is counted twice - two "
    + "overlapping sweeps are two things to wait for",
    (() => {
        const a = enterWorker(WORKER.REAPER);
        const b = enterWorker(WORKER.REAPER);

        const both = inFlightWorkerCount();

        a();
        const afterFirst = inFlightWorkerCount();
        b();

        return both === 2 && afterFirst === 1 &&
            inFlightWorkerCount() === 0;
    })(),
    "a Map keyed by a per-entry Symbol, not by name");

// ---- THE FAILURE THE API SHAPE PREVENTS ----
check("A5 (L) a DOUBLE release is a no-op, never a negative count",
    (() => {
        const leave = enterWorker(WORKER.REAPER);

        const first = leave();
        const second = leave();
        const third = leave();

        return first === true && second === false &&
            third === false && inFlightWorkerCount() === 0;
    })(),
    "a count below zero exits the drain while work still runs - "
    + "the same failure from the other side");

check("A6 an unknown worker name is REFUSED, not counted",
    (() => {
        let threw = false;

        try {
            enterWorker("REPAER");
        } catch {
            threw = true;
        }

        return threw === true && inFlightWorkerCount() === 0;
    })(),
    "a typo must not become a phantom worker that never drains");

// ============================================================
section("B. exception safety - every exit path pairs");
// ============================================================

__resetWorkerTracker();

/** The shape server.js uses: enter, work, finally leave. */
const runTracked = async (name, work) => {

    const leave = enterWorker(name);

    try {
        return await work();
    } finally {
        leave();
    }

};

check("B1 (A) normal completion leaves nothing behind",
    await (async () => {
        await runTracked(WORKER.REAPER, async () => "done");
        return inFlightWorkerCount() === 0;
    })());

check("B2 (B) an EARLY RETURN still releases",
    await (async () => {
        await runTracked(WORKER.REAPER, async () => {
            return null;
        });

        return inFlightWorkerCount() === 0;
    })());

check("B3 (C) a DATABASE error still releases",
    await (async () => {
        let caught = false;

        try {
            await runTracked(WORKER.REAPER, async () => {
                const error = new Error("connection terminated");
                error.code = "57P01";
                throw error;
            });
        } catch {
            caught = true;
        }

        return caught === true && inFlightWorkerCount() === 0;
    })(),
    "57P01 is exactly what a closing pool raises");

check("B4 (D) an UNEXPECTED throw still releases",
    await (async () => {
        try {
            await runTracked(WORKER.ABANDONMENT, async () => {
                throw new TypeError("undefined is not a function");
            });
        } catch {
            // expected
        }

        return inFlightWorkerCount() === 0;
    })());

check("B5 (M) a hundred mixed outcomes leak NOTHING",
    await (async () => {
        for (let i = 0; i < 100; i += 1) {

            try {
                await runTracked(
                    i % 2 ? WORKER.REAPER : WORKER.ABANDONMENT,
                    async () => {
                        if (i % 3 === 0) {
                            throw new Error("boom");
                        }
                        return i;
                    });
            } catch {
                // some are meant to throw
            }

        }

        return inFlightWorkerCount() === 0;
    })());

// ============================================================
section("C. the drain barrier");
// ============================================================

__resetWorkerTracker();

check("C1 draining an idle tracker is IDLE and instant",
    await (async () => {
        const out = await drainWorkers({ timeoutMs: 1000 });

        return out.result === DRAIN_RESULT.IDLE &&
            out.waitedMs === 0 && out.remaining === 0;
    })());

check("C2 (F/O) a drain WAITS for work already in flight",
    await (async () => {
        let finished = false;

        const worker = runTracked(WORKER.REAPER, async () => {
            await tick(120);
            finished = true;
        });

        const drained = await drainWorkers({ timeoutMs: 3000 });

        await worker;

        return drained.result === DRAIN_RESULT.DRAINED &&
            drained.remaining === 0 &&
            // the barrier did not return before the work ended
            finished === true;
    })(),
    "this is the CP181b property: the wait outlasts the worker");

check("C3 (J) a drain that runs out of time says TIMED_OUT and "
    + "reports what is still running",
    await (async () => {
        const leave = enterWorker(WORKER.ABANDONMENT);

        const drained = await drainWorkers({ timeoutMs: 80 });

        const honest = drained.result === DRAIN_RESULT.TIMED_OUT &&
            drained.remaining === 1 &&
            JSON.stringify(drained.names) ===
                JSON.stringify(["ABANDONMENT"]) &&
            // and it is NOT reported as drained
            drained.result !== DRAIN_RESULT.DRAINED;

        leave();

        return honest;
    })(),
    "PostgreSQL terminating a connection is not a worker "
    + "completing, and the log must never let them look alike");

check("C4 (K) a worker finishing AT the boundary is drained, not "
    + "timed out",
    await (async () => {
        __resetWorkerTracker();

        const worker = runTracked(WORKER.REAPER, async () => {
            await tick(40);
        });

        const drained = await drainWorkers({ timeoutMs: 2000 });

        await worker;

        return drained.result === DRAIN_RESULT.DRAINED &&
            inFlightWorkerCount() === 0;
    })());

check("C5 a second drain after everything finished is IDLE",
    await (async () => {
        const again = await drainWorkers({ timeoutMs: 100 });

        return again.result === DRAIN_RESULT.IDLE;
    })());

check("C6 (G) draining REPEATEDLY is safe",
    await (async () => {
        const results = [];

        for (let i = 0; i < 5; i += 1) {
            results.push(
                (await drainWorkers({ timeoutMs: 50 })).result);
        }

        return results.every((r) => r === DRAIN_RESULT.IDLE) &&
            inFlightWorkerCount() === 0;
    })());

check("C7 the production budget is bounded and borrowed, not "
    + "invented",
    Number.isInteger(SHUTDOWN_WORKER_DRAIN_MS) &&
    SHUTDOWN_WORKER_DRAIN_MS === 5_000,
    "matches SHUTDOWN_PRESENCE_DRAIN_MS; settlements get 10s "
    + "because they move money");

// ============================================================
section("D. the ORDER - worker-complete before pool-end");
// ============================================================
//
// CP194 Phase 13. An event trace, not a sleep: the assertion is
// about sequence, and a wall-clock wait would prove only that
// the machine was slow enough.

check("D1 (13) worker-complete PRECEDES pool-end",
    await (async () => {
        __resetWorkerTracker();

        const trace = [];

        // A worker that is already running when shutdown starts.
        const worker = runTracked(WORKER.REAPER, async () => {
            trace.push("worker-start");
            await tick(60);
            trace.push("worker-db-work");
            await tick(60);
            trace.push("worker-complete");
        });

        await tick(20);

        // The shutdown sequence, in the order performShutdown
        // performs it.
        trace.push("shutdown-begin");

        const drained = await drainWorkers({ timeoutMs: 3000 });

        trace.push("drain-complete");
        trace.push("pool-end");

        await worker;

        const at = (name) => trace.indexOf(name);

        return drained.result === DRAIN_RESULT.DRAINED &&
            at("worker-start") < at("shutdown-begin") &&
            at("shutdown-begin") < at("worker-complete") &&
            at("worker-complete") < at("drain-complete") &&
            at("drain-complete") < at("pool-end") &&
            // THE assertion
            at("worker-complete") < at("pool-end");
    })(),
    "no application work may require the database after "
    + "pgPool.end()");

check("D2 without the barrier the order would INVERT - D1 is not "
    + "passing because the trace is sorted by construction",
    await (async () => {
        __resetWorkerTracker();

        const trace = [];

        const worker = runTracked(WORKER.REAPER, async () => {
            await tick(120);
            trace.push("worker-complete");
        });

        await tick(20);

        // Skipping the drain, which is what the code did before
        // CP194.
        trace.push("pool-end");

        await worker;

        return trace.indexOf("pool-end") <
            trace.indexOf("worker-complete");
    })(),
    "the same fixture without drainWorkers reproduces CP181b");

// ============================================================
section("E. shutdown refuses new work");
// ============================================================
//
// The tracker does not own shutdown state - server.js does, and
// deliberately, so there is only ONE shutdown state machine. What
// is proven here is the COMPOSITION server.js performs: a guard
// that refuses before entering, and a refusal that is counted
// rather than silent.

__resetWorkerTracker();

/** The exact shape runReaperOnce uses. */
const guardedRun = async (shuttingDown, name, work) => {

    if (shuttingDown()) {
        noteWorkerRejected();
        return null;
    }

    return runTracked(name, work);

};

check("E1 (E) shutdown BEFORE start refuses, and enters nothing",
    await (async () => {
        let ran = false;

        const out = await guardedRun(() => true, WORKER.REAPER,
            async () => {
                ran = true;
            });

        return out === null && ran === false &&
            inFlightWorkerCount() === 0 &&
            describeWorkerTracker().rejected === 1;
    })(),
    "the guard must precede acquiring new database work");

check("E2 a refusal is NOT counted as a started worker",
    describeWorkerTracker().started === 0 &&
    describeWorkerTracker().completed === 0);

check("E3 (H) a timer callback arriving AFTER shutdown began hits "
    + "the guard - clearInterval does not un-queue a callback "
    + "already on the loop",
    await (async () => {
        let shuttingDown = false;
        const started = [];

        // A queued callback, exactly as setInterval leaves one.
        const queued = new Promise((resolve) => {
            setTimeout(async () => {
                const out = await guardedRun(
                    () => shuttingDown, WORKER.REAPER,
                    async () => {
                        started.push("started");
                    });
                resolve(out);
            }, 30);
        });

        // Shutdown begins before the callback fires.
        shuttingDown = true;

        const out = await queued;

        return out === null && started.length === 0 &&
            inFlightWorkerCount() === 0;
    })());

check("E4 (F) a worker ALREADY running when shutdown begins is "
    + "NOT cancelled - it is waited for",
    await (async () => {
        __resetWorkerTracker();

        let shuttingDown = false;
        let completed = false;

        const worker = guardedRun(() => shuttingDown,
            WORKER.REAPER, async () => {
                await tick(80);
                completed = true;
            });

        await tick(10);
        shuttingDown = true;

        const drained = await drainWorkers({ timeoutMs: 2000 });

        await worker;

        return completed === true &&
            drained.result === DRAIN_RESULT.DRAINED;
    })(),
    "cancelling mid-statement is what CP194 prevents, not what "
    + "it does");

// ============================================================
section("F. overlap guard and stuck flags");
// ============================================================

check("F1 (I) a second trigger while the first runs does not "
    + "start a second worker",
    await (async () => {
        __resetWorkerTracker();

        let running = false;
        let starts = 0;

        const overlapGuarded = async () => {

            if (running) {
                return null;
            }

            running = true;
            const leave = enterWorker(WORKER.REAPER);

            try {
                starts += 1;
                await tick(60);
                return "ok";
            } finally {
                running = false;
                leave();
            }

        };

        const [first, second] = await Promise.all([
            overlapGuarded(), overlapGuarded()
        ]);

        return starts === 1 && first === "ok" && second === null &&
            inFlightWorkerCount() === 0;
    })());

check("F2 (N) a worker that THROWS resets the running flag AND "
    + "releases - shutdown can still complete afterwards",
    await (async () => {
        __resetWorkerTracker();

        let running = false;

        const crashing = async () => {

            if (running) {
                return null;
            }

            running = true;
            const leave = enterWorker(WORKER.REAPER);

            try {
                throw new Error("sweep crashed");
            } catch {
                return null;
            } finally {
                running = false;
                leave();
            }

        };

        await crashing();

        const drained = await drainWorkers({ timeoutMs: 200 });

        return running === false &&
            inFlightWorkerCount() === 0 &&
            drained.result === DRAIN_RESULT.IDLE;
    })(),
    "a stuck flag makes every later sweep a no-op forever");

// ============================================================
section("G. restart starts clean");
// ============================================================

check("G1 (Q) after a full cycle every counter is back to zero",
    await (async () => {
        __resetWorkerTracker();

        await runTracked(WORKER.REAPER, async () => tick(10));
        await runTracked(WORKER.ABANDONMENT, async () => tick(10));

        const drained = await drainWorkers({ timeoutMs: 500 });
        const after = describeWorkerTracker();

        return drained.result === DRAIN_RESULT.IDLE &&
            after.inFlight === 0 &&
            after.names.length === 0 &&
            after.started === 2 && after.completed === 2;
    })());

check("G2 a fresh process starts with nothing in flight and no "
    + "stale drain result",
    (() => {
        __resetWorkerTracker();

        const fresh = describeWorkerTracker();

        return fresh.inFlight === 0 && fresh.started === 0 &&
            fresh.completed === 0 && fresh.rejected === 0 &&
            fresh.lastDrainResult === null;
    })());

check("G3 (11) the tracker states its scope in its own payload",
    (() => {
        const shape = describeWorkerTracker();

        return shape.scope === "PROCESS_LOCAL" &&
            shape.durable === false;
    })(),
    "it drains THIS process and claims nothing about another");

check("G4 the test-only reset is REFUSED in production",
    (() => {
        const before = process.env.NODE_ENV;
        process.env.NODE_ENV = "production";

        let refused = false;

        try {
            __resetWorkerTracker();
        } catch {
            refused = true;
        }

        process.env.NODE_ENV = before;

        return refused;
    })());

// ============================================================
section("H. the wiring in server.js");
// ============================================================

const serverSource = executable(read("server/server.js"));

const bodyOf = (name) => {
    const start = serverSource.indexOf(`async function ${name}`);
    return start === -1
        ? ""
        : serverSource.slice(start, serverSource.indexOf("\n}", start));
};

for (const [worker, flag] of [
    ["runReaperOnce", "reaperRunning"],
    ["runAbandonmentOnce", "abandonmentRunning"]
]) {

    const body = bodyOf(worker);

    check(`H1 ${worker} checks isShuttingDown BEFORE its overlap `
        + "guard and before any query",
        (() => {
            const guard = body.indexOf("isShuttingDown()");
            const overlap = body.indexOf(`if (${flag})`);
            const enter = body.indexOf("enterWorker(");

            return body.length > 200 && guard > -1 &&
                guard < overlap && overlap < enter;
        })(),
        `${worker}: guard/overlap/enter ordering`);

    check(`H2 ${worker} releases in its finally, beside the flag `
        + "reset",
        (() => {
            const finallyAt = body.lastIndexOf("finally");
            const leave = body.indexOf("leaveWorker()");
            const reset = body.lastIndexOf(`${flag} = false`);

            return finallyAt > -1 && leave > finallyAt &&
                reset > finallyAt;
        })());

    check(`H3 ${worker} refuses with the SAME value its overlap `
        + "guard returns - shutting down is not an error",
        /return null;/.test(
            body.slice(body.indexOf("isShuttingDown()"),
                body.indexOf("isShuttingDown()") + 400)));

}

const shutdownBody = serverSource.slice(
    serverSource.indexOf("async function performShutdown"));

check("H4 (O) performShutdown drains workers BEFORE pgPool.end()",
    (() => {
        const drain = shutdownBody.indexOf("drainWorkers(");
        const end = shutdownBody.indexOf("pgPool.end()");

        return drain > -1 && end > -1 && drain < end;
    })(),
    "the invariant: no application work may require the database "
    + "after the pool closes");

check("H5 the timers are still cleared FIRST, so nothing new is "
    + "scheduled while draining",
    (() => {
        const clear = shutdownBody.indexOf("clearInterval(reaperTimer)");
        const drain = shutdownBody.indexOf("drainWorkers(");

        return clear > -1 && clear < drain;
    })());

check("H6 the existing settlement and presence barriers are "
    + "UNTOUCHED - CP194 added a third, it did not merge them",
    /while \(inFlightSettlements > 0 && Date\.now\(\) < deadline\)/
        .test(shutdownBody) &&
    /inFlightPresenceWrites > 0/.test(shutdownBody) &&
    /inFlightSettlementCount/.test(serverSource));

// ---- THE SLICE MUST BE THE BRANCH, NOT THE WHOLE if/else ----
//
// The first form of this cut from DRAIN_RESULT.TIMED_OUT to
// `if (closePool)`, which swept up the ELSE branch too - so it
// found "all application workers completed" inside its own window
// and failed on the success path's text. The claim is about what
// the TIMEOUT branch says, so the slice ends where that branch
// ends.
check("H7 a drain TIMEOUT is logged as a timeout, and does not "
    + "claim the workers finished",
    (() => {
        const from = shutdownBody.indexOf("DRAIN_RESULT.TIMED_OUT");
        const to = shutdownBody.indexOf("} else {", from);

        const branch = shutdownBody.slice(from, to);

        // `!/drained/` was here and matched `${drained.remaining}`
        // - the local VARIABLE, not a claim of success. The same
        // word-versus-meaning mistake this repository keeps
        // meeting. The claim is about the sentence the operator
        // reads, so it is asserted against that sentence.
        return from > -1 && to > from && branch.length > 100 &&
            /still running after/.test(branch) &&
            /closing the pool/.test(branch) &&
            /INCOMPLETE/.test(branch) &&
            !/all application workers completed/.test(branch) &&
            !/workers completed in/.test(branch);
    })());

check("H7b and the SUCCESS branch is the only place completion "
    + "is claimed - H7's window is not simply empty",
    (() => {
        const from = shutdownBody.indexOf("} else {",
            shutdownBody.indexOf("DRAIN_RESULT.TIMED_OUT"));

        const elseBranch = shutdownBody.slice(
            from, shutdownBody.indexOf("if (closePool)", from));

        return /all application workers completed/.test(elseBranch);
    })());

// ---- NON-VACUITY ----
check("H8 the H-section extraction really read server.js",
    serverSource.length > 10000 &&
    bodyOf("runReaperOnce").length > 500 &&
    shutdownBody.length > 1000);

// ============================================================
section("I. nothing about money changed");
// ============================================================

check("I1 (R) reapPayouts still has ZERO production callers",
    (() => {
        const callers = [];

        const walk = (dir) => {
            for (const entry of fs.readdirSync(
                path.join(REPO_ROOT, dir), { withFileTypes: true })) {

                const rel = `${dir}/${entry.name}`;

                if (entry.isDirectory()) {
                    if (entry.name !== "tests" &&
                        entry.name !== "node_modules") {
                        walk(rel);
                    }
                    continue;
                }

                // The module that DEFINES it is not a caller -
                // the same exclusion PayoutRecoveryWorkerTest S18
                // and OperatorAuthorityServiceTest S7 make.
                if (rel.endsWith("PayoutRecoveryWorker.js")) {
                    continue;
                }

                if (entry.name.endsWith(".js") &&
                    /reapPayouts/.test(executable(read(rel)))) {
                    callers.push(rel);
                }

            }
        };

        walk("server");

        // ---- CP221 WIRED IT, AND THIS RECORDS WHICH ONE ----
        //
        // CP194 asserted ZERO callers, because at that point wiring
        // recovery would have routed a scheduled sweep into an
        // unbuilt rail. CP221 wired it, and it is safe to have
        // wired: the sweep returns before claiming anything when no
        // provider is implemented or no payout network is
        // configured, so neither absence costs a withdrawal an
        // attempt.
        //
        // The claim is narrowed rather than dropped - EXACTLY ONE
        // caller, and it is the reaper in server.js. A second
        // caller, or one anywhere else, still fails. I1b pins that
        // the call site widens no default, and I2 below is
        // unchanged: nothing calls submit.
        return callers.length === 1 &&
            callers[0] === "server/server.js";
    })(),
    "exactly one caller, and it is the reaper");

check("I1b (R) and the call site passes NO arguments - every "
    + "default is the production one",
    /reapPayouts\(\s*\)/.test(executable(read("server/server.js"))),
    "no injected provider, allowlist, limit or grace");

check("I1c (R) the sweep is inside the reaper, not scheduled "
    + "separately",
    bodyOf("runReaperOnce").includes("reapPayouts"),
    "one bounded scheduler, with the overlap and shutdown guards "
    + "the other three sweeps already sit behind");

check("I2 (S) exactly one executable provider.submit caller: "
    + "the reviewed payout execution path (claim-before-call)",
    (() => {
        const callers = [];

        const walk = (dir) => {
            for (const entry of fs.readdirSync(
                path.join(REPO_ROOT, dir), { withFileTypes: true })) {

                const rel = `${dir}/${entry.name}`;

                if (entry.isDirectory()) {
                    if (entry.name !== "tests" &&
                        entry.name !== "node_modules") {
                        walk(rel);
                    }
                    continue;
                }

                if (rel.endsWith("payoutProvider.js")) {
                    continue;
                }

                if (entry.name.endsWith(".js") &&
                    /\.submit\(/.test(executable(read(rel)))) {
                    callers.push(rel);
                }

            }
        };

        walk("server");

        const svc = read(
            "server/payments/PayoutExecutionService.js");
        return callers.length === 1 &&
            callers[0] ===
                "server/payments/PayoutExecutionService.js" &&
            svc.indexOf("WITHDRAWAL_STATE.SUBMITTING") <
                svc.indexOf("rail.submit(");
    })());

check("I3 (T) no outbound HTTP anywhere under server/",
    (() => {
        const hits = [];

        const walk = (dir) => {
            for (const entry of fs.readdirSync(
                path.join(REPO_ROOT, dir), { withFileTypes: true })) {

                const rel = `${dir}/${entry.name}`;

                if (entry.isDirectory()) {
                    if (entry.name !== "tests" &&
                        entry.name !== "node_modules") {
                        walk(rel);
                    }
                    continue;
                }

                if (entry.name.endsWith(".js") &&
                    /\bfetch\(|require\(["']axios|https?\.request\(|undici/
                        .test(executable(read(rel)))) {
                    hits.push(rel);
                }

            }
        };

        walk("server");

        return hits.length === 0;
    })());

check("I4 the tracker itself touches no database, no money "
    + "module and no network",
    (() => {
        const tracker = read("server/lifecycle/WorkerTracker.js");
        const code = executable(tracker);

        return (tracker.match(/^import [\s\S]*?;$/gm) || [])
                .length === 0 &&
            !/SELECT |INSERT |UPDATE |DELETE |pool|fetch\(|axios/
                .test(code) &&
            !/WalletService|EscrowService|payoutProvider/
                .test(tracker);
    })(),
    "a barrier that needed the database could not be the thing "
    + "that protects it");

check("I5 the automated payout gate is untouched",
    WITHDRAWAL_SEND_IMPLEMENTED === true &&
    resolveProvider() === NullPayoutProvider &&
    isSendAvailable() === false &&
    PAYOUT_MAX_ATTEMPTS === 12);

check("I6 (P) CP194 added no run-history system - completeRun is "
    + "still the only writer of completed_at",
    (() => {
        const runStore = executable(
            read("server/reconciliation/ReconciliationRunStore.js"));

        return (runStore.match(/completed_at = now\(\)/g) || [])
                .length === 1 &&
            /export async function completeRun/.test(runStore) &&
            !/completed_at/.test(
                executable(read("server/lifecycle/WorkerTracker.js")));
    })(),
    "an interrupted run stays INCOMPLETE because nothing else "
    + "can stamp it");

console.log(`\n  ${passed} passed, ${failed} failed\n`);

if (failed > 0) {
    console.log(
        "  CP194's claim is that no application work outlives\n" +
        "  the pool it depends on. A failure above means it can.\n");
}

process.exit(failed === 0 ? 0 : 1);
