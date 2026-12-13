import { test, expect } from "@playwright/test";

import bcrypt from "bcryptjs";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// CP294 - WEBGL CONTEXT AND RENDER-WORKLOAD FORENSICS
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
// That is safe for the invocation CP294 mandates - this spec
// alone, workers: 1, fullyParallel: false - and the queue is
// drained by construction, because the test cannot proceed until
// both of its players have been PAIRED out of it. It should not
// be run in the same invocation as gameplay-shot.spec.js without
// giving one of them a distinct queue key first.
//
// ---- WHAT CP294 CHANGES, AND WHY ----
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
//     e2e/cp294-webgl-forensics.spec.js \
//     --workers=1 --trace off
//
// Without that variable the sweeps run and this test will
// correctly declare itself INVALID rather than report
// contaminated numbers.
//
// What this file is: the CP288 gameplay setup, the CP291 micro
// measurement, and READS. Nothing is wrapped, replaced, stopped,
// started or reset.
//
// CP293 closed the arithmetic: renderer.render() costs 2.4-2.8ms
// (max 11.9ms) and returns, while consecutive calls START
// ~2.28-2.37s apart. The multi-second interval is therefore not
// JavaScript execution inside the render call.
//
// So CP294 stops instrumenting the call and asks what the context
// and the workload look like while those gaps happen: is the
// WebGL context still healthy, does the drawing buffer change,
// does the triangle/draw-call count move, and does anything about
// visibility or focus shift alongside.
//
// Not a fix, not an optimisation, and not a cause. Observations
// only, and the reading guide at the end says explicitly which
// conclusions each pattern does NOT license.
//
// Two additions over CP287:
//
//   * a HARD GATE on the required condition before sampling -
//     adapterMatchId set, isNetworkMatch true, pool3dRunning
//     true, gameOver false - so a dead match fails the test
//     instead of producing timings
//   * NO requestAnimationFrame anywhere - CP294 measures with the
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

// CP294 takes a fixed four measurements per condition, so there
// is no round count to configure.

const CP294_USER_A = Object.freeze({
    username: "cp294_sched_a",
    email: "cp294_sched_a@test.invalid",
    password: "cp294-not-a-real-password",
    balanceUnits: STAKE
});

const CP294_USER_B = Object.freeze({
    username: "cp294_sched_b",
    email: "cp294_sched_b@test.invalid",
    password: "cp294-not-a-real-password",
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
 * ============================================================
 * CP294 READ-ONLY WEBGL / WORKLOAD FORENSICS
 * ============================================================
 *
 * CP293 settled the arithmetic: renderer.render() costs 2.4-2.8ms
 * and returns, but consecutive calls start ~2.28-2.37s apart. The
 * interval is not inside the call. So CP294 stops timing the call
 * and instead asks what the context and the workload look like
 * while those gaps happen.
 *
 * ---- EVERYTHING HERE IS A READ ----
 *
 * No wrapper, no no-op, no stop/start, no rAF, no timer, no
 * gl.finish, no gl.flush, no readPixels, no forceContextLoss, no
 * renderer.info.reset(). Introducing GPU synchronisation or a
 * readback would change the very pipeline being observed, and
 * resetting info would destroy the counters the samples compare.
 *
 * Counters are read as they stand and DIFFERENCED between
 * samples, which is what shows whether the workload moves during
 * the gaps.
 */
function webglAudit(page) {

    return page.evaluate(() => {

        const pool = window.pool3d || null;
        const renderer = pool ? pool.renderer : null;
        const canvas = renderer ? renderer.domElement : null;

        if (!renderer || !canvas) {
            return { present: false };
        }

        let gl = null;

        try {
            gl = renderer.getContext();
        } catch (e) {
            gl = null;
        }

        // ---- drawing buffer, two ways ----
        //
        // getDrawingBufferSize() needs a Vector2-like target with
        // set() and floor(); a duck-typed one avoids importing
        // THREE into this scope. If it throws for any reason the
        // context's own drawingBufferWidth/Height are authoritative
        // anyway, so the fallback is not a guess.
        let viaApi = null;

        try {

            const target = {
                x: 0,
                y: 0,
                set(w, h) { this.x = w; this.y = h; return this; },
                floor() {
                    this.x = Math.floor(this.x);
                    this.y = Math.floor(this.y);
                    return this;
                }
            };

            renderer.getDrawingBufferSize(target);

            viaApi = { width: target.x, height: target.y };

        } catch (e) {
            viaApi = null;
        }

        // WEBGL_debug_renderer_info only if the browser offers it.
        let dbg = null;

        try {
            dbg = gl ? gl.getExtension("WEBGL_debug_renderer_info") : null;
        } catch (e) {
            dbg = null;
        }

        const param = (p) => {
            try {
                return gl ? gl.getParameter(p) : null;
            } catch (e) {
                return null;
            }
        };

        return {
            present: true,
            canvas: {
                width: canvas.width,
                height: canvas.height,
                clientWidth: canvas.clientWidth,
                clientHeight: canvas.clientHeight
            },
            drawingBuffer: {
                fromContext: gl
                    ? { width: gl.drawingBufferWidth,
                        height: gl.drawingBufferHeight }
                    : null,
                fromRendererApi: viaApi
            },
            pixelRatio: (() => {
                try {
                    return renderer.getPixelRatio();
                } catch (e) {
                    return null;
                }
            })(),
            context: gl
                ? (typeof WebGL2RenderingContext !== "undefined" &&
                   gl instanceof WebGL2RenderingContext
                    ? "webgl2" : "webgl")
                : "unavailable",
            version: param(gl ? gl.VERSION : null),
            shadingLanguageVersion: param(
                gl ? gl.SHADING_LANGUAGE_VERSION : null),
            vendorPlain: param(gl ? gl.VENDOR : null),
            rendererPlain: param(gl ? gl.RENDERER : null),
            unmaskedVendor: dbg
                ? param(dbg.UNMASKED_VENDOR_WEBGL) : "unavailable",
            unmaskedRenderer: dbg
                ? param(dbg.UNMASKED_RENDERER_WEBGL) : "unavailable",
            debugExtension: dbg ? "available" : "unavailable",
            attributes: (() => {
                try {
                    return gl ? gl.getContextAttributes() : null;
                } catch (e) {
                    return null;
                }
            })()
        };

    });

}

/** Context health. Reads only; mutates nothing. */
function contextHealth(page) {

    return page.evaluate(() => {

        const pool = window.pool3d || null;
        const renderer = pool ? pool.renderer : null;
        const canvas = renderer ? renderer.domElement : null;

        let gl = null;

        try {
            gl = renderer ? renderer.getContext() : null;
        } catch (e) {
            gl = null;
        }

        return {
            contextLost: gl && typeof gl.isContextLost === "function"
                ? gl.isContextLost()
                : null,
            canvasConnected: canvas ? canvas.isConnected : null,
            hidden: document.hidden,
            visibilityState: document.visibilityState,
            hasFocus: document.hasFocus()
        };

    });

}

/**
 * Three's own counters, as they stand.
 *
 * renderer.info.reset() is NEVER called: the production loop owns
 * that lifecycle, and resetting would destroy the very continuity
 * the samples are differenced against.
 */
function workload(page) {

    return page.evaluate(() => {

        const renderer = window.pool3d
            ? window.pool3d.renderer : null;

        const info = renderer ? renderer.info : null;

        if (!info) {
            return { present: false };
        }

        return {
            present: true,
            render: {
                calls: info.render.calls,
                triangles: info.render.triangles,
                lines: info.render.lines,
                points: info.render.points,
                frame: info.render.frame
            },
            memory: {
                geometries: info.memory.geometries,
                textures: info.memory.textures
            },
            autoReset: info.autoReset
        };

    });

}

/** Scene and camera, one synchronous read. */
function sceneAudit(page) {

    return page.evaluate(() => {

        const pool = window.pool3d || null;
        const scene = pool ? pool.scene : null;
        const camera = pool ? pool.camera : null;

        if (!scene) {
            return { present: false };
        }

        let nodes = 0;
        let meshes = 0;
        let lights = 0;
        let visibleMeshes = 0;

        // traverse() walks and reads; it changes nothing.
        scene.traverse((o) => {
            nodes += 1;
            if (o.isMesh) {
                meshes += 1;
                if (o.visible) { visibleMeshes += 1; }
            }
            if (o.isLight) { lights += 1; }
        });

        const r3 = (v) =>
            typeof v === "number" ? Math.round(v * 1000) / 1000 : null;

        return {
            present: true,
            childrenLength: scene.children.length,
            traverseCount: nodes,
            meshes,
            visibleMeshes,
            lights,
            camera: camera
                ? {
                    type: camera.type,
                    isPerspective: Boolean(camera.isPerspectiveCamera),
                    isOrthographic: Boolean(
                        camera.isOrthographicCamera),
                    position: {
                        x: r3(camera.position.x),
                        y: r3(camera.position.y),
                        z: r3(camera.position.z)
                    },
                    fov: r3(camera.fov),
                    aspect: r3(camera.aspect),
                    near: r3(camera.near),
                    far: r3(camera.far),
                    zoom: r3(camera.zoom)
                }
                : null
        };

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



test.describe("CP294 WebGL forensics", () => {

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

                await seedUser(db, CP294_USER_A);
                await seedUser(db, CP294_USER_B);

                contextA = await browser.newContext({
                    baseURL: BASE_URL });

                contextB = await browser.newContext({
                    baseURL: BASE_URL });

                const pageA = await contextA.newPage();
                const pageB = await contextB.newPage();

                await Promise.all([
                    signIn(pageA, CP294_USER_A),
                    signIn(pageB, CP294_USER_B)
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
                    "\n[CP294 IDLE BASELINE] " +
                    `hidden=${idleState.hidden} ` +
                    `visibility=${idleState.visibilityState} ` +
                    `readyState=${idleState.readyState}`);

                // ---- TASK 8/9: state BEFORE the samples ----
                const beforeA = await snapshot(pageA, SEARCH);
                const beforeB = await snapshot(pageB, SEARCH);

                console.log(
                    "\n[CP294 GAMEPLAY BEFORE]\n" +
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
                    "\n[CP294 RENDER LOOP]\n" +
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
                // TASK 2: WEBGL AUDIT
                // ====================================
                const glA = await webglAudit(pageA);
                const glB = await webglAudit(pageB);

                const printAudit = (label, a) => {

                    if (!a.present) {
                        return `\n[CP294 WEBGL AUDIT ${label}]\n` +
                            "  renderer or canvas not present";
                    }

                    return `\n[CP294 WEBGL AUDIT ${label}]\n` +
                        `canvas=${a.canvas.width}x${a.canvas.height} ` +
                        `client=${a.canvas.clientWidth}x` +
                        `${a.canvas.clientHeight}\n` +
                        "drawingBuffer=" +
                        `${a.drawingBuffer.fromContext
                            ? a.drawingBuffer.fromContext.width + "x" +
                              a.drawingBuffer.fromContext.height
                            : "unavailable"} ` +
                        "(rendererApi=" +
                        `${a.drawingBuffer.fromRendererApi
                            ? a.drawingBuffer.fromRendererApi.width +
                              "x" +
                              a.drawingBuffer.fromRendererApi.height
                            : "unavailable"})\n` +
                        `pixelRatio=${a.pixelRatio}\n` +
                        `context=${a.context}\n` +
                        `version=${JSON.stringify(a.version)}\n` +
                        `shadingLanguage=${JSON.stringify(
                            a.shadingLanguageVersion)}\n` +
                        `vendor=${JSON.stringify(a.vendorPlain)} ` +
                        `unmasked=${JSON.stringify(a.unmaskedVendor)}\n` +
                        `renderer=${JSON.stringify(a.rendererPlain)} ` +
                        `unmasked=${JSON.stringify(
                            a.unmaskedRenderer)}\n` +
                        `debugExtension=${a.debugExtension}\n` +
                        `attributes=${JSON.stringify(a.attributes)}`;

                };

                console.log(printAudit("A", glA));
                console.log(printAudit("B", glB));

                // ====================================
                // TASK 3: CONTEXT HEALTH, BEFORE ANYTHING
                // ====================================
                const healthA0 = await contextHealth(pageA);
                const healthB0 = await contextHealth(pageB);

                const printHealth = (label, h) =>
                    `\n[CP294 CONTEXT HEALTH ${label}]\n` +
                    `contextLost=${h.contextLost}\n` +
                    `canvasConnected=${h.canvasConnected}\n` +
                    `hidden=${h.hidden}\n` +
                    `visibilityState=${h.visibilityState}\n` +
                    `hasFocus=${h.hasFocus}`;

                console.log(printHealth("A", healthA0));
                console.log(printHealth("B", healthB0));

                // A lost context before measurement means the rest
                // of the checkpoint would describe a dead pipeline.
                expect(
                    healthA0.contextLost === true ||
                    healthB0.contextLost === true,
                    "the WebGL context was already lost before " +
                    "measurement, so CP294 stops rather than " +
                    "reporting forensics on a dead context: " +
                    `A=${healthA0.contextLost} B=${healthB0.contextLost}`
                ).toBe(false);

                // ====================================
                // TASK 4: WORKLOAD BASELINE
                // ====================================
                const workA0 = await workload(pageA);
                const workB0 = await workload(pageB);

                const printWorkload = (label, w) => {

                    if (!w.present) {
                        return `\n[CP294 WORKLOAD ${label}]\n` +
                            "  renderer.info not present";
                    }

                    return `\n[CP294 WORKLOAD ${label}]\n` +
                        `render.calls=${w.render.calls}\n` +
                        `render.triangles=${w.render.triangles}\n` +
                        `render.lines=${w.render.lines}\n` +
                        `render.points=${w.render.points}\n` +
                        `render.frame=${w.render.frame}\n` +
                        `memory.geometries=${w.memory.geometries}\n` +
                        `memory.textures=${w.memory.textures}\n` +
                        `info.autoReset=${w.autoReset} ` +
                        "(reset() is never called by this test)";

                };

                console.log(printWorkload("A", workA0));
                console.log(printWorkload("B", workB0));

                // ====================================
                // TASK 5: SCENE / CAMERA
                // ====================================
                const sceneA = await sceneAudit(pageA);
                const sceneB = await sceneAudit(pageB);

                const printScene = (label, s) => {

                    if (!s.present) {
                        return `\n[CP294 SCENE ${label}]\n` +
                            "  scene not present";
                    }

                    return `\n[CP294 SCENE ${label}]\n` +
                        `scene.children.length=${s.childrenLength}\n` +
                        `traverseCount=${s.traverseCount}\n` +
                        `meshes=${s.meshes} ` +
                        `visibleMeshes=${s.visibleMeshes} ` +
                        `lights=${s.lights}\n` +
                        `camera=${JSON.stringify(s.camera)}`;

                };

                console.log(printScene("A", sceneA));
                console.log(printScene("B", sceneB));

                // ====================================
                // TASKS 6-8: MICRO + WORKLOAD + HEALTH
                // ====================================
                //
                // Per sample: one micro measurement, then
                // immediately the counters and the context health.
                // No rAF, no timer, no polling, and no waiting for
                // a particular render count - whatever the loop did
                // during the micro is what the deltas report.
                const samples = { a: [], b: [] };

                const takeSamples = async (page, label, sink,
                    baseline) => {

                    let previous = baseline;

                    for (let i = 1; i <= 3; i += 1) {

                        const micro = await measurePage(page);
                        const w = await workload(page);
                        const h = await contextHealth(page);
                        const g = await webglAudit(page);

                        const delta = (w.present && previous.present)
                            ? {
                                calls: w.render.calls -
                                    previous.render.calls,
                                triangles: w.render.triangles -
                                    previous.render.triangles,
                                lines: w.render.lines -
                                    previous.render.lines,
                                points: w.render.points -
                                    previous.render.points,
                                frame: w.render.frame -
                                    previous.render.frame
                            }
                            : null;

                        console.log(
                            `\n[CP294 MICRO ${label} ${i}]\n` +
                            `nodeWallMs=${micro.wallMs}\n` +
                            `pageWorkMs=${micro.pageWorkMs}`);

                        console.log(
                            `\n[CP294 SAMPLE ${label} ${i}]\n` +
                            `nodeWallMs=${micro.wallMs} ` +
                            `pageWorkMs=${micro.pageWorkMs}\n` +
                            "render.calls=" +
                            `${w.present ? w.render.calls : "n/a"} ` +
                            "triangles=" +
                            `${w.present ? w.render.triangles : "n/a"} ` +
                            `lines=${w.present ? w.render.lines : "n/a"} ` +
                            "points=" +
                            `${w.present ? w.render.points : "n/a"} ` +
                            `frame=${w.present ? w.render.frame : "n/a"}\n` +
                            `delta since previous sample=${
                                JSON.stringify(delta)}\n` +
                            "canvas=" +
                            `${g.present
                                ? g.canvas.width + "x" + g.canvas.height
                                : "n/a"} ` +
                            "drawingBuffer=" +
                            `${g.present && g.drawingBuffer.fromContext
                                ? g.drawingBuffer.fromContext.width +
                                  "x" +
                                  g.drawingBuffer.fromContext.height
                                : "n/a"}\n` +
                            `contextLost=${h.contextLost} ` +
                            `canvasConnected=${h.canvasConnected} ` +
                            `hidden=${h.hidden} ` +
                            `visibility=${h.visibilityState} ` +
                            `focused=${h.hasFocus}`);

                        sink.push({ micro, workload: w, health: h,
                            delta });

                        if (w.present) {
                            previous = w;
                        }

                    }

                };

                await takeSamples(pageA, "A", samples.a, workA0);
                await takeSamples(pageB, "B", samples.b, workB0);

                // ====================================
                // TASK 10: IDLE CONTROL
                // ====================================
                //
                // The idle page is a control for the Node/page
                // boundary ONLY. Nothing about WebGL behaviour is
                // inferred from it: it is not in a match and its
                // render loop is gated off.
                const idleRows = [];

                for (let i = 1; i <= 3; i += 1) {

                    const m = await measurePage(pageIdle);

                    console.log(
                        `\n[CP294 IDLE ${i}]\n` +
                        `nodeWallMs=${m.wallMs}\n` +
                        `pageWorkMs=${m.pageWorkMs}`);

                    idleRows.push(m);

                }

                // ====================================
                // SUMMARY
                // ====================================
                const w = (rows) =>
                    JSON.stringify(rows.map((r) => r.micro.wallMs));

                const pw = (rows) =>
                    JSON.stringify(rows.map((r) => r.micro.pageWorkMs));

                const d = (rows, key) =>
                    JSON.stringify(rows.map((r) =>
                        r.delta ? r.delta[key] : null));

                const lost = (rows) =>
                    JSON.stringify(rows.map((r) => r.health.contextLost));

                const vis = (rows) =>
                    JSON.stringify(rows.map((r) =>
                        `${r.health.visibilityState}/` +
                        `focus=${r.health.hasFocus}`));

                console.log(
                    "\n[CP294 SUMMARY]\n" +
                    `A micro wall=${w(samples.a)} ` +
                    `work=${pw(samples.a)}\n` +
                    `A delta calls=${d(samples.a, "calls")} ` +
                    `triangles=${d(samples.a, "triangles")} ` +
                    `frames=${d(samples.a, "frame")}\n` +
                    `A contextLost=${lost(samples.a)} ` +
                    `visibility=${vis(samples.a)}\n` +
                    `B micro wall=${w(samples.b)} ` +
                    `work=${pw(samples.b)}\n` +
                    `B delta calls=${d(samples.b, "calls")} ` +
                    `triangles=${d(samples.b, "triangles")} ` +
                    `frames=${d(samples.b, "frame")}\n` +
                    `B contextLost=${lost(samples.b)} ` +
                    `visibility=${vis(samples.b)}\n` +
                    "IDLE micro wall=" +
                    `${JSON.stringify(idleRows.map((r) => r.wallMs))} ` +
                    "work=" +
                    `${JSON.stringify(
                        idleRows.map((r) => r.pageWorkMs))}`);

                console.log(
                    "\n  What each pattern would mean, and what it " +
                    "would not:\n" +
                    "  contextLost false throughout, deltas steady, " +
                    "micro wall still ~2s\n" +
                    "    -> HEALTHY_CONTEXT_WITH_SCHEDULING_GAP. The " +
                    "context is fine and the\n" +
                    "       gap persists. That is an observation, not " +
                    "a cause.\n" +
                    "  contextLost true at any sample -> " +
                    "CONTEXT_LOSS_OBSERVED, and nothing about\n" +
                    "       WHY it was lost may be claimed from here.\n" +
                    "  delta triangles/calls moving substantially -> " +
                    "WORKLOAD_CHANGE_OBSERVED,\n" +
                    "       correlation only.\n" +
                    "  hidden/visibility/focus moving with the gaps -> " +
                    "VISIBILITY_OR_FOCUS_CHANGE_OBSERVED;\n" +
                    "       throttling would be a hypothesis, not a " +
                    "proof.\n" +
                    "  inconsistent -> INCONCLUSIVE, and contradictory " +
                    "samples are not averaged.\n" +
                    "  delta frames is the corroborating field: one " +
                    "frame per ~2.3s of micro wall\n" +
                    "  is CP293's spacing seen from the renderer's own " +
                    "counter instead of a wrapper.");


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
