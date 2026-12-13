import { test, expect } from "@playwright/test";

import bcrypt from "bcryptjs";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// CP293 - ACTUAL RENDER CALL DURATION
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
// That is safe for the invocation CP293 mandates - this spec
// alone, workers: 1, fullyParallel: false - and the queue is
// drained by construction, because the test cannot proceed until
// both of its players have been PAIRED out of it. It should not
// be run in the same invocation as gameplay-shot.spec.js without
// giving one of them a distinct queue key first.
//
// ---- WHAT CP293 CHANGES, AND WHY ----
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
//     e2e/cp293-render-call-duration.spec.js \
//     --workers=1 --trace off
//
// Without that variable the sweeps run and this test will
// correctly declare itself INVALID rather than report
// contaminated numbers.
//
// What this file is: the CP288 gameplay setup, the CP286
// micro-measurement, and a TEMPORARY TIMING WRAPPER around
// pool3d.renderer.render.
//
// CP292 isolated the boundary - suppressing renderer.render took
// ~1150ms down to 2-4ms while suppressing GameplayScene.step
// changed nothing. That says the delay is associated with the
// render call. It does NOT say the call itself spends the time.
//
// So CP293 does the opposite of CP292: nothing is suppressed. The
// real renderer.render executes on every frame and is timed from
// inside, and the question is whether its own duration accounts
// for the interval Node measures around an unrelated evaluate.
//
// No production file is edited. Pool3D.stop() is never called,
// pool3d.running is never assigned, and the wrapper is removed by
// restoring the exact original reference.
//
// Two additions over CP287:
//
//   * a HARD GATE on the required condition before sampling -
//     adapterMatchId set, isNetworkMatch true, pool3dRunning
//     true, gameOver false - so a dead match fails the test
//     instead of producing timings
//   * NO requestAnimationFrame anywhere - CP293 measures with the
//     synchronous micro-evaluate only, in both conditions
//
// DIAGNOSTIC. No production file is touched and no application
// state is mutated: every field below is either rendered DOM or a
// global the application publishes itself.

const BASE_URL = "http://127.0.0.1:5173";

const UNITS_PER_USDT = 1_000_000;

/** PRO. See the queue-key note above. */
const STAKE = 8 * UNITS_PER_USDT;

const ROOM = ".p3d-room--tokyo .p3d-room__play";

const SEARCH = ".p3d-overlay";

// CP293 takes a fixed four measurements per condition, so there
// is no round count to configure.

const CP293_USER_A = Object.freeze({
    username: "cp293_sched_a",
    email: "cp293_sched_a@test.invalid",
    password: "cp293-not-a-real-password",
    balanceUnits: STAKE
});

const CP293_USER_B = Object.freeze({
    username: "cp293_sched_b",
    email: "cp293_sched_b@test.invalid",
    password: "cp293-not-a-real-password",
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
function snapshot(page, overlaySelector) {

    return page.evaluate((scope) => {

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
            canvasCount: document.querySelectorAll("canvas").length
        };

    }, overlaySelector);

}

/**
 * The required condition WITHOUT the render-loop clause.
 *
 * During isolation pool3dRunning is false by design, so including
 * it would invalidate the very condition being measured. What must
 * still hold is that stop() did not disturb the match: identity,
 * network ownership and game-over.
 */
function invalidIgnoringLoop(a, b) {

    for (const [who, st] of [["A", a], ["B", b]]) {

        if (!st.adapterMatchId) {
            return `${who}.adapterMatchId is null`;
        }

        if (st.isNetworkMatch !== true) {
            return `${who}.isNetworkMatch is ${st.isNetworkMatch}`;
        }

        if (st.gameOver !== false) {
            return `${who}.gameOver is ${st.gameOver}`;
        }

    }

    return null;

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

            const s = await snapshot(page, SEARCH);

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
 * TASK 1: the runtime audit, read-only.
 *
 * Nothing is replaced, nothing is called. It reports what is
 * reachable, whether each target is a FUNCTION, whether it lives
 * on the instance or the prototype, and whether _tick() resolves
 * it per frame.
 *
 * ---- THE FINDING THAT CHANGES WHAT THIS EXPERIMENT MEANS ----
 *
 * main3d.js:460 is `pool.physics = gameplay`. So pool3d.physics is
 * the GameplayScene - the same object as window.poolGame - not
 * PhysicsWorld3D. _tick() calls `this.physics.step(delta)`, which
 * is GameplayScene.step (GameplayScene.js:2838).
 *
 * Suppressing it therefore suppresses the WHOLE simulation-and-
 * sync half of the frame: Rapier stepping, mesh synchronisation,
 * replay advancement and whatever else that method drives - not
 * "physics.step" in the PhysicsWorld3D sense. The condition is
 * still worth measuring; it just cannot be read as "Rapier".
 * That is reported, not papered over.
 */
function auditRuntime(page) {

    return page.evaluate(() => {

        const pool = window.pool3d || null;
        const physics = pool ? pool.physics : null;
        const renderer = pool ? pool.renderer : null;

        const describe = (holder, key) => {

            if (!holder) {
                return { present: false };
            }

            const value = holder[key];

            return {
                present: value !== undefined && value !== null,
                isFunction: typeof value === "function",
                ownProperty: Object.prototype.hasOwnProperty.call(
                    holder, key),
                writable: (() => {
                    try {
                        const d = Object.getOwnPropertyDescriptor(
                            holder, key) ||
                            Object.getOwnPropertyDescriptor(
                                Object.getPrototypeOf(holder), key);
                        return d ? d.writable !== false : null;
                    } catch (e) {
                        return null;
                    }
                })(),
                name: typeof value === "function" ? value.name : null
            };

        };

        return {
            pool: Boolean(pool),
            physics: Boolean(physics),
            physicsIsGameplayScene:
                physics !== null && physics === window.poolGame,
            physicsConstructor: physics && physics.constructor
                ? physics.constructor.name : null,
            physicsStep: describe(physics, "step"),
            renderer: Boolean(renderer),
            rendererConstructor: renderer && renderer.constructor
                ? renderer.constructor.name : null,
            rendererRender: describe(renderer, "render"),
            poolRunning: pool && typeof pool.running === "boolean"
                ? pool.running : null
        };

    });

}

/**
 * TASK 3: the timing wrapper. NOT a no-op.
 *
 * The real renderer.render MUST execute - this checkpoint measures
 * the production render path, so the wrapper calls through with
 * apply(this, args) and returns its value, inside try/finally so a
 * throw is still timed and still propagates.
 *
 * ---- WHAT IS RECORDED, AND WHY THE SECOND FIELD MATTERS ----
 *
 * duration          how long the render CALL took
 * sinceLastStartMs  how long since the PREVIOUS call started
 *
 * Those two separate the only two stories that fit CP292's
 * result. If duration is ~1.2s, the call blocks. If duration is a
 * few ms but calls are ~1.2s apart, the call does not block and
 * the interval belongs to whatever schedules frames. The brief's
 * wrapper records the first; the second costs one subtraction and
 * is what makes CASE A and CASE B distinguishable rather than
 * merely nameable.
 *
 * Samples are capped at 32 with shift(), so the array cannot grow
 * without bound. Nothing else in the renderer is touched.
 */
function installRenderProbe(page) {

    return page.evaluate(() => {

        const renderer = window.pool3d.renderer;

        const original = renderer.render;

        window.__cp293 = {
            original,
            own: Object.prototype.hasOwnProperty.call(
                renderer, "render"),
            calls: 0,
            samples: [],
            lastStart: null
        };

        renderer.render = function cp293Timed(...args) {

            const state = window.__cp293;
            const start = performance.now();

            state.calls += 1;

            const since = state.lastStart === null
                ? null
                : start - state.lastStart;

            state.lastStart = start;

            try {

                return state.original.apply(this, args);

            } finally {

                state.samples.push({
                    call: state.calls,
                    duration: performance.now() - start,
                    sinceLastStartMs: since
                });

                if (state.samples.length > 32) {
                    state.samples.shift();
                }

            }

        };

        return {
            installed: renderer.render !== original,
            originalName: original && original.name
                ? original.name : null,
            wasOwnProperty: window.__cp293.own
        };

    });

}

/**
 * Bounded synchronous read of whatever has accumulated.
 *
 * It never waits for a render call. An empty sample set is a
 * reportable result (CASE D), not something to block on.
 */
function readRenderSamples(page) {

    return page.evaluate(() => {

        const state = window.__cp293;

        if (!state) {
            return { present: false };
        }

        const durations = state.samples.map((s) => s.duration);
        const sorted = durations.slice().sort((a, b) => a - b);

        const r1 = (v) =>
            v === null || v === undefined
                ? null
                : Math.round(v * 10) / 10;

        return {
            present: true,
            renderCalls: state.calls,
            samples: state.samples.map((s) => ({
                call: s.call,
                duration: r1(s.duration),
                sinceLastStartMs: r1(s.sinceLastStartMs)
            })),
            renderMin: sorted.length ? r1(sorted[0]) : null,
            renderMedian: sorted.length
                ? r1(sorted[Math.floor(sorted.length / 2)]) : null,
            renderMax: sorted.length
                ? r1(sorted[sorted.length - 1]) : null,
            renderTotal: sorted.length
                ? r1(sorted.reduce((a, b) => a + b, 0)) : null
        };

    });

}

/**
 * Restores the exact original reference.
 *
 * render is a prototype method on WebGLRenderer, so the own
 * property this test created is DELETED rather than overwritten -
 * the object is left with the shape it had, not a copy of the
 * prototype's function shadowing the prototype. Identity is
 * verified and returned; it is never assumed.
 */
function restoreRenderProbe(page) {

    return page.evaluate(() => {

        const state = window.__cp293;

        if (!state) {
            return { restored: null, reason: "no saved reference" };
        }

        const renderer = window.pool3d.renderer;

        if (state.own) {
            renderer.render = state.original;
        } else {
            delete renderer.render;
        }

        const restored = renderer.render === state.original;
        const calls = state.calls;

        delete window.__cp293;

        return { restored, reason: null, calls };

    });

}

/**
 * CP286's measurement, byte-for-byte in semantics. ONE bounded
 * page.evaluate. No rAF, no setTimeout, no setInterval, no
 * listener, no poll, no mouse, no artificial delay.
 */
async function measurePage(page) {

    const nodeStart = performance.now();

    const result = await page.evaluate(() => {

        const pageStart = performance.now();

        let checksum = 0;

        for (let i = 0; i < 20000; i += 1) {
            checksum += i;
        }

        const pageEnd = performance.now();

        return {
            pageWorkMs: pageEnd - pageStart,
            pageNow: pageEnd,
            checksum,
            hidden: document.hidden,
            visibilityState: document.visibilityState,
            hasFocus: document.hasFocus(),
            readyState: document.readyState
        };

    });

    const nodeEnd = performance.now();

    return {
        wallMs: Math.round(nodeEnd - nodeStart),
        pageWorkMs: Math.round(result.pageWorkMs * 1000) / 1000,
        pageNow: Math.round(result.pageNow),
        hidden: result.hidden,
        visibilityState: result.visibilityState,
        hasFocus: result.hasFocus,
        readyState: result.readyState
    };

}



test.describe("CP293 render call duration", () => {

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

                await seedUser(db, CP293_USER_A);
                await seedUser(db, CP293_USER_B);

                contextA = await browser.newContext({
                    baseURL: BASE_URL });

                contextB = await browser.newContext({
                    baseURL: BASE_URL });

                const pageA = await contextA.newPage();
                const pageB = await contextB.newPage();

                await Promise.all([
                    signIn(pageA, CP293_USER_A),
                    signIn(pageB, CP293_USER_B)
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
                // Same browser, its own context, unauthenticated,
                // left alone. main3d.js gates the render loop to
                // VIEW.MATCH, so this page is not rendering - which
                // is precisely what makes it the baseline.
                contextIdle = await browser.newContext({
                    baseURL: BASE_URL });

                const pageIdle = await contextIdle.newPage();

                await pageIdle.goto("/", {
                    waitUntil: "domcontentloaded" });

                const idleState = await measurePage(pageIdle);

                console.log(
                    "\n[CP293 IDLE BASELINE] " +
                    `hidden=${idleState.hidden} ` +
                    `visibility=${idleState.visibilityState} ` +
                    `readyState=${idleState.readyState}`);

                // ---- TASK 8/9: state BEFORE the samples ----
                const beforeA = await snapshot(pageA, SEARCH);
                const beforeB = await snapshot(pageB, SEARCH);

                console.log(
                    "\n[CP293 GAMEPLAY BEFORE]\n" +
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
                    "\n[CP293 RENDER LOOP]\n" +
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

                // ====================================
                // TASK 2: RENDERER RUNTIME AUDIT
                // ====================================
                const auditA = await auditRuntime(pageA);
                const auditB = await auditRuntime(pageB);

                const wrappable = (a) =>
                    a.pool && a.renderer &&
                    a.rendererRender.isFunction &&
                    a.rendererRender.writable !== false;

                console.log(
                    "\n[CP293 RUNTIME AUDIT]\n" +
                    `pool3d           = ${auditA.pool} / ${auditB.pool}\n` +
                    `renderer         = ${auditA.rendererConstructor}\n` +
                    "renderer.render  = " +
                    `fn=${auditA.rendererRender.isFunction} ` +
                    `own=${auditA.rendererRender.ownProperty} ` +
                    `writable=${auditA.rendererRender.writable} ` +
                    `name=${auditA.rendererRender.name}\n` +
                    `wrappable        = ${
                        wrappable(auditA) && wrappable(auditB)}\n` +
                    "dynamic lookup   = true (Pool3D.js:741 " +
                    "`this.renderer.render(this.scene, this.camera)` " +
                    "is a property lookup made every frame)\n" +
                    `pool3dRunning    = ${auditA.poolRunning} / ` +
                    `${auditB.poolRunning}`);

                expect(
                    wrappable(auditA) && wrappable(auditB),
                    "renderer.render is not a writable function on " +
                    "both pages. Audit A=" + JSON.stringify(auditA) +
                    " B=" + JSON.stringify(auditB)
                ).toBe(true);

                // ====================================
                // TASKS 3-8: WRAP, MEASURE, RESTORE
                // ====================================
                //
                // TASK 9: this is a TIMING WRAPPER, not a no-op. The
                // real renderer.render executes on every frame
                // throughout - CP293 measures the production render
                // path, so suppressing it would answer a different
                // question.
                //
                // ---- HOW TIME IS ALLOWED TO PASS ----
                //
                // No setTimeout, no rAF, no polling after the gate.
                // None is needed: at CP292's measured ~1.15s per
                // micro round trip, each micro measurement IS a
                // window during which the page runs frames. Six
                // micros per page therefore yield render samples as
                // a side effect of measuring, and the read at the
                // end takes whatever accumulated. If the browser
                // stalls and nothing accumulates, that is CASE D -
                // the read never waits for a render call.
                const MICROS_PER_PAGE = 6;

                const micro = { a: [], b: [] };
                let samplesA = null;
                let samplesB = null;
                let installA = null;
                let installB = null;
                let restoreA = null;
                let restoreB = null;
                let restoreError = null;

                try {

                    installA = await installRenderProbe(pageA);
                    installB = await installRenderProbe(pageB);

                    // ---- TASK 4: the wrapper must actually run ----
                    const wrapStateA = await snapshot(pageA, SEARCH);
                    const wrapStateB = await snapshot(pageB, SEARCH);

                    const wrapValid =
                        invalidIgnoringLoop(wrapStateA, wrapStateB);

                    console.log(
                        "\n[CP293 WRAPPER INSTALLED]\n" +
                        `A installed=${installA.installed} ` +
                        `original=${installA.originalName} ` +
                        `wasOwnProperty=${installA.wasOwnProperty}\n` +
                        `B installed=${installB.installed} ` +
                        `original=${installB.originalName} ` +
                        `wasOwnProperty=${installB.wasOwnProperty}\n` +
                        `pool3dRunning A=${wrapStateA.pool3dRunning} ` +
                        `B=${wrapStateB.pool3dRunning}\n` +
                        `matchState valid=${wrapValid === null}` +
                        (wrapValid === null ? "" : ` (${wrapValid})`));

                    expect(
                        installA.installed === true &&
                        installB.installed === true,
                        "the timing wrapper was not installed"
                    ).toBe(true);

                    expect(
                        wrapValid,
                        "installing the timing wrapper changed match, " +
                        "network or game-over state"
                    ).toBeNull();

                    expect(
                        wrapStateA.pool3dRunning === true &&
                        wrapStateB.pool3dRunning === true,
                        "the frame loop is not running, so the wrapper " +
                        "would never be invoked"
                    ).toBe(true);

                    // ---- TASK 5/6: measure, per page ----
                    for (let i = 1; i <= MICROS_PER_PAGE; i += 1) {

                        const a = await measurePage(pageA);

                        console.log(
                            `\n[CP293 MICRO A ${i}]\n` +
                            `nodeWallMs=${a.wallMs}\n` +
                            `pageWorkMs=${a.pageWorkMs}`);

                        micro.a.push(a);

                    }

                    samplesA = await readRenderSamples(pageA);

                    for (let i = 1; i <= MICROS_PER_PAGE; i += 1) {

                        const b = await measurePage(pageB);

                        console.log(
                            `\n[CP293 MICRO B ${i}]\n` +
                            `nodeWallMs=${b.wallMs}\n` +
                            `pageWorkMs=${b.pageWorkMs}`);

                        micro.b.push(b);

                    }

                    samplesB = await readRenderSamples(pageB);

                    const report293 = (label, s, rows) => {

                        if (s === null || s.present !== true) {
                            return `\n[CP293 ${label}]\n` +
                                "  no probe state present";
                        }

                        const durations = s.samples
                            .map((x) => x.duration);

                        const gaps = s.samples
                            .map((x) => x.sinceLastStartMs);

                        return `\n[CP293 ${label}]\n` +
                            `renderCalls=${s.renderCalls}\n` +
                            `renderDurations=${
                                JSON.stringify(durations)}\n` +
                            `renderMin=${s.renderMin}\n` +
                            `renderMedian=${s.renderMedian}\n` +
                            `renderMax=${s.renderMax}\n` +
                            `renderTotal=${s.renderTotal}\n` +
                            "sinceLastStartMs=" +
                            `${JSON.stringify(gaps)}\n` +
                            "\n" +
                            "micro nodeWallMs=" +
                            `${JSON.stringify(
                                rows.map((r) => r.wallMs))}\n` +
                            "micro pageWorkMs=" +
                            `${JSON.stringify(
                                rows.map((r) => r.pageWorkMs))}`;

                    };

                    console.log(report293("A", samplesA, micro.a));
                    console.log(report293("B", samplesB, micro.b));

                } finally {

                    // ---- TASK 8: RESTORE, EXACT IDENTITY ----
                    try {

                        restoreA = await restoreRenderProbe(pageA);
                        restoreB = await restoreRenderProbe(pageB);

                        const finA = await snapshot(pageA, SEARCH);
                        const finB = await snapshot(pageB, SEARCH);

                        const finValid = invalidIgnoringLoop(finA, finB);

                        console.log(
                            "\n[CP293 RESTORE]\n" +
                            `A restored=${restoreA.restored} ` +
                            `renderCalls=${restoreA.calls} ` +
                            `pool3dRunning=${finA.pool3dRunning}\n` +
                            `  matchState={adapterMatchId=${
                                Boolean(finA.adapterMatchId)} ` +
                            `isNetworkMatch=${finA.isNetworkMatch} ` +
                            `gameOver=${finA.gameOver} ` +
                            `turnState=${finA.turnState}}\n` +
                            `B restored=${restoreB.restored} ` +
                            `renderCalls=${restoreB.calls} ` +
                            `pool3dRunning=${finB.pool3dRunning}\n` +
                            `  matchState={adapterMatchId=${
                                Boolean(finB.adapterMatchId)} ` +
                            `isNetworkMatch=${finB.isNetworkMatch} ` +
                            `gameOver=${finB.gameOver} ` +
                            `turnState=${finB.turnState}}\n` +
                            `matchState valid=${finValid === null}` +
                            (finValid === null ? "" : ` (${finValid})`));

                        restoreA.running = finA.pool3dRunning;
                        restoreB.running = finB.pool3dRunning;
                        restoreA.valid = finValid;

                    } catch (error) {

                        restoreError = error && error.message
                            ? error.message : String(error);

                        console.log(
                            "\n[CP293 RESTORE]\n" +
                            "FAILED - restoration could not be " +
                            "confirmed. Reporting the failure rather " +
                            "than claiming the wrapper is gone:\n" +
                            `  ${restoreError}`);

                    }

                }

                expect(
                    restoreError,
                    "the restore step itself failed; the timing " +
                    "wrapper may still be installed"
                ).toBeNull();

                expect(
                    restoreA !== null && restoreA.restored === true &&
                    restoreB !== null && restoreB.restored === true,
                    "renderer.render was not restored to the exact " +
                    "original reference on both pages"
                ).toBe(true);

                expect(
                    restoreA.running === true &&
                    restoreB.running === true,
                    "the frame loop is not running at the end"
                ).toBe(true);

                expect(
                    restoreA.valid,
                    "match state did not survive the experiment"
                ).toBeNull();

                // ====================================
                // TASK 10: IDLE CONTROL
                // ====================================
                const idleRows = [];

                for (let i = 1; i <= 2; i += 1) {

                    const m = await measurePage(pageIdle);

                    console.log(
                        `\n[CP293 IDLE ${i}]\n` +
                        `nodeWallMs=${m.wallMs}\n` +
                        `pageWorkMs=${m.pageWorkMs}`);

                    idleRows.push(m);

                }

                // ====================================
                // SUMMARY
                // ====================================
                const w = (rows) =>
                    JSON.stringify(rows.map((r) => r.wallMs));

                const pw = (rows) =>
                    JSON.stringify(rows.map((r) => r.pageWorkMs));

                const dur = (s) =>
                    s && s.present
                        ? JSON.stringify(s.samples.map((x) => x.duration))
                        : "none";

                const mx = (s) =>
                    s && s.present ? s.renderMax : "none";

                console.log(
                    "\n[CP293 SUMMARY]\n" +
                    `A micro wall=${w(micro.a)} work=${pw(micro.a)}\n` +
                    `A renderCalls=${
                        samplesA && samplesA.present
                            ? samplesA.renderCalls : 0} ` +
                    `durations=${dur(samplesA)} max=${mx(samplesA)}\n` +
                    `B micro wall=${w(micro.b)} work=${pw(micro.b)}\n` +
                    `B renderCalls=${
                        samplesB && samplesB.present
                            ? samplesB.renderCalls : 0} ` +
                    `durations=${dur(samplesB)} max=${mx(samplesB)}\n` +
                    `IDLE  micro wall=${w(idleRows)} ` +
                    `work=${pw(idleRows)}`);

                console.log(
                    "\n  The comparison that decides it:\n" +
                    "  micro nodeWallMs ~1.1s AND renderMax ~1.1s\n" +
                    "    -> the render CALL consumed the interval " +
                    "(RENDER CALL BLOCKS)\n" +
                    "  micro nodeWallMs ~1.1s AND renderMax a few ms\n" +
                    "    -> the call is fast; the interval belongs to " +
                    "whatever schedules it\n" +
                    "       (RENDER-CALL SCHEDULING CORRELATION). " +
                    "sinceLastStartMs is the\n" +
                    "       corroborating field: fast calls spaced " +
                    "~1.1s apart say the same thing\n" +
                    "       from the page's own clock.\n" +
                    "  durations both ms and hundreds/thousands\n" +
                    "    -> VARIABLE RENDER-CALL BLOCKING; do not " +
                    "average them\n" +
                    "  renderCalls=0\n" +
                    "    -> INCONCLUSIVE. Nothing may be inferred " +
                    "from an empty sample set,\n" +
                    "       including that rendering is fast.\n" +
                    "  Either way this names no layer inside the " +
                    "call: not Three.js, not\n" +
                    "  WebGL, not the GPU driver. It measures where " +
                    "the wall clock went.");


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
