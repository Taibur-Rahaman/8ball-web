import { test, expect } from "@playwright/test";

import bcrypt from "bcryptjs";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// CP292 - PHYSICS vs RENDERER FRAME-LOOP ISOLATION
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
// That is safe for the invocation CP292 mandates - this spec
// alone, workers: 1, fullyParallel: false - and the queue is
// drained by construction, because the test cannot proceed until
// both of its players have been PAIRED out of it. It should not
// be run in the same invocation as gameplay-shot.spec.js without
// giving one of them a distinct queue key first.
//
// ---- WHAT CP292 CHANGES, AND WHY ----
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
//     e2e/cp292-physics-vs-renderer.spec.js \
//     --workers=1 --trace off
//
// Without that variable the sweeps run and this test will
// correctly declare itself INVALID rather than report
// contaminated numbers.
//
// What this file is: the CP288 gameplay setup, the CP286
// micro-measurement, and TEMPORARY runtime no-ops over exactly two
// methods - pool3d.physics.step and pool3d.renderer.render - each
// captured, replaced, measured and restored. Pool3D.stop() is
// never called and pool3d.running is never assigned: the frame
// loop keeps running throughout, which is the whole point of
// separating the two components rather than stopping the loop.
//
// No production file is edited. The patches live in the page, for
// the duration of one condition, and a no-op invocation counter
// proves the loop kept reaching the call site while installed.
//
// Two additions over CP287:
//
//   * a HARD GATE on the required condition before sampling -
//     adapterMatchId set, isNetworkMatch true, pool3dRunning
//     true, gameOver false - so a dead match fails the test
//     instead of producing timings
//   * NO requestAnimationFrame anywhere - CP292 measures with the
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

// CP292 takes a fixed four measurements per condition, so there
// is no round count to configure.

const CP292_USER_A = Object.freeze({
    username: "cp292_sched_a",
    email: "cp292_sched_a@test.invalid",
    password: "cp292-not-a-real-password",
    balanceUnits: STAKE
});

const CP292_USER_B = Object.freeze({
    username: "cp292_sched_b",
    email: "cp292_sched_b@test.invalid",
    password: "cp292-not-a-real-password",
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
 * Installs a counting no-op over ONE method, remembering exactly
 * how to put the original back.
 *
 * The original reference and the own/inherited flag are stashed
 * under window.__cp292, which is the test's own namespace and the
 * only way to carry a function reference between evaluates. No
 * application state is touched.
 *
 * The counter is the point: if it increments, the frame loop is
 * still running AND still reaching this call site, which is what
 * makes the suppression meaningful rather than merely installed.
 */
function patchNoOp(page, slot) {

    return page.evaluate((which) => {

        const pool = window.pool3d;

        const holder = which === "physics"
            ? pool.physics
            : pool.renderer;

        const key = which === "physics" ? "step" : "render";

        window.__cp292 = window.__cp292 || {};

        const original = holder[key];

        window.__cp292[which] = {
            original,
            own: Object.prototype.hasOwnProperty.call(holder, key),
            calls: 0
        };

        holder[key] = function cp292NoOp() {
            window.__cp292[which].calls += 1;
        };

        return {
            installed: holder[key] !== original,
            originalName: original && original.name
                ? original.name : null
        };

    }, slot);

}

/**
 * Puts the exact original back.
 *
 * If the method was inherited from the prototype, the own property
 * this test created is DELETED rather than overwritten, so the
 * object is left with the shape it had - not a copy of the
 * prototype's function shadowing the prototype.
 */
function restorePatch(page, slot) {

    return page.evaluate((which) => {

        const saved = window.__cp292
            ? window.__cp292[which]
            : null;

        if (!saved) {
            return { restored: null, reason: "no saved reference",
                calls: null };
        }

        const pool = window.pool3d;

        const holder = which === "physics"
            ? pool.physics
            : pool.renderer;

        const key = which === "physics" ? "step" : "render";

        if (saved.own) {
            holder[key] = saved.original;
        } else {
            delete holder[key];
        }

        const restored = holder[key] === saved.original;
        const calls = saved.calls;

        delete window.__cp292[which];

        return { restored, reason: null, calls };

    }, slot);

}

/** Four alternating micro measurements, each printed on its own. */
async function fourMicro(pageA, pageB, tag, sink) {

    for (let i = 1; i <= 2; i += 1) {

        const a = await measurePage(pageA);

        console.log(
            `\n[CP292 ${tag} A ${i}]\n` +
            `nodeWallMs=${a.wallMs}\n` +
            `pageWorkMs=${a.pageWorkMs}`);

        const b = await measurePage(pageB);

        console.log(
            `\n[CP292 ${tag} B ${i}]\n` +
            `nodeWallMs=${b.wallMs}\n` +
            `pageWorkMs=${b.pageWorkMs}`);

        sink.a.push(a);
        sink.b.push(b);

    }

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



test.describe("CP292 physics vs renderer isolation", () => {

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

                await seedUser(db, CP292_USER_A);
                await seedUser(db, CP292_USER_B);

                contextA = await browser.newContext({
                    baseURL: BASE_URL });

                contextB = await browser.newContext({
                    baseURL: BASE_URL });

                const pageA = await contextA.newPage();
                const pageB = await contextB.newPage();

                await Promise.all([
                    signIn(pageA, CP292_USER_A),
                    signIn(pageB, CP292_USER_B)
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
                    "\n[CP292 IDLE BASELINE] " +
                    `hidden=${idleState.hidden} ` +
                    `visibility=${idleState.visibilityState} ` +
                    `readyState=${idleState.readyState}`);

                // ---- TASK 8/9: state BEFORE the samples ----
                const beforeA = await snapshot(pageA, SEARCH);
                const beforeB = await snapshot(pageB, SEARCH);

                console.log(
                    "\n[CP292 GAMEPLAY BEFORE]\n" +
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
                    "\n[CP292 RENDER LOOP]\n" +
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
                // TASK 1: RUNTIME AUDIT (read-only)
                // ====================================
                const auditA = await auditRuntime(pageA);
                const auditB = await auditRuntime(pageB);

                const patchable = (a) =>
                    a.pool && a.physics && a.renderer &&
                    a.physicsStep.isFunction &&
                    a.rendererRender.isFunction &&
                    a.physicsStep.writable !== false &&
                    a.rendererRender.writable !== false;

                const runtimePatchPossible =
                    patchable(auditA) && patchable(auditB);

                console.log(
                    "\n[CP292 RUNTIME AUDIT]\n" +
                    `pool3d           = ${auditA.pool} / ${auditB.pool}\n` +
                    `physics          = ${auditA.physics} / ` +
                    `${auditB.physics}\n` +
                    `physics is       = ${auditA.physicsConstructor} ` +
                    `(=== window.poolGame: ` +
                    `${auditA.physicsIsGameplayScene})\n` +
                    `physics.step     = fn=${auditA.physicsStep.isFunction} ` +
                    `own=${auditA.physicsStep.ownProperty} ` +
                    `writable=${auditA.physicsStep.writable} ` +
                    `name=${auditA.physicsStep.name}\n` +
                    `renderer         = ${auditA.rendererConstructor}\n` +
                    `renderer.render  = ` +
                    `fn=${auditA.rendererRender.isFunction} ` +
                    `own=${auditA.rendererRender.ownProperty} ` +
                    `writable=${auditA.rendererRender.writable} ` +
                    `name=${auditA.rendererRender.name}\n` +
                    "\n" +
                    `runtime patch possible   = ${runtimePatchPossible}\n` +
                    "tick uses dynamic references = true " +
                    "(Pool3D.js:735 `this.physics.step(delta)` and " +
                    ":741 `this.renderer.render(...)` are property " +
                    "lookups made every frame, so a replacement " +
                    "takes effect on the next frame and a " +
                    "restoration on the frame after that)\n" +
                    "\n" +
                    "SCOPE CORRECTION, and it matters for how CASE A " +
                    "must be read:\n" +
                    "  main3d.js:460 is `pool.physics = gameplay`. " +
                    "pool3d.physics is the\n" +
                    "  GameplayScene, NOT PhysicsWorld3D, so " +
                    "suppressing `physics.step`\n" +
                    "  suppresses GameplayScene.step " +
                    "(GameplayScene.js:2838) - the entire\n" +
                    "  simulation-and-sync half of the frame: Rapier " +
                    "stepping, mesh\n" +
                    "  synchronisation and replay advancement " +
                    "together. This condition\n" +
                    "  cannot be read as \"Rapier\".");

                expect(
                    runtimePatchPossible,
                    "physics.step and renderer.render are not both " +
                    "safely accessible and writable at runtime on " +
                    "both pages - CP292 will not invent a production " +
                    "seam. Audit A=" + JSON.stringify(auditA) +
                    " B=" + JSON.stringify(auditB)
                ).toBe(true);

                // ====================================
                // TASK 4: NORMAL
                // ====================================
                const normal = { a: [], b: [] };

                await fourMicro(pageA, pageB, "NORMAL", normal);

                // ====================================
                // TASKS 5-8: THE TWO COMPONENT CONDITIONS
                // ====================================
                //
                // pool3d.stop() is NEVER called here and
                // pool3d.running is never assigned: the frame loop
                // must keep running for either condition to mean
                // anything. The counters prove it did.
                const physicsRows = { a: [], b: [] };
                const renderRows = { a: [], b: [] };

                let physicsPatch = null;
                let physicsRestore = null;
                let renderPatch = null;
                let renderRestore = null;
                let restoreError = null;

                try {

                    // ---- TASK 5: PHYSICS (GameplayScene.step) ----
                    const pinA = await patchNoOp(pageA, "physics");
                    const pinB = await patchNoOp(pageB, "physics");

                    const pStateA = await snapshot(pageA, SEARCH);
                    const pStateB = await snapshot(pageB, SEARCH);

                    physicsPatch = {
                        installedA: pinA.installed,
                        installedB: pinB.installed,
                        originalName: pinA.originalName,
                        runningA: pStateA.pool3dRunning,
                        runningB: pStateB.pool3dRunning,
                        valid: invalidIgnoringLoop(pStateA, pStateB)
                    };

                    console.log(
                        "\n[CP292 PHYSICS SUPPRESSED - APPLIED]\n" +
                        `installed A=${pinA.installed} ` +
                        `B=${pinB.installed} ` +
                        `original=${pinA.originalName}\n` +
                        `pool3dRunning A=${pStateA.pool3dRunning} ` +
                        `B=${pStateB.pool3dRunning}\n` +
                        `matchState valid=${physicsPatch.valid === null}` +
                        (physicsPatch.valid === null
                            ? "" : ` (${physicsPatch.valid})`));

                    expect(
                        physicsPatch.valid,
                        "suppressing GameplayScene.step changed match, " +
                        "network or game-over state"
                    ).toBeNull();

                    expect(
                        pStateA.pool3dRunning === true &&
                        pStateB.pool3dRunning === true,
                        "the frame loop stopped running - this is a " +
                        "component-isolation condition, not a loop stop"
                    ).toBe(true);

                    await fourMicro(
                        pageA, pageB, "PHYSICS SUPPRESSED", physicsRows);

                    // ---- TASK 6: RESTORE PHYSICS, THEN VERIFY ----
                    const prA = await restorePatch(pageA, "physics");
                    const prB = await restorePatch(pageB, "physics");

                    const prStateA = await snapshot(pageA, SEARCH);
                    const prStateB = await snapshot(pageB, SEARCH);

                    physicsRestore = {
                        restoredA: prA.restored,
                        restoredB: prB.restored,
                        callsA: prA.calls,
                        callsB: prB.calls,
                        runningA: prStateA.pool3dRunning,
                        runningB: prStateB.pool3dRunning,
                        valid: invalidIgnoringLoop(prStateA, prStateB)
                    };

                    console.log(
                        "\n[CP292 PHYSICS RESTORE]\n" +
                        `restored A=${prA.restored} B=${prB.restored}\n` +
                        "no-op invocations while suppressed " +
                        `A=${prA.calls} B=${prB.calls} ` +
                        "(non-zero proves the loop kept running and " +
                        "kept reaching the call site)\n" +
                        `pool3dRunning A=${prStateA.pool3dRunning} ` +
                        `B=${prStateB.pool3dRunning}\n` +
                        `matchState valid=${
                            physicsRestore.valid === null}` +
                        (physicsRestore.valid === null
                            ? "" : ` (${physicsRestore.valid})`));

                    expect(
                        prA.restored === true && prB.restored === true,
                        "GameplayScene.step was not restored - refusing " +
                        "to proceed to the renderer condition"
                    ).toBe(true);

                    expect(
                        physicsRestore.valid,
                        "match state was disturbed by the physics " +
                        "condition"
                    ).toBeNull();

                    // ---- TASK 7: RENDERER ----
                    const rinA = await patchNoOp(pageA, "renderer");
                    const rinB = await patchNoOp(pageB, "renderer");

                    const rStateA = await snapshot(pageA, SEARCH);
                    const rStateB = await snapshot(pageB, SEARCH);

                    renderPatch = {
                        installedA: rinA.installed,
                        installedB: rinB.installed,
                        originalName: rinA.originalName,
                        runningA: rStateA.pool3dRunning,
                        runningB: rStateB.pool3dRunning,
                        valid: invalidIgnoringLoop(rStateA, rStateB)
                    };

                    console.log(
                        "\n[CP292 RENDER SUPPRESSED - APPLIED]\n" +
                        `installed A=${rinA.installed} ` +
                        `B=${rinB.installed} ` +
                        `original=${rinA.originalName}\n` +
                        `pool3dRunning A=${rStateA.pool3dRunning} ` +
                        `B=${rStateB.pool3dRunning}\n` +
                        `matchState valid=${renderPatch.valid === null}` +
                        (renderPatch.valid === null
                            ? "" : ` (${renderPatch.valid})`));

                    expect(
                        renderPatch.valid,
                        "suppressing renderer.render changed match, " +
                        "network or game-over state"
                    ).toBeNull();

                    expect(
                        rStateA.pool3dRunning === true &&
                        rStateB.pool3dRunning === true,
                        "the frame loop stopped running during the " +
                        "renderer condition"
                    ).toBe(true);

                    await fourMicro(
                        pageA, pageB, "RENDER SUPPRESSED", renderRows);

                } finally {

                    // ---- TASK 8: RESTORE, ALWAYS, BOTH SLOTS ----
                    //
                    // Both are attempted even if one throws, and a
                    // failed read is reported rather than
                    // restoration being claimed.
                    try {

                        const rrA = await restorePatch(pageA, "renderer");
                        const rrB = await restorePatch(pageB, "renderer");

                        // Belt and braces: if the physics slot is
                        // still installed because the run broke
                        // between conditions, put it back too.
                        const pfA = await restorePatch(pageA, "physics");
                        const pfB = await restorePatch(pageB, "physics");

                        const finA = await snapshot(pageA, SEARCH);
                        const finB = await snapshot(pageB, SEARCH);

                        const leftoverFound =
                            pfA.restored !== null ||
                            pfB.restored !== null;

                        renderRestore = {
                            restoredA: rrA.restored,
                            restoredB: rrB.restored,
                            callsA: rrA.calls,
                            callsB: rrB.calls,
                            leftoverPhysicsA: pfA.restored,
                            leftoverPhysicsB: pfB.restored,
                            runningA: finA.pool3dRunning,
                            runningB: finB.pool3dRunning,
                            valid: invalidIgnoringLoop(finA, finB)
                        };

                        console.log(
                            "\n[CP292 RESTORE]\n" +
                            `A:\n  pool3dRunning=${finA.pool3dRunning}\n` +
                            `  matchState={adapterMatchId=${
                                Boolean(finA.adapterMatchId)} ` +
                            `isNetworkMatch=${finA.isNetworkMatch} ` +
                            `gameOver=${finA.gameOver} ` +
                            `turnState=${finA.turnState}}\n` +
                            `B:\n  pool3dRunning=${finB.pool3dRunning}\n` +
                            `  matchState={adapterMatchId=${
                                Boolean(finB.adapterMatchId)} ` +
                            `isNetworkMatch=${finB.isNetworkMatch} ` +
                            `gameOver=${finB.gameOver} ` +
                            `turnState=${finB.turnState}}\n` +
                            `renderer restored A=${rrA.restored} ` +
                            `B=${rrB.restored} ` +
                            `no-op calls A=${rrA.calls} B=${rrB.calls}\n` +
                            "leftover physics patch found = " +
                            `${leftoverFound}\n` +
                            `matchState valid=${
                                renderRestore.valid === null}`);

                    } catch (error) {

                        restoreError = error && error.message
                            ? error.message : String(error);

                        console.log(
                            "\n[CP292 RESTORE]\n" +
                            "FAILED - restoration could not be " +
                            "confirmed. Reporting the failure rather " +
                            "than claiming the patches are gone:\n" +
                            `  ${restoreError}`);

                    }

                }

                expect(
                    restoreError,
                    "the restore step itself failed; a patch may " +
                    "still be installed"
                ).toBeNull();

                expect(
                    renderRestore !== null &&
                    renderRestore.restoredA === true &&
                    renderRestore.restoredB === true,
                    "renderer.render was not restored on both pages"
                ).toBe(true);

                expect(
                    renderRestore.runningA === true &&
                    renderRestore.runningB === true,
                    "the frame loop is not running at the end"
                ).toBe(true);

                expect(
                    renderRestore.valid,
                    "match state did not survive the experiment"
                ).toBeNull();

                // ====================================
                // TASK 10: IDLE CONTROL
                // ====================================
                const idleRows = [];

                for (let i = 1; i <= 2; i += 1) {

                    const m = await measurePage(pageIdle);

                    console.log(
                        `\n[CP292 IDLE ${i}]\n` +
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

                console.log(
                    "\n[CP292 SUMMARY]\n" +
                    `NORMAL             A wall=${w(normal.a)} ` +
                    `work=${pw(normal.a)}\n` +
                    `NORMAL             B wall=${w(normal.b)} ` +
                    `work=${pw(normal.b)}\n` +
                    `PHYSICS SUPPRESSED A wall=${w(physicsRows.a)} ` +
                    `work=${pw(physicsRows.a)}\n` +
                    `PHYSICS SUPPRESSED B wall=${w(physicsRows.b)} ` +
                    `work=${pw(physicsRows.b)}\n` +
                    `RENDER SUPPRESSED  A wall=${w(renderRows.a)} ` +
                    `work=${pw(renderRows.a)}\n` +
                    `RENDER SUPPRESSED  B wall=${w(renderRows.b)} ` +
                    `work=${pw(renderRows.b)}\n` +
                    `IDLE                 wall=${w(idleRows)} ` +
                    `work=${pw(idleRows)}\n` +
                    "no-op invocation counts (proof the loop kept " +
                    "running and kept reaching each call site): " +
                    `physics A=${physicsRestore
                        ? physicsRestore.callsA : "n/a"} ` +
                    `B=${physicsRestore
                        ? physicsRestore.callsB : "n/a"} ` +
                    `renderer A=${renderRestore
                        ? renderRestore.callsA : "n/a"} ` +
                    `B=${renderRestore
                        ? renderRestore.callsB : "n/a"}`);

                console.log(
                    "\n  Reading it, with the two limits that hold " +
                    "whatever the numbers say:\n" +
                    "  1. pool3d.physics is the GameplayScene, so the " +
                    "PHYSICS condition suppresses\n" +
                    "     GameplayScene.step - Rapier stepping, mesh " +
                    "sync and replay advancement\n" +
                    "     together. A separation there is NOT a " +
                    "Rapier finding.\n" +
                    "  2. A separation on the RENDER side is NOT a " +
                    "Three.js or WebGL finding: it\n" +
                    "     says the per-frame draw call participates, " +
                    "not which layer inside it.\n" +
                    "  physics ms + render high  -> PHYSICS-SIDE " +
                    "CORRELATION\n" +
                    "  physics high + render ms  -> RENDERER-SIDE " +
                    "CORRELATION\n" +
                    "  both ms                   -> BOTH-SIDES-" +
                    "CORRELATED, further isolation needed\n" +
                    "  neither ms                -> COMPONENT " +
                    "ISOLATION DID NOT REMOVE STALL\n" +
                    "  no clear separation       -> INCONCLUSIVE; do " +
                    "not average contradictory samples\n" +
                    "  A zero no-op count would mean the suppression " +
                    "never actually ran and the\n" +
                    "  condition is vacuous - check it before reading " +
                    "anything else.");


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
