import { test, expect } from "@playwright/test";

import bcrypt from "bcryptjs";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong. Same import as cp288-active-gameplay-scheduling.spec.js.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// CP632 - ACTIVE RENDERER RESPONSIVENESS (PAGE-SIDE HEARTBEAT)
// ============================================================
//
// Derived from e2e/cp631-evaluation-transport.spec.js (CP631-R2,
// SHA256 ae14527d...030c8b). CP631 showed that both Playwright
// page.evaluate and direct CDP Runtime.evaluate wait ~1.8-2.3s on
// the ACTIVE pages (and ~10-15ms on IDLE), with almost all of that
// time BEFORE the expression runs, and ~2.3-2.6s for consecutive
// calls on the same page.
//
// One question: is the active page's JavaScript event loop itself
// unable to run ANY task during those waits?
//
// Method: an init script on every context (A, B, IDLE) starts a
// page-side heartbeat - a setInterval of HEARTBEAT_INTERVAL_MS that
// only appends performance.timeOrigin + performance.now() to a
// capped ring buffer. A long gap between consecutive beats means no
// timer task ran on that page's main thread for that long. The
// measured expression additionally returns the last beat it can see.
// The full beat buffers are read ONCE, after the rounds (no extra
// calls between measurements, so adjacency is not disturbed), and
// every operation's queue window is correlated with the beat gaps
// around it.
//
// What this can and cannot show: a beat gap spanning a queue window
// says the page ran no timer task during that wait. It does NOT say
// why - render, physics, a synchronous GPU wait, browser-side
// scheduling and timer policy all look the same from here. No GPU
// or Three.js/Rapier attribution is made from it.
//
// Everything else is CP631 unchanged: IDLE booted and asserted
// stopped first, real matchmaking, PW/CDP alternation and page
// rotation, 15s operation bound, liveness every round, completeness
// checks, finally-based reporting and cleanup. No latency
// threshold is asserted.
//
// Run with the CP632 runner (sweeps off, SwiftShader, disposable
// cluster only):  cp632-run.ps1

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

// ---- CP632 HEARTBEAT ----
//
// 50ms: coarse enough to be ~20 trivial timer tasks/s per page,
// fine enough that a ~1s wait spans ~20 expected beats. Chromium
// does not throttle timers on a visible page at this rate (all
// three pages report visibilityState "visible" in CP627-CP631).
const HEARTBEAT_INTERVAL_MS = 50;

// Ring buffer cap per page: 20 beats/s x 600s. Older beats are
// dropped (and counted); the measurement window is the last ~2-3
// minutes of the run, so it is always retained.
const HEARTBEAT_CAP = 12_000;

// Gap thresholds used for REPORTING only (counts), never asserted.
const HEARTBEAT_GAP_MARKS = Object.freeze([250, 500, 1000, 2000]);

// ---- THE MEASURED EXPRESSION ----
//
// One string, sent verbatim by BOTH paths. An IIFE, so it is a
// plain expression that evaluates to a small object: Playwright
// treats a string argument as an expression, and Runtime.evaluate
// evaluates `expression` as-is. Deterministic value (v: 1); two
// page-clock readings in absolute milliseconds.
//
// CP632: also returns the newest heartbeat the expression can see
// and the beat count (two property reads; no call into the app).
// Same string for both paths, as in CP631.
const EXPR =
    "(() => {" +
    " const t0 = performance.timeOrigin + performance.now();" +
    " const v = 1;" +
    " const hb = window.__cp632hb || null;" +
    " const hbLast = hb ? hb.last : null;" +
    " const hbCount = hb ? hb.count : null;" +
    " const t1 = performance.timeOrigin + performance.now();" +
    " return { v, t0, t1, hbLast, hbCount };" +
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

const CP632_USER_A = Object.freeze({
    username: "cp632_hb_a",
    email: "cp632_hb_a@test.invalid",
    password: "cp632-not-a-real-password",
    balanceUnits: STAKE
});

const CP632_USER_B = Object.freeze({
    username: "cp632_hb_b",
    email: "cp632_hb_b@test.invalid",
    password: "cp632-not-a-real-password",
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
        console.log(`[CP632 ${label} pageerror] ` +
            String(error && (error.stack || error.message)).slice(0, 400));
    });
    page.on("crash", () => {
        console.log(`[CP632 ${label} CRASH] renderer process crashed`);
    });
    page.on("close", () => {
        console.log(`[CP632 ${label} close]`);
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
        pageT0: null, pageT1: null, hbLast: null, hbCount: null };

    rec.nodeStartAbs = nowAbs();

    try {
        if (path === "PW") {
            const r = await bounded(pageLabel, "PW evaluate",
                () => page.evaluate(EXPR));
            rec.value = r ? r.v : null;
            rec.pageT0 = r ? r.t0 : null;
            rec.pageT1 = r ? r.t1 : null;
            rec.hbLast = r ? r.hbLast : null;
            rec.hbCount = r ? r.hbCount : null;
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
                rec.hbLast = v ? v.hbLast : null;
                rec.hbCount = v ? v.hbCount : null;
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

/**
 * CP632 init script (all three contexts). Starts a page-side
 * heartbeat: one setInterval whose callback only records a
 * timestamp. Runs before any page script; touches nothing in the
 * application. Each new document (navigation) gets its own buffer.
 */
function cp632Heartbeat(opts) {
    const hb = { interval: opts.interval, cap: opts.cap,
        started: performance.timeOrigin + performance.now(),
        count: 0, dropped: 0, last: null, beats: [], error: null };
    try {
        Object.defineProperty(window, "__cp632hb", {
            value: hb, writable: false, configurable: false,
            enumerable: false });
    } catch (e) {
        return;
    }
    try {
        setInterval(() => {
            const t = performance.timeOrigin + performance.now();
            hb.last = t;
            hb.count += 1;
            hb.beats.push(t);
            if (hb.beats.length > hb.cap) {
                hb.beats.shift();
                hb.dropped += 1;
            }
        }, hb.interval);
    } catch (e) {
        hb.error = String(e && e.message);
    }
}

/**
 * CP632-R2: beats used for analysis, given an ascending beat list
 * and a cutoff. Keeps the LAST beat strictly before `sinceAbs` (if
 * any) plus every beat at or after it, so a gap that crosses the
 * cutoff is preserved whole. A non-finite cutoff keeps everything.
 * Pure; never throws. Returns a new array.
 */
function selectBeatsFrom(beats, sinceAbs) {
    if (!Array.isArray(beats)) {
        return [];
    }
    if (typeof sinceAbs !== "number" || !Number.isFinite(sinceAbs)) {
        return beats.slice();
    }
    let i = 0;
    while (i < beats.length && beats[i] < sinceAbs) {
        i += 1;
    }
    return beats.slice(i > 0 ? i - 1 : 0);
}

/**
 * One bounded read of a page's heartbeat buffer. CP632-R2: the page
 * returns its whole (capped) buffer and the cutoff is applied here
 * by selectBeatsFrom(), which keeps the last beat before `sinceAbs`
 * so the gap crossing the cutoff is not lost. Never throws: a
 * failure is returned as { readError } and reported.
 */
async function readHeartbeats(page, label, sinceAbs) {
    try {
        const raw = await bounded(label, "readHeartbeats", () =>
            page.evaluate(() => {
                const hb = window.__cp632hb || null;
                if (!hb) {
                    return { present: false };
                }
                return { present: true, interval: hb.interval,
                    started: hb.started, count: hb.count,
                    dropped: hb.dropped, error: hb.error,
                    beats: hb.beats.slice() };
            }));
        if (!raw || raw.present !== true) {
            return raw;
        }
        const beats = selectBeatsFrom(raw.beats, sinceAbs);
        return { ...raw, beats,
            bufferedBeats: Array.isArray(raw.beats) ? raw.beats.length : 0,
            preCutoffBeatRetained: beats.length > 0 &&
                typeof sinceAbs === "number" && beats[0] < sinceAbs };
    } catch (error) {
        return { present: null,
            readError: `${error.name}: ${error.message}` };
    }
}

/** Gaps between consecutive beats: [{ start, end, d }]. */
function heartbeatGaps(beats) {
    const gaps = [];
    for (let i = 1; i < beats.length; i += 1) {
        gaps.push({ start: beats[i - 1], end: beats[i],
            d: beats[i] - beats[i - 1] });
    }
    return gaps;
}

/**
 * CP632-R1: actual overlap of one heartbeat gap [gapStart, gapEnd]
 * with a queue window [qStart, qEnd], in ms:
 *     max(0, min(gapEnd, qEnd) - max(gapStart, qStart))
 * Returns null if any input is not a finite number. A gap that only
 * touches the window at a boundary overlaps by 0.
 */
function gapQueueOverlap(gapStart, gapEnd, qStart, qEnd) {
    for (const x of [gapStart, gapEnd, qStart, qEnd]) {
        if (typeof x !== "number" || !Number.isFinite(x)) {
            return null;
        }
    }
    return Math.max(0, Math.min(gapEnd, qEnd) - Math.max(gapStart, qStart));
}

/**
 * Heartbeat context of one operation's queue window
 * [nodeStartAbs, pageT0] (CP632-R1: overlap is now the ACTUAL
 * intersection, not the full gap duration):
 *
 *   queueMs                  - pageT0 - nodeStartAbs
 *   hbMaxOverlapMs           - longest actual overlap of one gap
 *                              with the queue window
 *   hbMaxOverlapGapFullMs    - full duration of that same gap
 *   hbQueueCoveredPct        - hbMaxOverlapMs / queueMs * 100
 *   hbLongestIntersectingGapFullMs - full duration of the longest
 *                              gap that intersects the window at
 *                              all (overlap > 0); context only
 *   beatsInQueue             - beats strictly inside the window
 *   gapAtArrival             - full gap the request arrived in
 *   sinceBeatAtExec          - pageT0 minus newest beat <= pageT0
 *   nextBeatAfterExec        - first beat after pageT1, minus pageT1
 *
 * Every field is null when it cannot be computed: no heartbeat
 * data (or fewer than 2 beats), a failed/stalled operation with no
 * pageT0, or missing timestamps. A zero or negative queue gives
 * hbMaxOverlapMs = 0 and hbQueueCoveredPct = null (a percentage of
 * a non-positive duration is undefined).
 */
function heartbeatContext(op, hbPage) {
    const none = { queueMs: null, hbMaxOverlapMs: null,
        hbMaxOverlapGapFullMs: null, hbQueueCoveredPct: null,
        hbLongestIntersectingGapFullMs: null, beatsInQueue: null,
        gapAtArrival: null, sinceBeatAtExec: null,
        nextBeatAfterExec: null };
    if (!op || typeof op.nodeStartAbs !== "number" ||
        !Number.isFinite(op.nodeStartAbs) ||
        typeof op.pageT0 !== "number" || !Number.isFinite(op.pageT0)) {
        return none;
    }
    if (!hbPage || !Array.isArray(hbPage.beats) ||
        hbPage.beats.length < 2) {
        return { ...none, queueMs: op.pageT0 - op.nodeStartAbs };
    }
    const beats = hbPage.beats;
    const qStart = op.nodeStartAbs;
    const qEnd = op.pageT0;
    const queueMs = qEnd - qStart;
    let maxOverlap = 0;
    let maxOverlapGapFull = null;
    let longestIntersectingFull = null;
    let beatsInQueue = 0;
    let gapAtArrival = null;
    let prevBeatAtExec = null;
    let nextBeatAfterExec = null;
    for (let i = 0; i < beats.length; i += 1) {
        const b = beats[i];
        if (b > qStart && b < qEnd) {
            beatsInQueue += 1;
        }
        if (b <= qEnd) {
            prevBeatAtExec = b;
        }
        if (nextBeatAfterExec === null &&
            typeof op.pageT1 === "number" && b > op.pageT1) {
            nextBeatAfterExec = b - op.pageT1;
        }
        if (i > 0) {
            const s = beats[i - 1];
            const full = b - s;
            const overlap = gapQueueOverlap(s, b, qStart, qEnd);
            if (overlap !== null && overlap > 0) {
                if (overlap > maxOverlap) {
                    maxOverlap = overlap;
                    maxOverlapGapFull = full;
                }
                if (longestIntersectingFull === null ||
                    full > longestIntersectingFull) {
                    longestIntersectingFull = full;
                }
            }
            if (s <= qStart && b > qStart) {
                gapAtArrival = full;
            }
        }
    }
    return {
        queueMs,
        hbMaxOverlapMs: maxOverlap,
        hbMaxOverlapGapFullMs: maxOverlapGapFull,
        hbQueueCoveredPct: queueMs > 0 ? (maxOverlap / queueMs) * 100 : null,
        hbLongestIntersectingGapFullMs: longestIntersectingFull,
        beatsInQueue,
        gapAtArrival,
        sinceBeatAtExec: prevBeatAtExec === null
            ? null : qEnd - prevBeatAtExec,
        nextBeatAfterExec
    };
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
function printCp632Report(ops, completedRounds, bodyError, heartbeats) {

    try {

        const lastByPage = new Map();
        const rows = [];
        for (let i = 0; i < ops.length; i += 1) {
            const op = ops[i];
            const prev = i > 0 ? ops[i - 1] : null;
            const prevSame = lastByPage.get(op.page) || null;
            const hbc = heartbeatContext(op,
                heartbeats ? heartbeats[op.page] : null);
            const row = {
                ...op,
                ...hbc,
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

        console.log("\n[CP632 TIMELINE] (ms; queue=pageT0-nodeStart, " +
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
                ` hbMaxOverlapMs=${fmt(r.hbMaxOverlapMs)}` +
                ` hbMaxOverlapGapFullMs=${fmt(r.hbMaxOverlapGapFullMs)}` +
                ` hbQueueCoveredPct=${fmt(r.hbQueueCoveredPct)}` +
                ` hbLongestIntersectingGapFullMs=${fmt(r.hbLongestIntersectingGapFullMs)}` +
                ` hbBeatsInQueue=${r.beatsInQueue === null ? "n/a" : r.beatsInQueue}` +
                ` hbGapAtArrival=${fmt(r.gapAtArrival)}` +
                ` hbSinceBeatAtExec=${fmt(r.sinceBeatAtExec)}` +
                ` hbNextBeatAfterExec=${fmt(r.nextBeatAfterExec)}` +
                ` hbLastSeenAtExecAge=${typeof r.hbLast === "number" &&
                    typeof r.pageT0 === "number"
                    ? fmt(r.pageT0 - r.hbLast) : "n/a"}` +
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
                lines.push(stats(`  ${pg} ${path} hbMaxOverlapMs`, all,
                    "hbMaxOverlapMs"));
                lines.push(stats(`  ${pg} ${path} hbQueueCoveredPct`, all,
                    "hbQueueCoveredPct"));
                lines.push(stats(`  ${pg} ${path} hbMaxOverlapGapFullMs`, all,
                    "hbMaxOverlapGapFullMs"));
                lines.push(stats(`  ${pg} ${path} hbBeatsInQueue`, all,
                    "beatsInQueue"));
                for (const same of [true, false]) {
                    const sub = all.filter((r) =>
                        r.prevOpSamePage === same);
                    lines.push(stats(`  ${pg} ${path} ` +
                        `prevOpSamePage=${same} wall`, sub, "wall"));
                    lines.push(stats(`  ${pg} ${path} ` +
                        `prevOpSamePage=${same} hbQueueCoveredPct`, sub,
                        "hbQueueCoveredPct"));
                }
            }
        }
        const notOk = measured.filter((r) => r.status !== "OK");
        console.log("\n[CP632 SUMMARY] (conventional medians; " +
            "OK samples only; failures listed separately)\n" +
            lines.join("\n") +
            `\n  completedRounds=${completedRounds}/${ROUNDS}` +
            `\n  failedOrStalled=${notOk.length}` +
            (notOk.length
                ? "\n" + notOk.map((r) => `    round=${r.round} ` +
                    `page=${r.page} path=${r.path} ` +
                    `status=${r.status} error=${r.error}`).join("\n")
                : ""));

        console.log("\n  Read it as: on the same page, PW slow and CDP " +
            "fast would point at Playwright's own request handling. " +
            "Both similarly slow only means the delay arises somewhere " +
            "the two paths share (browser process, protocol channel, " +
            "the page's main thread or its task scheduling); it does " +
            "not identify which, and does not by itself implicate " +
            "the renderer. No latency threshold is asserted.");

        // ---- CP632: heartbeat distribution per page ----
        const hbLines = [];
        for (const pg of ["A", "B", "IDLE"]) {
            const h = heartbeats ? heartbeats[pg] : null;
            if (!h || h.present !== true) {
                hbLines.push(`  ${pg}: unavailable ` +
                    `(${h ? (h.readError || "no heartbeat on page") : "not read"})`);
                continue;
            }
            const gaps = heartbeatGaps(h.beats).map((g) => g.d);
            const marks = HEARTBEAT_GAP_MARKS.map((m) =>
                `>${m}ms=${gaps.filter((d) => d > m).length}`).join(" ");
            hbLines.push(`  ${pg}: interval=${h.interval}ms ` +
                `beatsAnalysed=${h.beats.length} ` +
                `bufferedBeats=${h.bufferedBeats} ` +
                `preCutoffBeatRetained=${h.preCutoffBeatRetained} ` +
                `totalBeats=${h.count} ` +
                `dropped=${h.dropped} error=${h.error} ` +
                stats("gaps", gaps.map((d) => ({ d })), "d") + " " + marks);
        }
        // CP632-R1: coverage by ACTUAL overlap of one gap with the
        // queue window (descriptive only). Operations with no
        // defined percentage (no heartbeat data, queue <= 0) are
        // counted separately, never as covered.
        const corr = [];
        for (const pg of ["A", "B", "IDLE"]) {
            const mine = ok.filter((r) => r.page === pg);
            const pts = mine.filter((r) =>
                typeof r.hbQueueCoveredPct === "number");
            const covered = pts.filter((r) =>
                r.hbQueueCoveredPct >= 80).length;
            corr.push(`  ${pg}: n=${pts.length} ` +
                `undefinedPct=${mine.length - pts.length} ` +
                `queueCoveredByOneGapOverlap(>=80%)=${covered} ` +
                stats("coveredPct", pts, "hbQueueCoveredPct"));
        }
        console.log("\n[CP632 HEARTBEAT] (gap = time between consecutive " +
            "page timer beats; reporting only)\n" + hbLines.join("\n") +
            "\n[CP632 HEARTBEAT vs QUEUE]\n" + corr.join("\n") +
            "\n  Read it as: a single beat gap spanning most of a queue " +
            "window means no timer task ran on that page during the " +
            "wait. It does not identify what held the thread.");

        const snapFail = rows.filter((r) => r.kind === "snapshot" &&
            r.status !== "OK");
        console.log("\n[CP632 SNAPSHOT FAILURES] " +
            (snapFail.length === 0 ? "none" : "\n" + snapFail.map((r) =>
                `  round=${r.round} phase=${r.phase} page=${r.page}` +
                ` status=${r.status}` +
                ` nodeStartAbs=${fmt(r.nodeStartAbs)}` +
                ` nodeEndAbs=${fmt(r.nodeEndAbs)}` +
                ` elapsed=${fmt(r.wall)}` +
                ` error=${r.errorName}: ${r.errorMessage}`).join("\n")));

        console.log("\n[CP632 TEST BODY] " + (bodyError
            ? `exited early with ${bodyError.name}: ` +
              String(bodyError.message).split("\n")[0].slice(0, 400) +
              " - the report above is PARTIAL; the original error is " +
              "rethrown unchanged"
            : "completed without throwing"));

    } catch (reportError) {
        console.log(`[CP632 report FAILED] ${reportError && reportError.message}`);
    }

}

// ============================================================
// CP632-R1: PURE UNIT TESTS FOR THE OVERLAP ARITHMETIC
// ============================================================
//
// No browser, page or database is used by these tests. (Playwright
// still runs the project's globalSetup for the file as a whole.)

test.describe("CP632-R1 heartbeat overlap arithmetic (pure)", () => {

    // Queue window used throughout: [1000, 2000], 1000 ms.
    const op = (pageT0 = 2000, nodeStartAbs = 1000) =>
        ({ nodeStartAbs, pageT0, pageT1: pageT0 + 1 });
    const hb = (...beats) => ({ beats });

    test("gap fully inside the queue", () => {
        expect(gapQueueOverlap(1200, 1500, 1000, 2000)).toBe(300);
        const c = heartbeatContext(op(), hb(1100, 1200, 1500, 1600));
        expect(c.hbMaxOverlapMs).toBe(300);
        expect(c.hbMaxOverlapGapFullMs).toBe(300);
        expect(c.hbQueueCoveredPct).toBe(30);
    });

    test("gap fully containing the queue", () => {
        expect(gapQueueOverlap(500, 3000, 1000, 2000)).toBe(1000);
        const c = heartbeatContext(op(), hb(500, 3000));
        expect(c.hbMaxOverlapMs).toBe(1000);
        expect(c.hbMaxOverlapGapFullMs).toBe(2500);
        expect(c.hbQueueCoveredPct).toBe(100);
        expect(c.hbLongestIntersectingGapFullMs).toBe(2500);
        expect(c.beatsInQueue).toBe(0);
    });

    test("gap partially overlapping the beginning", () => {
        expect(gapQueueOverlap(600, 1400, 1000, 2000)).toBe(400);
        const c = heartbeatContext(op(), hb(600, 1400, 1450));
        expect(c.hbMaxOverlapMs).toBe(400);
        expect(c.hbMaxOverlapGapFullMs).toBe(800);
        expect(c.hbQueueCoveredPct).toBe(40);
        expect(c.gapAtArrival).toBe(800);
    });

    test("gap partially overlapping the end", () => {
        expect(gapQueueOverlap(1700, 2600, 1000, 2000)).toBe(300);
        const c = heartbeatContext(op(), hb(1650, 1700, 2600));
        expect(c.hbMaxOverlapMs).toBe(300);
        expect(c.hbMaxOverlapGapFullMs).toBe(900);
        expect(c.hbQueueCoveredPct).toBe(30);
    });

    test("gap that barely intersects the queue", () => {
        expect(gapQueueOverlap(1999, 5000, 1000, 2000)).toBe(1);
        // A huge gap that only grazes the end must NOT read as
        // covering the queue (the CP632 review finding).
        const c = heartbeatContext(op(), hb(1950, 1999, 5000));
        expect(c.hbMaxOverlapMs).toBe(49);
        expect(c.hbLongestIntersectingGapFullMs).toBe(3001);
        expect(c.hbQueueCoveredPct).toBeCloseTo(4.9, 6);
    });

    test("no intersection (before, after, and touching a boundary)", () => {
        expect(gapQueueOverlap(100, 900, 1000, 2000)).toBe(0);
        expect(gapQueueOverlap(2100, 2900, 1000, 2000)).toBe(0);
        expect(gapQueueOverlap(500, 1000, 1000, 2000)).toBe(0);
        expect(gapQueueOverlap(2000, 2500, 1000, 2000)).toBe(0);
        // All beats before the window, then all beats after it: no
        // gap intersects. (Beats on both sides would form one gap
        // spanning the window, which is the "containing" case.)
        for (const beats of [hb(100, 500, 900), hb(2100, 2500, 2900)]) {
            const c = heartbeatContext(op(), beats);
            expect(c.hbMaxOverlapMs).toBe(0);
            expect(c.hbMaxOverlapGapFullMs).toBeNull();
            expect(c.hbLongestIntersectingGapFullMs).toBeNull();
            expect(c.hbQueueCoveredPct).toBe(0);
        }
    });

    test("cutoff keeps the last beat before it (gap crossing the cutoff)", () => {
        // Gap 900 -> 1300 crosses a cutoff at 1000: 900 must stay.
        expect(selectBeatsFrom([500, 900, 1300, 1350], 1000))
            .toEqual([900, 1300, 1350]);
        // Cutoff exactly on a beat: that beat is "at or after", and
        // the beat before it is retained too.
        expect(selectBeatsFrom([500, 900, 1000, 1050], 1000))
            .toEqual([900, 1000, 1050]);
        // Everything after the cutoff: nothing earlier to keep.
        expect(selectBeatsFrom([1100, 1200], 1000)).toEqual([1100, 1200]);
        // Everything before the cutoff: only the last beat is kept.
        expect(selectBeatsFrom([100, 200, 300], 1000)).toEqual([300]);
        // Empty / invalid inputs.
        expect(selectBeatsFrom([], 1000)).toEqual([]);
        expect(selectBeatsFrom(null, 1000)).toEqual([]);
        expect(selectBeatsFrom([1, 2], null)).toEqual([1, 2]);
        // The preserved crossing gap is what heartbeatContext sees.
        const c = heartbeatContext({ nodeStartAbs: 1000, pageT0: 1250,
            pageT1: 1251 }, { beats: selectBeatsFrom([500, 900, 1300], 1000) });
        expect(c.gapAtArrival).toBe(400);
        expect(c.hbMaxOverlapMs).toBe(250);
        expect(c.hbQueueCoveredPct).toBe(100);
    });

    test("missing timestamps, missing heartbeat data, zero-length queue", () => {
        expect(gapQueueOverlap(null, 1500, 1000, 2000)).toBeNull();
        expect(gapQueueOverlap(1200, 1500, 1000, undefined)).toBeNull();
        expect(gapQueueOverlap(1200, NaN, 1000, 2000)).toBeNull();

        // Failed/stalled operation: no pageT0.
        const failed = heartbeatContext(
            { nodeStartAbs: 1000, pageT0: null, pageT1: null },
            hb(500, 3000));
        expect(failed.hbMaxOverlapMs).toBeNull();
        expect(failed.hbQueueCoveredPct).toBeNull();
        expect(failed.queueMs).toBeNull();

        // No heartbeat data at all, or fewer than two beats.
        for (const page of [null, {}, hb(), hb(1500)]) {
            const c = heartbeatContext(op(), page);
            expect(c.hbMaxOverlapMs).toBeNull();
            expect(c.hbQueueCoveredPct).toBeNull();
            expect(c.queueMs).toBe(1000);
        }

        // Zero-length and negative queue: overlap 0, pct undefined.
        const zero = heartbeatContext(op(1000), hb(500, 3000));
        expect(zero.queueMs).toBe(0);
        expect(zero.hbMaxOverlapMs).toBe(0);
        expect(zero.hbQueueCoveredPct).toBeNull();
        const neg = heartbeatContext(op(900), hb(500, 3000));
        expect(neg.queueMs).toBe(-100);
        expect(neg.hbMaxOverlapMs).toBe(0);
        expect(neg.hbQueueCoveredPct).toBeNull();
    });

});

test.describe("CP632 active renderer heartbeat, sweeps off", () => {

    test("heartbeat gaps around Playwright and CDP evaluations",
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

            // CP632: read in finally, after the rounds, if armed.
            let pages = null;
            let heartbeats = null;
            let measureSinceAbs = null;

            try {

                // CP631-R2: moved inside the try, unchanged. Errors
                // propagate as before (caught, remembered, rethrown).
                const scratchName = process.env.E2E_SCRATCH_DB;

                expect(
                    typeof scratchName === "string" && scratchName !== "",
                    "E2E_SCRATCH_DB is not set - globalSetup did not run"
                ).toBe(true);

                db = scratchPool(scratchName);

                await seedUser(db, CP632_USER_A);
                await seedUser(db, CP632_USER_B);

                contextA = await browser.newContext({ baseURL: BASE_URL });
                contextB = await browser.newContext({ baseURL: BASE_URL });

                // CP632: heartbeat before any page in these contexts
                // exists or navigates.
                const hbOpts = { interval: HEARTBEAT_INTERVAL_MS,
                    cap: HEARTBEAT_CAP };
                await contextA.addInitScript(cp632Heartbeat, hbOpts);
                await contextB.addInitScript(cp632Heartbeat, hbOpts);

                const pageA = await contextA.newPage();
                const pageB = await contextB.newPage();

                attachPageDiagnostics(pageA, "A");
                attachPageDiagnostics(pageB, "B");

                // ---- IDLE first, before any match renders (CP624) ----
                contextIdle = await browser.newContext({ baseURL: BASE_URL });

                await contextIdle.addInitScript(cp632Heartbeat, {
                    interval: HEARTBEAT_INTERVAL_MS, cap: HEARTBEAT_CAP });

                const pageIdle = await contextIdle.newPage();

                attachPageDiagnostics(pageIdle, "IDLE");

                await pageIdle.goto("/", { waitUntil: "domcontentloaded" });

                const idleEngine = await waitForIdleEngineSettled(pageIdle);

                console.log("\n[CP632 IDLE ENGINE] " +
                    JSON.stringify(idleEngine));

                expect(idleEngine.running,
                    "IDLE: engine booted but Pool3D is still running"
                ).toBe(false);
                expect(idleEngine.frameHandleClear,
                    "IDLE: Pool3D has a pending animation frame"
                ).toBe(true);

                // ---- the real matchmaking path, nothing faked ----
                await Promise.all([
                    signIn(pageA, CP632_USER_A),
                    signIn(pageB, CP632_USER_B)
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
                pages = { A: pageA, B: pageB, IDLE: pageIdle };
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

                // CP632: heartbeats are analysed from here on (a
                // little earlier, so the first gap is complete).
                measureSinceAbs = nowAbs() - 5_000;

                const beforeA = await recordSnapshot("A", "before", 0);
                const beforeB = await recordSnapshot("B", "before", 0);

                assertAlive(beforeA, beforeB, "BEFORE");

                console.log("\n[CP632 BEFORE] A=" +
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
                                console.log(`\n[CP632 ${rec.status}] ` +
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
                        console.log(`\n[CP632] round ${round} had a ` +
                            "failed or stalled operation - measurement " +
                            "stops here rather than queueing behind it.");
                        break;
                    }

                    // ---- liveness after every round ----
                    const liveA = await recordSnapshot("A", "liveness", round);
                    const liveB = await recordSnapshot("B", "liveness", round);

                    assertAlive(liveA, liveB, `ROUND ${round}`);

                    completedRounds = round;

                    console.log(`[CP632 ROUND ${round}] ` +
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
                        // CP632: ONE bounded read per page, after all
                        // measurements - never between them.
                        heartbeats = {};
                        for (const label of ["A", "B", "IDLE"]) {
                            heartbeats[label] = pages && pages[label]
                                ? await readHeartbeats(pages[label],
                                    label, measureSinceAbs)
                                : { present: null,
                                    readError: "page not available" };
                        }
                        printCp632Report(ops, completedRounds, bodyError, heartbeats);
                    } else {
                        console.log("\n[CP632 REPORT] not reached: the " +
                            "test stopped before measurement began" +
                            (bodyError ? ` (${bodyError.name}: ` +
                                String(bodyError.message).split("\n")[0]
                                    .slice(0, 300) + ")" : ""));
                    }
                } catch (reportError) {
                    console.log("[CP632 report FAILED] " +
                        (reportError && reportError.message));
                }

                for (const { label, session } of sessions) {
                    try {
                        await bounded(label, "cdpDetach",
                            () => session.detach(), 5_000);
                    } catch (error) {
                        console.log(`[CP632 ${label} CDP detach failed] ` +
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
