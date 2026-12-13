import { test, expect } from "@playwright/test";

import bcrypt from "bcryptjs";

// CP636 single-page experiment: player B is a plain socket client.
import { io as ioClient } from "socket.io-client";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong. Same import as the CP288/CP631/CP632/CP633-A specs.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// CP633-B - GAME-LOOP PHASE ATTRIBUTION (DIAGNOSTIC ONLY)
// ============================================================
//
// CP633-A (passive) measured ~4.8s median heartbeat gaps on the
// active pages, long animation frames attributed to Pool3D.js
// _tick that explained only a small fraction of those gaps, and the
// GPU process averaging ~6.9 cores. The cause remains unknown.
//
// CP633-B times the phases INSIDE the game loop, with reversible
// test-time wrappers around verified existing methods (see
// cp633bInstall), and keeps CP633-A's passive observers (long
// animation frames with script attribution, a 50ms heartbeat, heap
// and visibility samples) and process-CPU snapshots. A fixed 60s
// window with no page calls and no match activity is observed;
// buffers are read once afterwards; every wrapper and observer is
// removed in finally on every path.
//
// Production code is not modified. Wrappers change no arguments,
// return values, errors, `this`, or call order; they add two
// performance.now() reads and a few arithmetic updates per call.
//
// Labels in the report:
//   MEASURED    - read directly from the page/browser
//   ESTIMATED   - derived (e.g. instrumentation overhead)
//   UNAVAILABLE - could not be measured; reason given
//   HYPOTHESIS  - interpretation, never a conclusion
// Renderer invocation time is JavaScript wall time spent inside
// WebGLRenderer.render() on the page's main thread. It is NOT GPU
// execution time. Process CPU is NOT evidence of GPU blocking.
//
// Run with the CP633-B runner (sweeps off, SwiftShader, disposable
// cluster only):  cp633b-run.ps1

// ============================================================
// CP636 SINGLE-RENDERING-PAGE EXPERIMENT (diagnostic only)
// ============================================================
// Identical to cp636-game-loop-phase-attribution.spec.js except:
//   * player B is a socket.io client, not a browser page, so only
//     ONE gameplay page (A) renders; the IDLE control page is
//     unchanged;
//   * the browser, launch flags, viewport, contexts for A/IDLE,
//     instrumentation, observation window and export are unchanged.
// The exact set of differences is defined by
// tools/cp636-performance-agent/tests/single-page-spec-transform.ps1
// and enforced by tests/test-single-page-spec.ps1.
// B never shoots. B is disconnected in finally, in afterEach, and
// is never left connected after the test.
// ============================================================

const BASE_URL = "http://127.0.0.1:5173";

const UNITS_PER_USDT = 1_000_000;

/** The TOKYO venue (8 USDT), as CP288. */
const STAKE = 8 * UNITS_PER_USDT;

const ROOM = ".p3d-room--tokyo .p3d-room__play";

const SEARCH = ".p3d-overlay";

const OP_TIMEOUT_MS = 15_000;

const IDLE_READY_TIMEOUT_MS = 60_000;
const IDLE_READY_POLL_MS = 250;

// Passive observation window: no page calls, no match activity.
const OBS_WINDOW_MS = 60_000;

const TEST_TIMEOUT_MS = 900_000;   // CP637: three 60 s windows + warm-ups + two transitions (about 7 minutes)

// Page-side passive observer bounds (as CP633-A).
const OBS = Object.freeze({
    hbInterval: 50,
    hbCap: 20_000,   // CP637: a 600 s sequence at the 50 ms interval is 12,000 beats; 20,000 leaves headroom (1000 s)
    sampleEveryBeats: 20,
    sampleCap: 1_200,
    loafCap: 2_000,
    scriptsPerFrameCap: 8,
    socketCap: 2_000
});

// Game-loop phase ring buffer: frames kept per page.
const PHASE = Object.freeze({ frameCap: 4_000 });

const GAP_MARKS = Object.freeze([250, 500, 1000, 2000]);

const HEAP_DROP_BYTES = 1_000_000;

const CP633B_USER_A = Object.freeze({
    username: "cp633b_phase_a",
    email: "cp633b_phase_a@test.invalid",
    password: "cp633b-not-a-real-password",
    balanceUnits: STAKE
});

const CP633B_USER_B = Object.freeze({
    username: "cp633b_phase_b",
    email: "cp633b_phase_b@test.invalid",
    password: "cp633b-not-a-real-password",
    balanceUnits: STAKE
});

/** Absolute Node clock in ms (same construction as the page side). */
function nowAbs() {
    return performance.timeOrigin + performance.now();
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// ============================================================
// CP636 ADDITIONS (timing export + clock anchors). Diagnostic only.
// Everything below is new relative to the CP633-B spec; no game code,
// physics or database configuration is touched.
//
// Clock model (documented, not approximated):
//   * Node's process.hrtime.bigint() on Windows is libuv uv_hrtime(),
//     i.e. QueryPerformanceCounter scaled to nanoseconds, no offset.
//   * The ETW trace (WPR default clock) is also QueryPerformanceCounter
//     (trace-info.json clockType=PerformanceCounter); Chromium
//     TimeTicks on Windows are QPC microseconds as well.
//   * Page performance.now() is TimeTicks-based but measured from the
//     page's own origin, so it is tied to Node's QPC clock by
//     bracketed samples: hrtime_before, page.evaluate(now), hrtime_after.
//     The sample with the smallest round trip is kept; the midpoint is
//     the estimate and half the round trip is the stated uncertainty.
// ============================================================
// ------------------------------------------------------------
// Player B as a socket client (no page, no rendering).
// Protocol verified against the server - see the transform
// script header for source locations.
// ------------------------------------------------------------
const cp636SocketB = {
    socket: null,
    closed: false,
    startedPromise: null,
    log: null
};

function cp636SocketBReset() {
    cp636SocketB.socket = null;
    cp636SocketB.closed = false;
    cp636SocketB.startedPromise = null;
    cp636SocketB.log = {
        player: "B", kind: "socket.io client (no page, no rendering)",
        baseUrl: BASE_URL, entryFee: STAKE,
        loginRequestedAt: null, loginRespondedAt: null, loginStatus: null,
        userId: null, username: null,
        connectedAt: null, socketId: null, transport: null,
        joinEmittedAt: null, joinedAt: null, joinAction: null, matchId: null,
        readyEmittedAt: null, paidMatchUpdateAt: null, startedAt: null,
        startedPayload: null, events: [], errors: [],
        disconnectRequestedAt: null, disconnectedBy: null, closeError: null,
        snapshotBeforeA: null
    };
}
cp636SocketBReset();

function cp636Stamp() {
    return {
        utc: new Date().toISOString(),
        hrNs: process.hrtime.bigint().toString(),
        absMs: nowAbs()
    };
}

function cp636SocketBEvent(name, detail) {
    const log = cp636SocketB.log;
    if (log.events.length < 200) {
        log.events.push({ name, at: cp636Stamp(), detail: detail === undefined ? null : detail });
    }
}

/** Resolves with the first payload of `event`; rejects on error events, disconnect or timeout. */
function cp636SocketBWait(socket, event, timeoutMs) {
    return new Promise((resolve, reject) => {
        const failures = ["matchmaking:error", "paidMatch:error", "connect_error", "disconnect"];
        const cleanup = () => {
            clearTimeout(timer);
            socket.off(event, onOk);
            for (const f of failures) {
                socket.off(f, handlers[f]);
            }
        };
        const onOk = (payload) => { cleanup(); resolve(payload); };
        const handlers = {};
        for (const f of failures) {
            handlers[f] = (payload) => {
                cleanup();
                reject(new Error(`socket B: ${f} while waiting for ${event}: ` +
                    JSON.stringify(payload && payload.message ? payload.message : payload || null).slice(0, 300)));
            };
            socket.on(f, handlers[f]);
        }
        const timer = setTimeout(() => {
            cleanup();
            reject(new Error(`socket B: ${event} not received within ${timeoutMs}ms`));
        }, timeoutMs);
        socket.on(event, onOk);
    });
}

/** Login over HTTP (same path the browser uses), then connect. The token is never logged. */
async function connectSocketPlayerB(user) {
    const log = cp636SocketB.log;
    log.loginRequestedAt = cp636Stamp();
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ identifier: user.username, password: user.password })
    });
    log.loginRespondedAt = cp636Stamp();
    log.loginStatus = res.status;
    if (res.status !== 200) {
        throw new Error(`socket B: POST /api/auth/login returned ${res.status}`);
    }
    const body = await res.json();
    if (!body || body.success !== true || typeof body.accessToken !== "string" || !body.user) {
        throw new Error("socket B: login response did not contain success/accessToken/user");
    }
    log.userId = body.user.id;
    log.username = body.user.username;

    const socket = ioClient(BASE_URL, {
        auth: { token: body.accessToken },
        transports: ["polling", "websocket"],
        reconnection: false,
        forceNew: true
    });
    // Published BEFORE any await so every failure path can close it.
    cp636SocketB.socket = socket;
    cp637Watch(socket, "B1");

    for (const ev of ["matchmaking:joined", "matchmaking:update", "matchmaking:error",
        "paidMatch:update", "paidMatch:error", "paidGame:started", "connect_error", "disconnect"]) {
        socket.on(ev, (p) => {
            if (ev === "matchmaking:error" || ev === "paidMatch:error" || ev === "connect_error") {
                log.errors.push({ ev, at: cp636Stamp(), message: String(p && (p.message || p.error || p.code) || "") });
            }
            cp636SocketBEvent(ev, ev === "paidGame:started" ? { matchId: p && p.matchId } : (p && p.matchId ? { matchId: p.matchId, action: p.action } : null));
        });
    }

    await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("socket B: connect timeout")), 15_000);
        socket.once("connect", () => { clearTimeout(t); resolve(); });
        socket.once("connect_error", (e) => { clearTimeout(t); reject(new Error("socket B: connect_error " + (e && e.message))); });
    });
    log.connectedAt = cp636Stamp();
    log.socketId = socket.id;
    log.transport = socket.io && socket.io.engine && socket.io.engine.transport
        ? socket.io.engine.transport.name : null;
}

/** join as the SECOND player, then ready exactly once (as AppShell._sendReadyOnce does). */
async function joinAndReadySocketPlayerB() {
    const log = cp636SocketB.log;
    const socket = cp636SocketB.socket;
    if (!socket || !socket.connected) {
        throw new Error("socket B: not connected at join time");
    }
    const joinedP = cp636SocketBWait(socket, "matchmaking:joined", 30_000);
    log.joinEmittedAt = cp636Stamp();
    socket.emit("matchmaking:join", { mode: "1V1", entryFee: STAKE });
    const ack = await joinedP;
    log.joinedAt = cp636Stamp();
    log.joinAction = ack && ack.action;
    log.matchId = ack && ack.match && ack.match.id;
    if (!ack || ack.success !== true || ack.action !== "JOINED" || !log.matchId) {
        throw new Error("socket B: expected matchmaking:joined {success:true, action:JOINED}, got " +
            JSON.stringify({ success: ack && ack.success, action: ack && ack.action }));
    }
    // Registered BEFORE ready is emitted: paidGame:started can only follow B's ready.
    cp636SocketB.startedPromise = cp636SocketBWait(socket, "paidGame:started", 60_000);
    cp636SocketB.startedPromise.catch(() => {});
    log.readyEmittedAt = cp636Stamp();
    socket.emit("paidMatch:ready", { matchId: log.matchId });
}

async function waitSocketPlayerBStarted() {
    const log = cp636SocketB.log;
    const payload = await cp636SocketB.startedPromise;
    log.startedAt = cp636Stamp();
    log.startedPayload = {
        matchId: payload.matchId, roomCode: payload.roomCode, mode: payload.mode,
        entryFee: payload.entryFee, currentTurn: payload.currentTurn, startedAt: payload.startedAt,
        players: Array.isArray(payload.players)
            ? payload.players.map((pl) => { const { socketId, ...rest } = pl || {}; return rest; })
            : null
    };
    if (payload.matchId !== log.matchId) {
        throw new Error("socket B: paidGame:started matchId differs from the joined match");
    }
}

/** Idempotent. Called in finally AND in afterEach so B is never left connected. */
async function closeSocketPlayerB(reason) {
    const st = cp636SocketB;
    if (!st.socket || st.closed) {
        return;
    }
    st.closed = true;
    const t0 = process.hrtime.bigint();
    st.log.disconnectedBy = reason;
    st.log.closeMethod = "socket.disconnect()";
    st.log.closeError = null;
    try {
        st.log.disconnectRequestedAt = cp636Stamp();   // immediately before requesting the disconnect
        st.socket.removeAllListeners();
        st.socket.disconnect();
    } catch (error) {
        st.log.closeError = String(error && error.message);
    }
    st.log.disconnectCompletedAt = cp636Stamp();       // after the close call returned (socket.io disconnect() is synchronous client-side)
    st.log.closeElapsedMs = Number(process.hrtime.bigint() - t0) / 1e6;
    st.log.closeCompleted = !st.socket.connected;
    // The timing export is written before this runs, so the evidence is also printed to the test log.
    console.log("[CP636 SOCKET B CLOSE] " + JSON.stringify({
        reason, method: st.log.closeMethod, requestedAt: st.log.disconnectRequestedAt,
        completedAt: st.log.disconnectCompletedAt, elapsedMs: st.log.closeElapsedMs,
        completed: st.log.closeCompleted, error: st.log.closeError
    }));
}

test.afterEach(async () => {
    await cp637CloseAll("afterEach");
});

function cp636ExperimentInfo(browser, testInfo) {
    let exe = null;
    try { exe = browser.browserType().executablePath(); } catch (e) { exe = "unavailable: " + e.message; }
    const use = (testInfo && testInfo.project && testInfo.project.use) || {};
    return {
        variant: "aba",
        design: "P1: page A + IDLE (player B = node socket B1); P2: pages A and B + IDLE (B page takes the seat over); P3: page A + IDLE (node socket B2 takes the seat back before the B page closes)",
        browserName: browser.browserType().name(),
        browserVersion: browser.version(),
        executablePath: exe,
        projectName: testInfo && testInfo.project ? testInfo.project.name : null,
        launchArgs: use.launchOptions && use.launchOptions.args ? use.launchOptions.args : null,
        viewport: use.viewport || null,
        e2eGl: process.env.E2E_GL || null,
        e2eNoSweeps: process.env.E2E_NO_SWEEPS || null,
        pagesInBrowser: ["A", "B (P2 only)", "IDLE"],
        socketPlayerB: cp636SocketB.log
    };
}

const CP636_RUN_ID = process.env.CP636_RUN_ID || null;

// ============================================================
// CP637 helpers: A -> B -> A in ONE match and ONE recording.
// Windows are half-open [w0, w1) in absolute Node ms (timeOrigin + performance.now()).
// No call into any page is made inside a window (warm-up and windows are plain sleeps);
// IDLE (the control page) is anchored immediately before and after each window.
// ============================================================
const CP637 = Object.freeze({
    warmupP1Ms: 15_000,
    warmupP2Ms: 20_000,
    warmupP3Ms: 20_000,
    windowMs: 60_000,
    handoffSettleMs: 5_000
});

const cp637State = {
    schema: "cp637/1",
    plan: {
        sequence: ["P1", "P2", "P3"],
        pagesPerPhase: { P1: ["A"], P2: ["A", "B"], P3: ["A"] },
        windowMs: CP637.windowMs,
        warmupMs: { P1: CP637.warmupP1Ms, P2: CP637.warmupP2Ms, P3: CP637.warmupP3Ms },
        handoffSettleMs: CP637.handoffSettleMs,
        windowConvention: "half-open [w0, w1) absolute Node ms; frame/heartbeat intervals are counted only when BOTH ends are inside one window"
    },
    phases: [], boundaries: [], gates: [], sockets: [], census: [],
    awayEvents: [], adverseEvents: [],
    ref: null, pageB: null, handoff: null, aborted: null, installedB: null
};

/** Context and socket handles that finally must always be able to close. */
const cp637Ctx = { B: null, sockets: [] };

class CP637GateError extends Error {
    constructor(gate, detail) {
        super(`CP637 GATE FAILED: ${gate}: ${detail}`);
        this.name = "CP637GateError";
        this.gate = gate;
    }
}

function cp637Mark(name) {
    const mark = { name, at: cp636Stamp() };
    cp637State.boundaries.push(mark);
    console.log(`[CP637 BOUNDARY] ${name} abs=${mark.at.absMs.toFixed(3)}`);
    return mark;
}

/** Records a gate. A failed gate aborts the run (the caller's finally still exports and cleans up). Never retries. */
function cp637Gate(name, ok, detail) {
    const entry = { name, ok: Boolean(ok), detail: detail === undefined ? null : detail, at: cp636Stamp() };
    cp637State.gates.push(entry);
    console.log(`[CP637 GATE] ${entry.ok ? "PASS" : "FAIL"} ${name}` +
        (detail === undefined ? "" : " " + JSON.stringify(detail).slice(0, 400)));
    if (!entry.ok) {
        cp637State.aborted = { gate: name, detail: entry.detail, at: entry.at };
        throw new CP637GateError(name, JSON.stringify(detail === undefined ? null : detail).slice(0, 300));
    }
}

const CP637_ADVERSE = /(disconnect|forfeit|abandon|left|ended|settle|void|gameover)/i;

/** Records server broadcasts that would mean the match lifecycle changed. Tokens are never recorded. */
function cp637Watch(socket, tag) {
    socket.onAny((name, payload) => {
        const at = cp636Stamp();
        const playerId = payload && payload.playerId ? String(payload.playerId) : null;
        if (name === "pool:playerDisconnected") {
            cp637State.awayEvents.push({ tag, at, playerId });
        }
        if (CP637_ADVERSE.test(String(name)) && cp637State.adverseEvents.length < 200) {
            cp637State.adverseEvents.push({ tag, name: String(name), at, playerId });
        }
    });
}

/** Login over HTTP, then connect (same path as B1). Published before any await so finally can close it. */
async function cp637ConnectSocket(user, tag) {
    const handle = {
        tag, socket: null, closed: false,
        log: { tag, loginStatus: null, connectedAt: null, socketId: null, transport: null, errors: [],
            disconnectRequestedAt: null, disconnectCompletedAt: null, closeMethod: null, closeError: null,
            closeCompleted: null, closeElapsedMs: null, disconnectedBy: null }
    };
    cp637Ctx.sockets.push(handle);
    cp637State.sockets.push(handle.log);
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ identifier: user.username, password: user.password })
    });
    handle.log.loginStatus = res.status;
    if (res.status !== 200) {
        throw new Error(`socket ${tag}: POST /api/auth/login returned ${res.status}`);
    }
    const body = await res.json();
    if (!body || body.success !== true || typeof body.accessToken !== "string") {
        throw new Error(`socket ${tag}: login response did not contain success/accessToken`);
    }
    const socket = ioClient(BASE_URL, {
        auth: { token: body.accessToken },
        transports: ["polling", "websocket"],
        reconnection: false,
        forceNew: true
    });
    handle.socket = socket;
    cp637Watch(socket, tag);
    socket.on("connect_error", (e) => { handle.log.errors.push(String(e && e.message).slice(0, 200)); });
    await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`socket ${tag}: connect timeout`)), 15_000);
        socket.once("connect", () => { clearTimeout(t); resolve(); });
        socket.once("connect_error", (e) => { clearTimeout(t); reject(new Error(`socket ${tag}: connect_error ` + (e && e.message))); });
    });
    handle.log.connectedAt = cp636Stamp();
    handle.log.socketId = socket.id;
    handle.log.transport = socket.io && socket.io.engine && socket.io.engine.transport
        ? socket.io.engine.transport.name : null;
    return handle;
}

/** Idempotent. Timestamps immediately before and after the disconnect request; method and error recorded. */
async function cp637CloseSocket(handle, reason) {
    if (!handle || !handle.socket || handle.closed) {
        return;
    }
    handle.closed = true;
    const t0 = process.hrtime.bigint();
    handle.log.disconnectedBy = reason;
    handle.log.closeMethod = "socket.disconnect()";
    try {
        handle.log.disconnectRequestedAt = cp636Stamp();
        handle.socket.removeAllListeners();
        handle.socket.disconnect();
    } catch (error) {
        handle.log.closeError = String(error && error.message);
    }
    handle.log.disconnectCompletedAt = cp636Stamp();
    handle.log.closeElapsedMs = Number(process.hrtime.bigint() - t0) / 1e6;
    handle.log.closeCompleted = !handle.socket.connected;
    console.log("[CP637 SOCKET CLOSE] " + JSON.stringify({ tag: handle.tag, reason,
        elapsedMs: handle.log.closeElapsedMs, completed: handle.log.closeCompleted, error: handle.log.closeError }));
}

/** Closes B2 (if any) and B1. Safe on every path, any number of times. */
async function cp637CloseAll(reason) {
    for (const handle of cp637Ctx.sockets.slice().reverse()) {
        await cp637CloseSocket(handle, reason);
    }
    await closeSocketPlayerB(reason);
}

/** The socket that currently owns player B's seat: B2 once it exists, otherwise B1. */
function cp637CurrentBSocket() {
    const last = cp637Ctx.sockets[cp637Ctx.sockets.length - 1];
    return last && last.socket ? last.socket : cp636SocketB.socket;
}

/** Login form only; unlike signIn() it does not require the lobby (a player already in a PLAYING match is rehydrated into gameplay). */
async function cp637SignInRehydrating(page, user) {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const identifier = page.getByPlaceholder("Username or email");
    const password = page.getByPlaceholder("Password");
    await expect(identifier).toBeVisible();
    await identifier.fill(user.username);
    await password.fill(user.password);
    const [response] = await Promise.all([
        page.waitForResponse((r) => r.url().includes("/api/auth/login") && r.request().method() === "POST"),
        page.getByRole("button", { name: "SIGN IN" }).click()
    ]);
    expect(response.status(), `POST /api/auth/login returned ${response.status()}`).toBe(200);
}

// CP637-D2 - passive scene census. This file is the single source of the census code; tests\aba-spec-transform.ps1 inserts it verbatim into
// e2e/cp637-aba-experiment.spec.js (before cp637Window) and tests\aba-harness.mjs extracts it from the generated spec and runs it.
//
// READ-ONLY by construction: cp637CensusPage walks window.pool3d.scene and reads properties. It never assigns to a scene object, never calls
// add/remove/dispose/render/updateMatrixWorld/computeBoundingSphere, never touches the renderer state, never emits on a socket. The game
// methods it calls (turn.getState/canAim/isBallsMoving, cue.isStroking) are pure getters (TurnController3D.js:86-102, CueController3D.js:470).
// Anything missing is recorded under `unavailable`, not thrown. Called ONLY outside measurement windows (after a warm-up, before the window).

/** Runs INSIDE the page via page.evaluate: it must stay self-contained (no closure over the spec). */
function cp637CensusPage(opts) {
    const maxObjects = (opts && opts.maxObjects) || 2500;
    const out = { ok: false, unavailable: [], truncated: false };
    const note = (what, e) => { out.unavailable.push(e ? what + ": " + String((e && e.message) || e).slice(0, 120) : what); };
    const safe = (what, fn, fallback = null) => {
        try { const v = fn(); return v === undefined ? fallback : v; } catch (e) { note(what, e); return fallback; }
    };
    const r5 = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 1e5) / 1e5 : null);
    const prim = (o, keys) => {
        const r = {};
        if (!o) { return r; }
        for (const k of keys) {
            let v; try { v = o[k]; } catch (e) { continue; }
            if (v === undefined) { continue; }
            if (typeof v === "number") { r[k] = r5(v); } else if (typeof v === "string" || typeof v === "boolean" || v === null) { r[k] = v; }
        }
        return r;
    };

    const pool = window.pool3d || null;
    const game = window.poolGame || null;
    const net = window.poolNetwork || null;
    out.t = { origin: performance.timeOrigin, now: performance.now(), abs: performance.timeOrigin + performance.now() };
    out.document = { visibility: document.visibilityState, focus: typeof document.hasFocus === "function" ? document.hasFocus() : null,
        innerWidth: window.innerWidth, innerHeight: window.innerHeight, devicePixelRatio: window.devicePixelRatio };
    if (!pool || !pool.scene || !pool.renderer) {
        note("window.pool3d / scene / renderer missing: the rendered scene cannot be identified");
        return out;
    }
    const scene = pool.scene, renderer = pool.renderer, camera = pool.camera || null;

    // ---------------- identity of the match and the venue ----------------
    out.venue = {
        environmentId: safe("environment.id", () => (pool.environment && pool.environment.id) || null),
        environmentDecor: safe("environment.decor", () => (pool.environment && pool.environment.decor ? JSON.parse(JSON.stringify(pool.environment.decor)) : null)),
        matchEntryFee: safe("poolNetwork.matchEntryFee", () => (net ? net.matchEntryFee : null)),
        matchId: safe("poolNetwork.matchId", () => (net ? net.matchId : null)),
        matchPlayers: safe("poolNetwork.matchPlayers", () => (net && Array.isArray(net.matchPlayers) ? net.matchPlayers.length : null)),
        userId: safe("poolAuth.userId", () => (window.poolAuth ? window.poolAuth.userId : null))
    };

    // ---------------- renderer, canvas, aggregate counters ----------------
    out.renderer = safe("renderer", () => {
        const size = renderer.getSize({ set(w, h) { this.width = w; this.height = h; return this; } });
        const dom = renderer.domElement;
        const info = renderer.info || {};
        return {
            sizeCss: size ? { width: size.width, height: size.height } : null,
            pixelRatio: renderer.getPixelRatio ? renderer.getPixelRatio() : null,
            canvas: dom ? { width: dom.width, height: dom.height, clientWidth: dom.clientWidth, clientHeight: dom.clientHeight } : null,
            info: info.render ? { calls: info.render.calls, triangles: info.render.triangles, points: info.render.points, lines: info.render.lines, frame: info.render.frame } : null,
            memory: info.memory ? { geometries: info.memory.geometries, textures: info.memory.textures } : null,
            programs: Array.isArray(info.programs) ? info.programs.length : null,
            infoAutoReset: info.autoReset,
            shadowMap: renderer.shadowMap ? prim(renderer.shadowMap, ["enabled", "autoUpdate", "needsUpdate", "type"]) : null,
            autoClear: renderer.autoClear
        };
    });

    // ---------------- camera ----------------
    const cam = safe("camera", () => {
        if (!camera) { return null; }
        const e = camera.matrixWorld && camera.matrixWorld.elements;
        return {
            type: camera.type,
            position: camera.position ? [r5(camera.position.x), r5(camera.position.y), r5(camera.position.z)] : null,
            worldPosition: e ? [r5(e[12]), r5(e[13]), r5(e[14])] : null,
            quaternion: camera.quaternion ? [r5(camera.quaternion.x), r5(camera.quaternion.y), r5(camera.quaternion.z), r5(camera.quaternion.w)] : null,
            fov: r5(camera.fov), aspect: r5(camera.aspect), near: r5(camera.near), far: r5(camera.far), zoom: r5(camera.zoom),
            layersMask: camera.layers ? camera.layers.mask : null
        };
    });
    out.camera = cam;
    out.gameplayCamera = safe("gameplayCamera", () => {
        const g = game && game.gameplayCamera;
        return g ? prim(g, ["mode", "cameraMode", "state", "aspect", "distance", "height", "yaw", "pitch", "azimuth", "elevation", "followBall", "name"]) : null;
    });

    // ---------------- frustum from the camera's own matrices (read only) ----------------
    let planes = null;
    safe("frustum", () => {
        const P = camera.projectionMatrix.elements, V = camera.matrixWorldInverse.elements;
        const m = new Array(16);
        for (let c = 0; c < 4; c++) { for (let rw = 0; rw < 4; rw++) { let s = 0; for (let k = 0; k < 4; k++) { s += P[k * 4 + rw] * V[c * 4 + k]; } m[c * 4 + rw] = s; } }
        const row = (i) => [m[i], m[4 + i], m[8 + i], m[12 + i]];
        const r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
        const mk = (a, b, sign) => [r3[0] + sign * b[0], r3[1] + sign * b[1], r3[2] + sign * b[2], r3[3] + sign * b[3]];
        planes = [mk(r3, r0, -1), mk(r3, r0, 1), mk(r3, r1, 1), mk(r3, r1, -1), mk(r3, r2, -1), mk(r3, r2, 1)].map((p) => {
            const l = Math.hypot(p[0], p[1], p[2]) || 1; return [p[0] / l, p[1] / l, p[2] / l, p[3] / l];
        });
    });
    const sphereInFrustum = (cx, cy, cz, rad) => {
        if (!planes) { return null; }
        for (const p of planes) { if (p[0] * cx + p[1] * cy + p[2] * cz + p[3] < -rad) { return false; } }
        return true;
    };

    // ---------------- scene traversal ----------------
    const nameOf = (o) => (o.name ? o.name : o.type || "Object3D");
    const pathOf = (o) => { const parts = []; for (let p = o; p; p = p.parent) { parts.push(nameOf(p)); } return parts.reverse().join("/"); };
    const worldVisible = (o) => { for (let p = o; p; p = p.parent) { if (p.visible === false) { return false; } } return true; };
    const triOf = (g, o) => {
        if (!g || !g.attributes || !g.attributes.position) { return { each: null, calls: 1 }; }
        const total = g.index ? g.index.count : g.attributes.position.count;
        const dr = g.drawRange || { start: 0, count: Infinity };
        const limit = (n) => Math.max(0, Math.min(total - (dr.start || 0), Number.isFinite(dr.count) ? dr.count : Infinity, n === undefined ? Infinity : n));
        if (Array.isArray(o.material) && g.groups && g.groups.length) {
            let t = 0, calls = 0;
            for (const grp of g.groups) { const mt = o.material[grp.materialIndex]; if (mt && mt.visible !== false) { t += limit(grp.count) / 3; calls += 1; } }
            return { each: t, calls };
        }
        return { each: limit() / 3, calls: 1 };
    };
    const renderables = [], groups = [], lights = [];
    const agg = { renderables: 0, visible: 0, likelyDrawnMain: 0, estCallsMain: 0, estTrianglesMain: 0, castShadowVisible: 0, estShadowCasterTriangles: 0, culledByFrustum: 0 };
    let walked = 0;
    safe("scene traversal", () => {
        scene.traverse((o) => {
            walked += 1;
            if (renderables.length >= maxObjects) { out.truncated = true; return; }
            if (o.isLight) {
                lights.push({ p: pathOf(o), ty: o.type, v: o.visible, wv: worldVisible(o), cs: o.castShadow === true, intensity: r5(o.intensity),
                    shadow: o.shadow ? { mapSize: o.shadow.mapSize ? [o.shadow.mapSize.x, o.shadow.mapSize.y] : null,
                        cam: o.shadow.camera ? prim(o.shadow.camera, ["left", "right", "top", "bottom", "near", "far"]) : null } : null });
                return;
            }
            const renderable = o.isMesh || o.isLine || o.isPoints || o.isSprite;
            if (!renderable) {
                if (groups.length < 400) { groups.push({ p: pathOf(o), ty: o.type, v: o.visible !== false, ch: o.children ? o.children.length : 0 }); }
                return;
            }
            const g = o.geometry || null;
            const tr = triOf(g, o);
            const inst = o.isInstancedMesh ? o.count : 1;
            const wv = worldVisible(o);
            const mat = Array.isArray(o.material) ? o.material[0] : o.material;
            const matVisible = Array.isArray(o.material) ? o.material.some((m) => m && m.visible !== false) : !(mat && mat.visible === false);
            const e = o.matrixWorld ? o.matrixWorld.elements : null;
            let fr = null;
            if (e && g && g.boundingSphere && planes) {
                const c = g.boundingSphere.center;
                const wx = e[0] * c.x + e[4] * c.y + e[8] * c.z + e[12], wy = e[1] * c.x + e[5] * c.y + e[9] * c.z + e[13], wz = e[2] * c.x + e[6] * c.y + e[10] * c.z + e[14];
                const sc = Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10]));
                fr = sphereInFrustum(wx, wy, wz, g.boundingSphere.radius * sc);
            }
            const layersOk = camera && camera.layers && o.layers ? (camera.layers.mask & o.layers.mask) !== 0 : true;
            const tris = o.isSprite ? 2 : ((o.isLine || o.isPoints) ? 0 : tr.each);
            const callsEst = o.isInstancedMesh && inst === 0 ? 0 : tr.calls;
            const drawn = wv && matVisible && layersOk && (o.frustumCulled === false || fr !== false) && !(o.isInstancedMesh && inst === 0);
            const trisTotal = tris === null ? null : tris * (o.isInstancedMesh ? inst : 1);
            if (wv && o.castShadow === true) { agg.castShadowVisible += 1; if (trisTotal) { agg.estShadowCasterTriangles += trisTotal; } }
            agg.renderables += 1;
            if (wv) { agg.visible += 1; }
            if (wv && fr === false && o.frustumCulled !== false) { agg.culledByFrustum += 1; }
            if (drawn) { agg.likelyDrawnMain += 1; agg.estCallsMain += callsEst; if (trisTotal) { agg.estTrianglesMain += trisTotal; } }
            renderables.push({
                p: pathOf(o), n: nameOf(o), ty: o.type, id: o.uuid, v: o.visible !== false, wv, drawn,
                gt: g ? g.type : null, gid: g ? g.uuid : null, tr: tris, in: o.isInstancedMesh ? inst : null,
                mt: mat ? (mat.name || mat.type) : null, mid: mat ? mat.uuid : null, mc: Array.isArray(o.material) ? o.material.length : 1, mv: matVisible,
                cs: o.castShadow === true, rs: o.receiveShadow === true, fc: o.frustumCulled !== false, ro: o.renderOrder, lm: o.layers ? o.layers.mask : null,
                pos: e ? [r5(e[12]), r5(e[13]), r5(e[14])] : null, fr, calls: callsEst, tri: trisTotal
            });
        });
    });
    out.aggregate = agg; out.walked = walked; out.renderables = renderables; out.groups = groups; out.lights = lights;
    out.note = "aggregate.est* count the MAIN pass only (visible, material visible, camera layers, bounding sphere inside the camera frustum); renderer.info also includes the shadow-map pass.";

    // ---------------- game state (pure getters) ----------------
    out.game = safe("game", () => {
        if (!game) { return null; }
        const turn = game.turn || null, cue = game.cue || null, aim = game.aim || null, bih = game.ballInHand || null, adapter = game.net || null;
        return {
            isNetworkMatch: game.isNetworkMatch, gameOver: game.rules ? game.rules.gameOver : null,
            turn: turn ? { state: safe("turn.getState", () => turn.getState()), canAim: safe("turn.canAim", () => turn.canAim()), ballsMoving: safe("turn.isBallsMoving", () => turn.isBallsMoving()) } : null,
            ballInHand: bih ? { active: bih.active, previewVisible: bih.preview ? bih.preview.visible : null } : null,
            cue: cue ? { visible: cue.visible, groupVisible: cue.group ? cue.group.visible : null, stroking: safe("cue.isStroking", () => cue.isStroking()), phase: cue.phase } : null,
            aim: aim ? { visible: aim.visible, groupVisible: aim.group ? aim.group.visible : null, line: aim.line ? aim.line.visible : null, ghost: aim.ghost ? aim.ghost.visible : null,
                contactRing: aim.contactRing ? aim.contactRing.visible : null, objectLine: aim.objectLine ? aim.objectLine.visible : null } : null,
            adapter: adapter ? prim(adapter, ["matchId", "currentPlayerId", "localPlayerId", "playerId", "userId", "seat", "mySeat", "isMyTurn", "connected"]) : null
        };
    });

    // ---------------- venue decor classes ----------------
    out.decor = safe("table.decor", () => {
        const t = pool.table, d = t && t.decor;
        if (!d) { return null; }
        const r = { fullCount: t._decorFullCount ? JSON.parse(JSON.stringify(t._decorFullCount)) : null, classes: {} };
        for (const k of Object.keys(d)) {
            const list = Array.isArray(d[k]) ? d[k] : [];
            r.classes[k] = { total: list.length, visible: list.filter((m) => m.visible !== false).length, instances: list.map((m) => (m.isInstancedMesh ? m.count : null)),
                material: list.length && list[0].material ? (list[0].material.name || list[0].material.type) : null };
        }
        return r;
    });

    // ---------------- timing evidence observable without production changes ----------------
    out.timing = safe("timing", () => {
        const o = performance.timeOrigin;
        const res = performance.getEntriesByType("resource").filter((r) => /\.js(\?|$)/.test(r.name)).slice(0, 40)
            .map((r) => ({ name: r.name.split("/").pop().split("?")[0], responseEndAbs: r2(o + r.responseEnd), duration: r2(r.duration) }));
        function r2(v) { return typeof v === "number" ? Math.round(v * 100) / 100 : null; }
        const nav = performance.getEntriesByType("navigation")[0];
        const cp = window.__cp633 || null;
        const evs = cp && cp.socket && Array.isArray(cp.socket.events) ? cp.socket.events.filter((e) => /paidGame:started|pool:syncState|matchmaking:/.test(JSON.stringify(e))).slice(-30) : null;
        return { scriptResources: res, domContentLoadedAbs: nav ? r2(o + nav.domContentLoadedEventEnd) : null, loadEventAbs: nav ? r2(o + nav.loadEventEnd) : null,
            observerSocketEvents: evs, observerAttached: cp && cp.socket ? cp.socket.attached : null, poolGamePresent: Boolean(game), poolNetworkSocketConnected: net && net.socket ? Boolean(net.socket.connected) : null };
    });

    out.ok = renderables.length > 0;
    if (!out.ok) { note("no renderable objects found in the scene"); }
    return out;
}

/** Node side. Never throws. One entry per call, always recorded (ok=false with the reason when the page could not be censused). */
async function cp637TakeCensus(phaseId, label, page) {
    const entry = { phase: phaseId, page: label, tag: `${phaseId}-pre-window`, requestedAt: cp636Stamp(), receivedAt: null, ok: false, error: null, data: null };
    cp637State.census.push(entry);
    try {
        entry.data = await bounded(label, "cp637Census", () => page.evaluate(cp637CensusPage, { maxObjects: 2500 }), 30_000);
        entry.ok = Boolean(entry.data && entry.data.ok);
    } catch (error) {
        entry.error = `${error.name}: ${String(error.message).slice(0, 200)}`;
    }
    entry.receivedAt = cp636Stamp();
    const d = entry.data;
    console.log("[CP637 CENSUS] " + JSON.stringify({ phase: phaseId, page: label, ok: entry.ok, requestedAtAbs: entry.requestedAt.absMs, receivedAtAbs: entry.receivedAt.absMs,
        renderables: d && d.aggregate ? d.aggregate.renderables : null, drawnMain: d && d.aggregate ? d.aggregate.likelyDrawnMain : null,
        infoCalls: d && d.renderer && d.renderer.info ? d.renderer.info.calls : null, infoTriangles: d && d.renderer && d.renderer.info ? d.renderer.info.triangles : null,
        env: d && d.venue ? d.venue.environmentId : null, unavailable: d && d.unavailable ? d.unavailable.length : null, error: entry.error }));
    return entry;
}

/**
 * One phase: warm-up (plain sleep, NO page calls) -> passive scene census of every rendering page (CP637-D2; outside the window)
 * -> IDLE anchors -> window [w0, w1) (plain sleep, NO page calls) -> IDLE anchors.
 * `labels` records which rendering pages exist in this phase.
 */
async function cp637Window(id, pages, warmupMs) {
    const labels = Object.keys(pages).filter((k) => k !== "IDLE");
    const rec = { id, labels, warmupMs, windowMs: CP637.windowMs, warmupStartAbs: nowAbs(),
        w0: null, w1: null, w0Node: null, w1Node: null, anchorsBefore: null, anchorsAfter: null };
    cp637State.phases.push(rec);
    cp637Mark(`${id}-warmup-begin`);
    await sleep(warmupMs);
    for (const label of labels) {
        await cp637TakeCensus(id, label, pages[label]);   // never throws; read-only; before the window starts
    }
    rec.anchorsBefore = await cp636Anchor(pages.IDLE, "IDLE");
    rec.w0 = nowAbs();
    rec.w0Node = cp636NodeAnchor();
    cp637Mark(`${id}-window-begin`);
    await sleep(CP637.windowMs);
    rec.w1 = nowAbs();
    rec.w1Node = cp636NodeAnchor();
    cp637Mark(`${id}-window-end`);
    rec.anchorsAfter = await cp636Anchor(pages.IDLE, "IDLE");
    return rec;
}

/** The lifecycle invariants, checked outside any window. Throws (via cp637Gate) on the first violation. */
async function cp637CheckState(name, pageA) {
    const ref = cp637State.ref;
    const s = await snapshot(pageA, "A");
    cp637Gate(`${name}:A-match-unchanged`,
        s.adapterMatchId === ref.adapterMatchId && s.currentPlayerId === ref.currentPlayerId &&
        s.gameOver === false && s.pool3dRunning === true && s.isNetworkMatch === true,
        { ref, now: { adapterMatchId: s.adapterMatchId, currentPlayerId: s.currentPlayerId, gameOver: s.gameOver, pool3dRunning: s.pool3dRunning } });
    cp637Gate(`${name}:no-away-or-adverse-broadcast`,
        cp637State.adverseEvents.length === 0 && cp637State.awayEvents.length === 0,
        { adverse: cp637State.adverseEvents.slice(0, 3), away: cp637State.awayEvents.slice(0, 3) });
    const cur = cp637CurrentBSocket();
    cp637Gate(`${name}:player-B-seat-socket-connected`, Boolean(cur && cur.connected), { socketId: cur ? cur.id : null });
    return s;
}
const CP636_EXPORT_DIR = process.env.CP636_EXPORT_DIR || null;

function cp636Hr() {
    return process.hrtime.bigint();
}

/** Bracketed anchor samples for one page. Never throws. */
async function cp636Anchor(page, label, samples = 7) {
    const out = [];
    for (let i = 0; i < samples; i++) {
        try {
            const h0 = cp636Hr();
            const p = await page.evaluate(() => ({
                perfNow: performance.now(),
                timeOrigin: performance.timeOrigin,
                dateNow: Date.now()
            }));
            const h1 = cp636Hr();
            out.push({
                hrBeforeNs: h0.toString(), hrAfterNs: h1.toString(),
                rttNs: (h1 - h0).toString(),
                page: p
            });
        } catch (error) {
            out.push({ error: `${error.name}: ${error.message}` });
        }
    }
    const good = out.filter((s) => !s.error);
    good.sort((a, b) => Number(BigInt(a.rttNs) - BigInt(b.rttNs)));
    const best = good[0] || null;
    return {
        label, samples: out, best,
        // QPC ns at the moment the page read performance.now() (estimate):
        bestMidpointQpcNs: best
            ? ((BigInt(best.hrBeforeNs) + BigInt(best.hrAfterNs)) / 2n).toString()
            : null,
        uncertaintyNs: best ? (BigInt(best.rttNs) / 2n).toString() : null
    };
}

function cp636NodeAnchor() {
    return {
        hrNs: cp636Hr().toString(),
        perfNow: performance.now(),
        timeOrigin: performance.timeOrigin,
        dateNow: Date.now(),
        utc: new Date().toISOString()
    };
}

/**
 * Writes the structured export beside (not instead of) the console
 * output. The file is created with the 'wx' flag: an existing file is
 * never overwritten. Never throws.
 */
async function cp636WriteExport(payload) {
    if (!CP636_EXPORT_DIR || !CP636_RUN_ID) {
        console.log("[CP636 EXPORT] skipped: CP636_EXPORT_DIR / CP636_RUN_ID not set");
        return;
    }
    try {
        const fs = await import("node:fs");
        const path = await import("node:path");
        const file = path.join(CP636_EXPORT_DIR,
            `cp636-timing-${CP636_RUN_ID}.json`);
        fs.writeFileSync(file, JSON.stringify(payload), { flag: "wx" });
        console.log(`[CP636 EXPORT] wrote ${file} (${fs.statSync(file).size} bytes)`);
    } catch (error) {
        console.log(`[CP636 EXPORT FAILED] ${error.name}: ${error.message}`);
    }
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
    for (const [who, st] of [["A", liveA]]) {   // B is a socket client: no page, nothing to inspect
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
// CP633-B GAME-LOOP PHASE WRAPPERS (page side; installed by the
// test via page.evaluate AFTER the gameplay handoff and BEFORE the
// observation window; restored in finally on every path)
// ============================================================
//
// Targets - each verified against the repository source:
//
//   pool3d._tick                 own property (bound in the Pool3D
//                                constructor; Pool3D.js _tick at
//                                ~718-741). rAF re-reads this._tick
//                                every frame, so the wrapper is what
//                                rAF calls from the next frame on.
//   poolGame.step                prototype method GameplayScene.step
//                                (GameplayScene.js:3114), called as
//                                this.physics.step(delta) by _tick.
//   poolGame.physicsWorld.step   prototype method PhysicsWorld3D.step
//                                (PhysicsWorld3D.js:615), called as
//                                this.physicsWorld.step(...) by step.
//   poolGame.physicsWorld.world.step
//                                Rapier World.prototype.step
//                                (rapier3d-compat 0.20.0), called as
//                                this.world.step() per substep.
//   poolGame.pockets.updateAnimation
//                                prototype method
//                                PocketController.updateAnimation
//                                (PocketController.js:288), the only
//                                per-frame animation update (no
//                                THREE.AnimationMixer in src/).
//   pool3d.renderer.render       own property (three r185,
//                                three.module.js:17603).
//   pool3d.scene.updateMatrixWorld
//                                Object3D.prototype method, called by
//                                render() (three.module.js:17629).
//   pool3d.renderer.shadowMap.render
//                                own property of WebGLShadowMap,
//                                called by render() (:17702).
//
// Every wrapper is `function () { const t0 = now(); try { return
// orig.apply(this, arguments); } finally { record } }` - same this,
// same arguments, same return value, same thrown error, same order.
// An own property's descriptor is saved and restored exactly; an
// inherited method is shadowed by an own property that teardown
// deletes. If a wrapped property no longer holds our wrapper at
// teardown, it is left untouched and reported.

function cp633bInstall(opts) {

    if (window.__cp633b) {
        return { ok: false, reason: "already installed" };
    }

    const now = () => performance.now();
    const origin = performance.timeOrigin;

    // Row layout of the per-frame ring buffer (Float64Array, no
    // per-frame allocation). NaN = not recorded in that frame.
    const F = { tickStartAbs: 0, tickDur: 1, game: 2, phys: 3,
        world: 4, worldN: 5, anim: 6, render: 7, renderN: 8,
        umw: 9, shadow: 10, calls: 11, tris: 12, geoms: 13,
        texs: 14, progs: 15 };
    const NF = 16;
    const cap = opts.frameCap;
    const buf = new Float64Array(cap * NF);
    buf.fill(NaN);

    const st = {
        installedAt: origin + now(), active: true, written: 0,
        cap, nf: NF, fields: F, buf, targets: [], unavailable: [],
        // CP633-B review: which wrappers were actually installed.
        // A phase whose wrapper is not installed is recorded as NaN
        // (unavailable), never as 0.
        installed: { tick: false, game: false, phys: false, world: false,
            anim: false, render: false, umw: false, shadow: false },
        outOfTick: { game: 0, render: 0, umw: 0, shadow: 0 },
        umwOutsideRender: 0, shadowOutsideRender: 0,
        overheadPairMs: null, restore: null
    };

    // Published BEFORE any wrapper is installed, so cp633bRestore()
    // can find and undo every wrapper even if installation fails
    // part-way through.
    Object.defineProperty(window, "__cp633b", { value: st,
        writable: false, configurable: true, enumerable: false });

    // ---- per-frame accumulators (scalars; reset each tick) ----
    let inTick = false;
    let renderDepth = 0;
    let aGame = 0, aPhys = 0, aWorld = 0, aWorldN = 0, aAnim = 0;
    let aRender = 0, aRenderN = 0, aUmw = 0, aShadow = 0;
    let sCalls = NaN, sTris = NaN, sGeoms = NaN, sTexs = NaN, sProgs = NaN;

    const pool = window.pool3d || null;
    const game = window.poolGame || null;
    const renderer = pool ? pool.renderer : null;

    // Returns true only when the wrapper is actually in place.
    const wrap = (label, obj, prop, make) => {
        try {
            if (!obj) {
                st.unavailable.push(`${label}: target object missing`);
                return false;
            }
            const orig = obj[prop];
            if (typeof orig !== "function") {
                st.unavailable.push(`${label}: not a function`);
                return false;
            }
            const ownDesc = Object.getOwnPropertyDescriptor(obj, prop) || null;
            if (ownDesc && (!ownDesc.configurable || !("value" in ownDesc))) {
                st.unavailable.push(`${label}: own property is ` +
                    "non-configurable or an accessor - not wrapped");
                return false;
            }
            const wrapper = make(orig);
            Object.defineProperty(obj, prop, { value: wrapper, writable: true,
                configurable: true,
                enumerable: ownDesc ? ownDesc.enumerable : false });
            st.targets.push({ label, obj, prop, orig, wrapper, ownDesc,
                wasOwn: Boolean(ownDesc) });
            return obj[prop] === wrapper;
        } catch (e) {
            st.unavailable.push(`${label}: install failed - ${String(e && e.message)}`);
            return false;
        }
    };

    const timed = (onDone) => (orig) => function () {
        if (!st.active) {
            return orig.apply(this, arguments);
        }
        const t0 = now();
        try {
            return orig.apply(this, arguments);
        } finally {
            onDone(now() - t0);
        }
    };

    // ---- _tick: frame boundary ----
    st.installed.tick = wrap("Pool3D._tick", pool, "_tick", (orig) => function () {
        if (!st.active) {
            return orig.apply(this, arguments);
        }
        aGame = 0; aPhys = 0; aWorld = 0; aWorldN = 0; aAnim = 0;
        aRender = 0; aRenderN = 0; aUmw = 0; aShadow = 0;
        sCalls = NaN; sTris = NaN; sGeoms = NaN; sTexs = NaN; sProgs = NaN;
        inTick = true;
        const t0 = now();
        try {
            return orig.apply(this, arguments);
        } finally {
            const t1 = now();
            inTick = false;
            const i = (st.written % cap) * NF;
            buf[i + F.tickStartAbs] = origin + t0;
            buf[i + F.tickDur] = t1 - t0;
            // CP633-B review: NaN for a phase whose wrapper is not
            // installed; the measured value (including a genuine 0
            // when the method was not called) when it is.
            const I = st.installed;
            buf[i + F.game] = I.game ? aGame : NaN;
            buf[i + F.phys] = I.phys ? aPhys : NaN;
            buf[i + F.world] = I.world ? aWorld : NaN;
            buf[i + F.worldN] = I.world ? aWorldN : NaN;
            buf[i + F.anim] = I.anim ? aAnim : NaN;
            buf[i + F.render] = I.render ? aRender : NaN;
            buf[i + F.renderN] = I.render ? aRenderN : NaN;
            buf[i + F.umw] = I.umw ? aUmw : NaN;
            buf[i + F.shadow] = I.shadow ? aShadow : NaN;
            buf[i + F.calls] = sCalls;
            buf[i + F.tris] = sTris;
            buf[i + F.geoms] = sGeoms;
            buf[i + F.texs] = sTexs;
            buf[i + F.progs] = sProgs;
            st.written += 1;
        }
    });

    st.installed.game = wrap("GameplayScene.step", game, "step", timed((d) => {
        if (inTick) { aGame += d; } else { st.outOfTick.game += 1; }
    }));

    st.installed.phys = wrap("PhysicsWorld3D.step",
        game ? game.physicsWorld : null, "step",
        timed((d) => { if (inTick) { aPhys += d; } }));

    st.installed.world = wrap("RAPIER.World.step",
        game && game.physicsWorld ? game.physicsWorld.world : null, "step",
        timed((d) => { if (inTick) { aWorld += d; aWorldN += 1; } }));

    st.installed.anim = wrap("PocketController.updateAnimation",
        game ? game.pockets : null,
        "updateAnimation", timed((d) => { if (inTick) { aAnim += d; } }));

    // render: depth-tracked so scene/shadow time is attributed to it.
    st.installed.render = wrap("WebGLRenderer.render", renderer, "render",
        (orig) => function () {
        if (!st.active) {
            return orig.apply(this, arguments);
        }
        renderDepth += 1;
        const t0 = now();
        try {
            return orig.apply(this, arguments);
        } finally {
            const d = now() - t0;
            renderDepth -= 1;
            if (inTick) {
                aRender += d;
                aRenderN += 1;
                const info = renderer.info || null;
                if (info && info.render && info.memory) {
                    sCalls = info.render.calls;
                    sTris = info.render.triangles;
                    sGeoms = info.memory.geometries;
                    sTexs = info.memory.textures;
                    sProgs = Array.isArray(info.programs)
                        ? info.programs.length : NaN;
                }
            } else {
                st.outOfTick.render += 1;
            }
        }
    });

    st.installed.umw = wrap("Scene.updateMatrixWorld", pool ? pool.scene : null,
        "updateMatrixWorld", timed((d) => {
            if (!inTick) { st.outOfTick.umw += 1; return; }
            if (renderDepth > 0) { aUmw += d; } else { st.umwOutsideRender += 1; }
        }));

    st.installed.shadow = wrap("WebGLShadowMap.render",
        renderer ? renderer.shadowMap : null,
        "render", timed((d) => {
            if (!inTick) { st.outOfTick.shadow += 1; return; }
            if (renderDepth > 0) { aShadow += d; } else { st.shadowOutsideRender += 1; }
        }));

    // ---- overhead calibration: cost of one now() pair ----
    try {
        const N = 5000;
        let sink = 0;
        const c0 = now();
        for (let k = 0; k < N; k += 1) {
            const a = now();
            sink += now() - a;
        }
        st.overheadPairMs = (now() - c0) / N;
        st._sink = sink;
    } catch (e) {
        st.unavailable.push("overhead calibration failed");
    }

    return { ok: true, installed: { ...st.installed },
        wrapped: st.targets.map((t) =>
        `${t.label}${t.wasOwn ? " (own)" : " (inherited)"}`),
        unavailable: st.unavailable.slice(),
        overheadPairMs: st.overheadPairMs };

}

/** Page side: copy the frame ring buffer out. Read-only. */
function cp633bRead() {
    const st = window.__cp633b || null;
    if (!st) {
        return { present: false };
    }
    const rows = Math.min(st.written, st.cap);
    return {
        present: true, installedAt: st.installedAt, written: st.written,
        cap: st.cap, nf: st.nf, fields: st.fields,
        flat: Array.from(st.buf.subarray(0, rows * st.nf)),
        outOfTick: { ...st.outOfTick },
        umwOutsideRender: st.umwOutsideRender,
        shadowOutsideRender: st.shadowOutsideRender,
        unavailable: st.unavailable.slice(),
        installed: { ...st.installed },
        overheadPairMs: st.overheadPairMs,
        targets: st.targets.map((t) => t.label)
    };
}

/**
 * Page side: restore every wrapped method, in reverse order. A
 * property that no longer holds our wrapper is left untouched and
 * reported. Afterwards, any lingering reference to a wrapper (a
 * pending rAF) passes straight through to the original.
 */
function cp633bRestore() {
    const st = window.__cp633b || null;
    if (!st) {
        return { present: false };
    }
    st.active = false;
    const out = [];
    for (const t of st.targets.slice().reverse()) {
        try {
            const cur = Object.getOwnPropertyDescriptor(t.obj, t.prop);
            if (!cur || cur.value !== t.wrapper) {
                out.push(`${t.label}: REPLACED by other code - left untouched`);
                continue;
            }
            if (t.wasOwn) {
                Object.defineProperty(t.obj, t.prop, t.ownDesc);
            } else {
                delete t.obj[t.prop];
            }
            out.push(`${t.label}: ` + (t.obj[t.prop] === t.orig
                ? "restored" : "RESTORE MISMATCH"));
        } catch (e) {
            out.push(`${t.label}: restore failed - ${String(e && e.message)}`);
        }
    }
    st.restore = out;
    return { present: true, results: out };
}

// ============================================================
// PURE HELPERS (unit-tested below)
// ============================================================

/** Nearest-rank percentile (p in (0,100]); null if no data. */
function percentile(values, p) {
    const v = (Array.isArray(values) ? values : []).filter((x) =>
        typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
    if (v.length === 0 || !(p > 0) || p > 100) {
        return null;
    }
    return v[Math.ceil((p / 100) * v.length) - 1];
}

/** { n, median, p95, max, total } over finite numbers. */
function aggregate(values) {
    const v = (Array.isArray(values) ? values : []).filter((x) =>
        typeof x === "number" && Number.isFinite(x));
    return {
        n: v.length,
        median: median(v),
        p95: percentile(v, 95),
        max: v.length ? Math.max(...v) : null,
        total: v.length ? v.reduce((a, b) => a + b, 0) : null
    };
}

function aggLine(title, values) {
    const a = aggregate(values);
    return `${title}: n=${a.n} median=${fmt(a.median)} ` +
        `p95=${fmt(a.p95)} max=${fmt(a.max)} total=${fmt(a.total)}`;
}

/**
 * Mirrors the page-side commit rule (CP633-B review): an installed
 * phase records its accumulated value - 0 if the method genuinely
 * was not called - and an uninstalled phase records NaN.
 */
function phaseValue(installed, accumulated) {
    return installed === true ? accumulated : NaN;
}

/** Mirrors the page-side ring write; for tests. */
function ringWrite(ring, row) {
    const i = (ring.written % ring.cap) * ring.nf;
    for (let k = 0; k < ring.nf; k += 1) {
        ring.buf[i + k] = row[k];
    }
    ring.written += 1;
}

/**
 * Decodes a ring buffer copy into rows, oldest first.
 * `flat` holds min(written, cap) rows. Returns { rows, dropped }
 * or { rows: [], dropped: 0, invalid: true } on a shape mismatch.
 */
function decodeRing(flat, cap, nf, written) {
    if (!Array.isArray(flat) && !(flat instanceof Float64Array)) {
        return { rows: [], dropped: 0, invalid: true };
    }
    if (!(cap > 0) || !(nf > 0) || !(written >= 0)) {
        return { rows: [], dropped: 0, invalid: true };
    }
    const n = Math.min(written, cap);
    if (flat.length !== n * nf) {
        return { rows: [], dropped: 0, invalid: true };
    }
    const start = written > cap ? written % cap : 0;
    const rows = [];
    for (let k = 0; k < n; k += 1) {
        const i = ((start + k) % cap) * nf;
        rows.push(Array.prototype.slice.call(flat, i, i + nf));
    }
    return { rows, dropped: Math.max(0, written - cap) };
}

/** Row array -> named frame object (NaN -> null). */
function rowToFrame(row, fields) {
    const f = {};
    for (const [name, idx] of Object.entries(fields)) {
        const v = row[idx];
        f[name] = typeof v === "number" && Number.isFinite(v) ? v : null;
    }
    return f;
}

/**
 * Exclusive ("self") time per phase, without double counting:
 *   tick  = game + render + tickOther
 *   game  = phys + anim + gameOther
 *   phys  = world + physOther
 *   render= umw + shadow + renderOther
 * Each remainder is null if the parent OR any child is missing
 * (null/NaN = wrapper not installed); a genuine measured 0 is a
 * value, not missing. Remainders below
 * 0 (clock granularity / wrapper overhead) are clamped to 0 and
 * counted in `clamped`.
 */
function phaseBreakdown(fr) {
    let clamped = 0;
    const rem = (total, ...parts) => {
        if (!fr || typeof total !== "number" || !Number.isFinite(total) ||
            parts.some((p) => typeof p !== "number" || !Number.isFinite(p))) {
            return null;
        }
        const r = total - parts.reduce((a, b) => a + b, 0);
        if (r < 0) {
            clamped += 1;
            return 0;
        }
        return r;
    };
    const out = {
        tickOther: rem(fr && fr.tickDur, fr && fr.game, fr && fr.render),
        gameOther: rem(fr && fr.game, fr && fr.phys, fr && fr.anim),
        physOther: rem(fr && fr.phys, fr && fr.world),
        renderOther: rem(fr && fr.render, fr && fr.umw, fr && fr.shadow)
    };
    out.clamped = clamped;
    return out;
}

/**
 * CP633-B review: game-loop frames for the window [w0, w1]. Only
 * frames that START inside the window are kept, whole. Counts of
 * the excluded and boundary cases are returned so the report can
 * say exactly what was left out. A frame with no start time is
 * excluded and counted as `noStart`.
 */
function selectWindowFrames(frames, w0, w1) {
    const out = { frames: [], excludedBefore: 0, straddlingStart: 0,
        extendingPastEnd: 0, excludedAfter: 0, noStart: 0 };
    if (typeof w0 !== "number" || typeof w1 !== "number" ||
        !Number.isFinite(w0) || !Number.isFinite(w1)) {
        return out;
    }
    for (const f of Array.isArray(frames) ? frames : []) {
        const s = f ? f.tickStartAbs : null;
        if (typeof s !== "number" || !Number.isFinite(s)) {
            out.noStart += 1;
            continue;
        }
        const end = typeof f.tickDur === "number" && Number.isFinite(f.tickDur)
            ? s + f.tickDur : null;
        if (s < w0) {
            out.excludedBefore += 1;
            if (end !== null && end > w0) {
                out.straddlingStart += 1;
            }
        } else if (s > w1) {
            out.excludedAfter += 1;
        } else {
            out.frames.push(f);
            if (end !== null && end > w1) {
                out.extendingPastEnd += 1;
            }
        }
    }
    return out;
}

/** Differences between consecutive finite, ascending start times. */
function callbackGaps(starts) {
    const v = (Array.isArray(starts) ? starts : []).filter((x) =>
        typeof x === "number" && Number.isFinite(x));
    const out = [];
    for (let i = 1; i < v.length; i += 1) {
        if (v[i] >= v[i - 1]) {
            out.push(v[i] - v[i - 1]);
        }
    }
    return out;
}

// ============================================================
// REPORT (logging only; never throws)
// ============================================================

function printCp633bReport(ctx) {

    try {

        const { w0, w1, observers, phases, cpuStart, cpuEnd,
            cpuStartStamp, cpuEndStamp, install, restore, teardown,
            bodyError } = ctx;
        const windowMs = typeof w0 === "number" && typeof w1 === "number"
            ? w1 - w0 : null;
        const unavailable = [];

        console.log("\n[CP633B WINDOW] " + (windowMs === null
            ? "not reached (no observation window)"
            : `MEASURED start=${fmt(w0)} end=${fmt(w1)} ` +
              `duration=${fmt(windowMs)}ms (no page calls inside it)`));

        console.log("\n[CP633B INSTALL] " + JSON.stringify(install || null));

        for (const pg of ["A", "IDLE"]) {
            const lines = [];
            const ph = phases ? phases[pg] : null;
            const o = observers ? observers[pg] : null;

            // ---- game-loop phases (MEASURED) ----
            let frames = [];
            if (!ph || ph.present !== true) {
                const why = ph ? (ph.readError || "no __cp633b on page")
                    : "not read";
                unavailable.push(`${pg}: phase data unavailable (${why})`);
            } else {
                for (const u of ph.unavailable || []) {
                    unavailable.push(`${pg}: ${u}`);
                }
                const dec = decodeRing(ph.flat, ph.cap, ph.nf, ph.written);
                if (dec.invalid) {
                    unavailable.push(`${pg}: phase buffer shape invalid`);
                }
                const allFrames = dec.rows.map((r) => rowToFrame(r, ph.fields));
                const sel = selectWindowFrames(allFrames, w0, w1);
                frames = sel.frames;
                lines.push(`  MEASURED frames (_tick calls) STARTING inside the window: ` +
                    `n=${frames.length} recorded=${ph.written} ` +
                    `cap=${ph.cap} dropped=${dec.dropped}`);
                lines.push(`  window boundary: frames that STARTED before the window ` +
                    `are EXCLUDED (n=${sel.excludedBefore}, of which ` +
                    `${sel.straddlingStart} were still running at window start); ` +
                    `frames starting inside the window but ending after it are ` +
                    `included as COMPLETE frames that extend past the window end ` +
                    `(n=${sel.extendingPastEnd}); frames starting after the window ` +
                    `are excluded (n=${sel.excludedAfter}). No partial frame is ` +
                    "clipped or counted as a fraction.");
                lines.push(`  wrappers installed: ${JSON.stringify(ph.installed || null)} ` +
                    "(an uninstalled phase is reported with n=0 below, not as 0 ms)");
                const bd = frames.map(phaseBreakdown);
                lines.push("  MEASURED inclusive durations (ms):");
                lines.push("    " + aggLine("tick (_tick total)", frames.map((f) => f.tickDur)));
                lines.push("    " + aggLine("GameplayScene.step", frames.map((f) => f.game)));
                lines.push("    " + aggLine("PhysicsWorld3D.step", frames.map((f) => f.phys)));
                lines.push("    " + aggLine("RAPIER World.step (sum per frame)", frames.map((f) => f.world)));
                lines.push("    " + aggLine("RAPIER World.step calls per frame", frames.map((f) => f.worldN)));
                lines.push("    " + aggLine("PocketController.updateAnimation", frames.map((f) => f.anim)));
                lines.push("    " + aggLine("WebGLRenderer.render (JS wall time, NOT GPU time)", frames.map((f) => f.render)));
                lines.push("    " + aggLine("render calls per frame", frames.map((f) => f.renderN)));
                lines.push("    " + aggLine("Scene.updateMatrixWorld (inside render)", frames.map((f) => f.umw)));
                lines.push("    " + aggLine("WebGLShadowMap.render (inside render)", frames.map((f) => f.shadow)));
                lines.push("  MEASURED exclusive remainders (ms; no double counting):");
                lines.push("    " + aggLine("tick other (tick - game - render)", bd.map((b) => b.tickOther)));
                lines.push("    " + aggLine("game other (game - physics - anim)", bd.map((b) => b.gameOther)));
                lines.push("    " + aggLine("physics other (physics - Rapier)", bd.map((b) => b.physOther)));
                lines.push("    " + aggLine("render other (render - updateMatrixWorld - shadowMap)", bd.map((b) => b.renderOther)));
                lines.push(`    remainders clamped at 0 (clock granularity/overhead): ` +
                    `${bd.reduce((a, b) => a + b.clamped, 0)}`);
                const gapsCb = callbackGaps(frames.map((f) => f.tickStartAbs));
                lines.push("  MEASURED " + aggLine("rAF callback interval (tick start to tick start)", gapsCb));
                lines.push("  MEASURED renderer statistics (WebGLRenderer.info, last render of each frame):");
                lines.push("    " + aggLine("draw calls", frames.map((f) => f.calls)));
                lines.push("    " + aggLine("triangles", frames.map((f) => f.tris)));
                lines.push("    " + aggLine("geometries", frames.map((f) => f.geoms)));
                lines.push("    " + aggLine("textures", frames.map((f) => f.texs)));
                lines.push("    " + aggLine("programs", frames.map((f) => f.progs)));
                lines.push(`  MEASURED out-of-tick calls: ${JSON.stringify(ph.outOfTick)} ` +
                    `updateMatrixWorldOutsideRender=${ph.umwOutsideRender} ` +
                    `shadowMapOutsideRender=${ph.shadowOutsideRender}`);
                const pairs = frames.map((f) => (f.worldN === null ? null
                    : 7 + f.worldN));
                lines.push(`  ESTIMATED instrumentation overhead: one now() pair ` +
                    `= ${fmt(ph.overheadPairMs === null ? null : ph.overheadPairMs * 1000)}us; ` +
                    aggLine("pairs per frame x pair cost (ms)",
                        pairs.map((p) => (p === null || ph.overheadPairMs === null
                            ? null : p * ph.overheadPairMs))));
                if (frames.length === 0) {
                    unavailable.push(`${pg}: no _tick calls in the window` +
                        (pg === "IDLE" ? " (expected: IDLE's loop is stopped)" : ""));
                }
            }

            // ---- passive observers (MEASURED) ----
            if (!o || o.present !== true) {
                unavailable.push(`${pg}: observer data unavailable ` +
                    `(${o ? (o.readError || "no __cp633") : "not read"})`);
            } else {
                if (o.loafType !== "long-animation-frame") {
                    unavailable.push(`${pg}: long-animation-frame ` +
                        (o.loafType ? "unavailable (longtask fallback, no attribution)"
                            : "and longtask unavailable"));
                }
                if (!o.heapSupported) {
                    unavailable.push(`${pg}: performance.memory unavailable`);
                }
                const loaf = windowMs === null ? [] : framesInWindow(o.loaf, w0, w1);
                lines.push(`  MEASURED long frames OVERLAPPING the window: n=${loaf.length} ` +
                    `buffered=${o.loaf.length} dropped=${o.loafDropped} ` +
                    "(durations below are whole frames, including any part " +
                    "outside the window; coverage figures are clipped to the window)");
                lines.push("    " + aggLine("long frame duration", loaf.map((f) => f.d)));
                lines.push("    " + aggLine("long frame blockingDuration", loaf.map((f) => f.b)));
                const top = aggregateScripts(loaf).slice(0, 6);
                lines.push(`    script attribution: at most ${OBS.scriptsPerFrameCap} ` +
                    "scripts RETAINED per frame; totals below cover retained entries only" +
                    (top.length ? "\n" + top.map((t) => `      ${fmt(t.totalMs)}ms ` +
                        `x${t.count}  ${t.key}`).join("\n") : " (none)"));
                const gaps = windowMs === null ? [] : gapsIntersectingWindow(o.hb, w0, w1);
                lines.push(`  MEASURED heartbeat: interval=${o.hbInterval}ms ` +
                    `buffered=${o.hb.length} dropped=${o.hbDropped} ` +
                    "(gaps that cross a window edge are kept whole)");
                lines.push("    " + aggLine("heartbeat gap", gaps.map((g) => g.d)));
                lines.push("    gap counts: " + GAP_MARKS.map((m) =>
                    `>${m}ms=${gaps.filter((g) => g.d > m).length}`).join(" "));

                // ---- overlap (MEASURED coverage; no causation) ----
                const big = gaps.filter((g) => g.d > 250);
                const tickIv = frames.map((f) => ({ s: f.tickStartAbs,
                    e: f.tickStartAbs + f.tickDur }));
                const covTick = big.map((g) => {
                    const c = unionCoverage(g.s, g.e, tickIv);
                    return c === null ? null : (c / g.d) * 100;
                });
                const covLoaf = big.map((g) => {
                    const c = unionCoverage(g.s, g.e, loaf);
                    return c === null ? null : (c / g.d) * 100;
                });
                lines.push(`  MEASURED overlap for heartbeat gaps > 250ms (n=${big.length}):`);
                lines.push("    " + aggLine("% of gap inside _tick calls", covTick));
                lines.push("    " + aggLine("% of gap inside long animation frames", covLoaf));

                const smp = (o.samples || []).filter((s) => windowMs !== null &&
                    s.t >= w0 && s.t <= w1);
                if (o.heapSupported) {
                    lines.push("  MEASURED " + aggLine("usedJSHeapSize MB",
                        smp.map((s) => (s.used === null ? null : s.used / 1e6))));
                    lines.push(`    heap decreases >=${HEAP_DROP_BYTES / 1e6}MB ` +
                        `(possible collections, NOT proof of GC): ` +
                        heapDecreases(smp, HEAP_DROP_BYTES));
                }
                lines.push(`  MEASURED visibility not "visible": ` +
                    `${smp.filter((s) => s.vis !== "visible").length}/${smp.length}` +
                    ` hasFocus false: ${smp.filter((s) => s.focus === false).length}/${smp.length}`);
            }

            console.log(`\n[CP633B ${pg}]\n` + lines.join("\n"));
        }

        // ---- process CPU (MEASURED) ----
        if (cpuStart && cpuEnd) {
            const tS = snapshotTime(cpuStartStamp);
            const tE = snapshotTime(cpuEndStamp);
            const iv = tS !== null && tE !== null ? tE - tS : null;
            const rows = cpuDeltas(cpuStart, cpuEnd, iv);
            console.log("\n[CP633B PROCESS CPU] MEASURED (renderer pids are NOT " +
                "mapped to pages; CPU use is NOT evidence of GPU blocking)" +
                `\n  CPU snapshot interval (midpoint to midpoint): ${fmt(iv)}ms` +
                (iv === null || !(iv > 0) ? " - avgCores UNAVAILABLE" : "") +
                "\n" + rows.map((r) => `  ${r.type} pid=${r.id} ` +
                    `deltaBetweenSnapshots=${fmt(r.delta)}s avgCores=` +
                    `${r.coresAvg === null ? "unavailable" : fmt(r.coresAvg)}` +
                    (r.goneByEnd ? " (gone by end)" : "")).join("\n"));
        } else {
            unavailable.push("process CPU snapshots unavailable " +
                `(start=${Boolean(cpuStart)} end=${Boolean(cpuEnd)})`);
        }

        unavailable.push("GPU execution time per phase: not observable from " +
            "page JavaScript (would need browser tracing, out of scope)");
        unavailable.push("separate Three.js shadow-map GPU cost: only the JS " +
            "time of WebGLShadowMap.render is measured");

        console.log("\n[CP633B UNAVAILABLE]\n" +
            unavailable.map((u) => `  ${u}`).join("\n"));

        console.log("\n[CP633B RESTORE] " + JSON.stringify(restore || null));
        console.log("[CP633B OBSERVER TEARDOWN] " + JSON.stringify(teardown || null));

        console.log("\n[CP633B HYPOTHESIS] (interpretation, not conclusions)\n" +
            "  - A phase with the largest measured time is not thereby " +
            "the cause of the heartbeat gaps.\n" +
            "  - If most of a long heartbeat gap lies OUTSIDE _tick calls " +
            "and outside long animation frames, the waiting happened " +
            "outside the game loop's JavaScript; this run cannot say " +
            "where.\n" +
            "  - WebGLRenderer.render time is main-thread JavaScript time " +
            "(which can include waiting on the browser's GPU channel); " +
            "it is not GPU execution time.\n" +
            "  - Overlap in time is correlation, not causation.");

        console.log("\n[CP633B TEST BODY] " + (bodyError
            ? `exited early with ${bodyError.name}: ` +
              String(bodyError.message).split("\n")[0].slice(0, 400) +
              " - the report above is PARTIAL; the original error is " +
              "rethrown unchanged"
            : "completed without throwing"));

    } catch (reportError) {
        console.log(`[CP633B report FAILED] ${reportError && reportError.message}`);
    }

}

/** One bounded read of the phase buffer. Never throws. */
async function readPhases(page, label) {
    try {
        return await bounded(label, "cp633bRead", () =>
            page.evaluate(cp633bRead));
    } catch (error) {
        return { present: null, readError: `${error.name}: ${error.message}` };
    }
}

/** Bounded restore of all wrappers on a page. Never throws. */
async function restorePhases(page, label) {
    try {
        return await bounded(label, "cp633bRestore", () =>
            page.evaluate(cp633bRestore));
    } catch (error) {
        return { present: null, restoreError: `${error.name}: ${error.message}` };
    }
}

// ============================================================
// PURE UNIT TESTS (no browser, page or database used)
// ============================================================

test.describe("CP633-B arithmetic (pure)", () => {

    test("median and nearest-rank percentile", () => {
        expect(median([5, 1, 3])).toBe(3);
        expect(median([4, 1, 3, 2])).toBe(2.5);
        expect(median([])).toBeNull();
        const v = Array.from({ length: 20 }, (_, i) => i + 1);
        expect(percentile(v, 95)).toBe(19);
        expect(percentile(v, 100)).toBe(20);
        expect(percentile(v, 50)).toBe(10);
        expect(percentile([7], 95)).toBe(7);
        expect(percentile([], 95)).toBeNull();
        expect(percentile([1, 2], 0)).toBeNull();
        expect(percentile([1, 2], 101)).toBeNull();
    });

    test("interval overlap and union coverage", () => {
        expect(intervalOverlap(0, 10, 5, 20)).toBe(5);
        expect(intervalOverlap(0, 10, 10, 20)).toBe(0);
        expect(intervalOverlap(0, null, 0, 1)).toBeNull();
        expect(unionCoverage(0, 100, [{ s: 10, e: 30 }, { s: 20, e: 40 }])).toBe(30);
        expect(unionCoverage(0, 100, [{ s: -5, e: 10 }, { s: 95, e: 200 }])).toBe(15);
        expect(unionCoverage(0, 100, [])).toBe(0);
    });

    test("nested phase accounting has no double counting", () => {
        const fr = { tickDur: 100, game: 30, phys: 20, world: 15,
            anim: 2, render: 60, umw: 5, shadow: 25 };
        const b = phaseBreakdown(fr);
        expect(b.tickOther).toBe(10);
        expect(b.gameOther).toBe(8);
        expect(b.physOther).toBe(5);
        expect(b.renderOther).toBe(30);
        expect(b.clamped).toBe(0);
        // Exclusive parts add back up to the tick.
        expect(b.tickOther + b.gameOther + b.physOther + fr.world +
            fr.anim + b.renderOther + fr.umw + fr.shadow).toBe(fr.tickDur);
        // Child slightly larger than parent: clamped, counted.
        const c = phaseBreakdown({ ...fr, game: 30, phys: 29, anim: 2 });
        expect(c.gameOther).toBe(0);
        expect(c.clamped).toBe(1);
    });

    test("aggregate: n, median, p95, max, total", () => {
        expect(aggregate([1, 2, 3, 4])).toEqual(
            { n: 4, median: 2.5, p95: 4, max: 4, total: 10 });
        expect(aggregate([null, NaN, 5])).toEqual(
            { n: 1, median: 5, p95: 5, max: 5, total: 5 });
        expect(aggregate([])).toEqual(
            { n: 0, median: null, p95: null, max: null, total: null });
    });

    test("callback gaps", () => {
        expect(callbackGaps([0, 16, 33, 1200])).toEqual([16, 17, 1167]);
        expect(callbackGaps([5])).toEqual([]);
        expect(callbackGaps([0, null, 10, NaN, 30])).toEqual([10, 20]);
        expect(callbackGaps([10, 5])).toEqual([]);
        expect(callbackGaps(null)).toEqual([]);
    });

    test("bounded ring buffer: order, drops and shape checks", () => {
        const ring = { cap: 3, nf: 2, written: 0, buf: new Float64Array(6) };
        for (let k = 1; k <= 5; k += 1) {
            ringWrite(ring, [k, k * 10]);
        }
        const d = decodeRing(Array.from(ring.buf), ring.cap, ring.nf,
            ring.written);
        expect(d.rows).toEqual([[3, 30], [4, 40], [5, 50]]);
        expect(d.dropped).toBe(2);
        const small = { cap: 4, nf: 2, written: 0, buf: new Float64Array(8) };
        ringWrite(small, [1, 2]);
        ringWrite(small, [3, 4]);
        const ds = decodeRing(Array.from(small.buf.subarray(0, 4)), 4, 2, 2);
        expect(ds.rows).toEqual([[1, 2], [3, 4]]);
        expect(ds.dropped).toBe(0);
        expect(decodeRing([1, 2, 3], 4, 2, 2).invalid).toBe(true);
    });

    test("unavailable instrumentation is NaN/null, a measured zero stays 0", () => {
        // Commit rule.
        expect(phaseValue(true, 0)).toBe(0);
        expect(phaseValue(true, 3.5)).toBe(3.5);
        expect(Number.isNaN(phaseValue(false, 0))).toBe(true);
        expect(Number.isNaN(phaseValue(undefined, 7))).toBe(true);
        // Through the row decoder: NaN -> null, 0 -> 0.
        const fields = { tickDur: 0, game: 1, phys: 2, world: 3,
            anim: 4, render: 5, umw: 6, shadow: 7 };
        const measuredZeroAnim = rowToFrame(
            [50, 20, 10, 8, phaseValue(true, 0), 25, 2, 3], fields);
        expect(measuredZeroAnim.anim).toBe(0);
        const animUnavailable = rowToFrame(
            [50, 20, 10, 8, phaseValue(false, 0), 25, 2, 3], fields);
        expect(animUnavailable.anim).toBeNull();
        // Measured zero child: remainder is the parent minus the rest.
        expect(phaseBreakdown(measuredZeroAnim).gameOther).toBe(10);
        // Unavailable child: remainder unavailable, NOT the parent.
        expect(phaseBreakdown(animUnavailable).gameOther).toBeNull();
        // Unavailable parent with measured children: unavailable.
        const gameUnavailable = rowToFrame(
            [50, NaN, 10, 8, 0, 25, 2, 3], fields);
        expect(phaseBreakdown(gameUnavailable).gameOther).toBeNull();
        expect(phaseBreakdown(gameUnavailable).tickOther).toBeNull();
        // Unrelated remainders are unaffected.
        expect(phaseBreakdown(gameUnavailable).physOther).toBe(2);
        expect(phaseBreakdown(gameUnavailable).renderOther).toBe(20);
        // Shadow wrapper missing: renderOther unavailable; a shadow
        // pass that genuinely did not run (0) keeps it measurable.
        expect(phaseBreakdown(rowToFrame([50, 20, 10, 8, 0, 25, 2, NaN],
            fields)).renderOther).toBeNull();
        expect(phaseBreakdown(rowToFrame([50, 20, 10, 8, 0, 25, 2, 0],
            fields)).renderOther).toBe(23);
        // aggregate() counts measured zeros but not unavailable values.
        expect(aggregate([0, 0, null]).n).toBe(2);
        expect(aggregate([null, null]).n).toBe(0);
    });

    test("window boundary: only frames starting inside are kept, whole", () => {
        const fr = (s, d) => ({ tickStartAbs: s, tickDur: d });
        const r = selectWindowFrames([
            fr(900, 50),     // before, ended before window
            fr(950, 200),    // before, still running at window start
            fr(1000, 10),    // starts exactly at w0: kept
            fr(1500, 100),   // inside
            fr(1950, 300),   // starts inside, extends past w1: kept whole
            fr(2000, 5),     // starts exactly at w1: kept
            fr(2100, 5),     // after
            { tickStartAbs: null, tickDur: 5 }
        ], 1000, 2000);
        expect(r.frames.map((f) => f.tickStartAbs)).toEqual([1000, 1500, 1950, 2000]);
        expect(r.excludedBefore).toBe(2);
        expect(r.straddlingStart).toBe(1);
        expect(r.extendingPastEnd).toBe(2);
        expect(r.excludedAfter).toBe(1);
        expect(r.noStart).toBe(1);
        // Kept frames are not clipped.
        expect(r.frames[2].tickDur).toBe(300);
        expect(selectWindowFrames([fr(1, 1)], null, 5).frames).toEqual([]);
    });

    test("missing or invalid measurements", () => {
        const b = phaseBreakdown({ tickDur: 50, game: null, render: 20,
            phys: 1, world: 1, anim: 0, umw: NaN, shadow: 1 });
        expect(b.tickOther).toBeNull();
        expect(b.gameOther).toBeNull();
        expect(b.physOther).toBe(0);
        expect(b.renderOther).toBeNull();
        expect(phaseBreakdown(null).tickOther).toBeNull();
        expect(rowToFrame([1, NaN], { a: 0, b: 1 })).toEqual({ a: 1, b: null });
        expect(decodeRing(null, 4, 2, 0).invalid).toBe(true);
        expect(decodeRing([], 0, 2, 0).invalid).toBe(true);
        expect(decodeRing([], 4, 2, 0).rows).toEqual([]);
        expect(snapshotTime({ sentAt: 1, receivedAt: NaN })).toBeNull();
        expect(cpuDeltas([{ id: 1, cpuTime: 1 }], [{ id: 1, cpuTime: 2 }],
            null)[0].coresAvg).toBeNull();
    });

});

// ============================================================
// BROWSER DIAGNOSTIC
// ============================================================

test.describe("CP637 A-B-A experiment (one match: A, then A+B, then A; plus IDLE)", () => {

    test("phase timing, long frames, heartbeat, heap and CPU over a passive window",
        async ({ browser }, testInfo) => {

            test.setTimeout(TEST_TIMEOUT_MS);

            let db = null;

            let contextA = null;
            let contextIdle = null;

            cp636SocketBReset();
            const pages = {};
            const nodeListeners = [];
            const installed = {};

            let browserCdp = null;
            let cpuStart = null;
            let cpuEnd = null;
            let cpuStartStamp = null;
            let cpuEndStamp = null;
            let w0 = null;
            let w1 = null;
            let bodyError = null;
            let reportArmed = false;

            // CP636 export state (see cp636* helpers above).
            const cp636 = {
                runId: CP636_RUN_ID,
                specCopy: "e2e/cp637-aba-experiment.spec.js",
                nodePid: process.pid,
                testStart: null, windowStartNode: null, windowEndNode: null,
                testEnd: null,
                anchorsStart: {}, anchorsEnd: {},
                experiment: cp636ExperimentInfo(browser, testInfo)
            };

            const listen = (page, label) => {
                const add = (event, fn) => {
                    page.on(event, fn);
                    nodeListeners.push({ page, event, fn });
                };
                add("pageerror", (error) => {
                    console.log(`[CP633B ${label} pageerror] ` +
                        String(error && (error.stack || error.message))
                            .slice(0, 400));
                });
                add("crash", () => {
                    console.log(`[CP633B ${label} CRASH] renderer process crashed`);
                });
                add("close", () => {
                    console.log(`[CP633B ${label} close]`);
                });
            };

            try {

                const scratchName = process.env.E2E_SCRATCH_DB;

                expect(
                    typeof scratchName === "string" && scratchName !== "",
                    "E2E_SCRATCH_DB is not set - globalSetup did not run"
                ).toBe(true);

                db = scratchPool(scratchName);

                await seedUser(db, CP633B_USER_A);
                await seedUser(db, CP633B_USER_B);

                contextA = await browser.newContext({ baseURL: BASE_URL });
                contextIdle = await browser.newContext({ baseURL: BASE_URL });

                for (const c of [contextA, contextIdle]) {
                    await c.addInitScript(cp633Observer, OBS);
                }

                pages.A = await contextA.newPage();
                pages.IDLE = await contextIdle.newPage();

                listen(pages.A, "A");
                listen(pages.IDLE, "IDLE");

                // ---- IDLE first, before any match renders (CP624) ----
                await pages.IDLE.goto("/", { waitUntil: "domcontentloaded" });

                const idleEngine = await waitForIdleEngineSettled(pages.IDLE);

                console.log("\n[CP633B IDLE ENGINE] " + JSON.stringify(idleEngine));

                expect(idleEngine.running,
                    "IDLE: engine booted but Pool3D is still running").toBe(false);
                expect(idleEngine.frameHandleClear,
                    "IDLE: Pool3D has a pending animation frame").toBe(true);

                // ---- the real matchmaking path, nothing faked ----
                await Promise.all([
                    signIn(pages.A, CP633B_USER_A),
                    connectSocketPlayerB(CP633B_USER_B)
                ]);

                await pages.A.locator(ROOM).click();

                await expect(
                    pages.A.locator(`${SEARCH} .p3d-lobby__status`)
                ).toContainText("Waiting", { timeout: 30_000 });

                await joinAndReadySocketPlayerB();

                await enteredGameplay(pages.A, "A");
                await waitSocketPlayerBStarted();

                const idleLoop = await readIdleEngineState(
                    pages.IDLE, "idleLoopRecheck");

                expect(idleLoop.running,
                    "IDLE: Pool3D running before observation").toBe(false);
                expect(idleLoop.frameHandleClear,
                    "IDLE: pending animation frame before observation").toBe(true);

                const beforeA = await snapshot(pages.A, "A");
                cp636SocketB.log.snapshotBeforeA = beforeA;
                const beforeB = null;

                assertAlive(beforeA, beforeB, "BEFORE");

                // ---- install the reversible phase wrappers ----
                reportArmed = true;
                for (const label of ["A", "IDLE"]) {
                    try {
                        installed[label] = await bounded(label, "cp633bInstall",
                            () => pages[label].evaluate(cp633bInstall, PHASE));
                    } catch (error) {
                        installed[label] = { ok: false,
                            reason: `${error.name}: ${error.message}` };
                    }
                    console.log(`[CP633B ${label} install] ` +
                        JSON.stringify(installed[label]));
                }

                // ---- process CPU at window start ----
                try {
                    browserCdp = await bounded("BROWSER", "newBrowserCDPSession",
                        () => browser.newBrowserCDPSession());
                    const sentAt = nowAbs();
                    const info = await bounded("BROWSER",
                        "SystemInfo.getProcessInfo#start",
                        () => browserCdp.send("SystemInfo.getProcessInfo"));
                    cpuStartStamp = { sentAt, receivedAt: nowAbs() };
                    cpuStart = (info && info.processInfo) || null;
                } catch (error) {
                    console.log(`[CP633B process CPU start unavailable] ` +
                        `${error.name}: ${error.message}`);
                }

                // ---- CP636: clock anchors BEFORE the passive window ----
                cp636.testStart = cp636NodeAnchor();
                for (const label of ["A", "IDLE"]) {
                    cp636.anchorsStart[label] = await cp636Anchor(pages[label], label);
                }

                // ---- CP637 SEQUENCE: A -> A+B -> A, one match, one recording ----
                cp637State.ref = {
                    adapterMatchId: beforeA.adapterMatchId,
                    currentPlayerId: beforeA.currentPlayerId
                };
                cp636.windowStartNode = cp636NodeAnchor();
                w0 = nowAbs();
                console.log("[CP637] SEQUENCE START");
                cp637Mark("sequence-start");

                // ---- P1: page A only (player B = node socket B1) ----
                await cp637Window("P1", pages, CP637.warmupP1Ms);
                await cp637CheckState("after-P1", pages.A);

                // ---- P2: open page B. Its socket becomes the current owner of B's seat (server: last writer wins). ----
                cp637Mark("P2-open-B-begin");
                cp637Ctx.B = await browser.newContext({ baseURL: BASE_URL });
                await cp637Ctx.B.addInitScript(cp633Observer, OBS);
                pages.B = await cp637Ctx.B.newPage();
                listen(pages.B, "B");
                await cp637SignInRehydrating(pages.B, CP633B_USER_B);
                await enteredGameplay(pages.B, "B");
                const openedB = await snapshot(pages.B, "B");
                cp637Gate("P2-open:B-joined-the-same-match", openedB.adapterMatchId === cp637State.ref.adapterMatchId,
                    { A: cp637State.ref.adapterMatchId, B: openedB.adapterMatchId });
                cp637Gate("P2-open:B-sees-the-same-turn-owner", openedB.currentPlayerId === cp637State.ref.currentPlayerId,
                    { A: cp637State.ref.currentPlayerId, B: openedB.currentPlayerId });
                cp637Gate("P2-open:B-is-in-active-gameplay", openedB.pool3dRunning === true && openedB.isNetworkMatch === true && openedB.gameOver === false,
                    { pool3dRunning: openedB.pool3dRunning, isNetworkMatch: openedB.isNetworkMatch, gameOver: openedB.gameOver });
                try {
                    cp637State.installedB = await bounded("B", "cp633bInstall",
                        () => pages.B.evaluate(cp633bInstall, PHASE));
                } catch (error) {
                    cp637State.installedB = { ok: false, reason: `${error.name}: ${error.message}` };
                }
                installed.B = cp637State.installedB;
                console.log("[CP633B B install] " + JSON.stringify(installed.B));
                cp637Gate("P2-open:B-wrappers-installed", Boolean(installed.B && installed.B.ok !== false), installed.B);
                cp637Mark("P2-open-B-done");
                await cp637CheckState("before-P2", pages.A);

                await cp637Window("P2", pages, CP637.warmupP2Ms);
                await cp637CheckState("after-P2", pages.A);

                // ---- B's page buffers are read BEFORE the page goes away ----
                cp637Mark("P2-read-B-begin");
                cp637State.pageB = {
                    phases: await readPhases(pages.B, "B"),
                    observers: await readObserver(pages.B, "B")
                };
                cp637State.pageB.restore = await restorePhases(pages.B, "B");
                try {
                    cp637State.pageB.teardown = await cp633Teardown(pages.B, "B");
                } catch (error) {
                    cp637State.pageB.teardown = { teardownError: error.message };
                }
                cp637Mark("P2-read-B-done");

                // ---- SEAT HAND-OFF: B2 connects FIRST (becomes the current owner), THEN the B page closes (stale duplicate = no-op) ----
                cp637State.handoff = { b2ConnectBegin: cp636Stamp(), b2Connected: null, pageBCloseBegin: null, pageBClosed: null, settledAt: null };
                cp637Mark("handoff-b2-connect-begin");
                const b2 = await cp637ConnectSocket(CP633B_USER_B, "B2");
                cp637State.handoff.b2Connected = cp636Stamp();
                cp637Mark("handoff-b2-connected");
                await sleep(2_000);
                cp637Gate("handoff:B2-connected-and-no-away-broadcast",
                    b2.socket.connected === true && cp637State.awayEvents.length === 0 && cp637State.adverseEvents.length === 0,
                    { connected: b2.socket.connected, away: cp637State.awayEvents.length, adverse: cp637State.adverseEvents.length });
                cp637State.handoff.pageBCloseBegin = cp636Stamp();
                cp637Mark("handoff-page-B-close-begin");
                await cp637Ctx.B.close();
                cp637Ctx.B = null;
                delete pages.B;
                cp637State.handoff.pageBClosed = cp636Stamp();
                cp637Mark("handoff-page-B-closed");
                await sleep(CP637.handoffSettleMs);
                cp637State.handoff.settledAt = cp636Stamp();
                await cp637CheckState("after-handoff", pages.A);

                // ---- P3: page A only again (player B = node socket B2) ----
                await cp637Window("P3", pages, CP637.warmupP3Ms);
                await cp637CheckState("after-P3", pages.A);

                w1 = nowAbs();
                cp636.windowEndNode = cp636NodeAnchor();
                cp637Mark("sequence-end");
                console.log("[CP637] SEQUENCE END");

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
                    console.log(`[CP633B process CPU end unavailable] ` +
                        `${error.name}: ${error.message}`);
                }

                const afterA = await snapshot(pages.A, "A");
                const afterB = null;

                assertAlive(afterA, afterB, "AFTER");
                expect(afterA.adapterMatchId,
                    "A: match id changed during observation"
                ).toBe(beforeA.adapterMatchId);
                expect(cp636SocketB.socket && cp636SocketB.socket.connected,
                    "B: socket disconnected during observation"
                ).toBe(true);

            } catch (error) {

                bodyError = error;
                throw error;

            } finally {

                const phases = {};
                const observers = {};
                const restore = {};
                const teardown = {};

                // 1. Read buffers (if observation was armed).
                if (reportArmed) {
                    for (const label of ["A", "IDLE"]) {
                        phases[label] = pages[label]
                            ? await readPhases(pages[label], label)
                            : { present: null, readError: "page not available" };
                        try {
                            observers[label] = pages[label]
                                ? await readObserver(pages[label], label)
                                : { present: null, readError: "page not available" };
                        } catch (error) {
                            observers[label] = { present: null,
                                readError: error.message };
                        }
                    }
                }

                // 1a. CP637: page B's buffers were read at the end of P2 (before its page closed). If the run
                //     aborted while B's page was still open, read them now (best effort, never throws).
                if (!cp637State.pageB && pages.B && reportArmed) {
                    try {
                        cp637State.pageB = {
                            partial: true,
                            phases: await readPhases(pages.B, "B"),
                            observers: await readObserver(pages.B, "B")
                        };
                    } catch (error) {
                        cp637State.pageB = { partial: true, readError: String(error && error.message) };
                    }
                }
                if (cp637State.pageB) {
                    phases.B = cp637State.pageB.phases || { present: null, readError: cp637State.pageB.readError || "not read" };
                    observers.B = cp637State.pageB.observers || { present: null, readError: cp637State.pageB.readError || "not read" };
                }

                // 1b. CP636: end anchors + structured export (before the
                //     wrappers are restored; reads only, never throws).
                if (reportArmed) {
                    try {
                        for (const label of ["A", "IDLE"]) {
                            if (pages[label]) {
                                cp636.anchorsEnd[label] =
                                    await cp636Anchor(pages[label], label);
                            }
                        }
                    } catch (error) {
                        cp636.anchorsEndError = String(error && error.message);
                    }
                    cp636.testEnd = cp636NodeAnchor();
                    await cp636WriteExport({
                        schema: "cp636-timing/1",
                        ...cp636,
                        bodyError: bodyError ? String(bodyError.message).slice(0, 500) : null,
                        window: { w0, w1, windowMs: (w0 !== null && w1 !== null) ? w1 - w0 : null,
                            note: "w0/w1 are absolute ms = timeOrigin + performance.now() on Node" },
                        processInfo: { start: cpuStart, end: cpuEnd,
                            startStamp: cpuStartStamp, endStamp: cpuEndStamp,
                            note: "SystemInfo.getProcessInfo: id is the OS pid; renderer pids are NOT mapped to pages" },
                        installed,
                        // Page-side raw data. Absolute ms (timeOrigin + performance.now()).
                        observers,   // hb[], loaf[], samples[]
                        phases,      // flat ring rows + fields (rAF/_tick/phase timing)
                        cp637: cp637State   // phase windows, boundaries, gates, hand-off, socket close evidence
                    });
                }

                // 2. Restore every wrapper, then stop every observer -
                //    on every page that exists, armed or not.
                for (const label of ["A", "IDLE"]) {
                    if (pages[label]) {
                        restore[label] = await restorePhases(pages[label], label);
                        try {
                            teardown[label] = await cp633Teardown(pages[label], label);
                        } catch (error) {
                            teardown[label] = { teardownError: error.message };
                        }
                    }
                }

                // 3. Report, guarded so it cannot replace the error.
                try {
                    if (reportArmed) {
                        printCp633bReport({ w0, w1, observers, phases,
                            cpuStart, cpuEnd, cpuStartStamp, cpuEndStamp,
                            install: installed, restore, teardown, bodyError });
                    } else {
                        console.log("\n[CP633B REPORT] not reached: the test " +
                            "stopped before instrumentation was installed" +
                            (bodyError ? ` (${bodyError.name}: ` +
                                String(bodyError.message).split("\n")[0]
                                    .slice(0, 300) + ")" : "") +
                            "\n[CP633B RESTORE] " + JSON.stringify(restore) +
                            "\n[CP633B OBSERVER TEARDOWN] " + JSON.stringify(teardown));
                    }
                } catch (reportError) {
                    console.log("[CP633B report FAILED] " +
                        (reportError && reportError.message));
                }

                // 4. Browser-level CDP session.
                if (browserCdp) {
                    try {
                        await bounded("BROWSER", "cdpDetach",
                            () => browserCdp.detach(), 5_000);
                    } catch (error) {
                        console.log(`[CP633B browser CDP detach failed] ${error.message}`);
                    }
                }

                // 5. Node-side listeners.
                for (const { page, event, fn } of nodeListeners) {
                    try {
                        page.off(event, fn);
                    } catch (error) {
                        console.log(`[CP633B listener removal failed] ${error.message}`);
                    }
                }

                // 6a. CP636: socket player B, on every path.
                await cp637CloseAll("finally");

                // 6. Contexts; globalTeardown drops the scratch database.
                for (const c of [contextA, cp637Ctx.B, contextIdle]) {
                    if (c) {
                        await c.close().catch(() => {});
                    }
                }

                // 7. Database pool, only if created.
                if (db) {
                    await db.end().catch(() => {});
                }

            }

        });

});
