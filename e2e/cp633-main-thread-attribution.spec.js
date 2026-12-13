import { test, expect } from "@playwright/test";

import bcrypt from "bcryptjs";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong. Same import as the CP288/CP631/CP632 specs.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// CP633-A - ACTIVE-PAGE MAIN-THREAD ATTRIBUTION (PASSIVE ONLY)
// ============================================================
//
// CP632 measured median heartbeat gaps of ~4.7s on the ACTIVE pages
// (A, B) against ~48ms on IDLE. That establishes a scheduling /
// responsiveness problem; it does not establish a cause.
//
// CP633-A observes - it does not intervene. On every page, an init
// script (installed before any page script runs) records:
//   - long animation frames (PerformanceObserver; longtask fallback)
//     with per-script attribution, into a capped ring buffer;
//   - a 50ms heartbeat (as CP632), into a capped ring buffer;
//   - once a second, from inside the heartbeat: heap usage
//     (performance.memory, where available), visibilityState and
//     hasFocus(), into a capped ring buffer.
// After the gameplay handoff, a removable socket.io onAny /
// onAnyOutgoing observer counts socket events. A browser-level CDP
// session takes SystemInfo.getProcessInfo at the start and end of a
// fixed OBSERVATION WINDOW, during which the test makes NO calls
// into any page. Buffers are read once after the window, and every
// observer, timer and listener is removed in finally.
//
// NOT done (CP633-A scope): no game method is wrapped or replaced
// (GameplayScene.step, PhysicsWorld3D.step, renderer.render,
// GameplayHUD.render, AimController3D.predict are untouched), no
// tracing, no production change. Process CPU figures do NOT
// establish GPU blocking; frame attribution does NOT establish a
// root cause. The report keeps measured facts and hypotheses apart.
//
// Run with the CP633 runner (sweeps off, SwiftShader, disposable
// cluster only):  cp633-run.ps1

const BASE_URL = "http://127.0.0.1:5173";

const UNITS_PER_USDT = 1_000_000;

/** PRO room, as CP288. */
const STAKE = 8 * UNITS_PER_USDT;

const ROOM = ".p3d-room--tokyo .p3d-room__play";

const SEARCH = ".p3d-overlay";

// Per-operation bound. Same value as CP288/CP631/CP632.
const OP_TIMEOUT_MS = 15_000;

const IDLE_READY_TIMEOUT_MS = 60_000;
const IDLE_READY_POLL_MS = 250;

// Passive observation window: no page calls during it.
const OBS_WINDOW_MS = 60_000;

// Setup (~45s) + window (60s) + reads/cleanup, with headroom.
const TEST_TIMEOUT_MS = 300_000;

// ---- page-side buffer bounds (all reported as dropped) ----
const OBS = Object.freeze({
    hbInterval: 50,          // ms between heartbeat beats
    hbCap: 12_000,           // beats (~10 min at 20/s)
    sampleEveryBeats: 20,    // heap/visibility sample ~once a second
    sampleCap: 1_200,        // samples (~20 min)
    loafCap: 2_000,          // long frames
    scriptsPerFrameCap: 8,   // attributed scripts kept per frame
    socketCap: 2_000         // socket event timestamps
});

// Gap thresholds used for REPORTING only (counts), never asserted.
const GAP_MARKS = Object.freeze([250, 500, 1000, 2000]);

// A heap decrease at least this large is counted as a
// "possible collection" - descriptive only, not proof of GC.
const HEAP_DROP_BYTES = 1_000_000;

const CP633_USER_A = Object.freeze({
    username: "cp633_attr_a",
    email: "cp633_attr_a@test.invalid",
    password: "cp633-not-a-real-password",
    balanceUnits: STAKE
});

const CP633_USER_B = Object.freeze({
    username: "cp633_attr_b",
    email: "cp633_attr_b@test.invalid",
    password: "cp633-not-a-real-password",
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
 * Same semantics as CP288/CP631/CP632 bounded(): the operation's own
 * value or error is returned/rethrown unchanged; the bound throws a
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

/** READ-ONLY gameplay snapshot (CP288's fields, bounded). */
function snapshot(page, pageLabel) {

    return bounded(pageLabel, "snapshot", () => page.evaluate((scope) => {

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
            gameOver: scene && scene.rules
                ? Boolean(scene.rules.gameOver) : null,
            pool3dRunning: pool && typeof pool.running === "boolean"
                ? pool.running : null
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

// ============================================================
// PAGE-SIDE OBSERVER (init script). Passive; removable.
// ============================================================

/**
 * Installed with addInitScript on every context before any page
 * exists. Creates window.__cp633 and starts:
 *   - a long-animation-frame observer (longtask fallback);
 *   - a heartbeat setInterval whose callback only records
 *     timestamps, and every `sampleEveryBeats` beats one heap /
 *     visibility sample.
 * Nothing here calls into the application. The observer and the
 * interval are kept on window.__cp633 so cp633Teardown() can stop
 * them. Every buffer is capped; drops are counted.
 */
function cp633Observer(o) {

    const now = () => performance.timeOrigin + performance.now();

    const st = {
        version: "CP633-A",
        installedAt: now(),
        stopped: false,
        loafType: null, loafError: null, loaf: [], loafDropped: 0,
        hbInterval: o.hbInterval, hbCount: 0, hbDropped: 0,
        hb: [], hbError: null,
        heapSupported: Boolean(performance && performance.memory),
        samples: [], samplesDropped: 0,
        socket: { attached: false, reason: "not attached yet",
            incoming: {}, outgoing: {}, events: [], dropped: 0,
            outgoingSupported: null },
        _obs: null, _timer: null, _onAny: null, _onAnyOut: null,
        _sock: null
    };

    try {
        Object.defineProperty(window, "__cp633", {
            value: st, writable: false, configurable: false,
            enumerable: false });
    } catch (e) {
        return;
    }

    const push = (arr, item, cap, key) => {
        arr.push(item);
        if (arr.length > cap) {
            arr.shift();
            st[key] += 1;
        }
    };

    // ---- long animation frames ----
    try {
        const types = typeof PerformanceObserver === "function" &&
            PerformanceObserver.supportedEntryTypes
            ? PerformanceObserver.supportedEntryTypes : [];
        const origin = performance.timeOrigin;
        if (types.includes("long-animation-frame")) {
            st.loafType = "long-animation-frame";
            st._obs = new PerformanceObserver((list) => {
                for (const e of list.getEntries()) {
                    const scripts = Array.isArray(e.scripts) ? e.scripts : [];
                    let scriptMs = 0;
                    for (const s of scripts) {
                        scriptMs += s.duration || 0;
                    }
                    push(st.loaf, {
                        s: origin + e.startTime,
                        d: e.duration,
                        rs: e.renderStart ? origin + e.renderStart : null,
                        sls: e.styleAndLayoutStart
                            ? origin + e.styleAndLayoutStart : null,
                        b: typeof e.blockingDuration === "number"
                            ? e.blockingDuration : null,
                        sm: scriptMs,
                        sc: scripts.length,
                        scripts: scripts.slice(0, o.scriptsPerFrameCap)
                            .map((s) => ({
                                it: s.invokerType || null,
                                inv: String(s.invoker || "").slice(0, 80),
                                src: String(s.sourceURL || "")
                                    .split("?")[0].split("/").pop()
                                    .slice(0, 60),
                                fn: String(s.sourceFunctionName || "")
                                    .slice(0, 60),
                                d: s.duration || 0,
                                f: typeof s.forcedStyleAndLayoutDuration
                                    === "number"
                                    ? s.forcedStyleAndLayoutDuration : null
                            }))
                    }, o.loafCap, "loafDropped");
                }
            });
            st._obs.observe({ type: "long-animation-frame", buffered: true });
        } else if (types.includes("longtask")) {
            st.loafType = "longtask";
            st._obs = new PerformanceObserver((list) => {
                for (const e of list.getEntries()) {
                    push(st.loaf, { s: origin + e.startTime, d: e.duration,
                        rs: null, sls: null, b: null, sm: null, sc: null,
                        scripts: [] }, o.loafCap, "loafDropped");
                }
            });
            st._obs.observe({ type: "longtask", buffered: true });
        }
    } catch (e) {
        st.loafError = String(e && e.message);
    }

    // ---- heartbeat + heap / visibility samples ----
    try {
        st._timer = setInterval(() => {
            const t = now();
            st.hbCount += 1;
            push(st.hb, t, o.hbCap, "hbDropped");
            if (st.hbCount % o.sampleEveryBeats === 0) {
                const m = performance.memory || null;
                push(st.samples, {
                    t,
                    used: m ? m.usedJSHeapSize : null,
                    total: m ? m.totalJSHeapSize : null,
                    vis: document.visibilityState,
                    focus: typeof document.hasFocus === "function"
                        ? document.hasFocus() : null
                }, o.sampleCap, "samplesDropped");
            }
        }, o.hbInterval);
    } catch (e) {
        st.hbError = String(e && e.message);
    }

}

/** Attaches the removable socket observer on one page. Bounded. */
function attachSocketObserver(page, label, socketCap) {
    return bounded(label, "attachSocketObserver", () =>
        page.evaluate((cap) => {
            const st = window.__cp633 || null;
            if (!st) {
                return { attached: false, reason: "no __cp633 on page" };
            }
            const net = window.poolNetwork || null;
            const sock = net && net.socket ? net.socket : null;
            if (!sock) {
                st.socket.reason = "no window.poolNetwork.socket";
                return { attached: false, reason: st.socket.reason };
            }
            if (typeof sock.onAny !== "function") {
                st.socket.reason = "socket.onAny unavailable";
                return { attached: false, reason: st.socket.reason };
            }
            const now = () => performance.timeOrigin + performance.now();
            const rec = (dir, name) => {
                const bucket = st.socket[dir];
                bucket[name] = (bucket[name] || 0) + 1;
                st.socket.events.push({ t: now(), dir, name });
                if (st.socket.events.length > cap) {
                    st.socket.events.shift();
                    st.socket.dropped += 1;
                }
            };
            // CP633-A review: the exact socket object is retained, so
            // teardown removes the listeners from THIS object even if
            // window.poolNetwork.socket has been replaced since.
            st._sock = sock;
            st._onAny = (name) => rec("incoming", String(name).slice(0, 60));
            sock.onAny(st._onAny);
            if (typeof sock.onAnyOutgoing === "function") {
                st._onAnyOut = (name) => rec("outgoing",
                    String(name).slice(0, 60));
                sock.onAnyOutgoing(st._onAnyOut);
                st.socket.outgoingSupported = true;
            } else {
                st.socket.outgoingSupported = false;
            }
            st.socket.attached = true;
            st.socket.reason = null;
            return { attached: true,
                outgoingSupported: st.socket.outgoingSupported };
        }, socketCap));
}

/** One bounded read of a page's observer buffers. Never throws. */
async function readObserver(page, label) {
    try {
        return await bounded(label, "readObserver", () =>
            page.evaluate(() => {
                const st = window.__cp633 || null;
                if (!st) {
                    return { present: false };
                }
                return {
                    present: true,
                    installedAt: st.installedAt,
                    loafType: st.loafType, loafError: st.loafError,
                    loaf: st.loaf.slice(), loafDropped: st.loafDropped,
                    hbInterval: st.hbInterval, hbCount: st.hbCount,
                    hbDropped: st.hbDropped, hb: st.hb.slice(),
                    hbError: st.hbError,
                    heapSupported: st.heapSupported,
                    samples: st.samples.slice(),
                    samplesDropped: st.samplesDropped,
                    socket: {
                        attached: st.socket.attached,
                        reason: st.socket.reason,
                        outgoingSupported: st.socket.outgoingSupported,
                        incoming: { ...st.socket.incoming },
                        outgoing: { ...st.socket.outgoing },
                        events: st.socket.events.slice(),
                        dropped: st.socket.dropped
                    }
                };
            }));
    } catch (error) {
        return { present: null,
            readError: `${error.name}: ${error.message}` };
    }
}

/**
 * Stops and removes every page-side observer: the frame observer,
 * the heartbeat interval and the socket listeners. Bounded; never
 * throws. Called from finally on every path.
 */
async function cp633Teardown(page, label) {
    try {
        return await bounded(label, "cp633Teardown", () =>
            page.evaluate(() => {
                const st = window.__cp633 || null;
                if (!st) {
                    return { present: false };
                }
                const done = { present: true, observer: false,
                    timer: false, onAny: "not attached",
                    onAnyOutgoing: "not attached" };
                try {
                    if (st._obs) { st._obs.disconnect(); done.observer = true; }
                } catch (e) { done.observerError = String(e && e.message); }
                try {
                    if (st._timer !== null) {
                        clearInterval(st._timer);
                        done.timer = true;
                    }
                } catch (e) { done.timerError = String(e && e.message); }
                // CP633-A review: the socket object retained at attach
                // time; each removal attempted independently, each
                // outcome reported.
                const sock = st._sock;
                if (st._onAny) {
                    try {
                        if (!sock) {
                            done.onAny = "failed: retained socket missing";
                        } else if (typeof sock.offAny !== "function") {
                            done.onAny = "failed: offAny unavailable";
                        } else {
                            sock.offAny(st._onAny);
                            done.onAny = "removed";
                        }
                    } catch (e) {
                        done.onAny = `failed: ${String(e && e.message)}`;
                    }
                }
                if (st._onAnyOut) {
                    try {
                        if (!sock) {
                            done.onAnyOutgoing = "failed: retained socket missing";
                        } else if (typeof sock.offAnyOutgoing !== "function") {
                            done.onAnyOutgoing = "failed: offAnyOutgoing unavailable";
                        } else {
                            sock.offAnyOutgoing(st._onAnyOut);
                            done.onAnyOutgoing = "removed";
                        }
                    } catch (e) {
                        done.onAnyOutgoing = `failed: ${String(e && e.message)}`;
                    }
                }
                st.stopped = true;
                return done;
            }));
    } catch (error) {
        return { present: null,
            teardownError: `${error.name}: ${error.message}` };
    }
}

// ============================================================
// PURE SUMMARY / CORRELATION HELPERS (unit-tested below)
// ============================================================

function median(values) {
    const v = (Array.isArray(values) ? values : []).filter((x) =>
        typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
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

/** "title: n=.. median=.. min=.. max=.." over finite numbers. */
function statsLine(title, values) {
    const v = (Array.isArray(values) ? values : []).filter((x) =>
        typeof x === "number" && Number.isFinite(x));
    return `${title}: n=${v.length}` +
        ` median=${fmt(median(v))}` +
        ` min=${fmt(v.length ? Math.min(...v) : null)}` +
        ` max=${fmt(v.length ? Math.max(...v) : null)}`;
}

/** max(0, min(a1,b1) - max(a0,b0)); null on non-finite input. */
function intervalOverlap(a0, a1, b0, b1) {
    for (const x of [a0, a1, b0, b1]) {
        if (typeof x !== "number" || !Number.isFinite(x)) {
            return null;
        }
    }
    return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

/**
 * Length of [w0, w1] covered by the UNION of `intervals`
 * ([{s, e}]), so overlapping frames are not double-counted.
 * Null on invalid window; intervals with non-finite ends ignored.
 */
function unionCoverage(w0, w1, intervals) {
    if (typeof w0 !== "number" || typeof w1 !== "number" ||
        !Number.isFinite(w0) || !Number.isFinite(w1)) {
        return null;
    }
    if (w1 <= w0) {
        return 0;
    }
    const clipped = (Array.isArray(intervals) ? intervals : [])
        .filter((i) => i && Number.isFinite(i.s) && Number.isFinite(i.e))
        .map((i) => ({ s: Math.max(i.s, w0), e: Math.min(i.e, w1) }))
        .filter((i) => i.e > i.s)
        .sort((a, b) => a.s - b.s);
    let total = 0;
    let curS = null;
    let curE = null;
    for (const i of clipped) {
        if (curE === null || i.s > curE) {
            if (curE !== null) {
                total += curE - curS;
            }
            curS = i.s;
            curE = i.e;
        } else if (i.e > curE) {
            curE = i.e;
        }
    }
    if (curE !== null) {
        total += curE - curS;
    }
    return total;
}

/**
 * Heartbeat gaps that intersect the window [w0, w1]: consecutive
 * beat pairs (ascending) whose interval overlaps the window by more
 * than 0. Keeps the gap crossing either window edge whole, and
 * reports the clipped part separately. [{ s, e, d, inWin }]
 */
function gapsIntersectingWindow(beats, w0, w1) {
    const out = [];
    if (!Array.isArray(beats) || beats.length < 2) {
        return out;
    }
    for (let i = 1; i < beats.length; i += 1) {
        const s = beats[i - 1];
        const e = beats[i];
        const inWin = intervalOverlap(s, e, w0, w1);
        if (inWin !== null && inWin > 0) {
            out.push({ s, e, d: e - s, inWin });
        }
    }
    return out;
}

/** Long frames intersecting [w0, w1], as {s, e, ...entry}. */
function framesInWindow(loaf, w0, w1) {
    return (Array.isArray(loaf) ? loaf : [])
        .filter((f) => f && Number.isFinite(f.s) && Number.isFinite(f.d))
        .map((f) => ({ ...f, e: f.s + f.d }))
        .filter((f) => {
            const ov = intervalOverlap(f.s, f.e, w0, w1);
            return ov !== null && ov > 0;
        });
}

/**
 * Number of heap decreases of at least `dropBytes` between
 * consecutive samples (descriptive: "possible collections").
 */
function heapDecreases(samples, dropBytes) {
    let n = 0;
    const v = (Array.isArray(samples) ? samples : [])
        .map((s) => s && s.used)
        .filter((x) => typeof x === "number" && Number.isFinite(x));
    for (let i = 1; i < v.length; i += 1) {
        if (v[i - 1] - v[i] >= dropBytes) {
            n += 1;
        }
    }
    return n;
}

/**
 * Aggregates attributed scripts across frames by
 * invokerType|invoker|source|function: [{ key, count, totalMs }],
 * sorted by totalMs descending.
 */
function aggregateScripts(frames) {
    const m = new Map();
    for (const f of Array.isArray(frames) ? frames : []) {
        for (const s of Array.isArray(f && f.scripts) ? f.scripts : []) {
            const key = [s.it || "?", s.inv || "?", s.src || "?",
                s.fn || "?"].join(" | ");
            const cur = m.get(key) || { key, count: 0, totalMs: 0 };
            cur.count += 1;
            cur.totalMs += Number.isFinite(s.d) ? s.d : 0;
            m.set(key, cur);
        }
    }
    return [...m.values()].sort((a, b) => b.totalMs - a.totalMs);
}

/**
 * Midpoint of a snapshot request [sentAt, receivedAt] as the time
 * the snapshot describes; null if either end is missing.
 */
function snapshotTime(stamp) {
    if (!stamp || typeof stamp.sentAt !== "number" ||
        typeof stamp.receivedAt !== "number" ||
        !Number.isFinite(stamp.sentAt) ||
        !Number.isFinite(stamp.receivedAt) ||
        stamp.receivedAt < stamp.sentAt) {
        return null;
    }
    return (stamp.sentAt + stamp.receivedAt) / 2;
}

/**
 * Per-process CPU deltas between two SystemInfo.getProcessInfo
 * snapshots, matched by process id. A process present in only one
 * snapshot is reported with delta null. CP633-A review: averages
 * use `intervalMs`, the time between the two SNAPSHOTS; when it is
 * not a positive finite number, coresAvg is null (unavailable),
 * never derived from some other duration.
 */
function cpuDeltas(before, after, intervalMs) {
    const intervalOk = typeof intervalMs === "number" &&
        Number.isFinite(intervalMs) && intervalMs > 0;
    const b = new Map((Array.isArray(before) ? before : [])
        .map((p) => [p.id, p]));
    const rows = [];
    for (const p of Array.isArray(after) ? after : []) {
        const prev = b.get(p.id);
        const delta = prev && Number.isFinite(prev.cpuTime) &&
            Number.isFinite(p.cpuTime) ? p.cpuTime - prev.cpuTime : null;
        rows.push({ id: p.id, type: p.type, cpuTime: p.cpuTime, delta,
            coresAvg: delta !== null && intervalOk
                ? delta / (intervalMs / 1000) : null });
        b.delete(p.id);
    }
    for (const p of b.values()) {
        rows.push({ id: p.id, type: p.type, cpuTime: p.cpuTime,
            delta: null, coresAvg: null, goneByEnd: true });
    }
    return rows;
}

// ============================================================
// REPORT (logging only; never throws)
// ============================================================

function printCp633Report(ctx) {

    try {

        const { w0, w1, observers, cpuStart, cpuEnd, cpuStartStamp,
            cpuEndStamp, bodyError, teardown } = ctx;
        const windowMs = typeof w0 === "number" && typeof w1 === "number"
            ? w1 - w0 : null;

        console.log("\n[CP633 WINDOW] " + (windowMs === null
            ? "not reached (no observation window)"
            : `start=${fmt(w0)} end=${fmt(w1)} duration=${fmt(windowMs)}ms ` +
              "(no page calls were made inside it)"));

        const unavailable = [];

        for (const pg of ["A", "B", "IDLE"]) {
            const o = observers ? observers[pg] : null;
            const lines = [];
            if (!o || o.present !== true) {
                const why = o ? (o.readError || "no __cp633 on page")
                    : "not read";
                unavailable.push(`${pg}: observer data unavailable (${why})`);
                console.log(`\n[CP633 ${pg}] observer data unavailable (${why})`);
                continue;
            }
            if (!o.loafType) {
                unavailable.push(`${pg}: no long-animation-frame or longtask ` +
                    `support${o.loafError ? ` (${o.loafError})` : ""}`);
            } else if (o.loafType !== "long-animation-frame") {
                unavailable.push(`${pg}: long-animation-frame unavailable; ` +
                    "longtask fallback (no render/script attribution)");
            }
            if (!o.heapSupported) {
                unavailable.push(`${pg}: performance.memory unavailable`);
            }
            if (!o.socket.attached) {
                unavailable.push(`${pg}: socket observer not attached ` +
                    `(${o.socket.reason})`);
            } else if (o.socket.outgoingSupported === false) {
                unavailable.push(`${pg}: socket onAnyOutgoing unavailable`);
            }
            if (o.hbError) {
                unavailable.push(`${pg}: heartbeat error ${o.hbError}`);
            }

            // ---- measured: frames ----
            const frames = windowMs === null ? []
                : framesInWindow(o.loaf, w0, w1);
            lines.push(`  frames(${o.loafType}) in window: ` +
                `n=${frames.length} buffered=${o.loaf.length} ` +
                `dropped=${o.loafDropped}`);
            lines.push("  " + statsLine("frame duration ms",
                frames.map((f) => f.d)));
            lines.push("  " + statsLine("frame blockingDuration ms",
                frames.map((f) => f.b)));
            lines.push("  " + statsLine("frame script ms (sum over ALL " +
                "scripts the entry attributed, before truncation)",
                frames.map((f) => f.sm)));
            lines.push("  " + statsLine("frame render-phase ms (end - renderStart)",
                frames.filter((f) => Number.isFinite(f.rs))
                    .map((f) => f.e - f.rs)));
            lines.push("  " + statsLine("frame style+layout ms (end - styleAndLayoutStart)",
                frames.filter((f) => Number.isFinite(f.sls))
                    .map((f) => f.e - f.sls)));
            const windowFrameCover = windowMs === null ? null
                : unionCoverage(w0, w1, frames);
            lines.push(`  window covered by long frames: ${fmt(windowFrameCover)}ms` +
                (windowMs ? ` (${fmt((windowFrameCover / windowMs) * 100)}%)` : ""));
            const top = aggregateScripts(frames).slice(0, 8);
            const truncated = frames.filter((f) =>
                Number.isFinite(f.sc) && f.sc > OBS.scriptsPerFrameCap).length;
            lines.push(`  script attribution: at most ${OBS.scriptsPerFrameCap} ` +
                "scripts are RETAINED per frame; frames with more " +
                `attributed scripts than that: ${truncated}/${frames.length}`);
            lines.push("  top attributed scripts (totals over RETAINED " +
                "attribution entries only, not every script that ran):" +
                (top.length === 0 ? " none"
                    : "\n" + top.map((t) => `    ${fmt(t.totalMs)}ms ` +
                        `x${t.count}  ${t.key}`).join("\n")));

            // ---- measured: heartbeat ----
            const gaps = windowMs === null ? []
                : gapsIntersectingWindow(o.hb, w0, w1);
            lines.push(`  heartbeat: interval=${o.hbInterval}ms ` +
                `total=${o.hbCount} buffered=${o.hb.length} ` +
                `dropped=${o.hbDropped} gapsInWindow=${gaps.length}`);
            lines.push("  " + statsLine("heartbeat gap ms", gaps.map((g) => g.d)));
            lines.push("  gap counts: " + GAP_MARKS.map((m) =>
                `>${m}ms=${gaps.filter((g) => g.d > m).length}`).join(" "));
            const big = gaps.filter((g) => g.d > 250);
            const cov = big.map((g) => {
                const c = unionCoverage(g.s, g.e, frames);
                return c === null ? null : (c / g.d) * 100;
            });
            lines.push("  " + statsLine(
                "gaps>250ms: % of gap covered by long frames", cov));

            // ---- measured: heap / visibility ----
            const smp = (o.samples || []).filter((s) => windowMs !== null &&
                s.t >= w0 && s.t <= w1);
            lines.push(`  samples in window: n=${smp.length} ` +
                `buffered=${o.samples.length} dropped=${o.samplesDropped}`);
            if (o.heapSupported) {
                lines.push("  " + statsLine("usedJSHeapSize MB",
                    smp.map((s) => (s.used === null ? null : s.used / 1e6))));
                lines.push(`  heap decreases >=${HEAP_DROP_BYTES / 1e6}MB ` +
                    `(possible collections, not proof of GC): ` +
                    heapDecreases(smp, HEAP_DROP_BYTES));
            }
            lines.push(`  visibility not "visible": ` +
                `${smp.filter((s) => s.vis !== "visible").length}/${smp.length}` +
                `  hasFocus false: ${smp.filter((s) => s.focus === false).length}/${smp.length}`);
            lines.push("  (samples are taken by the heartbeat, so a long gap " +
                "also delays sampling)");

            // ---- measured: socket ----
            const sev = (o.socket.events || []).filter((e) =>
                windowMs !== null && e.t >= w0 && e.t <= w1);
            const byName = {};
            for (const e of sev) {
                const k = `${e.dir}:${e.name}`;
                byName[k] = (byName[k] || 0) + 1;
            }
            lines.push(`  socket: attached=${o.socket.attached} ` +
                `eventsInWindow=${sev.length} buffered=${o.socket.events.length} ` +
                `dropped=${o.socket.dropped}` +
                (Object.keys(byName).length
                    ? "\n    " + Object.entries(byName).map(([k, v]) =>
                        `${k}=${v}`).join(" ")
                    : ""));

            console.log(`\n[CP633 ${pg}] (MEASURED)\n` + lines.join("\n"));
        }

        // ---- measured: process CPU ----
        if (cpuStart && cpuEnd) {
            const tS = snapshotTime(cpuStartStamp);
            const tE = snapshotTime(cpuEndStamp);
            const cpuIntervalMs = tS !== null && tE !== null ? tE - tS : null;
            const rows = cpuDeltas(cpuStart, cpuEnd, cpuIntervalMs);
            const stampText = (s) => s
                ? `sent=${fmt(s.sentAt)} received=${fmt(s.receivedAt)} ` +
                  `requestMs=${fmt(s.receivedAt - s.sentAt)}`
                : "unavailable";
            console.log("\n[CP633 PROCESS CPU] (MEASURED; renderer pids are " +
                "NOT mapped to pages by this API)" +
                `\n  observation window: ${fmt(windowMs)}ms` +
                `\n  start snapshot: ${stampText(cpuStartStamp)}` +
                `\n  end snapshot:   ${stampText(cpuEndStamp)}` +
                `\n  CPU snapshot interval (midpoint to midpoint): ` +
                `${fmt(cpuIntervalMs)}ms` +
                (cpuIntervalMs === null || !(cpuIntervalMs > 0)
                    ? " - avgCores UNAVAILABLE (snapshot timestamps " +
                      "missing or invalid)"
                    : " - avgCores = deltaCpuTime / snapshot interval") +
                "\n" + rows.map((r) =>
                    `  ${r.type} pid=${r.id} cpuTime=${fmt(r.cpuTime)}s ` +
                    `deltaBetweenSnapshots=${fmt(r.delta)}s ` +
                    `avgCores=${r.coresAvg === null ? "unavailable" : fmt(r.coresAvg)}` +
                    (r.goneByEnd ? " (gone by end)" : "")).join("\n"));
        } else {
            unavailable.push("process CPU snapshots unavailable " +
                `(start=${Boolean(cpuStart)} end=${Boolean(cpuEnd)})`);
        }

        console.log("\n[CP633 UNAVAILABLE / MISSING]\n" +
            (unavailable.length ? unavailable.map((u) => `  ${u}`).join("\n")
                : "  none"));

        console.log("\n[CP633 TEARDOWN] " + JSON.stringify(teardown || null));

        console.log("\n[CP633 INTERPRETATION] (HYPOTHESES, not conclusions)\n" +
            "  - Long frames covering most of a heartbeat gap say the page " +
            "was inside long animation frames during that gap; they do " +
            "not say what inside the frame took the time.\n" +
            "  - High script time in a frame attributed to the rAF callback " +
            "places the time inside the game loop as a whole; this pass " +
            "does not split physics from rendering.\n" +
            "  - Process CPU shows where CPU was consumed. It does NOT " +
            "establish that any page was blocked on the GPU process.\n" +
            "  - Heap decreases are possible collections, not proof of GC.");

        console.log("\n[CP633 TEST BODY] " + (bodyError
            ? `exited early with ${bodyError.name}: ` +
              String(bodyError.message).split("\n")[0].slice(0, 400) +
              " - the report above is PARTIAL; the original error is " +
              "rethrown unchanged"
            : "completed without throwing"));

    } catch (reportError) {
        console.log(`[CP633 report FAILED] ${reportError && reportError.message}`);
    }

}

// ============================================================
// PURE UNIT TESTS (no browser, page or database used)
// ============================================================

test.describe("CP633-A summary and correlation arithmetic (pure)", () => {

    test("median, statsLine and fmt", () => {
        expect(median([])).toBeNull();
        expect(median([3])).toBe(3);
        expect(median([4, 1, 3, 2])).toBe(2.5);
        expect(median([1, NaN, null, 5, 3])).toBe(3);
        expect(statsLine("x", [2, 4])).toBe("x: n=2 median=3 min=2 max=4");
        expect(statsLine("x", [])).toBe("x: n=0 median=n/a min=n/a max=n/a");
        expect(fmt(1.26)).toBe("1.3");
        expect(fmt(null)).toBe("n/a");
    });

    test("intervalOverlap", () => {
        expect(intervalOverlap(0, 10, 5, 20)).toBe(5);
        expect(intervalOverlap(0, 10, 2, 3)).toBe(1);
        expect(intervalOverlap(0, 10, 10, 20)).toBe(0);
        expect(intervalOverlap(0, 10, 20, 30)).toBe(0);
        expect(intervalOverlap(0, null, 0, 1)).toBeNull();
    });

    test("unionCoverage does not double-count overlapping frames", () => {
        expect(unionCoverage(0, 100, [{ s: 10, e: 30 }, { s: 20, e: 40 }]))
            .toBe(30);
        expect(unionCoverage(0, 100, [{ s: -50, e: 10 }, { s: 90, e: 500 }]))
            .toBe(20);
        expect(unionCoverage(0, 100, [{ s: 0, e: 100 }, { s: 10, e: 20 }]))
            .toBe(100);
        expect(unionCoverage(0, 100, [{ s: 200, e: 300 }])).toBe(0);
        expect(unionCoverage(0, 100, [])).toBe(0);
        expect(unionCoverage(0, 100, [{ s: NaN, e: 5 }])).toBe(0);
        expect(unionCoverage(100, 100, [{ s: 0, e: 200 }])).toBe(0);
        expect(unionCoverage(null, 100, [])).toBeNull();
    });

    test("gapsIntersectingWindow keeps edge-crossing gaps whole", () => {
        const g = gapsIntersectingWindow([0, 90, 150, 400, 1200], 100, 1000);
        expect(g.map((x) => [x.s, x.e, x.d, x.inWin])).toEqual([
            [90, 150, 60, 50],
            [150, 400, 250, 250],
            [400, 1200, 800, 600]
        ]);
        expect(gapsIntersectingWindow([0, 50], 100, 200)).toEqual([]);
        expect(gapsIntersectingWindow([], 0, 1)).toEqual([]);
        expect(gapsIntersectingWindow(null, 0, 1)).toEqual([]);
    });

    test("framesInWindow and aggregateScripts", () => {
        const loaf = [
            { s: 0, d: 50, scripts: [{ it: "user-callback", inv: "rAF",
                src: "Pool3D.js", fn: "_tick", d: 40 }] },
            { s: 500, d: 700, scripts: [
                { it: "user-callback", inv: "rAF", src: "Pool3D.js",
                    fn: "_tick", d: 600 },
                { it: "event-listener", inv: "WS.onmessage", src: "x.js",
                    fn: "", d: 5 }] },
            { s: 5000, d: 10, scripts: [] }
        ];
        const f = framesInWindow(loaf, 100, 2000);
        expect(f.length).toBe(1);
        expect(f[0].e).toBe(1200);
        const agg = aggregateScripts(loaf);
        expect(agg[0].key).toBe("user-callback | rAF | Pool3D.js | _tick");
        expect(agg[0].count).toBe(2);
        expect(agg[0].totalMs).toBe(640);
        expect(agg[1].key).toBe("event-listener | WS.onmessage | x.js | ?");
        expect(aggregateScripts(null)).toEqual([]);
    });

    test("heapDecreases counts drops at or above the threshold", () => {
        const s = [100e6, 98e6, 99e6, 97.5e6, 97.4e6, null].map((used) =>
            ({ used }));
        expect(heapDecreases(s, 1e6)).toBe(2);
        expect(heapDecreases([], 1e6)).toBe(0);
        expect(heapDecreases(null, 1e6)).toBe(0);
    });

    test("cpuDeltas matches processes by id and flags missing ones", () => {
        const before = [{ id: 1, type: "GPU", cpuTime: 10 },
            { id: 2, type: "renderer", cpuTime: 5 },
            { id: 3, type: "renderer", cpuTime: 1 }];
        const after = [{ id: 1, type: "GPU", cpuTime: 70 },
            { id: 2, type: "renderer", cpuTime: 5.5 },
            { id: 4, type: "renderer", cpuTime: 0.2 }];
        const r = cpuDeltas(before, after, 60_000);
        const byId = Object.fromEntries(r.map((x) => [x.id, x]));
        expect(byId[1].delta).toBe(60);
        expect(byId[1].coresAvg).toBe(1);
        expect(byId[2].delta).toBe(0.5);
        expect(byId[4].delta).toBeNull();
        expect(byId[3].goneByEnd).toBe(true);
        expect(cpuDeltas(null, null, 1000)).toEqual([]);
        // No valid snapshot interval: deltas still reported, average
        // cores unavailable (never derived from another duration).
        for (const bad of [null, undefined, NaN, 0, -5]) {
            const rr = cpuDeltas(before, after, bad);
            expect(rr.find((x) => x.id === 1).delta).toBe(60);
            expect(rr.find((x) => x.id === 1).coresAvg).toBeNull();
        }
        // Interval differs from the window: uses the interval.
        expect(cpuDeltas(before, after, 30_000)
            .find((x) => x.id === 1).coresAvg).toBe(2);
    });

    test("snapshotTime uses the request midpoint, null when missing", () => {
        expect(snapshotTime({ sentAt: 1000, receivedAt: 1100 })).toBe(1050);
        expect(snapshotTime(null)).toBeNull();
        expect(snapshotTime({ sentAt: 1000 })).toBeNull();
        expect(snapshotTime({ sentAt: 1000, receivedAt: NaN })).toBeNull();
        expect(snapshotTime({ sentAt: 1100, receivedAt: 1000 })).toBeNull();
    });

});

// ============================================================
// BROWSER DIAGNOSTIC
// ============================================================

test.describe("CP633-A active-page attribution, sweeps off", () => {

    test("passive frame / heartbeat / heap / socket / CPU observation",
        async ({ browser }) => {

            test.setTimeout(TEST_TIMEOUT_MS);

            let db = null;

            let contextA = null;
            let contextB = null;
            let contextIdle = null;

            const pages = {};
            const nodeListeners = [];

            let browserCdp = null;
            let cpuStart = null;
            let cpuEnd = null;
            // CP633-A review: when each snapshot was requested/received.
            let cpuStartStamp = null;
            let cpuEndStamp = null;
            let w0 = null;
            let w1 = null;
            let observers = null;
            let bodyError = null;
            let reportArmed = false;

            // Node-side page listeners; removed in finally.
            const listen = (page, label) => {
                const add = (event, fn) => {
                    page.on(event, fn);
                    nodeListeners.push({ page, event, fn });
                };
                add("pageerror", (error) => {
                    console.log(`[CP633 ${label} pageerror] ` +
                        String(error && (error.stack || error.message))
                            .slice(0, 400));
                });
                add("crash", () => {
                    console.log(`[CP633 ${label} CRASH] renderer process crashed`);
                });
                add("close", () => {
                    console.log(`[CP633 ${label} close]`);
                });
            };

            try {

                const scratchName = process.env.E2E_SCRATCH_DB;

                expect(
                    typeof scratchName === "string" && scratchName !== "",
                    "E2E_SCRATCH_DB is not set - globalSetup did not run"
                ).toBe(true);

                db = scratchPool(scratchName);

                await seedUser(db, CP633_USER_A);
                await seedUser(db, CP633_USER_B);

                contextA = await browser.newContext({ baseURL: BASE_URL });
                contextB = await browser.newContext({ baseURL: BASE_URL });
                contextIdle = await browser.newContext({ baseURL: BASE_URL });

                // Observer before any page in these contexts exists.
                for (const c of [contextA, contextB, contextIdle]) {
                    await c.addInitScript(cp633Observer, OBS);
                }

                pages.A = await contextA.newPage();
                pages.B = await contextB.newPage();
                pages.IDLE = await contextIdle.newPage();

                listen(pages.A, "A");
                listen(pages.B, "B");
                listen(pages.IDLE, "IDLE");

                // ---- IDLE first, before any match renders (CP624) ----
                await pages.IDLE.goto("/", { waitUntil: "domcontentloaded" });

                const idleEngine = await waitForIdleEngineSettled(pages.IDLE);

                console.log("\n[CP633 IDLE ENGINE] " + JSON.stringify(idleEngine));

                expect(idleEngine.running,
                    "IDLE: engine booted but Pool3D is still running"
                ).toBe(false);
                expect(idleEngine.frameHandleClear,
                    "IDLE: Pool3D has a pending animation frame").toBe(true);

                // ---- the real matchmaking path, nothing faked ----
                await Promise.all([
                    signIn(pages.A, CP633_USER_A),
                    signIn(pages.B, CP633_USER_B)
                ]);

                await pages.A.locator(ROOM).click();

                await expect(
                    pages.A.locator(`${SEARCH} .p3d-lobby__status`)
                ).toContainText("Waiting", { timeout: 30_000 });

                await pages.B.locator(ROOM).click();

                await enteredGameplay(pages.A, "A");
                await enteredGameplay(pages.B, "B");

                const idleLoop = await readIdleEngineState(
                    pages.IDLE, "idleLoopRecheck");

                expect(idleLoop.running,
                    "IDLE: Pool3D running before observation").toBe(false);
                expect(idleLoop.frameHandleClear,
                    "IDLE: pending animation frame before observation"
                ).toBe(true);

                const beforeA = await snapshot(pages.A, "A");
                const beforeB = await snapshot(pages.B, "B");

                assertAlive(beforeA, beforeB, "BEFORE");

                // ---- removable socket observers ----
                for (const label of ["A", "B", "IDLE"]) {
                    const r = await attachSocketObserver(pages[label], label,
                        OBS.socketCap);
                    console.log(`[CP633 ${label} socket observer] ` +
                        JSON.stringify(r));
                }

                // ---- browser-level CDP, process CPU at window start ----
                reportArmed = true;

                try {
                    browserCdp = await bounded("BROWSER",
                        "newBrowserCDPSession",
                        () => browser.newBrowserCDPSession());
                    const sentAt = nowAbs();
                    const info = await bounded("BROWSER",
                        "SystemInfo.getProcessInfo#start",
                        () => browserCdp.send("SystemInfo.getProcessInfo"));
                    cpuStartStamp = { sentAt, receivedAt: nowAbs() };
                    cpuStart = (info && info.processInfo) || null;
                } catch (error) {
                    console.log(`[CP633 process CPU start unavailable] ` +
                        `${error.name}: ${error.message}`);
                }

                // ---- PASSIVE OBSERVATION WINDOW: no page calls ----
                w0 = nowAbs();
                console.log(`\n[CP633] observation window started; ` +
                    `${OBS_WINDOW_MS}ms with no calls into any page`);
                await sleep(OBS_WINDOW_MS);
                w1 = nowAbs();

                try {
                    if (browserCdp) {
                        const sentAt = nowAbs();
                        const info = await bounded("BROWSER",
                            "SystemInfo.getProcessInfo#end",
                            () => browserCdp.send("SystemInfo.getProcessInfo"));
                        cpuEndStamp = { sentAt, receivedAt: nowAbs() };
                        cpuEnd = (info && info.processInfo) || null;
                    }
                } catch (error) {
                    console.log(`[CP633 process CPU end unavailable] ` +
                        `${error.name}: ${error.message}`);
                }

                // ---- after-state ----
                const afterA = await snapshot(pages.A, "A");
                const afterB = await snapshot(pages.B, "B");

                assertAlive(afterA, afterB, "AFTER");
                expect(afterA.adapterMatchId,
                    "A: match id changed during observation"
                ).toBe(beforeA.adapterMatchId);
                expect(afterB.adapterMatchId,
                    "B: match id changed during observation"
                ).toBe(beforeB.adapterMatchId);

            } catch (error) {

                // Remembered for the report, then rethrown as the SAME
                // object - the test's failure is unchanged.
                bodyError = error;
                throw error;

            } finally {

                const teardown = {};

                // 1. Read buffers once (before teardown), then remove
                //    every page-side observer. Both bounded; neither
                //    throws.
                try {
                    if (reportArmed) {
                        observers = {};
                        for (const label of ["A", "B", "IDLE"]) {
                            observers[label] = pages[label]
                                ? await readObserver(pages[label], label)
                                : { present: null,
                                    readError: "page not available" };
                        }
                    }
                } catch (error) {
                    console.log(`[CP633 observer read FAILED] ${error.message}`);
                }

                for (const label of ["A", "B", "IDLE"]) {
                    try {
                        teardown[label] = pages[label]
                            ? await cp633Teardown(pages[label], label)
                            : { present: null, teardownError: "page not available" };
                    } catch (error) {
                        teardown[label] = { teardownError: error.message };
                    }
                }

                // 2. Report, guarded so it cannot replace the error.
                try {
                    if (reportArmed) {
                        printCp633Report({ w0, w1, observers, cpuStart,
                            cpuEnd, cpuStartStamp, cpuEndStamp, bodyError,
                            teardown });
                    } else {
                        console.log("\n[CP633 REPORT] not reached: the test " +
                            "stopped before observation began" +
                            (bodyError ? ` (${bodyError.name}: ` +
                                String(bodyError.message).split("\n")[0]
                                    .slice(0, 300) + ")" : "") +
                            "\n[CP633 TEARDOWN] " + JSON.stringify(teardown));
                    }
                } catch (reportError) {
                    console.log("[CP633 report FAILED] " +
                        (reportError && reportError.message));
                }

                // 3. Browser-level CDP session.
                if (browserCdp) {
                    try {
                        await bounded("BROWSER", "cdpDetach",
                            () => browserCdp.detach(), 5_000);
                    } catch (error) {
                        console.log(`[CP633 browser CDP detach failed] ` +
                            error.message);
                    }
                }

                // 4. Node-side listeners.
                for (const { page, event, fn } of nodeListeners) {
                    try {
                        page.off(event, fn);
                    } catch (error) {
                        console.log(`[CP633 listener removal failed] ${error.message}`);
                    }
                }

                // 5. Contexts (drops both sockets; the match is left
                //    PLAYING and globalTeardown drops the scratch
                //    database, as CP288).
                for (const c of [contextA, contextB, contextIdle]) {
                    if (c) {
                        await c.close().catch(() => {});
                    }
                }

                // 6. Database pool, only if it was created.
                if (db) {
                    await db.end().catch(() => {});
                }

            }

        });

});
