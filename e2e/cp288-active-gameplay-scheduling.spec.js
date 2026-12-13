import { test, expect } from "@playwright/test";

import bcrypt from "bcryptjs";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// CP288 - ACTIVE GAMEPLAY SCHEDULING, SWEEPS OFF
// ============================================================
//
// One question:
//
//   CP286 measured four IDLE login-shell pages at a median of
//   3ms and a maximum of 6ms, in one Chromium process and in
//   two. Shared-process contention is not supported.
//
//   CP280-CP284 measured ~2.4-2.6s stalls while the real
//   gameplay pages were ACTIVE.
//
//   So: does the stall require active 3D gameplay?
//
// This test reaches a real match and then does NOTHING to it. No
// mouse, no cue, no english, no power, no shot, no placement, no
// candidate search. It samples, and the game sits there.
//
// ---- WHY A SEPARATE FILE, AND WHY IT SEEDS ITS OWN PLAYERS ----
//
// gameplay-shot.spec.js cannot answer this: its 30s B-turn budget
// is the thing CP276-CP285 kept colliding with, and it has to
// take two shots to finish. Copying it would import that problem.
//
// The accounts are seeded here at runtime, the way
// gameplay-timeout.spec.js already does, rather than added to
// support/testEnvironment.js - two more users in the shared seed
// would be paid for by every spec in the suite to serve one
// diagnostic.
//
// ---- THE ONE SHARING CONSTRAINT, STATED PLAINLY ----
//
// Venue stakes (2026-12-07: sixteen, 1 to 32,768 USDT) are owned per spec:
// 2 matchmaking, 5 two-player-match, 10 gameplay-shot,
// 25 gameplay-sync, 50 gameplay-timeout. There is no free queue
// key, so this test borrows TOKYO (8 USDT) with its OWN accounts.
//
// That is safe for the invocation CP288 mandates - this spec
// alone, workers: 1, fullyParallel: false - and the queue is
// drained by construction, because the test cannot proceed until
// both of its players have been PAIRED out of it. It should not
// be run in the same invocation as gameplay-shot.spec.js without
// giving one of them a distinct queue key first.
//
// ---- WHAT CP288 CHANGES, AND WHY ----
//
// CP287 produced samples from a DEAD match: the abandonment sweep
// had already forfeited it before round 1, so ACTIVE A=2530ms,
// ACTIVE B=83ms and IDLE=95781ms described nothing coherent.
//
// The fix is NOT to wait out the timeout and NOT to weaken the
// abandonment service. startServer already has a documented
// test-only option - startSweeps:false (server.js:4527-4530),
// used by seven Node suites - and the QA launcher now forwards it
// from an argv flag. Run this spec as:
//
//   E2E_NO_SWEEPS=1 npx playwright test \
//     e2e/cp288-active-gameplay-scheduling.spec.js \
//     --workers=1 --trace off
//
// Without that variable the sweeps run and this test will
// correctly declare itself INVALID rather than report
// contaminated numbers.
//
// Two additions over CP287:
//
//   * a HARD GATE on the required condition before sampling -
//     adapterMatchId set, isNetworkMatch true, pool3dRunning
//     true, gameOver false - so a dead match fails the test
//     instead of producing timings
//   * a per-round liveness read, so if the match dies mid-window
//     the report says exactly which round it happened in
//
// DIAGNOSTIC. No production file is touched and no application
// state is mutated: every field below is either rendered DOM or a
// global the application publishes itself.

// ---- CP603: MEASUREMENT-DESIGN CORRECTIONS (TEST-ONLY) ----
//
// CP602 found three design faults, all in this file:
//
//   1. The "idle" page was not idle. Loading "/" runs main3d's
//      startEngine() without awaiting it (main3d.js:785), which
//      builds Pool3D, starts its render loop (main3d.js:464) and
//      builds GameplayScene. The old baseline was taken right
//      after domcontentloaded - before any of that - and round 1
//      then landed on a page mid-boot. The baseline now waits for
//      the engine to finish booting and asserts the loop is
//      stopped. See waitForIdleEngineSettled().
//   2. page.evaluate has no timeout of its own, so one stalled
//      page silently consumed the whole 180s test budget. Every
//      snapshot() and measurePage() is now bounded to
//      OP_TIMEOUT_MS; a stall is recorded by page and operation
//      and the test fails naming it.
//   3. A, B and IDLE were always measured in that order, so any
//      queueing landed on IDLE. The order now rotates per round.
//
// Not changed: ROUNDS, the measured evaluate itself, the overall
// test timeout, renderer/launch settings, product code.

const BASE_URL = "http://127.0.0.1:5173";

const UNITS_PER_USDT = 1_000_000;

/** PRO. See the queue-key note above. */
const STAKE = 8 * UNITS_PER_USDT;

const ROOM = ".p3d-room--tokyo .p3d-room__play";

const SEARCH = ".p3d-overlay";

const ROUNDS = 12;

// ---- CP603: PER-OPERATION BOUND ----
//
// Applies to every snapshot() and measurePage(). The overall
// test timeout (60s config x test.slow() = 180s) is unchanged.
const OP_TIMEOUT_MS = 15_000;

// How long the idle page may take to finish startEngine(). Same
// budget enteredGameplay() gives the gameplay handoff.
const IDLE_READY_TIMEOUT_MS = 60_000;
const IDLE_READY_POLL_MS = 250;

// CP629: adjacency control. A fixed Node-side pause between the
// end-of-round liveness snapshots and the next round's first
// measurement. Never inside a measured interval; not after the
// last round.
// CP630: 0 restores CP627's timing structure (no timer is scheduled
// at all when this is 0 - see the round loop).
const ADJACENCY_PAUSE_MS = 0;

// Rotation of the per-round measurement order. Over 12 rounds
// each page is measured first, second and third exactly 4 times.
const MEASURE_ORDERS = Object.freeze([
    Object.freeze(["A", "B", "IDLE"]),
    Object.freeze(["B", "IDLE", "A"]),
    Object.freeze(["IDLE", "A", "B"])
]);

/** A bounded browser operation that did not settle in time. */
class BrowserOpTimeout extends Error {
    constructor(pageLabel, operation, timeoutMs) {
        super(
            `${pageLabel}: ${operation} did not settle within ` +
            `${timeoutMs}ms (page.evaluate has no timeout of its ` +
            "own; this bound is CP603's)"
        );
        this.name = "BrowserOpTimeout";
        this.pageLabel = pageLabel;
        this.operation = operation;
        this.timeoutMs = timeoutMs;
        // Filled in if the abandoned operation settles later -
        // see bounded(). Kept on the record, never thrown.
        this.late = null;
    }
}

/**
 * Runs `run()` (a function returning a promise) with a bound.
 *
 * - Settles first: its value is returned, or its OWN error is
 *   rethrown unchanged - same object, same stack.
 * - The bound wins: a BrowserOpTimeout is thrown.
 * - The timer is cleared in every case, so nothing is left
 *   scheduled.
 * - A CDP call cannot be cancelled. When the bound wins, the
 *   abandoned promise gets a handler that records its eventual
 *   outcome on the timeout error (`late`) instead of becoming an
 *   unhandled rejection. It settles at the latest when the test's
 *   finally block closes the page's context.
 */
async function bounded(pageLabel, operation, run, timeoutMs = OP_TIMEOUT_MS) {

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

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// ============================================================
// CP606 - DIAGNOSTIC-ONLY INSTRUMENTATION (IDLE readiness stall)
// ============================================================
//
// Observes; never drives. Nothing here changes OP_TIMEOUT_MS,
// IDLE_READY_TIMEOUT_MS, ROUNDS, the measured evaluate, the
// measurement order or any assertion. Every diagnostic browser
// call is bounded by DIAG_TIMEOUT_MS (diagnostics only) and every
// diagnostic failure is logged, never thrown - the original
// failure always propagates unchanged.

const DIAG_TIMEOUT_MS = 5_000;
const DIAG_TEXT_MAX = 400;
const DIAG_T0 = Date.now();

/** Seconds since this spec module loaded, for log correlation. */
function diagStamp() {
    return `+${((Date.now() - DIAG_T0) / 1000).toFixed(3)}s`;
}

function diagClip(text) {
    const s = String(text);
    return s.length > DIAG_TEXT_MAX
        ? `${s.slice(0, DIAG_TEXT_MAX)}... (${s.length} chars)` : s;
}

/**
 * Timestamped, label-prefixed page event logging. Synchronous
 * Node-side handlers only: no browser call is made from inside
 * them, so they add no work to the page.
 */
function attachPageDiagnostics(page, label) {
    page.on("console", (msg) => {
        console.log(`[CP606 ${label} console ${diagStamp()}] ` +
            `${msg.type()}: ${diagClip(msg.text())}`);
    });
    page.on("pageerror", (error) => {
        console.log(`[CP606 ${label} pageerror ${diagStamp()}] ` +
            diagClip(error && (error.stack || error.message)));
    });
    page.on("crash", () => {
        console.log(`[CP606 ${label} CRASH ${diagStamp()}] ` +
            "renderer process crashed");
    });
    page.on("requestfailed", (request) => {
        const failure = request.failure();
        console.log(`[CP606 ${label} requestfailed ${diagStamp()}] ` +
            `${request.method()} ${diagClip(request.url())} - ` +
            `${failure ? failure.errorText : "unknown"}`);
    });
    page.on("close", () => {
        console.log(`[CP606 ${label} close ${diagStamp()}]`);
    });
}

/**
 * Observational init script for the IDLE context. Records long
 * main-thread tasks and WebGL context events into window.__cp606.
 * Listeners are passive and never call preventDefault(), so the
 * application's own context-loss behaviour is unchanged.
 */
function cp606IdleObserver() {
    const obs = {
        installedAt: Math.round(performance.now()),
        longTaskSupported: false,
        longTaskError: null,
        longTasks: [],
        longTasksDropped: 0,
        webgl: []
    };
    try {
        Object.defineProperty(window, "__cp606", {
            value: obs, writable: false, configurable: false,
            enumerable: false });
    } catch (e) {
        return;
    }
    try {
        const types = typeof PerformanceObserver === "function" &&
            PerformanceObserver.supportedEntryTypes;
        if (types && types.includes("longtask")) {
            new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) {
                    if (obs.longTasks.length < 500) {
                        obs.longTasks.push({
                            start: Math.round(entry.startTime),
                            duration: Math.round(entry.duration) });
                    } else {
                        obs.longTasksDropped += 1;
                    }
                }
            }).observe({ type: "longtask", buffered: true });
            obs.longTaskSupported = true;
        }
    } catch (e) {
        obs.longTaskError = String(e && e.message);
    }
    for (const type of ["webglcontextlost", "webglcontextrestored",
        "webglcontextcreationerror"]) {
        window.addEventListener(type, (event) => {
            obs.webgl.push({
                type,
                at: Math.round(performance.now()),
                statusMessage: event.statusMessage || null });
        }, { capture: true, passive: true });
    }
}

/**
 * Secondary evidence after an IDLE BrowserOpTimeout. Never
 * throws: every step is bounded and its outcome logged. The
 * caller rethrows the original error afterwards.
 */
async function reportIdleStall(originalError, ctx) {

    const out = (s) => console.log(`[CP606 IDLE STALL ${diagStamp()}] ${s}`);

    try {
        out(`original: ${originalError.message}`);
        out(`last successful readiness poll: ` +
            `${JSON.stringify(ctx.readiness ? ctx.readiness.last : null)}` +
            ` (attempts=${ctx.readiness ? ctx.readiness.attempts : "n/a"})`);
        out(`IDLE page closed=${ctx.pageIdle.isClosed()} ` +
            `url=${diagClip(ctx.pageIdle.url())}`);
    } catch (error) {
        out(`local state read failed: ${error.message}`);
    }

    // (1) Does another page in the same browser still answer?
    try {
        const startedAt = Date.now();
        const nowA = await bounded("A", "diagnosticPing",
            () => ctx.pageA.evaluate(() => performance.now()),
            DIAG_TIMEOUT_MS);
        out(`page A ping answered in ${Date.now() - startedAt}ms ` +
            `(page performance.now=${Math.round(nowA)})`);
    } catch (error) {
        out(`page A ping FAILED: ${error.name}: ${error.message}`);
    }

    // (2) Browser-level process view: needs no page renderer.
    if (!ctx.browser ||
        typeof ctx.browser.newBrowserCDPSession !== "function") {
        out("browser CDP session unsupported by this Playwright API - " +
            "process diagnostics skipped");
        return;
    }

    let session = null;
    try {
        session = await bounded("BROWSER", "newBrowserCDPSession",
            () => ctx.browser.newBrowserCDPSession(), DIAG_TIMEOUT_MS);

        const sample = async (n) => {
            const info = await bounded("BROWSER",
                `SystemInfo.getProcessInfo#${n}`,
                () => session.send("SystemInfo.getProcessInfo"),
                DIAG_TIMEOUT_MS);
            return (info && info.processInfo) || [];
        };

        const first = await sample(1);
        await sleep(1000);
        const second = await sample(2);

        const before = new Map(first.map((p) => [p.id, p.cpuTime]));
        const rows = second.map((p) => {
            const prev = before.get(p.id);
            const delta = typeof prev === "number"
                ? (p.cpuTime - prev).toFixed(3) : "n/a";
            return `${p.type} pid=${p.id} cpuTime=${p.cpuTime.toFixed(3)}s ` +
                `delta1s=${delta}s`;
        });
        out("browser processes (renderer pids are NOT mapped to " +
            "pages by this API):\n    " + rows.join("\n    "));
    } catch (error) {
        out(`browser process diagnostics FAILED: ${error.name}: ` +
            `${error.message}`);
    } finally {
        if (session) {
            try {
                await bounded("BROWSER", "cdpDetach",
                    () => session.detach(), DIAG_TIMEOUT_MS);
            } catch (error) {
                out(`CDP session detach failed: ${error.message}`);
            }
        }
    }

}

const CP288_USER_A = Object.freeze({
    username: "cp288_sched_a",
    email: "cp288_sched_a@test.invalid",
    password: "cp288-not-a-real-password",
    balanceUnits: STAKE
});

const CP288_USER_B = Object.freeze({
    username: "cp288_sched_b",
    email: "cp288_sched_b@test.invalid",
    password: "cp288-not-a-real-password",
    balanceUnits: STAKE
});

/**
 * Seeds one funded account by INSERT, in the scratch database
 * globalTeardown drops.
 *
 * Not through /test-credit: routing money through HTTP would add
 * a live money-moving request to a test that has no business
 * making one, and would make the outcome depend on NODE_ENV in a
 * third process.
 */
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

/** Signs in through the REAL login form. */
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
 * READ-ONLY. Every field is rendered DOM or a global the
 * application publishes itself (main3d.js:446 window.pool3d,
 * :502 window.poolGame, :523 window.poolNetwork). Nothing is
 * called, set or triggered, and no new production API was added.
 *
 * pool3dRunning is Pool3D's own `running` flag (Pool3D.js:81,
 * 692, 696, 706, 720) - the field _tick() itself checks on entry.
 * It is the render loop's existing observable, which is what
 * TASK 9 asked for.
 */
function snapshot(page, overlaySelector, pageLabel = "?") {

    return bounded(pageLabel, "snapshot", () => page.evaluate((scope) => {

        // CP630: absolute page clock at evaluate start (read-only).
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
            netMatchId: net ? net.matchId : null,
            adapterMatchId: adapter ? adapter.matchId : null,
            localPlayerId: adapter ? adapter.localPlayerId : null,
            currentPlayerId: adapter ? adapter.currentPlayerId : null,
            isMyTurn: adapter ? adapter.isMyTurn : null,
            isNetworkMatch: scene ? Boolean(scene.isNetworkMatch) : null,
            turnState: scene && scene.turn && scene.turn.state
                ? String(scene.turn.state) : null,
            shotInProgress: adapter
                ? Boolean(adapter.shotInProgress) : null,
            pendingShot: adapter ? adapter.pendingShot : null,
            gameOver: scene && scene.rules
                ? Boolean(scene.rules.gameOver) : null,
            pool3dRunning: pool && typeof pool.running === "boolean"
                ? pool.running : null,
            canvasCount: document.querySelectorAll("canvas").length,
            pageStartAbs
        };

    }, overlaySelector));

}

/**
 * The gameplay-ready condition, unchanged from
 * gameplay-shot.spec.js's enteredGameplay(): adapterMatchId is
 * set only by GameplayScene.initializeNetwork(), reached only from
 * paidGame:started, and currentPlayerId only from pool:syncState.
 * Neither can be true without the server.
 *
 * expect.poll is used HERE, for readiness, exactly as that spec
 * does. It is not used anywhere in the measurement.
 */
function enteredGameplay(page, label) {

    return expect
        .poll(async () => {

            const s = await snapshot(page, SEARCH, label);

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

/**
 * CP286's measurement, byte-for-byte in semantics. ONE bounded
 * page.evaluate. No rAF, no setTimeout, no setInterval, no
 * listener, no poll, no mouse, no artificial delay.
 */
async function measurePage(page, pageLabel = "?") {

    const nodeStart = performance.now();

    const result = await bounded(pageLabel, "measurePage", () => page.evaluate(() => {

        const pageStart = performance.now();

        let checksum = 0;

        for (let i = 0; i < 20000; i += 1) {
            checksum += i;
        }

        const pageEnd = performance.now();

        return {
            pageWorkMs: pageEnd - pageStart,
            pageNow: pageEnd,
            // CP630: absolute page clock, read AFTER pageEnd so the
            // measured loop interval is unchanged.
            pageStartAbs: performance.timeOrigin + pageStart,
            pageEndAbs: performance.timeOrigin + pageEnd,
            checksum,
            hidden: document.hidden,
            visibilityState: document.visibilityState,
            hasFocus: document.hasFocus(),
            readyState: document.readyState
        };

    }));

    const nodeEnd = performance.now();

    return {
        wallMs: Math.round(nodeEnd - nodeStart),
        pageWorkMs: Math.round(result.pageWorkMs * 1000) / 1000,
        // CP630: absolute clocks for queue/execution/return split.
        nodeStartAbs: performance.timeOrigin + nodeStart,
        nodeEndAbs: performance.timeOrigin + nodeEnd,
        pageStartAbs: result.pageStartAbs,
        pageEndAbs: result.pageEndAbs,
        pageNow: Math.round(result.pageNow),
        hidden: result.hidden,
        visibilityState: result.visibilityState,
        hasFocus: result.hasFocus,
        readyState: result.readyState
    };

}

/**
 * One bounded read of the idle page's engine state - the exact
 * evaluate waitForIdleEngineSettled() polls with, moved here
 * unchanged (CP625) so the pre-baseline loop check can reuse it
 * without re-entering the readiness wait. Bounded by
 * OP_TIMEOUT_MS via bounded().
 */
function readIdleEngineState(page, operation) {
    return bounded("IDLE", operation, () =>
        page.evaluate(() => {
            const pool = window.pool3d || null;
            const diag = window.__cp606 || null;
            let longTaskMaxMs = null;
            if (diag) {
                for (const t of diag.longTasks) {
                    if (longTaskMaxMs === null ||
                        t.duration > longTaskMaxMs) {
                        longTaskMaxMs = t.duration;
                    }
                }
            }
            return {
                engineBooted: Boolean(window.poolGame),
                poolPresent: Boolean(pool),
                running: pool && typeof pool.running === "boolean"
                    ? pool.running : null,
                frameHandleClear: pool
                    ? pool.frameHandle === null : null,
                // CP606: observation only.
                frameHandle: pool ? pool.frameHandle : null,
                pageNow: Math.round(performance.now()),
                longTaskSupported: diag
                    ? diag.longTaskSupported : null,
                longTaskCount: diag ? diag.longTasks.length : null,
                longTaskMaxMs,
                webglEvents: diag ? diag.webgl.slice() : null
            };
        }));
}

/**
 * CP603: waits for the idle page's engine to finish booting.
 *
 * Readiness is `window.poolGame` being set, NOT
 * `window.pool3d.running === false`:
 *
 *   - window.pool3d is published at main3d.js:466, right after
 *     pool.start() and BEFORE `await GameplayScene.create(...)`.
 *   - Any view change during that await calls syncEngineToView()
 *     (main3d.js:839), which can stop the loop while the engine
 *     is still booting - so running===false alone can be seen
 *     mid-boot.
 *   - window.poolGame is assigned at main3d.js:522, after that
 *     await resolves. From there to the end of startEngine() -
 *     including the final syncEngineToView() at main3d.js:576,
 *     which stops the loop outside VIEW.MATCH (main3d.js:758) -
 *     the code is synchronous, so an evaluate that sees poolGame
 *     also sees the loop state that call left behind.
 *
 * Returns the observed state; the caller asserts the loop is
 * stopped. Never claims more than startEngine() completing.
 */
async function waitForIdleEngineSettled(page, tracker = null) {

    const deadline = Date.now() + IDLE_READY_TIMEOUT_MS;

    let last = null;

    while (Date.now() < deadline) {

        if (tracker) {
            tracker.attempts += 1;
        }

        last = await readIdleEngineState(page, "idleEngineReadiness");

        if (tracker) {
            tracker.last = { at: diagStamp(),
                attempt: tracker.attempts, ...last };
        }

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

/**
 * CP603: measurePage() for the round loop. A BrowserOpTimeout is
 * recorded in `stalls` and returned as a stalled sample; any other
 * error propagates unchanged. A page that already stalled is not
 * queued behind again in the same run.
 */
async function measureOrStall(page, who, round, stalls, stalledPages) {

    if (stalledPages.has(who)) {
        return { stalled: true, operation: "measurePage (skipped: " +
            "page already stalled)", wallMs: null, pageWorkMs: null };
    }

    try {
        return await measurePage(page, who);
    } catch (error) {
        if (!(error instanceof BrowserOpTimeout)) {
            throw error;
        }
        stalledPages.add(who);
        stalls.push({ round, page: who, operation: "measurePage",
            error });
        return { stalled: true, operation: "measurePage",
            wallMs: null, pageWorkMs: null };
    }

}

/** CP603: snapshot() counterpart of measureOrStall(); null on stall. */
async function snapshotOrStall(page, who, round, phase, stalls,
    stalledPages, timeline = null) {

    if (stalledPages.has(who)) {
        return null;
    }

    const nodeStartAbs = cp630Now();

    try {
        const snap = await snapshot(page, SEARCH, who);
        if (timeline) {
            timeline.push({ kind: "snapshot", phase, round, page: who,
                nodeStartAbs, nodeEndAbs: cp630Now(),
                pageStartAbs: snap.pageStartAbs, pageEndAbs: null });
        }
        return snap;
    } catch (error) {
        if (!(error instanceof BrowserOpTimeout)) {
            throw error;
        }
        stalledPages.add(who);
        stalls.push({ round, page: who,
            operation: `snapshot (${phase})`, error });
        return null;
    }

}

/** Stand-in for an unavailable snapshot, so logging stays safe. */
const STALLED_SNAPSHOT = Object.freeze({
    stalled: true,
    adapterMatchId: null,
    socketConnected: null,
    currentPlayerId: null,
    shotInProgress: null,
    pendingShot: null,
    gameOver: null,
    pool3dRunning: null
});

// ============================================================
// CP630 - QUEUE / EXECUTION / RETURN DECOMPOSITION (DIAGNOSTIC)
// ============================================================
//
// Observation only. No threshold, no assertion. Absolute times are
// performance.timeOrigin + performance.now() on each side (Node and
// page); both derive from the same machine's wall clock.

const CP630_FRAME_CAP = 1500;

function cp630Now() {
    return performance.timeOrigin + performance.now();
}

/** Conventional median; null for an empty list. */
function cp630Median(values) {
    const v = values.filter((x) => typeof x === "number" &&
        Number.isFinite(x)).sort((a, b) => a - b);
    if (v.length === 0) {
        return null;
    }
    const mid = Math.floor(v.length / 2);
    const m = v.length % 2 === 1 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
    return Math.round(m * 10) / 10;
}

function cp630Fmt(x) {
    return typeof x === "number" && Number.isFinite(x)
        ? (Math.round(x * 10) / 10).toString() : "n/a";
}

/**
 * Init script for contexts A and B. Passive PerformanceObserver
 * for long-animation-frame (fallback: longtask), into a capped ring
 * buffer on window.__cp630. No requestAnimationFrame, no
 * preventDefault, no calls into the application.
 */
function cp630FrameObserver() {
    const CAP = 1500;
    const obs = { type: null, error: null, dropped: 0, entries: [] };
    try {
        Object.defineProperty(window, "__cp630", {
            value: obs, writable: false, configurable: false,
            enumerable: false });
    } catch (e) {
        return;
    }
    const keep = (rec) => {
        obs.entries.push(rec);
        if (obs.entries.length > CAP) {
            obs.entries.shift();
            obs.dropped += 1;
        }
    };
    try {
        const types = typeof PerformanceObserver === "function" &&
            PerformanceObserver.supportedEntryTypes
            ? PerformanceObserver.supportedEntryTypes : [];
        const origin = performance.timeOrigin;
        if (types.includes("long-animation-frame")) {
            obs.type = "long-animation-frame";
            new PerformanceObserver((list) => {
                for (const e of list.getEntries()) {
                    let scriptMs = 0;
                    const scripts = Array.isArray(e.scripts) ? e.scripts : [];
                    for (const s of scripts) {
                        scriptMs += s.duration || 0;
                    }
                    keep({
                        s: origin + e.startTime,
                        d: e.duration,
                        rs: e.renderStart ? origin + e.renderStart : null,
                        b: typeof e.blockingDuration === "number"
                            ? e.blockingDuration : null,
                        sc: scripts.length,
                        sm: scriptMs
                    });
                }
            }).observe({ type: "long-animation-frame", buffered: true });
        } else if (types.includes("longtask")) {
            obs.type = "longtask";
            new PerformanceObserver((list) => {
                for (const e of list.getEntries()) {
                    keep({ s: origin + e.startTime, d: e.duration,
                        rs: null, b: null, sc: null, sm: null });
                }
            }).observe({ type: "longtask", buffered: true });
        }
    } catch (e) {
        obs.error = String(e && e.message);
    }
}

/** One bounded read of a page's observer buffer; never throws. */
async function cp630ReadFrames(page, label) {
    try {
        return await bounded(label, "cp630ReadFrames", () =>
            page.evaluate(() => {
                const o = window.__cp630 || null;
                return o ? { type: o.type, error: o.error,
                    dropped: o.dropped, entries: o.entries.slice() }
                    : null;
            }));
    } catch (error) {
        console.log(`[CP630 ${label} frame read FAILED] ` +
            `${error.name}: ${error.message}`);
        return null;
    }
}

/** Builds and logs the CP630 report. Pure logging; never throws. */
function cp630Report(ops, frames) {
    try {
        const out = [];
        const lastBySame = new Map();
        const rows = [];

        for (let k = 0; k < ops.length; k += 1) {
            const op = ops[k];
            const prevAny = k > 0 ? ops[k - 1] : null;
            const prevSame = lastBySame.get(op.page) || null;
            const sinceLast = prevSame &&
                typeof prevSame.nodeEndAbs === "number" &&
                typeof op.nodeStartAbs === "number"
                ? op.nodeStartAbs - prevSame.nodeEndAbs : null;
            const samePrev = prevAny ? prevAny.page === op.page : null;
            const queue = typeof op.pageStartAbs === "number"
                ? op.pageStartAbs - op.nodeStartAbs : null;
            const exec = typeof op.pageEndAbs === "number" &&
                typeof op.pageStartAbs === "number"
                ? op.pageEndAbs - op.pageStartAbs : null;
            const ret = typeof op.pageEndAbs === "number"
                ? op.nodeEndAbs - op.pageEndAbs : null;
            const wall = typeof op.nodeEndAbs === "number"
                ? op.nodeEndAbs - op.nodeStartAbs : null;

            let overlap = null;
            let afterFrameEnd = null;
            const f = frames[op.page];
            if (f && Array.isArray(f.entries) &&
                typeof op.pageStartAbs === "number") {
                overlap = 0;
                let lastEnd = null;
                for (const e of f.entries) {
                    const end = e.s + e.d;
                    if (e.s < op.pageStartAbs && end > op.nodeStartAbs) {
                        overlap += 1;
                    }
                    if (end <= op.pageStartAbs + 1 &&
                        (lastEnd === null || end > lastEnd)) {
                        lastEnd = end;
                    }
                }
                afterFrameEnd = lastEnd === null
                    ? null : op.pageStartAbs - lastEnd;
            }

            const row = { ...op, wall, queue, exec, ret, sinceLast,
                samePrev, overlap, afterFrameEnd };
            rows.push(row);

            out.push(`  r=${op.round} ${op.kind}${op.phase ? `(${op.phase})` : ""}` +
                ` page=${op.page} pos=${op.position || "-"}` +
                ` wall=${cp630Fmt(wall)} queue=${cp630Fmt(queue)}` +
                ` exec=${cp630Fmt(exec)} return=${cp630Fmt(ret)}` +
                ` sinceLastSamePage=${cp630Fmt(sinceLast)}` +
                ` prevOpSamePage=${samePrev}` +
                ` longFramesOverlappingQueue=${overlap === null ? "n/a" : overlap}` +
                ` msAfterLastFrameEnd=${cp630Fmt(afterFrameEnd)}` +
                (op.stalled ? " STALLED" : ""));

            lastBySame.set(op.page, op);
        }

        console.log("\n[CP630 TIMELINE] (ms; queue=pageStart-nodeStart, " +
            "exec=pageEnd-pageStart, return=nodeEnd-pageEnd)\n" +
            out.join("\n"));

        const measured = rows.filter((r) => r.kind === "measure" &&
            r.round >= 1 && !r.stalled);
        const group = (title, pick) => {
            const sel = measured.filter(pick);
            return `  ${title}: n=${sel.length}` +
                ` wall=${cp630Fmt(cp630Median(sel.map((r) => r.wall)))}` +
                ` queue=${cp630Fmt(cp630Median(sel.map((r) => r.queue)))}` +
                ` exec=${cp630Fmt(cp630Median(sel.map((r) => r.exec)))}` +
                ` return=${cp630Fmt(cp630Median(sel.map((r) => r.ret)))}` +
                ` sinceLast=${cp630Fmt(cp630Median(sel.map((r) => r.sinceLast)))}` +
                ` overlap=${cp630Fmt(cp630Median(sel.map((r) => r.overlap)))}` +
                ` afterFrameEnd=${cp630Fmt(cp630Median(sel.map((r) => r.afterFrameEnd)))}`;
        };
        const g = [];
        for (const pg of ["A", "B", "IDLE"]) {
            for (const pos of [1, 2, 3]) {
                g.push(group(`${pg} pos${pos}`,
                    (r) => r.page === pg && r.position === pos));
            }
            for (const same of [true, false]) {
                g.push(group(`${pg} prevOpSamePage=${same}`,
                    (r) => r.page === pg && r.samePrev === same));
            }
        }
        console.log("\n[CP630 GROUPS] (conventional medians, " +
            "measurement rounds only)\n" + g.join("\n"));

        const fl = [];
        for (const pg of ["A", "B"]) {
            const f = frames[pg];
            if (!f) {
                fl.push(`  ${pg}: unavailable`);
                continue;
            }
            const ents = Array.isArray(f.entries) ? f.entries : [];
            fl.push(`  ${pg}: type=${f.type} error=${f.error} ` +
                `entries=${ents.length} dropped=${f.dropped} ` +
                `medianDuration=${cp630Fmt(cp630Median(ents.map((e) => e.d)))} ` +
                `medianBlocking=${cp630Fmt(cp630Median(ents.map((e) => e.b)))} ` +
                `medianScriptMs=${cp630Fmt(cp630Median(ents.map((e) => e.sm)))}`);
        }
        console.log("\n[CP630 FRAMES]\n" + fl.join("\n"));
    } catch (error) {
        console.log(`[CP630 report FAILED] ${error.message}`);
    }
}

function line(label, m) {
    if (m.stalled) {
        return `${label} STALLED (${m.operation}, bound ` +
            `${OP_TIMEOUT_MS}ms)`;
    }
    return `${label} wall=${m.wallMs}ms ` +
        `pageWork=${m.pageWorkMs}ms ` +
        `hidden=${m.hidden} ` +
        `visibility=${m.visibilityState} ` +
        `focus=${m.hasFocus} ` +
        `readyState=${m.readyState}`;
}

function summarise(label, all) {
    const samples = all.filter((s) => !s.stalled);
    const stalledCount = all.length - samples.length;
    if (samples.length === 0) {
        return `${label}:\n  n=0 stalled=${stalledCount}`;
    }
    const walls = samples.map((s) => s.wallMs).sort((a, b) => a - b);
    const work = samples.map((s) => s.pageWorkMs).sort((a, b) => a - b);
    return `${label}:\n` +
        `  n=${walls.length} stalled=${stalledCount}\n` +
        `  min=${walls[0]}ms\n` +
        // CP630: conventional median (mean of the two middle values
        // for an even count). Reporting-only correction; no
        // assertion uses it. Before CP630 this printed the upper
        // middle value, walls[floor(n/2)].
        `  median=${cp630Median(walls)}ms (conventional)\n` +
        `  max=${walls[walls.length - 1]}ms\n` +
        `  >1000ms=${walls.filter((w) => w > 1000).length}\n` +
        `  >2000ms=${walls.filter((w) => w > 2000).length}\n` +
        `  pageWork min=${work[0]}ms max=${work[work.length - 1]}ms`;
}

test.describe("CP288 active gameplay scheduling, sweeps off", () => {

    // Two logins, a real match handoff and 36 measurements. Not a
    // timing assertion - the default budget was written for one
    // page.
    test.slow();

    test("wall-clock latency in active gameplay vs an idle page",
        async ({ browser }) => {

            const scratchName = process.env.E2E_SCRATCH_DB;

            expect(
                typeof scratchName === "string" && scratchName !== "",
                "E2E_SCRATCH_DB is not set - globalSetup did not run"
            ).toBe(true);

            const db = scratchPool(scratchName);

            let contextA = null;
            let contextB = null;
            let contextIdle = null;

            try {

                await seedUser(db, CP288_USER_A);
                await seedUser(db, CP288_USER_B);

                contextA = await browser.newContext({
                    baseURL: BASE_URL });

                contextB = await browser.newContext({
                    baseURL: BASE_URL });

                // CP630: passive long-frame observers, before any
                // page in these contexts exists or navigates.
                await contextA.addInitScript(cp630FrameObserver);
                await contextB.addInitScript(cp630FrameObserver);

                const pageA = await contextA.newPage();
                const pageB = await contextB.newPage();

                // CP606: diagnostics attached before navigation.
                attachPageDiagnostics(pageA, "A");
                attachPageDiagnostics(pageB, "B");

                // ---- CP624: IDLE STARTUP-ORDER CONTROL ----
                //
                // CP623: IDLE's Pool3D constructor took ~30s while A
                // and B were rendering, ~0.3s for A/B themselves.
                // To test that, IDLE is created, booted and asserted
                // stopped HERE - before A and B sign in, so no match
                // is rendering yet. Only the order moved: the same
                // calls, bounds, assertions and diagnostics. The idle
                // BASELINE measurement stays after the gameplay
                // handoff, below.
                //
                // ---- TASK 5 (moved): the CP286 idle page ----
                //
                // Same browser, its own context, unauthenticated,
                // left alone. main3d.js gates the render loop to
                // VIEW.MATCH, so once its engine has BOOTED this
                // page is not rendering - which is what makes it
                // the baseline. CP603: that is now waited for and
                // asserted, not assumed.
                contextIdle = await browser.newContext({
                    baseURL: BASE_URL });

                // CP606: observer installed before any page script.
                await contextIdle.addInitScript(cp606IdleObserver);

                const pageIdle = await contextIdle.newPage();

                attachPageDiagnostics(pageIdle, "IDLE");

                const idleDiagContext = {
                    readiness: { attempts: 0, last: null },
                    pageIdle, pageA, browser };

                console.log(`\n[CP606 IDLE goto ${diagStamp()}]`);

                await pageIdle.goto("/", {
                    waitUntil: "domcontentloaded" });

                console.log(`[CP606 IDLE domcontentloaded ${diagStamp()}]`);

                let idleEngine;

                try {
                    idleEngine = await waitForIdleEngineSettled(
                        pageIdle, idleDiagContext.readiness);
                } catch (error) {
                    if (error instanceof BrowserOpTimeout) {
                        await reportIdleStall(error, idleDiagContext);
                    }
                    throw error;
                }

                console.log(
                    "\n[CP288 IDLE ENGINE] startEngine() finished " +
                    `(window.poolGame set): ${JSON.stringify(idleEngine)}`);

                expect(
                    idleEngine.running,
                    "IDLE: the engine finished booting but Pool3D is " +
                    "still running - this page is rendering, so it " +
                    "is not an idle baseline"
                ).toBe(false);

                expect(
                    idleEngine.frameHandleClear,
                    "IDLE: Pool3D has a pending animation frame - " +
                    "the render loop is not stopped"
                ).toBe(true);

                await Promise.all([
                    signIn(pageA, CP288_USER_A),
                    signIn(pageB, CP288_USER_B)
                ]);

                // ---- the real matchmaking path, nothing faked ----
                await pageA.locator(ROOM).click();

                await expect(
                    pageA.locator(`${SEARCH} .p3d-lobby__status`)
                ).toContainText("Waiting", { timeout: 30_000 });

                await pageB.locator(ROOM).click();

                await enteredGameplay(pageA, "A");
                await enteredGameplay(pageB, "B");

                // ---- TASK 5: the CP286 idle baseline ----
                //
                // CP624: IDLE was booted and settled BEFORE A and B
                // signed in (see above). The baseline is still taken
                // HERE, after both have entered active gameplay.

                // ---- CP625: IS IDLE STILL STOPPED? ----
                //
                // The stopped-loop assertions above ran before A and
                // B signed in (CP624). Re-read the same two fields
                // with ONE bounded evaluate - not the readiness wait -
                // right before the baseline is taken.
                let idleLoop;

                try {
                    idleLoop = await readIdleEngineState(
                        pageIdle, "idleLoopRecheck");
                } catch (error) {
                    if (error instanceof BrowserOpTimeout) {
                        await reportIdleStall(error, idleDiagContext);
                    }
                    throw error;
                }

                console.log(
                    "\n[CP625 IDLE LOOP RECHECK] " +
                    `running=${idleLoop.running} ` +
                    `frameHandleClear=${idleLoop.frameHandleClear}`);

                expect(
                    idleLoop.running,
                    "IDLE: Pool3D is running again before the baseline " +
                    "- this page is rendering, so it is not an idle " +
                    "baseline"
                ).toBe(false);

                expect(
                    idleLoop.frameHandleClear,
                    "IDLE: Pool3D has a pending animation frame before " +
                    "the baseline - the render loop is not stopped"
                ).toBe(true);

                // CP630: every timed browser call, in call order.
                const cp630Ops = [];

                let idleState;

                try {
                    idleState = await measurePage(pageIdle, "IDLE");
                } catch (error) {
                    if (error instanceof BrowserOpTimeout) {
                        await reportIdleStall(error, idleDiagContext);
                    }
                    throw error;
                }

                console.log(
                    "\n[CP288 IDLE BASELINE] " +
                    `hidden=${idleState.hidden} ` +
                    `visibility=${idleState.visibilityState} ` +
                    `readyState=${idleState.readyState}`);

                cp630Ops.push({ kind: "measure", phase: "baseline",
                    round: 0, page: "IDLE", position: null,
                    nodeStartAbs: idleState.nodeStartAbs,
                    nodeEndAbs: idleState.nodeEndAbs,
                    pageStartAbs: idleState.pageStartAbs,
                    pageEndAbs: idleState.pageEndAbs });

                // ---- TASK 8/9: state BEFORE the samples ----
                const cp630BeforeAStart = cp630Now();
                const beforeA = await snapshot(pageA, SEARCH, "A");
                cp630Ops.push({ kind: "snapshot", phase: "before",
                    round: 0, page: "A", position: null,
                    nodeStartAbs: cp630BeforeAStart,
                    nodeEndAbs: cp630Now(),
                    pageStartAbs: beforeA.pageStartAbs, pageEndAbs: null });
                const cp630BeforeBStart = cp630Now();
                const beforeB = await snapshot(pageB, SEARCH, "B");
                cp630Ops.push({ kind: "snapshot", phase: "before",
                    round: 0, page: "B", position: null,
                    nodeStartAbs: cp630BeforeBStart,
                    nodeEndAbs: cp630Now(),
                    pageStartAbs: beforeB.pageStartAbs, pageEndAbs: null });

                console.log(
                    "\n[CP288 GAMEPLAY BEFORE]\n" +
                    `  A = ${JSON.stringify(beforeA)}\n` +
                    `  B = ${JSON.stringify(beforeB)}`);

                // ---- TASK 5: THE REQUIRED CONDITION, AS A GATE --
                //
                // Not a log line. If any of these is wrong the
                // measurement is meaningless, so the test stops
                // here rather than printing numbers that describe
                // a forfeited match - which is what CP287 did.
                for (const [who, st] of [["A", beforeA], ["B", beforeB]]) {

                    expect(
                        st.adapterMatchId,
                        `${who}: adapterMatchId is null - not in a match`
                    ).not.toBeNull();

                    expect(
                        st.isNetworkMatch,
                        `${who}: isNetworkMatch is not true`
                    ).toBe(true);

                    expect(
                        st.pool3dRunning,
                        `${who}: pool3dRunning is not true - the ` +
                        "render loop is not running, so this is not " +
                        "the active gameplay condition"
                    ).toBe(true);

                    expect(
                        st.gameOver,
                        `${who}: gameOver is true - the match already ` +
                        "ended (CP287 failed exactly here; run with " +
                        "E2E_NO_SWEEPS=1)"
                    ).toBe(false);

                }

                const renderObservable =
                    beforeA.pool3dRunning === null &&
                    beforeB.pool3dRunning === null;

                console.log(
                    "\n[CP288 RENDER LOOP]\n" +
                    (renderObservable
                        ? "  render-loop-observable = not exposed"
                        : "  render-loop-observable = " +
                          "window.pool3d.running (Pool3D.js:81, " +
                          "the flag _tick() checks on entry)\n" +
                          `  A running = ${beforeA.pool3dRunning} ` +
                          `canvases = ${beforeA.canvasCount}\n` +
                          `  B running = ${beforeB.pool3dRunning} ` +
                          `canvases = ${beforeB.canvasCount}`));

                // ====================================
                // TASK 4: FROM HERE, THE GAME IS LEFT ALONE
                // ====================================
                //
                // No mouse. No cue. No english. No power. No shot.
                // No placement. No candidate search. The only
                // traffic is the measurement evaluate itself.
                const activeA = [];
                const activeB = [];
                const idle = [];
                const liveness = [];
                let firstDeadRound = null;

                // CP603: stalls by page and operation. A stalled
                // page is not queued behind again.
                const stalls = [];
                const stalledPages = new Set();
                const pagesByLabel = Object.freeze({
                    A: pageA, B: pageB, IDLE: pageIdle });
                let completedRounds = 0;

                for (let round = 1; round <= ROUNDS; round += 1) {

                    // CP603: rotated order, results kept by page.
                    const order =
                        MEASURE_ORDERS[(round - 1) % MEASURE_ORDERS.length];

                    const sample = {};

                    for (const who of order) {
                        sample[who] = await measureOrStall(
                            pagesByLabel[who], who, round, stalls,
                            stalledPages);
                        const sm = sample[who];
                        cp630Ops.push({ kind: "measure", phase: null,
                            round, page: who,
                            position: order.indexOf(who) + 1,
                            stalled: Boolean(sm.stalled),
                            nodeStartAbs: sm.nodeStartAbs ?? null,
                            nodeEndAbs: sm.nodeEndAbs ?? null,
                            pageStartAbs: sm.pageStartAbs ?? null,
                            pageEndAbs: sm.pageEndAbs ?? null });
                    }

                    const a = sample.A;
                    const b = sample.B;
                    const i = sample.IDLE;

                    // CP606: first IDLE stall in the loop gets the
                    // same secondary evidence. Logged only.
                    if (i.stalled && i.operation === "measurePage") {
                        const idleStall = stalls.find((s) =>
                            s.page === "IDLE" && s.round === round);
                        if (idleStall) {
                            await reportIdleStall(idleStall.error,
                                idleDiagContext);
                        }
                    }

                    activeA.push(a);
                    activeB.push(b);
                    idle.push(i);

                    // ---- TASK 6/8: DID IT SURVIVE THIS ROUND ----
                    //
                    // Taken AFTER the three measurements so it can
                    // never sit between them. Read the same
                    // read-only way. If the match dies, the report
                    // names the round.
                    const liveA = await snapshotOrStall(pageA, "A",
                        round, "liveness", stalls, stalledPages,
                        cp630Ops);
                    const liveB = await snapshotOrStall(pageB, "B",
                        round, "liveness", stalls, stalledPages,
                        cp630Ops);

                    // null = unknown (a snapshot stalled), which is
                    // reported as such and never counted as alive.
                    const alive = liveA === null || liveB === null
                        ? null
                        : Boolean(liveA.adapterMatchId) &&
                          Boolean(liveB.adapterMatchId) &&
                          liveA.gameOver === false &&
                          liveB.gameOver === false &&
                          liveA.pool3dRunning === true &&
                          liveB.pool3dRunning === true;

                    if (alive === false && firstDeadRound === null) {
                        firstDeadRound = round;
                    }

                    const la = liveA || STALLED_SNAPSHOT;
                    const lb = liveB || STALLED_SNAPSHOT;

                    liveness.push({
                        round,
                        alive,
                        aMatch: liveA ? Boolean(la.adapterMatchId) : null,
                        bMatch: liveB ? Boolean(lb.adapterMatchId) : null,
                        aGameOver: la.gameOver,
                        bGameOver: lb.gameOver,
                        aRunning: la.pool3dRunning,
                        bRunning: lb.pool3dRunning
                    });

                    // Printed as it goes, so a later stall still
                    // leaves the earlier rounds on stdout.
                    console.log(
                        `\n[CP288 ROUND ${round}] order=${order.join(",")}\n` +
                        "  " + line("ACTIVE A", a) + "\n" +
                        "  " + line("ACTIVE B", b) + "\n" +
                        "  " + line("IDLE    ", i));

                    if (stalls.length > 0) {
                        console.log(
                            `\n[CP288 STALL] round ${round} had a ` +
                            "stalled operation - measurement stops " +
                            "here rather than queueing behind it.");
                        break;
                    }

                    completedRounds = round;

                    // CP629: adjacency control - see ADJACENCY_PAUSE_MS.
                    // CP630: skipped entirely when the pause is 0.
                    if (round < ROUNDS && ADJACENCY_PAUSE_MS > 0) {
                        await sleep(ADJACENCY_PAUSE_MS);
                    }

                }

                // ---- TASK 8: state AFTER the samples ----
                const afterA = (await snapshotOrStall(pageA, "A",
                    "after", "after", stalls, stalledPages,
                    cp630Ops)) || STALLED_SNAPSHOT;
                const afterB = (await snapshotOrStall(pageB, "B",
                    "after", "after", stalls, stalledPages,
                    cp630Ops)) || STALLED_SNAPSHOT;

                // ---- CP630: read the frame observers ONCE, after the
                // rounds and the after-state, then report. Logging
                // only; nothing here can fail the test.
                const cp630Frames = {
                    A: stalledPages.has("A")
                        ? null : await cp630ReadFrames(pageA, "A"),
                    B: stalledPages.has("B")
                        ? null : await cp630ReadFrames(pageB, "B")
                };
                cp630Report(cp630Ops, cp630Frames);

                console.log(
                    "\n[CP288 GAMEPLAY AFTER]\n" +
                    `  A = ${JSON.stringify(afterA)}\n` +
                    `  B = ${JSON.stringify(afterB)}`);

                const stable = (before, after, who) => {
                    console.log(
                        `  ${who}: matchActive=${
                            Boolean(after.adapterMatchId)} ` +
                        `matchIdStable=${
                            before.adapterMatchId ===
                            after.adapterMatchId} ` +
                        `socketConnected=${after.socketConnected} ` +
                        `currentPlayerStable=${
                            before.currentPlayerId ===
                            after.currentPlayerId} ` +
                        `shotInProgress=${after.shotInProgress} ` +
                        `pendingShotNull=${after.pendingShot === null} ` +
                        `gameOver=${after.gameOver}`);
                };

                console.log("\n[CP288 GAMEPLAY STABILITY]");
                stable(beforeA, afterA, "A");
                stable(beforeB, afterB, "B");

                console.log(
                    "  matchActive=" +
                    `${Boolean(afterA.adapterMatchId) &&
                        Boolean(afterB.adapterMatchId)} ` +
                    "matchIdStable=" +
                    `${beforeA.adapterMatchId === afterA.adapterMatchId &&
                        beforeB.adapterMatchId === afterB.adapterMatchId} ` +
                    "pool3dRunning=" +
                    `${afterA.pool3dRunning === true &&
                        afterB.pool3dRunning === true}`);

                console.log(
                    "\n[CP288 PER-ROUND LIVENESS]\n" +
                    liveness.map((l) =>
                        `  round=${l.round} alive=${l.alive} ` +
                        `aMatch=${l.aMatch} bMatch=${l.bMatch} ` +
                        `aGameOver=${l.aGameOver} ` +
                        `bGameOver=${l.bGameOver} ` +
                        `aRunning=${l.aRunning} ` +
                        `bRunning=${l.bRunning}`).join("\n"));

                console.log(
                    firstDeadRound === null
                        ? "\n[CP288 VALIDITY] the match stayed ACTIVE " +
                          "for every round - the samples are valid"
                        : "\n[CP288 VALIDITY] the match STOPPED being " +
                          `active at round ${firstDeadRound} - every ` +
                          "sample from that round onward is " +
                          "contaminated\n  and must not be " +
                          "interpreted (EXPERIMENT INVALID)");

                // ---- CP603: STALLS ----
                console.log(
                    `\n[CP288 STALLS] completedRounds=` +
                    `${completedRounds}/${ROUNDS}\n` +
                    (stalls.length === 0
                        ? "  none"
                        : stalls.map((s) =>
                            `  round=${s.round} page=${s.page} ` +
                            `operation=${s.operation} ` +
                            `bound=${OP_TIMEOUT_MS}ms`).join("\n")));

                expect(
                    stalls.map((s) =>
                        `round=${s.round} page=${s.page} ` +
                        `operation=${s.operation}`),
                    `a browser operation exceeded ${OP_TIMEOUT_MS}ms - ` +
                    "the run is incomplete and its timings must not " +
                    "be interpreted"
                ).toEqual([]);

                expect(
                    firstDeadRound,
                    "the match stopped being active during the " +
                    "measurement window, so the timings describe a " +
                    "dead game. Re-run with E2E_NO_SWEEPS=1."
                ).toBeNull();

                console.log("\n[CP288 SUMMARY]");
                console.log(summarise("ACTIVE A", activeA));
                console.log(summarise("ACTIVE B", activeB));
                console.log(summarise("IDLE", idle));
                console.log(
                    "\n  Read it as: IDLE fast and ACTIVE slow " +
                    "supports 'the stall needs active gameplay'\n" +
                    "  - but NOT which part of it. Three.js, Rapier " +
                    "and rendering are not separated\n" +
                    "  by this measurement and must not be blamed " +
                    "from it. Both fast means the\n" +
                    "  CP284 stalls were tied to a particular " +
                    "operation rather than to VIEW.MATCH.\n" +
                    "  No timing threshold is asserted either way.");

                // Deliberately NOT asserted: any wall-time bound.
                // A threshold here would turn a diagnostic into a
                // flaky gate on machine load.

            } finally {

                // The match is left PLAYING with two idle players.
                // Closing the contexts drops both sockets, and the
                // scratch database this all lives in is dropped by
                // globalTeardown - so nothing is stranded beyond
                // the run, and no production cleanup code was
                // added.
                for (const c of [contextA, contextB, contextIdle]) {
                    if (c) {
                        await c.close().catch(() => {});
                    }
                }

            }

        });

});
