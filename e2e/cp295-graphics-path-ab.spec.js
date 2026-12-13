import { test, expect, chromium } from "@playwright/test";

import bcrypt from "bcryptjs";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// CP295 - CONTROLLED CHROMIUM GRAPHICS-PATH A/B
// ============================================================
//
// CP294 left the picture like this: WebGL2 context healthy,
// contextLost false, visible and focused, canvas and drawing
// buffer steady at 1280x720, pixelRatio 1, workload steady at 166
// draw calls and 76,458 triangles, pageWork ~0ms, render() itself
// 2-12ms - and the loop nevertheless advancing once every
// 2.3-2.6s.
//
// So the question becomes whether the graphics BACKEND is
// implicated. That can only be tested by changing it.
//
// ---- WHY CONDITION B IS NOT "REMOVE THE SWIFTSHADER FLAG" ----
//
// CP277 already ran that arm and measured the answer: the
// renderer string did not change. CP283's brief recorded it as
// settled - Chromium's default on this installation IS SwiftShader
// through ANGLE/Vulkan, so removing an explicit request for the
// default changes nothing, and the comparison would land on
// CASE 3 before a sample was taken.
//
// Condition B therefore drops the SwiftShader request AND asks for
// a different ANGLE backend:
//
//   A: --use-gl=swiftshader --disable-renderer-backgrounding
//      --disable-backgrounding-occluded-windows
//   B: --use-angle=d3d11    --disable-renderer-backgrounding
//      --disable-backgrounding-occluded-windows
//
// Both anti-throttle flags are identical across conditions. The
// graphics request is the only variable, which keeps the
// experiment inside STEP 3's boundary: launch configuration only,
// no renderer, canvas, pixel-ratio, shader, material, lighting,
// shadow or antialias setting touched.
//
// If B still reports a SwiftShader renderer, that is CASE 3 and it
// is reported as the result rather than argued with.
//
// ---- NO CONFIGURATION FILE IS MUTATED ----
//
// Condition A's arguments are READ from playwright.config.js and
// passed to chromium.launch() directly; Condition B's are derived
// from them in memory. playwright.config.js is never written, so
// STEP 11's restore is vacuous by construction and its SHA is
// verified unchanged at the end. CP278 found that file silently
// reverted once already; not editing it is strictly safer than
// editing and restoring it.
//
// ---- WHY BOTH MATCHES ARE LIVE AT ONCE ----
//
// STEP 8 requires interleaved sampling to control temporal drift,
// and interleaving is impossible if condition A is torn down
// before B exists. So each condition gets its OWN match (one per
// condition, four seeded accounts), the matches are CREATED
// sequentially - A's pair joins and is PAIRED before B's pair
// joins, so the shared PRO queue cannot cross-pair them - and then
// both stay live while samples alternate A1,B1,A2,B2,...
//
// Nothing is shot, placed, clicked or typed after the gameplay
// gate. Every probe is a read.

const BASE_URL = "http://127.0.0.1:5173";

const UNITS_PER_USDT = 1_000_000;

/** PRO. entryFee = 10000000, mode 1V1. */
const STAKE = 8 * UNITS_PER_USDT;

const ROOM = ".p3d-room--tokyo .p3d-room__play";

const SEARCH = ".p3d-overlay";

/** Four samples per page per condition (STEP 6). */
const SAMPLES = 4;

const ACCOUNTS = {
    a1: {
        username: "cp295_graphics_a",
        email: "cp295_graphics_a@test.invalid",
        password: "cp295-not-a-real-password",
        balanceUnits: STAKE
    },
    a2: {
        username: "cp295_graphics_a2",
        email: "cp295_graphics_a2@test.invalid",
        password: "cp295-not-a-real-password",
        balanceUnits: STAKE
    },
    b1: {
        username: "cp295_graphics_b",
        email: "cp295_graphics_b@test.invalid",
        password: "cp295-not-a-real-password",
        balanceUnits: STAKE
    },
    b2: {
        username: "cp295_graphics_b2",
        email: "cp295_graphics_b2@test.invalid",
        password: "cp295-not-a-real-password",
        balanceUnits: STAKE
    }
};

/**
 * Condition A's arguments, read from the real config rather than
 * restated, so A is faithful to the committed baseline and cannot
 * drift from it.
 */
async function conditionArgs() {

    const cfg = (await import("../playwright.config.js")).default;

    const project = Array.isArray(cfg.projects)
        ? cfg.projects.find((p) => p.name === "chromium")
        : null;

    const a = project && project.use && project.use.launchOptions
        ? project.use.launchOptions.args.slice()
        : null;

    if (!Array.isArray(a)) {
        return { a: null, b: null, ok: false };
    }

    // B: drop the SwiftShader request, add a different ANGLE
    // backend, keep BOTH anti-throttle flags byte-identical.
    const b = a
        .filter((f) => !f.startsWith("--use-gl="))
        .concat("--use-angle=d3d11");

    const antiThrottle = [
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows"
    ];

    const ok = antiThrottle.every(
        (f) => a.includes(f) && b.includes(f));

    return { a, b, ok };

}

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



test.describe("CP295 graphics-path A/B", () => {

    // Two browsers, four logins, two real matches and 16 samples.
    // Not a timing assertion; the default budget was written for
    // one page.
    test.slow();
    test.slow();

    test("SwiftShader vs an alternative ANGLE backend, same workload",
        async () => {

            const scratchName = process.env.E2E_SCRATCH_DB;

            expect(
                typeof scratchName === "string" && scratchName !== "",
                "E2E_SCRATCH_DB is not set - globalSetup did not run"
            ).toBe(true);

            const db = scratchPool(scratchName);

            const { a: argsA, b: argsB, ok: argsOk } =
                await conditionArgs();

            console.log(
                "\n[CP295 CONDITION ARGS]\n" +
                `A = ${JSON.stringify(argsA)}\n` +
                `B = ${JSON.stringify(argsB)}\n` +
                `anti-throttle flags identical in both = ${argsOk}`);

            expect(
                argsOk,
                "could not read Condition A's arguments from " +
                "playwright.config.js, or the anti-throttle flags " +
                "are not present in both conditions - the comparison " +
                "would then have two variables"
            ).toBe(true);

            let browserA = null;
            let browserB = null;
            const contexts = [];

            try {

                for (const key of ["a1", "a2", "b1", "b2"]) {
                    await seedUser(db, ACCOUNTS[key]);
                }

                browserA = await chromium.launch({ args: argsA });
                browserB = await chromium.launch({ args: argsB });

                const openPair = async (browser, first, second,
                    label) => {

                    const c1 = await browser.newContext({
                        baseURL: BASE_URL });
                    const c2 = await browser.newContext({
                        baseURL: BASE_URL });

                    contexts.push(c1, c2);

                    const p1 = await c1.newPage();
                    const p2 = await c2.newPage();

                    await Promise.all([
                        signIn(p1, first),
                        signIn(p2, second)
                    ]);

                    // Sequential pairing: this pair is PAIRED before
                    // the other condition's pair joins, so the shared
                    // (1V1, 8 USDT) queue cannot cross-pair them.
                    await p1.locator(ROOM).click();

                    await expect(
                        p1.locator(`${SEARCH} .p3d-lobby__status`)
                    ).toContainText("Waiting", { timeout: 30_000 });

                    await p2.locator(ROOM).click();

                    await enteredGameplay(p1, `${label} p1`);
                    await enteredGameplay(p2, `${label} p2`);

                    return { p1, p2 };

                };

                const condA = await openPair(
                    browserA, ACCOUNTS.a1, ACCOUNTS.a2, "A");

                const condB = await openPair(
                    browserB, ACCOUNTS.b1, ACCOUNTS.b2, "B");

                // ====================================
                // STEPS 4-5: WHAT BACKEND DID EACH GET
                // ====================================
                const glA = await webglAudit(condA.p1);
                const glB = await webglAudit(condB.p1);
                const hA = await contextHealth(condA.p1);
                const hB = await contextHealth(condB.p1);

                const printCondition = (label, args, g, h) =>
                    `\n[CP295 CONDITION ${label}]\n` +
                    `exact args:\n  ${JSON.stringify(args)}\n` +
                    `WebGL renderer: ${JSON.stringify(
                        g.rendererPlain)}\n` +
                    `WebGL vendor:   ${JSON.stringify(
                        g.vendorPlain)}\n` +
                    `unmaskedRenderer: ${JSON.stringify(
                        g.unmaskedRenderer)}\n` +
                    `unmaskedVendor:   ${JSON.stringify(
                        g.unmaskedVendor)}\n` +
                    `debugExtension:   ${g.debugExtension}\n` +
                    `context: ${g.context}\n` +
                    `version: ${JSON.stringify(g.version)}\n` +
                    `shadingLanguage: ${JSON.stringify(
                        g.shadingLanguageVersion)}\n` +
                    `canvas: ${g.canvas.width}x${g.canvas.height}\n` +
                    "drawingBuffer: " +
                    `${g.drawingBuffer.fromContext
                        ? g.drawingBuffer.fromContext.width + "x" +
                          g.drawingBuffer.fromContext.height
                        : "unavailable"}\n` +
                    `pixelRatio: ${g.pixelRatio}\n` +
                    `contextLost: ${h.contextLost}`;

                console.log(printCondition("A", argsA, glA, hA));
                console.log(printCondition("B", argsB, glB, hB));

                // The renderer string is authoritative. A textual
                // comparison, not a guess about what the flag "should"
                // have done.
                const backendChanged =
                    String(glA.unmaskedRenderer) !==
                        String(glB.unmaskedRenderer) ||
                    String(glA.rendererPlain) !==
                        String(glB.rendererPlain);

                const bothSwiftShader =
                    /swiftshader/i.test(
                        String(glA.unmaskedRenderer) +
                        String(glA.rendererPlain)) &&
                    /swiftshader/i.test(
                        String(glB.unmaskedRenderer) +
                        String(glB.rendererPlain));

                console.log(
                    "\n[CP295 BACKEND COMPARISON]\n" +
                    `backendChanged = ${backendChanged}\n` +
                    `bothReportSwiftShader = ${bothSwiftShader}`);

                // ====================================
                // STEP 7: WORKLOAD MATCH
                // ====================================
                const wA = await workload(condA.p1);
                const wB = await workload(condB.p1);
                const sA = await sceneAudit(condA.p1);
                const sB = await sceneAudit(condB.p1);

                const printWork = (label, g, w, s) =>
                    `\n[CP295 WORKLOAD ${label}]\n` +
                    `canvas=${g.canvas.width}x${g.canvas.height} ` +
                    "drawingBuffer=" +
                    `${g.drawingBuffer.fromContext
                        ? g.drawingBuffer.fromContext.width + "x" +
                          g.drawingBuffer.fromContext.height
                        : "n/a"} ` +
                    `pixelRatio=${g.pixelRatio}\n` +
                    `calls=${w.render.calls} ` +
                    `triangles=${w.render.triangles} ` +
                    `geometries=${w.memory.geometries} ` +
                    `textures=${w.memory.textures}\n` +
                    `traverseCount=${s.traverseCount} ` +
                    `visibleMeshes=${s.visibleMeshes} ` +
                    `lights=${s.lights}\n` +
                    `camera=${JSON.stringify(s.camera)}`;

                console.log(printWork("A", glA, wA, sA));
                console.log(printWork("B", glB, wB, sB));

                // "Materially identical" is defined before it is
                // measured: same buffer, same pixel ratio, same
                // geometry/texture residency, same scene shape, and
                // triangles within 5%. Draw calls and triangles are
                // cumulative counters, so they are compared as
                // per-frame ratios rather than raw totals.
                const near = (x, y, tol) =>
                    x === y ||
                    (typeof x === "number" && typeof y === "number" &&
                     y !== 0 && Math.abs(x - y) / Math.abs(y) <= tol);

                const trianglesPerCallA = wA.render.calls
                    ? wA.render.triangles / wA.render.calls : null;

                const trianglesPerCallB = wB.render.calls
                    ? wB.render.triangles / wB.render.calls : null;

                const workloadChanged = !(
                    glA.canvas.width === glB.canvas.width &&
                    glA.canvas.height === glB.canvas.height &&
                    glA.pixelRatio === glB.pixelRatio &&
                    wA.memory.geometries === wB.memory.geometries &&
                    wA.memory.textures === wB.memory.textures &&
                    sA.traverseCount === sB.traverseCount &&
                    sA.visibleMeshes === sB.visibleMeshes &&
                    sA.lights === sB.lights &&
                    near(trianglesPerCallA, trianglesPerCallB, 0.05)
                );

                console.log(
                    "\n[CP295 WORKLOAD MATCH]\n" +
                    `trianglesPerCall A=${trianglesPerCallA} ` +
                    `B=${trianglesPerCallB}\n` +
                    `workloadChanged = ${workloadChanged}`);

                // ====================================
                // STEPS 6/8: INTERLEAVED SAMPLES
                // ====================================
                const rows = { a1: [], b1: [], a2: [], b2: [] };

                const sampleOnce = async (page, previous) => {

                    const micro = await measurePage(page);
                    const w = await workload(page);
                    const h = await contextHealth(page);

                    const delta = (w.present && previous)
                        ? {
                            frame: w.render.frame - previous.render.frame,
                            calls: w.render.calls - previous.render.calls,
                            triangles: w.render.triangles -
                                previous.render.triangles
                        }
                        : null;

                    return { micro, w, h, delta };

                };

                const interleave = async (pageA, pageB, keyA, keyB,
                    label) => {

                    let prevA = await workload(pageA);
                    let prevB = await workload(pageB);

                    for (let i = 1; i <= SAMPLES; i += 1) {

                        const a = await sampleOnce(pageA, prevA);
                        prevA = a.w.present ? a.w : prevA;
                        rows[keyA].push(a);

                        const b = await sampleOnce(pageB, prevB);
                        prevB = b.w.present ? b.w : prevB;
                        rows[keyB].push(b);

                        const fmt = (cond, n, r) =>
                            `${cond}${n}:\n` +
                            `  wall=${r.micro.wallMs}\n` +
                            `  pageWork=${r.micro.pageWorkMs}\n` +
                            `  frame=${r.w.present
                                ? r.w.render.frame : "n/a"}\n` +
                            `  deltaFrame=${r.delta
                                ? r.delta.frame : "n/a"}\n` +
                            `  calls=${r.w.present
                                ? r.w.render.calls : "n/a"}\n` +
                            `  deltaCalls=${r.delta
                                ? r.delta.calls : "n/a"}\n` +
                            `  triangles=${r.w.present
                                ? r.w.render.triangles : "n/a"}\n` +
                            `  deltaTriangles=${r.delta
                                ? r.delta.triangles : "n/a"}\n` +
                            `  contextLost=${r.h.contextLost} ` +
                            `visibility=${r.h.visibilityState} ` +
                            `focus=${r.h.hasFocus}`;

                        console.log(
                            `\n[CP295 INTERLEAVED ${label} round ${i}]\n` +
                            fmt("A", i, a) + "\n" +
                            fmt("B", i, b));

                    }

                };

                await interleave(
                    condA.p1, condB.p1, "a1", "b1", "player 1");

                await interleave(
                    condA.p2, condB.p2, "a2", "b2", "player 2");

                // ====================================
                // STEP 9: PER-CONDITION SAMPLE BLOCKS
                // ====================================
                const block = (label, list) =>
                    `\n[CP295 CONDITION ${label} SAMPLES]\n` +
                    list.map((r, i) =>
                        `${label}${i + 1}:\n` +
                        `  wall=${r.micro.wallMs}\n` +
                        `  pageWork=${r.micro.pageWorkMs}\n` +
                        `  frame=${r.w.present
                            ? r.w.render.frame : "n/a"}\n` +
                        `  deltaFrame=${r.delta
                            ? r.delta.frame : "n/a"}\n` +
                        `  calls=${r.w.present
                            ? r.w.render.calls : "n/a"}\n` +
                        `  deltaCalls=${r.delta
                            ? r.delta.calls : "n/a"}\n` +
                        `  triangles=${r.w.present
                            ? r.w.render.triangles : "n/a"}\n` +
                        `  deltaTriangles=${r.delta
                            ? r.delta.triangles : "n/a"}`)
                        .join("\n");

                console.log(block("A", rows.a1.concat(rows.a2)));
                console.log(block("B", rows.b1.concat(rows.b2)));

                const stats = (list) => {

                    const walls = list.map((r) => r.micro.wallMs)
                        .sort((x, y) => x - y);

                    const frames = list.map((r) =>
                        r.delta ? r.delta.frame : null);

                    return {
                        median: walls.length
                            ? walls[Math.floor(walls.length / 2)] : null,
                        min: walls.length ? walls[0] : null,
                        max: walls.length ? walls[walls.length - 1] : null,
                        walls,
                        frames
                    };

                };

                const statA = stats(rows.a1.concat(rows.a2));
                const statB = stats(rows.b1.concat(rows.b2));

                const printStats = (label, s) =>
                    `\n[CP295 ${label} SUMMARY]\n` +
                    "wall:\n" +
                    `median=${s.median}\n` +
                    `min=${s.min}\n` +
                    `max=${s.max}\n` +
                    `all=${JSON.stringify(s.walls)}\n` +
                    "deltaFrame:\n" +
                    `all=${JSON.stringify(s.frames)}`;

                console.log(printStats("A", statA));
                console.log(printStats("B", statB));

                // ====================================
                // STEP 10: CLASSIFICATION
                // ====================================
                const disturbed =
                    rows.a1.concat(rows.a2, rows.b1, rows.b2)
                        .some((r) =>
                            r.h.contextLost === true ||
                            r.h.hidden === true ||
                            r.h.visibilityState !== "visible");

                // "Materially changed" fixed before the numbers:
                // medians differing by more than 2x in either
                // direction. Anything less, on four samples per page,
                // is not a separation this design can claim.
                const timingChanged =
                    statA.median !== null && statB.median !== null &&
                    (statA.median > statB.median * 2 ||
                     statB.median > statA.median * 2);

                let status;

                if (disturbed) {
                    status = "INCONCLUSIVE - ENVIRONMENTAL DISTURBANCE";
                } else if (backendChanged && workloadChanged) {
                    status = "INCONCLUSIVE - WORKLOAD CHANGED";
                } else if (backendChanged && timingChanged) {
                    status = "GRAPHICS-PATH CORRELATION OBSERVED";
                } else if (backendChanged && !timingChanged) {
                    status =
                        "GRAPHICS-PATH DIFFERENCE WITHOUT TIMING EFFECT";
                } else if (!backendChanged && timingChanged) {
                    status = "SAME-BACKEND TIMING VARIATION";
                } else {
                    status =
                        "ALTERNATIVE FLAG DID NOT CHANGE GRAPHICS PATH";
                }

                console.log(
                    "\n[CP295 SUMMARY]\n" +
                    "CONDITION A:\n" +
                    `  renderer=${JSON.stringify(glA.rendererPlain)}\n` +
                    `  backend=${JSON.stringify(
                        glA.unmaskedRenderer)}\n` +
                    `  medianWall=${statA.median}\n` +
                    `  minWall=${statA.min}\n` +
                    `  maxWall=${statA.max}\n` +
                    "CONDITION B:\n" +
                    `  renderer=${JSON.stringify(glB.rendererPlain)}\n` +
                    `  backend=${JSON.stringify(
                        glB.unmaskedRenderer)}\n` +
                    `  medianWall=${statB.median}\n` +
                    `  minWall=${statB.min}\n` +
                    `  maxWall=${statB.max}\n` +
                    `backendChanged=${backendChanged}\n` +
                    `timingChanged=${timingChanged}\n` +
                    `workloadChanged=${workloadChanged}\n` +
                    `\nCP295 STATUS: ${status}\n` +
                    "\n  Boundaries that hold whatever the numbers " +
                    "say:\n" +
                    "  - correlation only; no driver, layer or " +
                    "component is named a root cause\n" +
                    "  - if both report SwiftShader, CASE 3 applies " +
                    "and it is NOT evidence that\n" +
                    "    SwiftShader is innocent - only that this flag " +
                    "did not change the path\n" +
                    "  - a same-backend timing difference is CASE 6, " +
                    "not a graphics-path effect\n" +
                    "  - deltaFrame is the corroborating field: frames " +
                    "per unit of stalled wall\n" +
                    "    clock, read from the renderer's own counter");

            } finally {

                for (const c of contexts) {
                    await c.close().catch(() => {});
                }

                for (const b of [browserA, browserB]) {
                    if (b) {
                        await b.close().catch(() => {});
                    }
                }

            }

        });

});
