import { test, expect } from "@playwright/test";

import bcrypt from "bcryptjs";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong. Same import as cp288-active-gameplay-scheduling.spec.js.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// CP631 - EVALUATION TRANSPORT: PLAYWRIGHT vs DIRECT CDP
// ============================================================
//
// One question: is the ~1.15-1.2s (and ~2.3s same-page-adjacent)
// latency seen on ACTIVE gameplay pages in CP627-CP630 specific to
// Playwright's page.evaluate(), or does a direct Chromium CDP
// Runtime.evaluate on the SAME page show the same latency?
//
// Two paths, same pages, same expression:
//   PW  - page.evaluate(EXPR)          (Playwright protocol layer)
//   CDP - cdpSession.send("Runtime.evaluate", { expression: EXPR })
//
// CDP is NOT an independent execution path. Both requests travel
// over the same browser connection and run on the same renderer
// main thread. What differs is Playwright's own request handling
// (execution-context lookup, argument/result serialisation, its
// utility machinery). If CDP is fast and PW is slow, Playwright's
// layer is implicated; if both are equally slow, the wait is in
// the browser/renderer, below both.
//
// Setup follows CP288 as of CP630: IDLE is booted and asserted
// stopped BEFORE A and B sign in (CP624), the real matchmaking
// path is used, and the match is checked alive before, after
// every round, and after the measurements.
//
// DIAGNOSTIC. No production file is touched and no application
// state is mutated. No latency threshold is asserted. The only
// pass/fail criteria are the existing gameplay-stability gates and
// measurement completeness (no stalled or failed operations).
//
// Run with the CP631 runner (sweeps off, SwiftShader, disposable
// cluster only):  cp631-run.ps1

const BASE_URL = "http://127.0.0.1:5173";

const UNITS_PER_USDT = 1_000_000;

/** PRO room, as CP288. */
const STAKE = 8 * UNITS_PER_USDT;

const ROOM = ".p3d-room--tokyo .p3d-room__play";

const SEARCH = ".p3d-overlay";

// 12 rounds x 6 operations. Page order rotates with period 3 and
// path order alternates with period 2, so 12 rounds cover each of
// the 6 combinations exactly twice.
const ROUNDS = 12;

const PAGE_ORDERS = Object.freeze([
    Object.freeze(["A", "B", "IDLE"]),
    Object.freeze(["B", "IDLE", "A"]),
    Object.freeze(["IDLE", "A", "B"])
]);

const PATH_ORDERS = Object.freeze([
    Object.freeze(["PW", "CDP"]),
    Object.freeze(["CDP", "PW"])
]);

// Per-operation bound. Same value as CP288's OP_TIMEOUT_MS.
const OP_TIMEOUT_MS = 15_000;

const IDLE_READY_TIMEOUT_MS = 60_000;
const IDLE_READY_POLL_MS = 250;

// Explicit overall budget for this diagnostic: setup (~40s) plus
// 72 measured operations and 26 liveness snapshots at up to ~2.4s
// each on the active pages, with headroom. Bounded; not a latency
// criterion.
const TEST_TIMEOUT_MS = 300_000;

// ---- THE MEASURED EXPRESSION ----
//
// One string, sent verbatim by BOTH paths. An IIFE, so it is a
// plain expression that evaluates to a small object: Playwright
// treats a string argument as an expression, and Runtime.evaluate
// evaluates `expression` as-is. Deterministic value (v: 1); two
// page-clock readings in absolute milliseconds.
const EXPR =
    "(() => {" +
    " const t0 = performance.timeOrigin + performance.now();" +
    " const v = 1;" +
    " const t1 = performance.timeOrigin + performance.now();" +
    " return { v, t0, t1 };" +
    " })()";

// ---- Runtime.evaluate OPTIONS, DELIBERATELY ----
//
//   returnByValue: true     - result serialised as JSON, like PW
//   awaitPromise: false     - EXPR is synchronous; nothing to await
//   userGesture: false      - no user activation is simulated
//   includeCommandLineAPI: false - no DevTools console helpers
//   silent: true            - exceptions are not reported to the
//                             console; they still come back in
//                             exceptionDetails and are recorded
//   contextId: omitted      - the page's default (main-world)
//                             context, the same world page.evaluate
//                             uses
//
// Runtime.enable is deliberately NOT sent: it is not required for
// Runtime.evaluate, and enabling it would add console/context
// event traffic to that page for the rest of the run.
const CDP_EVAL_OPTIONS = Object.freeze({
    returnByValue: true,
    awaitPromise: false,
    userGesture: false,
    includeCommandLineAPI: false,
    silent: true
});

const CP631_USER_A = Object.freeze({
    username: "cp631_eval_a",
    email: "cp631_eval_a@test.invalid",
    password: "cp631-not-a-real-password",
    balanceUnits: STAKE
});

const CP631_USER_B = Object.freeze({
    username: "cp631_eval_b",
    email: "cp631_eval_b@test.invalid",
    password: "cp631-not-a-real-password",
    balanceUnits: STAKE
});

/** Absolute Node clock in ms (same construction as the page side). */
function nowAbs() {
    return performance.timeOrigin + performance.now();
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A bounded browser operation that did not settle in time. */
class BrowserOpTimeout extends Error {
    constructor(pageLabel, operation, timeoutMs) {
        super(`${pageLabel}: ${operation} did not settle within ` +
            `${timeoutMs}ms`);
        this.name = "BrowserOpTimeout";
        this.pageLabel = pageLabel;
        this.operation = operation;
        this.timeoutMs = timeoutMs;
        this.late = null;
    }
}

/**
 * Same semantics as CP288's bounded(): the operation's own value or
 * error is returned/rethrown unchanged; the bound throws a
 * BrowserOpTimeout; the timer is always cleared; an abandoned
 * promise gets a handler so it can never become an unhandled
 * rejection.
 */
async function bounded(pageLabel, operation, run,
    timeoutMs = OP_TIMEOUT_MS) {

    const work = Promise.resolve().then(run);

    let timer = null;
    let timeoutError = null;

    const bound = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
            timeoutError = new BrowserOpTimeout(
                pageLabel, operation, timeoutMs);
            reject(timeoutError);
        }, timeoutMs);
    });

    try {
        return await Promise.race([work, bound]);
    } catch (error) {
        if (error === timeoutError) {
            work.then(
                () => { timeoutError.late = "resolved"; },
                (late) => {
                    timeoutError.late =
                        `rejected: ${late && late.message}`;
                }
            );
        }
        throw error;
    } finally {
        clearTimeout(timer);
    }

}

/** Seeds one funded account by INSERT into the scratch database. */
async function seedUser(db, user) {

    const rounds = Number(process.env.BCRYPT_ROUNDS) || 12;

    const passwordHash = await bcrypt.hash(user.password, rounds);

    const inserted = await db.query(
        `
        INSERT INTO users (username, email, password_hash)
        VALUES ($1, $2, $3)
        RETURNING id
        `,
        [user.username, user.email, passwordHash]
    );

    const userId = inserted.rows[0].id;

    await db.query(
        `INSERT INTO wallets (user_id, available_balance)
         VALUES ($1, $2)`,
        [userId, user.balanceUnits]
    );

    return userId;

}

/** Signs in through the REAL login form (as CP288). */
async function signIn(page, user) {

    await page.goto("/", { waitUntil: "domcontentloaded" });

    const identifier = page.getByPlaceholder("Username or email");
    const password = page.getByPlaceholder("Password");

    await expect(identifier).toBeVisible();

    await identifier.fill(user.username);
    await password.fill(user.password);

    const [response] = await Promise.all([
        page.waitForResponse((r) =>
            r.url().includes("/api/auth/login") &&
            r.request().method() === "POST"),
        page.getByRole("button", { name: "SIGN IN" }).click()
    ]);

    expect(
        response.status(),
        `POST /api/auth/login returned ${response.status()}`
    ).toBe(200);

    await expect(page.locator(".p3d-lobby")).toBeVisible();

    // The lobby opens on its modes (2X/4X/8X/16X); choosing 2X
    // shows the venue carousel and its PLAY buttons.
    await page.locator(".p3d-lobby__mode--2x").click();

}

/**
 * READ-ONLY gameplay snapshot (CP288's fields, bounded). Every field
 * is rendered DOM or a global the application publishes itself.
 */
function snapshot(page, pageLabel) {

    return bounded(pageLabel, "snapshot", () => page.evaluate((scope) => {

        const pageStartAbs = performance.timeOrigin + performance.now();

        const overlay = document.querySelector(scope);
        const lobby = document.querySelector(".p3d-lobby");

        const net = window.poolNetwork || null;
        const scene = window.poolGame || null;
        const pool = window.pool3d || null;
        const adapter = scene ? scene.net : null;

        return {
            overlayDisplay: overlay
                ? getComputedStyle(overlay).display : null,
            lobbyDisplay: lobby
                ? getComputedStyle(lobby).display : null,
            socketConnected: net && net.socket
                ? Boolean(net.socket.connected) : null,
            adapterMatchId: adapter ? adapter.matchId : null,
            currentPlayerId: adapter ? adapter.currentPlayerId : null,
            isNetworkMatch: scene ? Boolean(scene.isNetworkMatch) : null,
            shotInProgress: adapter
                ? Boolean(adapter.shotInProgress) : null,
            pendingShot: adapter ? adapter.pendingShot : null,
            gameOver: scene && scene.rules
                ? Boolean(scene.rules.gameOver) : null,
            pool3dRunning: pool && typeof pool.running === "boolean"
                ? pool.running : null,
            pageStartAbs
        };

    }, SEARCH));

}

/** Gameplay handoff, as CP288's enteredGameplay(). */
function enteredGameplay(page, label) {

    return expect
        .poll(async () => {

            const s = await snapshot(page, label);

            return Boolean(
                s.overlayDisplay === "none" &&
                s.lobbyDisplay === "none" &&
                s.adapterMatchId &&
                s.currentPlayerId
            );

        }, {
            message: `${label} never completed the gameplay handoff`,
            timeout: 60_000
        })
        .toBe(true);

}

/** One bounded read of the idle engine's state (as CP625). */
function readIdleEngineState(page, operation) {
    return bounded("IDLE", operation, () =>
        page.evaluate(() => {
            const pool = window.pool3d || null;
            return {
                engineBooted: Boolean(window.poolGame),
                poolPresent: Boolean(pool),
                running: pool && typeof pool.running === "boolean"
                    ? pool.running : null,
                frameHandleClear: pool
                    ? pool.frameHandle === null : null
            };
        }));
}

/** Waits for window.poolGame on IDLE (as CP603/CP625). */
async function waitForIdleEngineSettled(page) {

    const deadline = Date.now() + IDLE_READY_TIMEOUT_MS;

    let last = null;

    while (Date.now() < deadline) {
        last = await readIdleEngineState(page, "idleEngineReadiness");
        if (last.engineBooted) {
            return last;
        }
        await sleep(IDLE_READY_POLL_MS);
    }

    throw new Error(
        "IDLE: startEngine() did not finish within " +
        `${IDLE_READY_TIMEOUT_MS}ms (window.poolGame never set). ` +
        `Last observed: ${JSON.stringify(last)}`
    );

}

/** Page events that matter for validity; Node-side, synchronous. */
function attachPageDiagnostics(page, label) {
    page.on("pageerror", (error) => {
        console.log(`[CP631 ${label} pageerror] ` +
            String(error && (error.stack || error.message)).slice(0, 400));
    });
    page.on("crash", () => {
        console.log(`[CP631 ${label} CRASH] renderer process crashed`);
    });
    page.on("close", () => {
        console.log(`[CP631 ${label} close]`);
    });
}

/** Asserts a liveness snapshot pair describes a live match. */
function assertAlive(liveA, liveB, when) {
    for (const [who, st] of [["A", liveA], ["B", liveB]]) {
        expect(st.adapterMatchId,
            `${when} ${who}: adapterMatchId is null - not in a match`
        ).not.toBeNull();
        expect(st.isNetworkMatch,
            `${when} ${who}: isNetworkMatch is not true`).toBe(true);
        expect(st.pool3dRunning,
            `${when} ${who}: pool3dRunning is not true - not the ` +
            "active gameplay condition").toBe(true);
        expect(st.gameOver,
            `${when} ${who}: gameOver is true - the match ended ` +
            "(run with E2E_NO_SWEEPS=1)").toBe(false);
    }
}

/**
 * One measured operation. Never throws for a timeout or an
 * evaluation failure: the outcome is recorded with status STALLED
 * or ERROR. Anything else (a programming error) propagates.
 */
async function measureOnce(page, cdp, path, pageLabel) {

    const rec = { status: "OK", error: null, value: null,
        nodeStartAbs: null, nodeEndAbs: null,
        pageT0: null, pageT1: null };

    rec.nodeStartAbs = nowAbs();

    try {
        if (path === "PW") {
            const r = await bounded(pageLabel, "PW evaluate",
                () => page.evaluate(EXPR));
            rec.value = r ? r.v : null;
            rec.pageT0 = r ? r.t0 : null;
            rec.pageT1 = r ? r.t1 : null;
        } else {
            const r = await bounded(pageLabel, "CDP Runtime.evaluate",
                () => cdp.send("Runtime.evaluate",
                    { expression: EXPR, ...CDP_EVAL_OPTIONS }));
            if (r && r.exceptionDetails) {
                rec.status = "ERROR";
                rec.error = "exceptionDetails: " +
                    String(r.exceptionDetails.text ||
                        (r.exceptionDetails.exception &&
                         r.exceptionDetails.exception.description) ||
                        "unknown").slice(0, 300);
            } else {
                const v = r && r.result ? r.result.value : null;
                rec.value = v ? v.v : null;
                rec.pageT0 = v ? v.t0 : null;
                rec.pageT1 = v ? v.t1 : null;
            }
        }
    } catch (error) {
        rec.status = error instanceof BrowserOpTimeout
            ? "STALLED" : "ERROR";
        rec.error = `${error.name}: ${error.message}`.slice(0, 300);
    }

    rec.nodeEndAbs = nowAbs();

    if (rec.status === "OK" && rec.value !== 1) {
        rec.status = "ERROR";
        rec.error = `unexpected value ${JSON.stringify(rec.value)}`;
    }

    return rec;

}

function median(values) {
    const v = values.filter((x) => typeof x === "number" &&
        Number.isFinite(x)).sort((a, b) => a - b);
    if (v.length === 0) {
        return null;
    }
    const mid = Math.floor(v.length / 2);
    return v.length % 2 === 1 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

function fmt(x) {
    return typeof x === "number" && Number.isFinite(x)
        ? (Math.round(x * 10) / 10).toString() : "n/a";
}

function stats(title, rows, key) {
    const vals = rows.map((r) => r[key]).filter((x) =>
        typeof x === "number" && Number.isFinite(x));
    return `${title}: n=${vals.length}` +
        ` median=${fmt(median(vals))}` +
        ` min=${fmt(vals.length ? Math.min(...vals) : null)}` +
        ` max=${fmt(vals.length ? Math.max(...vals) : null)}`;
}

/**
 * CP631-R1: the full diagnostic report, from whatever `ops` holds.
 * Called exactly once, from the test's finally block, so it runs on
 * success, on a stalled/failed measurement, on a snapshot timeout,
 * on a failed stability assertion and on any unexpected error.
 * Logging only: it never throws (a reporting fault is logged and
 * swallowed here, so it can never replace the test's own error).
 */
function printCp631Report(ops, completedRounds, bodyError) {

    try {

        const lastByPage = new Map();
        const rows = [];
        for (let i = 0; i < ops.length; i += 1) {
            const op = ops[i];
            const prev = i > 0 ? ops[i - 1] : null;
            const prevSame = lastByPage.get(op.page) || null;
            const row = {
                ...op,
                wall: op.nodeEndAbs - op.nodeStartAbs,
                queue: typeof op.pageT0 === "number"
                    ? op.pageT0 - op.nodeStartAbs : null,
                exec: typeof op.pageT1 === "number" &&
                    typeof op.pageT0 === "number"
                    ? op.pageT1 - op.pageT0 : null,
                ret: typeof op.pageT1 === "number"
                    ? op.nodeEndAbs - op.pageT1 : null,
                prevPage: prev ? prev.page : null,
                prevPath: prev ? prev.path : null,
                prevKind: prev ? prev.kind : null,
                prevOpSamePage: prev ? prev.page === op.page : null,
                sinceLastSamePage: prevSame
                    ? op.nodeStartAbs - prevSame.nodeEndAbs : null
            };
            rows.push(row);
            lastByPage.set(op.page, op);
        }

        console.log("\n[CP631 TIMELINE] (ms; queue=pageT0-nodeStart, " +
            "exec=pageT1-pageT0, return=nodeEnd-pageT1)\n" +
            rows.map((r) =>
                `  r=${r.round} seq=${r.seq || "-"} ${r.kind}` +
                `${r.phase ? `(${r.phase})` : ""} page=${r.page}` +
                ` path=${r.path} status=${r.status}` +
                ` wall=${fmt(r.wall)} queue=${fmt(r.queue)}` +
                ` exec=${fmt(r.exec)} return=${fmt(r.ret)}` +
                ` prev=${r.prevKind || "-"}:${r.prevPage || "-"}:` +
                `${r.prevPath || "-"}` +
                ` prevOpSamePage=${r.prevOpSamePage}` +
                ` sinceLastSamePage=${fmt(r.sinceLastSamePage)}` +
                (r.error ? ` error=${r.error}` : "")
            ).join("\n"));

        const measured = rows.filter((r) => r.kind === "measure");
        const ok = measured.filter((r) => r.status === "OK");
        const lines = [];
        for (const pg of ["A", "B", "IDLE"]) {
            for (const path of ["PW", "CDP"]) {
                const all = ok.filter((r) =>
                    r.page === pg && r.path === path);
                lines.push(stats(`  ${pg} ${path} wall`, all, "wall"));
                lines.push(stats(`  ${pg} ${path} queue`, all, "queue"));
                lines.push(stats(`  ${pg} ${path} return`, all, "ret"));
                for (const same of [true, false]) {
                    const sub = all.filter((r) =>
                        r.prevOpSamePage === same);
                    lines.push(stats(`  ${pg} ${path} ` +
                        `prevOpSamePage=${same} wall`, sub, "wall"));
                }
            }
        }
        const notOk = measured.filter((r) => r.status !== "OK");
        console.log("\n[CP631 SUMMARY] (conventional medians; " +
            "OK samples only; failures listed separately)\n" +
            lines.join("\n") +
            `\n  completedRounds=${completedRounds}/${ROUNDS}` +
            `\n  failedOrStalled=${notOk.length}` +
            (notOk.length
                ? "\n" + notOk.map((r) => `    round=${r.round} ` +
                    `page=${r.page} path=${r.path} ` +
                    `status=${r.status} error=${r.error}`).join("\n")
                : ""));

        console.log("\n  Read it as: PW slow and CDP fast on the " +
            "same page implicates Playwright's own layer; both " +
            "slow places the wait in the browser/renderer. No " +
            "latency threshold is asserted.");

        const snapFail = rows.filter((r) => r.kind === "snapshot" &&
            r.status !== "OK");
        console.log("\n[CP631 SNAPSHOT FAILURES] " +
            (snapFail.length === 0 ? "none" : "\n" + snapFail.map((r) =>
                `  round=${r.round} phase=${r.phase} page=${r.page}` +
                ` status=${r.status}` +
                ` nodeStartAbs=${fmt(r.nodeStartAbs)}` +
                ` nodeEndAbs=${fmt(r.nodeEndAbs)}` +
                ` elapsed=${fmt(r.wall)}` +
                ` error=${r.errorName}: ${r.errorMessage}`).join("\n")));

        console.log("\n[CP631 TEST BODY] " + (bodyError
            ? `exited early with ${bodyError.name}: ` +
              String(bodyError.message).split("\n")[0].slice(0, 400) +
              " - the report above is PARTIAL; the original error is " +
              "rethrown unchanged"
            : "completed without throwing"));

    } catch (reportError) {
        console.log(`[CP631 report FAILED] ${reportError && reportError.message}`);
    }

}

test.describe("CP631 evaluation transport, sweeps off", () => {

    test("Playwright page.evaluate vs CDP Runtime.evaluate on the same pages",
        async ({ browser }) => {

            test.setTimeout(TEST_TIMEOUT_MS);

            // CP631-R2: assigned inside the try, so a failure in the
            // environment check or in scratchPool() reaches finally.
            let db = null;

            let contextA = null;
            let contextB = null;
            let contextIdle = null;

            const sessions = [];

            // CP631-R1: hoisted so the finally block can always report.
            const ops = [];
            let completedRounds = 0;
            let reportArmed = false;
            let bodyError = null;

            try {

                // CP631-R2: moved inside the try, unchanged. Errors
                // propagate as before (caught, remembered, rethrown).
                const scratchName = process.env.E2E_SCRATCH_DB;

                expect(
                    typeof scratchName === "string" && scratchName !== "",
                    "E2E_SCRATCH_DB is not set - globalSetup did not run"
                ).toBe(true);

                db = scratchPool(scratchName);

                await seedUser(db, CP631_USER_A);
                await seedUser(db, CP631_USER_B);

                contextA = await browser.newContext({ baseURL: BASE_URL });
                contextB = await browser.newContext({ baseURL: BASE_URL });

                const pageA = await contextA.newPage();
                const pageB = await contextB.newPage();

                attachPageDiagnostics(pageA, "A");
                attachPageDiagnostics(pageB, "B");

                // ---- IDLE first, before any match renders (CP624) ----
                contextIdle = await browser.newContext({ baseURL: BASE_URL });

                const pageIdle = await contextIdle.newPage();

                attachPageDiagnostics(pageIdle, "IDLE");

                await pageIdle.goto("/", { waitUntil: "domcontentloaded" });

                const idleEngine = await waitForIdleEngineSettled(pageIdle);

                console.log("\n[CP631 IDLE ENGINE] " +
                    JSON.stringify(idleEngine));

                expect(idleEngine.running,
                    "IDLE: engine booted but Pool3D is still running"
                ).toBe(false);
                expect(idleEngine.frameHandleClear,
                    "IDLE: Pool3D has a pending animation frame"
                ).toBe(true);

                // ---- the real matchmaking path, nothing faked ----
                await Promise.all([
                    signIn(pageA, CP631_USER_A),
                    signIn(pageB, CP631_USER_B)
                ]);

                await pageA.locator(ROOM).click();

                await expect(
                    pageA.locator(`${SEARCH} .p3d-lobby__status`)
                ).toContainText("Waiting", { timeout: 30_000 });

                await pageB.locator(ROOM).click();

                await enteredGameplay(pageA, "A");
                await enteredGameplay(pageB, "B");

                // ---- IDLE still stopped (as CP625) ----
                const idleLoop = await readIdleEngineState(
                    pageIdle, "idleLoopRecheck");

                expect(idleLoop.running,
                    "IDLE: Pool3D running before measurement").toBe(false);
                expect(idleLoop.frameHandleClear,
                    "IDLE: pending animation frame before measurement"
                ).toBe(true);

                // ---- CDP sessions: one per page, via the supported
                // Playwright API (BrowserContext.newCDPSession), the
                // same call cp311-mobile-interaction.spec.js uses. No
                // new targets are created; each session attaches to
                // the existing page target.
                const pages = { A: pageA, B: pageB, IDLE: pageIdle };
                const cdp = {};
                for (const [label, page] of Object.entries(pages)) {
                    cdp[label] = await bounded(label, "newCDPSession",
                        () => page.context().newCDPSession(page));
                    sessions.push({ label, session: cdp[label] });
                }

                // ---- timeline: every timed call, in call order ----
                // (`ops` is declared above the try - CP631-R1.)

                const recordSnapshot = async (label, phase, round) => {
                    const nodeStartAbs = nowAbs();
                    let snap;
                    try {
                        snap = await snapshot(pages[label], label);
                    } catch (error) {
                        // CP631-R1: the failure is recorded, then the
                        // ORIGINAL error is rethrown unchanged.
                        ops.push({ kind: "snapshot", phase, round,
                            page: label, path: "PW",
                            status: error instanceof BrowserOpTimeout
                                ? "STALLED" : "ERROR",
                            nodeStartAbs, nodeEndAbs: nowAbs(),
                            pageT0: null, pageT1: null,
                            errorName: error && error.name,
                            errorMessage: String(error && error.message)
                                .split("\n")[0].slice(0, 300),
                            error: `${error && error.name}: ` +
                                String(error && error.message)
                                    .split("\n")[0].slice(0, 300) });
                        throw error;
                    }
                    ops.push({ kind: "snapshot", phase, round,
                        page: label, path: "PW", status: "OK",
                        nodeStartAbs, nodeEndAbs: nowAbs(),
                        pageT0: snap.pageStartAbs, pageT1: null });
                    return snap;
                };

                reportArmed = true;

                const beforeA = await recordSnapshot("A", "before", 0);
                const beforeB = await recordSnapshot("B", "before", 0);

                assertAlive(beforeA, beforeB, "BEFORE");

                console.log("\n[CP631 BEFORE] A=" +
                    JSON.stringify(beforeA) + "\n  B=" +
                    JSON.stringify(beforeB));

                let failed = false;

                for (let round = 1; round <= ROUNDS; round += 1) {

                    const pageOrder =
                        PAGE_ORDERS[(round - 1) % PAGE_ORDERS.length];
                    const pathOrder =
                        PATH_ORDERS[(round - 1) % PATH_ORDERS.length];

                    // For each page in turn: two back-to-back calls on
                    // that page (first path, then second path). The
                    // first call of each pair follows another page's
                    // operation; the second follows its own page.
                    let seq = 0;
                    for (const label of pageOrder) {
                        for (let k = 0; k < pathOrder.length; k += 1) {
                            const path = pathOrder[k];
                            seq += 1;
                            const rec = await measureOnce(pages[label],
                                cdp[label], path, label);
                            ops.push({ kind: "measure", phase: null,
                                round, seq, page: label, path,
                                designedSamePageAdjacent: k === 1,
                                ...rec });
                            if (rec.status !== "OK") {
                                failed = true;
                                console.log(`\n[CP631 ${rec.status}] ` +
                                    `round=${round} page=${label} ` +
                                    `path=${path}: ${rec.error}`);
                            }
                            if (failed) {
                                break;
                            }
                        }
                        if (failed) {
                            break;
                        }
                    }

                    if (failed) {
                        console.log(`\n[CP631] round ${round} had a ` +
                            "failed or stalled operation - measurement " +
                            "stops here rather than queueing behind it.");
                        break;
                    }

                    // ---- liveness after every round ----
                    const liveA = await recordSnapshot("A", "liveness", round);
                    const liveB = await recordSnapshot("B", "liveness", round);

                    assertAlive(liveA, liveB, `ROUND ${round}`);

                    completedRounds = round;

                    console.log(`[CP631 ROUND ${round}] ` +
                        `pages=${pageOrder.join(",")} ` +
                        `paths=${pathOrder.join(",")} alive=true`);

                }


                // ---- after-state (only if the pages still answer) ----
                if (!failed) {
                    const afterA = await recordSnapshot("A", "after", 99);
                    const afterB = await recordSnapshot("B", "after", 99);
                    assertAlive(afterA, afterB, "AFTER");
                    expect(afterA.adapterMatchId,
                        "A: match id changed during measurement"
                    ).toBe(beforeA.adapterMatchId);
                    expect(afterB.adapterMatchId,
                        "B: match id changed during measurement"
                    ).toBe(beforeB.adapterMatchId);
                }

                // ---- completeness, not latency ----
                const notOk = ops.filter((r) => r.kind === "measure" &&
                    r.status !== "OK");
                expect(notOk.map((r) =>
                    `round=${r.round} page=${r.page} path=${r.path} ` +
                    `status=${r.status}`),
                "a measured operation failed or exceeded " +
                `${OP_TIMEOUT_MS}ms - the run is incomplete`
                ).toEqual([]);

                expect(completedRounds,
                    "not every round completed").toBe(ROUNDS);

            } catch (error) {

                // CP631-R1: remembered for the report, then rethrown
                // as the SAME object - the test's failure is unchanged.
                bodyError = error;
                throw error;

            } finally {

                // CP631-R1: report first, on every path. Guarded so a
                // reporting fault cannot replace the original error.
                try {
                    if (reportArmed) {
                        printCp631Report(ops, completedRounds, bodyError);
                    } else {
                        console.log("\n[CP631 REPORT] not reached: the " +
                            "test stopped before measurement began" +
                            (bodyError ? ` (${bodyError.name}: ` +
                                String(bodyError.message).split("\n")[0]
                                    .slice(0, 300) + ")" : ""));
                    }
                } catch (reportError) {
                    console.log("[CP631 report FAILED] " +
                        (reportError && reportError.message));
                }

                for (const { label, session } of sessions) {
                    try {
                        await bounded(label, "cdpDetach",
                            () => session.detach(), 5_000);
                    } catch (error) {
                        console.log(`[CP631 ${label} CDP detach failed] ` +
                            error.message);
                    }
                }

                // The match is left PLAYING; closing the contexts drops
                // both sockets, and globalTeardown drops the scratch
                // database (as CP288).
                for (const c of [contextA, contextB, contextIdle]) {
                    if (c) {
                        await c.close().catch(() => {});
                    }
                }

                // CP631-R2: only a pool that was actually created.
                if (db) {
                    await db.end().catch(() => {});
                }

            }

        });

});
