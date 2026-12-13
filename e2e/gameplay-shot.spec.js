import { test, expect, chromium } from "@playwright/test";

import { SHOT_USER_A, SHOT_USER_B }
    from "./support/testEnvironment.js";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// ONE REAL SHOT - CHECKPOINT 7
// ============================================================
//
// Checkpoint 5 proved two browsers reach the same PLAYING match.
// It proved nothing about playing. This does exactly one thing
// beyond it: a real player takes a real shot.
//
//   real Chromium mouse on the real WebGL canvas
//     -> InputController3D pointer handlers
//     -> raycast onto the cloth plane -> aim direction
//     -> drag -> power -> release
//     -> GameplayScene.onRelease -> net.sendShot()
//     -> pool:shot over the real socket
//     -> server validateShot() + authoritative Rapier simulation
//     -> pool:shotResult + pool:turnChanged to BOTH clients
//
// ---- THE TEST NEVER TOUCHES THE GAME ----
// It does not emit pool:shot, call sendShot(), invoke a handler,
// dispatch an event, inject state, intercept a frame or mock a
// socket. It moves a mouse. Everything else is the application.
//
// page.evaluate appears only to READ state the application has
// already published on window (main3d.js:445 window.pool3d,
// :501 window.poolGame), and to PROJECT a world coordinate to a
// screen coordinate using the page's own camera - arithmetic on
// a cloned vector, mutating nothing.
//
// ---- WHAT IS DELIBERATELY NOT ASSERTED ----
// Not foul, not legal, not exact coordinates, not
// simulationSteps, not simulationMs. The direction of a real
// shot comes from a raycast through viewport pixels, so ball
// positions are reproducible only for one exact viewport - and
// this test's subject is the authoritative pipeline, not the
// physics. A foul is an acceptable outcome; ending the game is
// not, and is asserted against.

/** Mirrors src/shared/money.js. */
const UNITS_PER_USDT = 1_000_000;

/**
 * The TOKYO entry fee (src/match/StakeConfig.js,
 * server/config/stakes.js allowlist).
 *
 * One tier per spec, because the matchmaking queue is keyed on
 * (mode, entry_fee): SYDNEY belongs to matchmaking.spec.js,
 * LISBON to two-player-match.spec.js, TOKYO to this file.
 */
const STAKE = 8 * UNITS_PER_USDT;

const ROOM = ".p3d-room--tokyo .p3d-room__play";

/**
 * Manually created contexts do NOT inherit the config's `use`
 * block - Playwright's own `context` fixture passes those
 * options in, and browser.newContext() on its own receives
 * none - so baseURL has to be stated. It matches
 * playwright.config.js.
 */
const BASE_URL = "http://127.0.0.1:5173";

/**
 * The searching overlay's root class. `p3d-lobby__status` is
 * used by BOTH the searching view and LobbyView, so searching
 * selectors are scoped to `.p3d-overlay`, which main3d.js uses
 * exactly once (:652).
 */
const SEARCH = ".p3d-overlay";

/** Drag length in pixels. power = distance / FULL_POWER_PIXELS. */
const POWER_DRAG_PX = 50;

/**
 * FULL_POWER_PIXELS is 220 in InputController3D, so a 50px drag
 * is ~0.227 - comfortably above MIN_SHOT_POWER (0.02, both
 * client and server) and soft enough that a pot, a scratch or a
 * potted 8 are all off the table.
 */
const EXPECTED_POWER = POWER_DRAG_PX / 220;

/** Collects everything that would make a page result a lie. */
function watch(page, label) {

    const state = {
        label,
        consoleErrors: [],
        pageErrors: [],
        crashed: false
    };

    page.on("console", (m) => {
        if (m.type() === "error") {
            state.consoleErrors.push(m.text());
        }
    });

    page.on("pageerror", (e) => state.pageErrors.push(e.message));
    page.on("crash", () => { state.crashed = true; });

    return state;

}

function report(state) {
    return `[${state.label}] crashed=${state.crashed} ` +
        `pageerrors=${state.pageErrors.length} ` +
        `consoleErrors=${state.consoleErrors.length}` +
        (state.pageErrors.length
            ? "\n  " + state.pageErrors.join("\n  ") : "") +
        (state.consoleErrors.length
            ? "\n  " + state.consoleErrors.join("\n  ") : "");
}

/** Signs in through the REAL login form and waits for the lobby. */
async function signIn(page, user, state) {

    await page.goto("/", { waitUntil: "domcontentloaded" });

    const identifier = page.getByPlaceholder("Username or email");
    const password = page.getByPlaceholder("Password");

    await expect(identifier, report(state)).toBeVisible();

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
        `[${state.label}] POST /api/auth/login returned ` +
        `${response.status()}`
    ).toBe(200);

    await expect(page.locator(".p3d-lobby"), report(state))
        .toBeVisible();

    await expect(page.locator(".p3d-room"), report(state))
        .toHaveCount(16);

    // The lobby opens on its modes (2X/4X/8X/16X); choosing 2X
    // shows the venue carousel and its PLAY buttons.
    await page.locator(".p3d-lobby__mode--2x").click();

}

/**
 * READ-ONLY view of the gameplay handoff and the shot lifecycle.
 *
 * Every field is either rendered DOM or a global the application
 * publishes itself. Nothing is called, set or triggered.
 */
function gameplaySnapshot(page) {

    return page.evaluate((scope) => {

        const overlay = document.querySelector(scope);
        const lobby = document.querySelector(".p3d-lobby");

        const net = window.poolNetwork || null;
        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;

        const r = adapter ? adapter.lastServerResult : null;

        return {
            overlayDisplay: overlay
                ? getComputedStyle(overlay).display : null,
            lobbyDisplay: lobby
                ? getComputedStyle(lobby).display : null,

            netMatchId: net ? net.matchId : null,

            adapterMatchId: adapter ? adapter.matchId : null,
            localPlayerId: adapter ? adapter.localPlayerId : null,
            currentPlayerId: adapter
                ? adapter.currentPlayerId : null,
            isMyTurn: adapter ? adapter.isMyTurn : null,
            shotInProgress: adapter
                ? adapter.shotInProgress : null,
            pendingShot: adapter ? adapter.pendingShot : null,
            lastShotId: adapter ? adapter.lastShotId : null,

            // The authoritative outcome, as the SERVER reported
            // it to THIS browser. Read independently on each
            // page - never copied from the other.
            serverShotId: r ? r.serverShotId : null,
            nextPlayerId: r ? r.nextPlayerId : null,
            gameOver: r ? r.gameOver : null,
            pocketedBalls: r ? r.pocketedBalls : null,
            foul: r ? r.foul : null,
            legal: r ? r.legal : null,

            // ---- CP64: WHY THE SHOT FOULED ----
            //
            // Names taken from the wire payload
            // (PoolMatchState.resolveShot :699-724), NOT from the
            // rules object: the field is `scratch` there, while
            // GameRules calls the same thing cueBallScratch. The
            // server log prints only first/potted/foul, so these
            // four are the difference between naming the foul and
            // guessing between SCRATCH, CUE_BALL_OFF_TABLE,
            // OBJECT_BALL_OFF_TABLE and OTHER.
            //
            // railContact is here because OTHER is defined as
            // "nothing potted AND no rail contact" - without it
            // that branch cannot be confirmed or excluded.
            //
            // cueBallOffTable has no wire field of its own; it is
            // reported through foulReason, as the note at :704-710
            // states.
            //
            // Same evaluate, same round trip. Nothing added.
            foulReason: r ? r.foulReason : null,
            scratch: r ? r.scratch : null,

            // CP66: the server's own ball-in-hand verdict, not the
            // local controller flag. PoolMatchState:729.
            resultBallInHand: r ? r.ballInHand : null,
            railContact: r ? r.railContact : null,
            offTableBalls: r ? r.offTableBalls : null,
            firstContactBall: r ? r.firstContactBall : null,
            resultCueBall: r && r.cueBall
                ? { x: r.cueBall.x, z: r.cueBall.z }
                : null,
            resultBallCount: r && Array.isArray(r.balls)
                ? r.balls.length : null
        };

    }, SEARCH);

}

/**
 * Canvas geometry plus the cue ball, projected to screen space.
 *
 * ---- HOW, AND WHY IT IS NOT CHEATING ----
 * The application already exposes window.pool3d (Pool3D) and
 * window.poolGame (GameplayScene). pool3d.camera is the camera
 * the renderer actually draws with - GameplayCamera is handed
 * that same object in main3d.js and mutates it in place - so
 * projecting through it gives the pixel the player would have to
 * point at.
 *
 * A THREE.Vector3 is obtained by CLONING one the page already
 * owns (camera.position.clone()), because Rapier's
 * body.translation() returns a plain {x,y,z} with no project().
 * The clone is scratch arithmetic; the camera and the scene are
 * only read.
 *
 * Nothing here decides the shot. It converts a world position
 * into the screen coordinate a human would aim at, and the mouse
 * does the rest through the real input controller.
 */
function canvasGeometry(page) {

    return page.evaluate(() => {

        const pool = window.pool3d;
        const game = window.poolGame;

        if (!pool || !game || !pool.renderer || !game.rack) {
            return { ok: false, reason: "engine not exposed" };
        }

        const canvas = pool.renderer.domElement;

        if (!canvas) {
            return { ok: false, reason: "no canvas" };
        }

        const rect = canvas.getBoundingClientRect();
        const cam = pool.camera;

        const cue = game.cueBall.getPosition();

        if (!cue || !Number.isFinite(cue.x)) {
            return { ok: false, reason: "no cue ball position" };
        }

        // Borrowed, then owned: clone() returns a fresh vector.
        const v = cam.position.clone();

        const project = (x, y, z) => {
            v.set(x, y, z).project(cam);
            return {
                x: rect.left + ((v.x + 1) / 2) * rect.width,
                y: rect.top + ((1 - v.y) / 2) * rect.height
            };
        };

        // The rack centroid, computed from the live object balls.
        // Aiming at it rather than at a hard-coded axis means the
        // test does not assume which end of the table the rack
        // is on.
        const objectBalls = game.rack.balls
            .filter((b) => b !== game.rack.cueBall && b.body);

        let sx = 0;
        let sz = 0;

        for (const b of objectBalls) {
            const p = b.getPosition();
            sx += p.x;
            sz += p.z;
        }

        const n = objectBalls.length || 1;
        const rack = { x: sx / n, y: cue.y, z: sz / n };

        return {
            ok: true,
            rect: {
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height
            },
            viewport: {
                width: window.innerWidth,
                height: window.innerHeight
            },
            cueWorld: { x: cue.x, y: cue.y, z: cue.z },
            rackWorld: rack,
            objectBallCount: objectBalls.length,
            cueScreen: project(cue.x, cue.y, cue.z),
            rackScreen: project(rack.x, rack.y, rack.z)
        };

    });

}

// ============================================================
// CP30 ENGLISH - helpers
// ============================================================
//
// Everything below reads state the application already publishes
// on window, or drives the real mouse. Nothing calls sendShot(),
// setEnglish(), a socket, or any application callback.

/** The english widget's root and its indicator dot. */
const ENGLISH = ".p3d-english";
const ENGLISH_TIP = ".p3d-english__tip";

/**
 * READ-ONLY view of the english pipeline, at the three points
 * where it can be observed from a browser.
 *
 * The three are NOT equivalent, and the difference is the whole
 * point of this section:
 *
 *   controller  what THIS client selected - proves nothing about
 *               the server, and is only ever corroboration
 *   pending     what THIS client put on the wire, readable while
 *               the shot is in flight
 *   broadcast   what the SERVER validated and sent back. On the
 *               OPPONENT's page this is the strong one: that
 *               browser sent nothing, so its copy can only have
 *               come from the server.
 */
function englishSnapshot(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;
        const ui = scene ? scene.englishUI : null;
        const p = scene ? scene.lastShotPayload : null;
        const pending = adapter ? adapter.pendingShot : null;

        const tip = document.querySelector(".p3d-english__tip");
        const root = document.querySelector(".p3d-english");

        return {
            present: Boolean(root),

            controller: scene && scene.shot
                ? { x: scene.shot.englishX, y: scene.shot.englishY }
                : null,

            widget: ui ? { x: ui.x, y: ui.y } : null,

            tipTransform: tip ? tip.style.transform : null,

            classes: root ? root.className : null,

            pending: pending
                ? {
                    englishX: pending.englishX,
                    englishY: pending.englishY,
                    keys: Object.keys(pending).sort()
                }
                : null,

            broadcast: p
                ? {
                    shotId: p.shotId,
                    serverShotId: p.serverShotId,
                    englishX: p.englishX,
                    englishY: p.englishY,
                    keys: Object.keys(p).sort()
                }
                : null
        };

    });

}

/**
 * ============================================================
 * CP64 PERF PROBE - MEASUREMENT ONLY, NO ASSERTIONS
 * ============================================================
 *
 * Separates "the page's main thread is blocked" from "Playwright
 * transport is slow". Those are different problems with different
 * fixes and the wall-clock number alone cannot tell them apart.
 *
 * ---- HOW THE DISCRIMINATION WORKS ----
 *
 * Each probe returns the PAGE'S OWN performance.now(). Node times
 * the same call from outside. Comparing the two answers it:
 *
 *   browserDelta ~= nodeMs   the page's clock advanced by the
 *                            same amount Node waited, so the time
 *                            was spent IN THE PAGE - a blocked or
 *                            saturated main thread
 *
 *   browserDelta << nodeMs   the page barely moved while Node
 *                            waited, so the time went somewhere
 *                            outside it - transport, or the
 *                            driver
 *
 * ---- THE RAF SAMPLER ----
 *
 * One evaluate that returns a Promise; Playwright awaits it. No
 * polling loop (each poll would itself be an expensive round
 * trip) and no sleep - the delay IS the measurement window.
 *
 * It installs nothing on window and leaves nothing behind: the
 * closure holds the samples and resolves with the summary. It
 * adds one rAF callback alongside the application's own, which
 * observes the frame cadence without altering it.
 *
 * maxFrameGap is the number that matters. A blocked main thread
 * shows one enormous gap; a merely slow one shows a high average
 * with a comparable maximum.
 */
async function probePerf(page, label, sampleMs = 2_000) {

    const evals = [];

    for (let i = 0; i < 3; i += 1) {

        const started = performance.now();

        // The smallest possible payload. No application query, no
        // DOM read, no traversal - anything else would measure
        // the query rather than the round trip.
        const browserNow = await page.evaluate(() => performance.now());

        evals.push({
            nodeMs: Math.round(performance.now() - started),
            browserNow
        });

    }

    const browserDeltas = [];

    for (let i = 1; i < evals.length; i += 1) {
        browserDeltas.push(
            Math.round(evals[i].browserNow - evals[i - 1].browserNow));
    }

    const frames = await page.evaluate((ms) => new Promise((resolve) => {

        const t0 = performance.now();
        const times = [];

        const tick = () => {

            const now = performance.now();

            times.push(now);

            if (now - t0 >= ms) {

                const gaps = [];

                for (let i = 1; i < times.length; i += 1) {
                    gaps.push(times[i] - times[i - 1]);
                }

                resolve({
                    elapsed: Math.round(now - t0),
                    frames: times.length,
                    averageFrameInterval: gaps.length
                        ? Math.round(
                            gaps.reduce((a, b) => a + b, 0) / gaps.length)
                        : null,
                    maxFrameGap: gaps.length
                        ? Math.round(Math.max(...gaps))
                        : null
                });

                return;

            }

            requestAnimationFrame(tick);

        };

        requestAnimationFrame(tick);

    }), sampleMs);

    console.log(
        `\n[CP64 PERF] ${label}\n` +
        `  evaluate #1 = ${evals[0].nodeMs} ms\n` +
        `  evaluate #2 = ${evals[1].nodeMs} ms\n` +
        `  evaluate #3 = ${evals[2].nodeMs} ms\n` +
        `  page-clock advance between calls = ` +
        `${JSON.stringify(browserDeltas)} ms\n` +
        `\n[CP64 PERF] ${label} RAF samples\n` +
        `  elapsed              = ${frames.elapsed} ms\n` +
        `  frames               = ${frames.frames}\n` +
        `  averageFrameInterval = ${frames.averageFrameInterval} ms\n` +
        `  maxFrameGap          = ${frames.maxFrameGap} ms`
    );

    return { evals, browserDeltas, frames };

}

/**
 * ============================================================
 * CP64 LATENCY PROBE - MEASUREMENT ONLY
 * ============================================================
 *
 * Times ONE of each Playwright operation, individually, so the
 * cost of a browser round trip can be compared between a page
 * showing the lobby and the same page with the 3D scene live.
 *
 * ---- WHY THE PRESS IS CONDITIONAL ----
 *
 * A press and release with no drag leaves power at 0, below
 * MIN_SHOT_POWER, which InputController3D reports as onCancel
 * (:329-337). GameplayScene routes onCancel to placeCueBall()
 * WHENEVER ball-in-hand is active (:2366-2375) - so the same
 * "harmless" probe silently becomes a real cue-ball placement in
 * exactly that state. It is SKIPPED there and the reason is
 * reported, rather than substituted with something else.
 *
 * The same applies to an interactive element under the point: a
 * press there is a click on a real control. Checked with
 * elementFromPoint, not assumed from coordinates.
 *
 * Everywhere else the gesture is a no-op round trip:
 * beginPowering() followed by cancelPowering(), which is
 * symmetric, sends nothing and leaves no state behind.
 *
 * mouse.move over a live canvas re-aims the cue through
 * _emitAim. That is why this is only ever called where the aim
 * is about to be set again, or where the turn is already over.
 */
/**
 * ============================================================
 * CP285 PROCESS-ISOLATION EXPERIMENT - DIAGNOSTIC ONLY
 * ============================================================
 *
 * ---- THE LITERAL EXPERIMENT IS NOT REACHABLE HERE ----
 *
 * CP285 asked for gameplay pages A and B in two SEPARATE
 * Chromium processes. That cannot be done without duplicating
 * the whole match, for reasons that are structural rather than
 * stylistic:
 *
 *   * the test receives ONE `browser` fixture and both contexts
 *     come from it (`test(..., async ({ browser }) =>`)
 *   * a second Chromium process means new contexts, new pages,
 *     new sessions - so a second login, a second matchmaking
 *     join and a second escrowed match
 *   * SHOT_USER_A / SHOT_USER_B are owned by this spec alone and
 *     the run ASSERTS they hold zero seats before it starts, so
 *     they cannot be signed in twice
 *
 * Task 8 says to report that constraint rather than build a
 * large fragile duplicate. This is that report, and this is the
 * experiment that IS available.
 *
 * ---- WHAT IS MEASURED INSTEAD ----
 *
 * The question is whether sharing one Chromium process is what
 * produces the stall. That does not require the stalling pages
 * to be the gameplay pages - it requires two pages in the same
 * state, one sharing the process with the live gameplay pages
 * and one not:
 *
 *   SHARED    a fresh idle page in the SAME browser as A and B
 *   ISOLATED  a fresh idle page in a SECOND Chromium process
 *
 * Both sit on the same URL, unauthenticated, at the login shell.
 * That matters: syncEngineToView() gates the render loop to
 * VIEW.MATCH (main3d.js), so neither probe page is rendering.
 * Any stall they show is therefore contention from OUTSIDE
 * themselves - which is exactly the hypothesis.
 *
 * A and B are measured too, unchanged, so the run contains all
 * four cells:
 *
 *   A, B, SHARED   one process, with two live 3D renderers in it
 *   ISOLATED       its own process
 *
 *   A/B/SHARED stall and ISOLATED does not -> shared-process
 *              contention supported
 *   ISOLATED stalls as well                -> not supported;
 *              look above the browser
 *
 * ---- WHAT IT DOES NOT TOUCH ----
 *
 * It never authenticates, never joins matchmaking, never clicks
 * anything and never navigates A or B. It adds one context to
 * the existing browser and one new browser, and closes both.
 * The gameplay sequence is untouched.
 *
 * TEMPORARY SCAFFOLDING. DELETE ONCE THE RESULT IS RECORDED.
 */
async function probeProcessIsolation(browser, rounds = 4) {

    // The same three flags the config resolves, read FROM the
    // config rather than retyped, so the second process cannot
    // drift from the first.
    const cfg = (await import("../playwright.config.js")).default;

    const chromiumProject = cfg.projects.find(
        (p) => p.name === "chromium");

    const args = chromiumProject &&
        chromiumProject.use &&
        chromiumProject.use.launchOptions
        ? chromiumProject.use.launchOptions.args
        : null;

    console.log(
        "\n[CP285 ARGS] second process will launch with " +
        JSON.stringify(args));

    if (!Array.isArray(args) || args.length !== 3) {
        console.log(
            "[CP285] ABORTED - could not read the three CP68 " +
            "flags from playwright.config.js. Refusing to launch " +
            "a second process with different arguments, because " +
            "the comparison would then be meaningless.");
        return null;
    }

    let isolatedBrowser = null;
    let sharedContext = null;
    let isolatedContext = null;

    try {

        sharedContext = await browser.newContext({
            baseURL: BASE_URL });

        const sharedPage = await sharedContext.newPage();

        await sharedPage.goto("/", {
            waitUntil: "domcontentloaded" });

        isolatedBrowser = await chromium.launch({ args });

        isolatedContext = await isolatedBrowser.newContext({
            baseURL: BASE_URL });

        const isolatedPage = await isolatedContext.newPage();

        await isolatedPage.goto("/", {
            waitUntil: "domcontentloaded" });

        // ---- TASK 6: PROCESS IDENTITY, WITHOUT GUESSING ----
        //
        // Structural identity is certain: two distinct Browser
        // instances, and `browser !== isolatedBrowser`. A real
        // OS pid is reported ONLY if Playwright hands one over
        // through a documented accessor; nothing is invented and
        // no private channel is opened.
        const pidOf = (b) => {
            try {
                const proc = typeof b.process === "function"
                    ? b.process() : null;
                return proc && typeof proc.pid === "number"
                    ? proc.pid : null;
            } catch (e) {
                return null;
            }
        };

        console.log(
            "\n[CP285 PROCESS]\n" +
            `  distinct Browser instances = ${
                browser !== isolatedBrowser}\n` +
            `  shared browser version     = ${browser.version()}\n` +
            `  isolated browser version   = ${
                isolatedBrowser.version()}\n` +
            `  shared browser pid         = ${
                pidOf(browser) === null
                    ? "not exposed" : pidOf(browser)}\n` +
            `  isolated browser pid       = ${
                pidOf(isolatedBrowser) === null
                    ? "not exposed" : pidOf(isolatedBrowser)}`);

        return { sharedPage, isolatedPage, isolatedBrowser,
            sharedContext, isolatedContext };

    } catch (error) {

        console.log(
            `[CP285] setup failed: ${error.message}`);

        if (isolatedContext) {
            await isolatedContext.close().catch(() => {});
        }
        if (isolatedBrowser) {
            await isolatedBrowser.close().catch(() => {});
        }
        if (sharedContext) {
            await sharedContext.close().catch(() => {});
        }

        return null;

    }

}

/**
 * The four-cell comparison. Every individual result is printed.
 *
 * Uses probePageClockGap() - one bounded page.evaluate, a
 * 20,000-iteration integer loop between two clock reads, no rAF,
 * no setTimeout, no listeners, no poll.
 */
async function runProcessIsolationExperiment(browser, pageA, pageB,
    rounds = 4) {

    const rig = await probeProcessIsolation(browser, rounds);

    if (rig === null) {
        console.log("[CP285] experiment not run.");
        return;
    }

    const line = (label, m) =>
        `  ${label} wall=${m.wallMs}ms ` +
        `pageWork=${m.pageWorkMs}ms ` +
        `pageNow=${m.pageNow} ` +
        `hidden=${m.hidden} ` +
        `visibility=${m.visibilityState} ` +
        `focus=${m.hasFocus}`;

    try {

        console.log(
            "\n[CP285 CONTROL]  A, B and SHARED are all in ONE " +
            "Chromium process");

        for (let round = 1; round <= rounds; round += 1) {

            const a = await probePageClockGap(pageA);
            const b = await probePageClockGap(pageB);
            const s = await probePageClockGap(rig.sharedPage);

            console.log(
                `round=${round}\n` +
                line("A       (gameplay)", a) + "\n" +
                line("B       (gameplay)", b) + "\n" +
                line("SHARED  (idle)    ", s));

        }

        console.log(
            "\n[CP285 ISOLATED]  a SECOND Chromium process, same " +
            "flags, same URL, same idle state as SHARED");

        for (let round = 1; round <= rounds; round += 1) {

            const i = await probePageClockGap(rig.isolatedPage);

            console.log(
                `round=${round}\n` +
                line("ISOLATED(idle)    ", i));

        }

    } finally {

        await rig.isolatedContext.close().catch(() => {});
        await rig.isolatedBrowser.close().catch(() => {});
        await rig.sharedContext.close().catch(() => {});

    }

}

/**
 * ============================================================
 * CP284 BOUNDED TIMING PROBES - DIAGNOSTIC ONLY
 * ============================================================
 *
 * ---- WHY CP283's PROBE COULD HANG, AND WHY THESE CANNOT ----
 *
 * probePageScheduling() resolves ONLY from inside its rAF
 * callback. A page whose rAF stops firing can therefore never
 * settle that promise, and page.evaluate waits until the test
 * timeout. CP283 measured 2 frames in 3.6s on BOTH pages - a
 * page that close to suspended is exactly the case the probe
 * could not survive, so it was built on the mechanism it was
 * sent to measure. probePerf()'s sampler has the same shape and
 * is a latent hang for the same reason.
 *
 * Everything below returns from a DIRECT page.evaluate return.
 * No rAF, no setTimeout, no listeners, no expect.poll, no sleep.
 * Each measurement is bounded by construction: the page does a
 * fixed, trivial amount of synchronous work and returns.
 *
 * ---- THE TWO CLOCKS ----
 *
 * wallMs      measured in NODE around the await
 * pageWorkMs  measured in the PAGE between two adjacent
 *             performance.now() reads
 *
 * wall large + pageWork ~0     the page executed instantly once
 *                              reached; the delay is OUTSIDE the
 *                              page's synchronous work
 * wall large + pageWork large  the main thread was blocked while
 *                              executing
 *
 * DELETE THESE ONCE THE STALL IS ATTRIBUTED.
 */
async function probeRoundTrip(page) {

    const nodeBefore = performance.now();

    const r = await page.evaluate(() => {

        const start = performance.now();

        const state = {
            hidden: document.hidden,
            visibilityState: document.visibilityState,
            hasFocus: document.hasFocus(),
            readyState: document.readyState,
            activeTag: document.activeElement
                ? document.activeElement.tagName : null,
            activeClass: document.activeElement
                ? String(document.activeElement.className || "")
                : null
        };

        const end = performance.now();

        return {
            pageWorkMs: end - start,
            pageNow: end,
            hidden: state.hidden,
            visibilityState: state.visibilityState,
            hasFocus: state.hasFocus,
            readyState: state.readyState,
            activeTag: state.activeTag,
            activeClass: state.activeClass
        };

    });

    return {
        wallMs: Math.round(performance.now() - nodeBefore),
        pageWorkMs: Math.round(r.pageWorkMs * 1000) / 1000,
        pageNow: Math.round(r.pageNow),
        hidden: r.hidden,
        visibilityState: r.visibilityState,
        hasFocus: r.hasFocus,
        readyState: r.readyState,
        activeTag: r.activeTag,
        activeClass: r.activeClass
    };

}

/**
 * The same two-clock measurement with a trivial synchronous loop
 * between the clocks, so a BLOCKED main thread and a merely SLOW
 * one can be told apart. 20,000 additions touch no application
 * object, allocate nothing, and cost microseconds on an
 * unobstructed thread.
 */
async function probePageClockGap(page) {

    const nodeBefore = performance.now();

    const r = await page.evaluate(() => {

        const start = performance.now();

        let acc = 0;
        for (let i = 0; i < 20000; i += 1) {
            acc += i;
        }

        const end = performance.now();

        return {
            pageWorkMs: end - start,
            pageNow: end,
            checksum: acc,
            hidden: document.hidden,
            visibilityState: document.visibilityState,
            hasFocus: document.hasFocus()
        };

    });

    return {
        wallMs: Math.round(performance.now() - nodeBefore),
        pageWorkMs: Math.round(r.pageWorkMs * 1000) / 1000,
        pageNow: Math.round(r.pageNow),
        hidden: r.hidden,
        visibilityState: r.visibilityState,
        hasFocus: r.hasFocus
    };

}

/** One page's line in the CP284 round report. */
function cp284Line(label, rt, gap) {
    return `  ${label} wall=${rt.wallMs}ms ` +
        `pageWork=${rt.pageWorkMs}ms ` +
        `loopWall=${gap.wallMs}ms ` +
        `loopWork=${gap.pageWorkMs}ms ` +
        `pageNow=${rt.pageNow} ` +
        `hidden=${rt.hidden} ` +
        `visibility=${rt.visibilityState} ` +
        `focus=${rt.hasFocus} ` +
        `active=${rt.activeTag}` +
        (rt.activeClass ? `.${rt.activeClass}` : "");
}

/**
 * The order experiment. Every individual result is printed - no
 * averages - because the question is whether the SECOND page
 * measured in a pair is the slow one regardless of which page
 * that is.
 */
async function probeCrossPageOrder(pageA, pageB, rounds = 4) {

    console.log("\n[CP284 PROBE]");

    for (let round = 1; round <= rounds; round += 1) {

        const bRt = await probeRoundTrip(pageB);
        const bGap = await probePageClockGap(pageB);
        const aRt = await probeRoundTrip(pageA);
        const aGap = await probePageClockGap(pageA);

        console.log(
            `round=${round}\n` +
            cp284Line("B", bRt, bGap) + "\n" +
            cp284Line("A", aRt, aGap)
        );

    }

    console.log("\n[CP284 PROBE REVERSE]");

    for (let round = 1; round <= rounds; round += 1) {

        const aRt = await probeRoundTrip(pageA);
        const aGap = await probePageClockGap(pageA);
        const bRt = await probeRoundTrip(pageB);
        const bGap = await probePageClockGap(pageB);

        console.log(
            `round=${round}\n` +
            cp284Line("A", aRt, aGap) + "\n" +
            cp284Line("B", bRt, bGap)
        );

    }

}

/**
 * ============================================================
 * CP283 PAGE-SCHEDULING PROBE - DIAGNOSTIC ONLY
 * ============================================================
 *
 * CP282 measured two pages, at the same moment, under the same
 * launch flags and the same renderer:
 *
 *   A   3600ms elapsed,   2 frames, avg gap 2469ms, max 2469ms
 *   B   2011ms elapsed, 122 frames, avg gap   17ms, max   18ms
 *
 * and B's trivial evaluates at 1214ms / 13ms / 2513ms. Mouse
 * dispatch was 2ms / 8ms / 2ms, so the transport is fine and the
 * stall is inside the page.
 *
 * A page whose rAF fires twice in 3.6 seconds is not a slow
 * page - warm gameplay frames cost 2.8ms (CP71/CP72). It is a
 * page that is barely being SCHEDULED. The question this probe
 * exists to answer is why, and the candidates - hidden,
 * occluded, unfocused, or throttled for some other reason - are
 * all observable properties of the page itself.
 *
 * ---- ONE ROUND TRIP, DELIBERATELY ----
 *
 * Everything below runs inside a SINGLE page.evaluate that
 * resolves once with the whole report. A probe made of many
 * evaluates would be measured by the stalls it is trying to
 * measure, and its own round trips would be indistinguishable
 * from the phenomenon. The rAF sampler is the measurement
 * window, so no sleep is used.
 *
 * ---- IT INSTALLS NOTHING PERMANENT ----
 *
 * Three listeners are added and removed before it resolves; the
 * samples live in the closure. Nothing is written to window, no
 * application state is read or touched, and no frame is
 * scheduled beyond one rAF callback alongside the
 * application's own - the same technique probePerf already uses.
 *
 * DELETE THIS ONCE THE SCHEDULING QUESTION IS SETTLED.
 */
async function probePageScheduling(page, label, sampleMs = 5_000) {

    const nodeStarted = performance.now();

    const r = await page.evaluate((ms) => new Promise((resolve) => {

        const t0 = performance.now();

        // ---- A. PAGE STATE, read twice ----
        const snap = () => ({
            at: Math.round(performance.now() - t0),
            hidden: document.hidden,
            visibilityState: document.visibilityState,
            hasFocus: document.hasFocus(),
            readyState: document.readyState,
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            devicePixelRatio: window.devicePixelRatio,
            activeElementTag: document.activeElement
                ? document.activeElement.tagName : null,
            activeElementClass: document.activeElement
                ? String(document.activeElement.className || "") : null
        });

        const before = snap();

        // ---- E. TRANSITIONS, while sampling ----
        const transitions = [];
        let lastHidden = document.hidden;
        let lastVis = document.visibilityState;
        let lastFocus = document.hasFocus();

        const note = (field, from, to) => {
            transitions.push({
                at: Math.round(performance.now() - t0),
                field,
                from,
                to
            });
        };

        const onVis = () => {
            if (document.hidden !== lastHidden) {
                note("hidden", lastHidden, document.hidden);
                lastHidden = document.hidden;
            }
            if (document.visibilityState !== lastVis) {
                note("visibilityState", lastVis,
                    document.visibilityState);
                lastVis = document.visibilityState;
            }
        };

        const onFocusChange = () => {
            const now = document.hasFocus();
            if (now !== lastFocus) {
                note("hasFocus", lastFocus, now);
                lastFocus = now;
            }
        };

        document.addEventListener("visibilitychange", onVis);
        window.addEventListener("focus", onFocusChange);
        window.addEventListener("blur", onFocusChange);

        // ---- C. TRIVIAL SYNCHRONOUS OPERATIONS ----
        //
        // Nine reads of the page clock, nothing else. This is not
        // a benchmark of arithmetic: it measures whether the main
        // thread is being interrupted between two adjacent
        // statements.
        const syncSamples = [];
        for (let i = 0; i < 9; i += 1) {
            const a = performance.now();
            const b = performance.now();
            syncSamples.push(b - a);
        }
        syncSamples.sort((x, y) => x - y);

        // ---- D. WEBGL STATE ----
        let gl = null;
        try {
            const canvas = document.querySelector("canvas");
            const ctx = canvas
                ? (canvas.getContext("webgl2") ||
                   canvas.getContext("webgl"))
                : null;
            if (ctx) {
                const dbg = ctx.getExtension(
                    "WEBGL_debug_renderer_info");
                gl = {
                    vendor: dbg
                        ? ctx.getParameter(dbg.UNMASKED_VENDOR_WEBGL)
                        : ctx.getParameter(ctx.VENDOR),
                    renderer: dbg
                        ? ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL)
                        : ctx.getParameter(ctx.RENDERER),
                    version: ctx.getParameter(ctx.VERSION),
                    canvasWidth: canvas.width,
                    canvasHeight: canvas.height,
                    drawingBufferWidth: ctx.drawingBufferWidth,
                    drawingBufferHeight: ctx.drawingBufferHeight
                };
            }
        } catch (e) {
            gl = { error: String(e && e.message ? e.message : e) };
        }

        // ---- B + F. RAF CADENCE, AND WHAT EACH BIG GAP SAW ----
        const times = [];
        const bigGaps = [];

        const tick = () => {

            const now = performance.now();

            if (times.length > 0) {
                const gap = now - times[times.length - 1];
                if (gap > 500) {
                    bigGaps.push({
                        gapMs: Math.round(gap),
                        atMs: Math.round(now - t0),
                        visibilityState: document.visibilityState,
                        hidden: document.hidden,
                        hasFocus: document.hasFocus(),
                        activeElementTag: document.activeElement
                            ? document.activeElement.tagName : null
                    });
                }
            }

            times.push(now);

            if (now - t0 >= ms) {

                document.removeEventListener(
                    "visibilitychange", onVis);
                window.removeEventListener("focus", onFocusChange);
                window.removeEventListener("blur", onFocusChange);

                const gaps = [];
                for (let i = 1; i < times.length; i += 1) {
                    gaps.push(times[i] - times[i - 1]);
                }

                const over = (n) =>
                    gaps.filter((g) => g > n).length;

                resolve({
                    before,
                    after: snap(),
                    transitions,
                    raf: {
                        elapsedMs: Math.round(now - t0),
                        frames: times.length,
                        averageIntervalMs: gaps.length
                            ? Math.round(gaps.reduce(
                                (a, b) => a + b, 0) / gaps.length)
                            : null,
                        minIntervalMs: gaps.length
                            ? Math.round(Math.min(...gaps)) : null,
                        maxIntervalMs: gaps.length
                            ? Math.round(Math.max(...gaps)) : null,
                        gapsOver100: over(100),
                        gapsOver500: over(500),
                        gapsOver1000: over(1000),
                        gapsOver2000: over(2000)
                    },
                    bigGaps,
                    sync: {
                        medianMs: syncSamples[4],
                        minMs: syncSamples[0],
                        maxMs: syncSamples[syncSamples.length - 1]
                    },
                    gl
                });

                return;

            }

            requestAnimationFrame(tick);

        };

        requestAnimationFrame(tick);

    }), sampleMs);

    const nodeMs = Math.round(performance.now() - nodeStarted);

    console.log(
        `\n[CP283 SCHEDULING] ${label}\n` +
        `  node-side wall clock for this one evaluate = ` +
        `${nodeMs} ms (requested window ${sampleMs} ms)\n` +
        `  page BEFORE = ${JSON.stringify(r.before)}\n` +
        `  page AFTER  = ${JSON.stringify(r.after)}\n` +
        `  transitions = ${JSON.stringify(r.transitions)}\n` +
        `  RAF: elapsed=${r.raf.elapsedMs}ms frames=${r.raf.frames} ` +
        `avg=${r.raf.averageIntervalMs}ms ` +
        `min=${r.raf.minIntervalMs}ms max=${r.raf.maxIntervalMs}ms\n` +
        `  RAF gaps: >100ms=${r.raf.gapsOver100} ` +
        `>500ms=${r.raf.gapsOver500} ` +
        `>1000ms=${r.raf.gapsOver1000} ` +
        `>2000ms=${r.raf.gapsOver2000}\n` +
        `  gap detail  = ${JSON.stringify(r.bigGaps)}\n` +
        `  sync perf.now deltas: median=${r.sync.medianMs}ms ` +
        `min=${r.sync.minMs}ms max=${r.sync.maxMs}ms\n` +
        `  WebGL = ${JSON.stringify(r.gl)}`
    );

    return r;

}


async function probeLatency(page, label) {

    const pre = await page.evaluate(() => {

        const scene = window.poolGame || null;
        const pool = window.pool3d || null;

        const canvas = pool && pool.renderer
            ? pool.renderer.domElement
            : null;

        const rect = canvas
            ? canvas.getBoundingClientRect()
            : null;

        const usable = Boolean(
            rect && rect.width > 0 && rect.height > 0);

        const point = usable
            ? {
                x: Math.round(rect.left + rect.width / 2),
                y: Math.round(rect.top + rect.height / 2)
            }
            : {
                x: Math.max(1, Math.round(window.innerWidth / 2)),
                y: Math.max(1, window.innerHeight - 2)
            };

        const el = document.elementFromPoint(point.x, point.y);

        return {

            point,

            element: el
                ? el.tagName + (
                    el.className
                        ? "." + String(el.className)
                            .trim().split(/\s+/).join(".")
                        : ""
                )
                : null,

            // A press here would be a click on a real control.
            interactive: Boolean(
                el && typeof el.closest === "function" &&
                el.closest(
                    "button, a, input, select, textarea, " +
                    "[role=button], .p3d-room__play, " +
                    ".p3d-english, .p3d-pocket-call"
                )
            ),

            sceneLive: Boolean(
                scene && scene.net && scene.net.matchId),

            ballInHandActive: Boolean(
                scene && scene.ballInHand &&
                scene.ballInHand.active),

            canvasPresent: usable

        };

    });

    const t = {
        move: null, down: null, up: null, evaluate: null,
        skipped: null
    };

    let started = performance.now();
    await page.mouse.move(pre.point.x, pre.point.y);
    t.move = Math.round(performance.now() - started);

    if (pre.ballInHandActive) {

        t.skipped =
            "ball-in-hand is active - a press/release would be " +
            "routed to placeCueBall() and would change gameplay " +
            "state";

    } else if (pre.interactive) {

        t.skipped =
            `an interactive element (${pre.element}) is under the ` +
            "probe point - a press there would be a real click";

    } else {

        started = performance.now();
        await page.mouse.down();
        t.down = Math.round(performance.now() - started);

        started = performance.now();
        await page.mouse.up();
        t.up = Math.round(performance.now() - started);

    }

    started = performance.now();
    await page.evaluate(() => document.readyState);
    t.evaluate = Math.round(performance.now() - started);

    console.log(
        `[CP64 latency] ${label}\n` +
        `  point=${JSON.stringify(pre.point)} ` +
        `element=${JSON.stringify(pre.element)} ` +
        `sceneLive=${pre.sceneLive} ` +
        `canvasPresent=${pre.canvasPresent}\n` +
        `  ${label} mouse.move = ${t.move} ms\n` +
        `  ${label} mouse.down = ${t.down} ms\n` +
        `  ${label} mouse.up   = ${t.up} ms\n` +
        `  ${label} evaluate   = ${t.evaluate} ms` +
        (t.skipped
            ? `\n  NOT MEASURED (down/up): ${t.skipped}`
            : "")
    );

    return t;

}

// CP67: DIAGNOSTIC_OBSERVE_MS is gone. It was the only delay in
// this file, it existed for a diagnostic sample CP66 removed, and
// its last reference went with it. There is now no sleep of any
// kind in this spec - every wait is a poll on observable state.

/**
 * ============================================================
 * CP64 DIAGNOSTIC ONLY - READ-ONLY, NO ASSERTIONS
 * ============================================================
 *
 * Every gate on the real-mouse shot path, read in ONE evaluate so
 * they all describe the same instant. Nothing here is asserted;
 * this exists to tell four failures apart that today all look
 * identical from outside the browser:
 *
 *   A  the pointer never reaches _onPointerUp at all
 *   B  _onPointerUp reaches one of its silent early returns
 *   C  net.sendShot() ran and pendingShot exists
 *   D  the server got the shot and rejected or dropped it
 *
 * ---- WHAT MAKES THIS READ-ONLY ----
 * Five methods are CALLED: canPlayerShoot(), canShoot(),
 * isAuthoritative(), turn.getState() and turn.canAim(). All five
 * are pure predicates over state this snapshot is already
 * reading - none of them sets a field, emits an event or touches
 * the socket. Everything else is a plain property read.
 *
 * ---- elementFromPoint IS THE ONE THAT SETTLES A ----
 * _onPointerDown is bound to the RENDERER'S CANVAS, while
 * pointermove and pointerup are bound to window. So a press that
 * lands on any element stacked above the canvas never sets
 * isPowering, and the later window-level pointerup then returns
 * at `if (!this.isPowering)` having done nothing and said
 * nothing. Asking the DOM what is actually under the aim pixel is
 * the only way to see that from here.
 *
 * @param {object|null} aimPoint - the pixel the stroke will use
 */
// eslint-disable-next-line no-unused-vars
// ---- CP67: RETAINED, NOT CALLED ----
//
// Every caller was removed once the gates it exists to prove were
// proven. It is kept because it is the tool that ended a six-phase
// investigation into a silent input path, and re-deriving it the
// next time a gesture goes missing would cost far more than the
// lines it occupies. Call it at the point of failure.
function inputSnapshot(page, aimPoint = null) {

    return page.evaluate((aim) => {

        const scene = window.poolGame || null;
        const pool = window.pool3d || null;
        const adapter = scene ? scene.net : null;
        const input = scene ? scene.input : null;
        const ui = scene ? scene.englishUI : null;
        const root = document.querySelector(".p3d-english");

        const canvas = pool && pool.renderer
            ? pool.renderer.domElement
            : null;

        let elementAtAim = null;
        let aimHitsCanvas = null;

        if (
            aim &&
            typeof document.elementFromPoint === "function"
        ) {

            const el = document.elementFromPoint(aim.x, aim.y);

            elementAtAim = el
                ? el.tagName + (
                    el.className
                        ? "." + String(el.className)
                            .trim().split(/\s+/).join(".")
                        : ""
                )
                : null;

            aimHitsCanvas = Boolean(el && canvas && el === canvas);

        }

        const r = adapter ? adapter.lastServerResult : null;

        return {

            // ---- adapter / authority ----
            adapterMatchId: adapter ? adapter.matchId : null,
            localPlayerId: adapter ? adapter.localPlayerId : null,
            currentPlayerId: adapter
                ? adapter.currentPlayerId : null,
            isMyTurn: adapter ? adapter.isMyTurn : null,
            connected: adapter ? adapter.connected : null,
            isAuthoritative: adapter
                ? adapter.isAuthoritative() : null,
            adapterCanShoot: adapter ? adapter.canShoot() : null,
            shotInProgress: adapter
                ? adapter.shotInProgress : null,
            pendingShot: adapter ? adapter.pendingShot : null,
            lastShotId: adapter ? adapter.lastShotId : null,

            // ---- the authoritative result, if any ----
            serverShotId: r ? r.serverShotId : null,
            gameOver: r ? r.gameOver : null,
            resultBallInHand: r ? r.ballInHand : null,

            // ---- scene-level gates, in the order onRelease
            //      asks them ----
            ballInHandActive: scene && scene.ballInHand
                ? scene.ballInHand.active : null,
            isNetworkMatch: scene ? scene.isNetworkMatch : null,
            canPlayerShoot: scene ? scene.canPlayerShoot() : null,

            turnState: scene && scene.turn
                ? scene.turn.getState() : null,
            turnCanAim: scene && scene.turn
                ? scene.turn.canAim() : null,

            // The vector sendShot() would snapshot. A zero or
            // stale direction here means onAim never fired, which
            // is a DIFFERENT failure from the shot not being sent.
            aimDirection: scene && scene.aim && scene.aim.direction
                ? {
                    x: scene.aim.direction.x,
                    z: scene.aim.direction.z
                }
                : null,

            // ---- CP83: DID THE SERVER REFUSE IT? ----
            //
            // GameplayScene:326 keeps the last pool:shotRejected
            // payload. If B's stroke reached the wire and the
            // server said no - NOT_BALL_IN_HAND, NOT_YOUR_TURN,
            // INVALID_POWER, INVALID_DIRECTION - this is the only
            // place that says so. Nothing has ever read it, which
            // is why a refused shot and a shot that was never sent
            // have looked identical all checkpoint.
            //
            // pendingShot separates them further: sendShot() sets
            // it BEFORE emitting, and only a server reply clears
            // it. null with no rejection means nothing was sent.
            lastRejection: scene && scene.lastRejection
                ? {
                    reason: scene.lastRejection.reason ?? null,
                    shotId: scene.lastRejection.shotId ?? null
                }
                : null,

            // ---- shot controller ----
            englishX: scene && scene.shot
                ? scene.shot.englishX : null,
            englishY: scene && scene.shot
                ? scene.shot.englishY : null,
            calledPocket: scene && scene.shot
                ? scene.shot.calledPocket : null,
            shotPower: scene && scene.shot
                ? scene.shot.power : null,

            // ---- raw input controller: the early-return flags ----
            inputEnabled: input ? input.enabled : null,
            isPowering: input ? input.isPowering : null,
            inputPower: input ? input.power : null,
            powerOrigin: input && input.powerOrigin
                ? { x: input.powerOrigin.x, y: input.powerOrigin.y }
                : null,
            touchAiming: input ? input.touchAiming : null,
            touchMode: input ? input.touchMode : null,
            isOrbiting: input ? input.isOrbiting : null,

            // ---- the english widget's own pointer state ----
            //
            // dragging or a non-null pointerId here AFTER the
            // widget gesture would mean the widget still owns the
            // pointer, and its setPointerCapture(root) would be
            // retargeting the canvas press away from the canvas.
            englishDragging: ui ? ui.dragging : null,
            englishPointerId: ui ? ui.pointerId : null,
            englishClasses: root ? root.className : null,

            // ---- what the aim pixel would ACTUALLY hit ----
            elementAtAim,
            aimHitsCanvas

        };

    }, aimPoint);

}

/**
 * Puts a tip offset on the ball with a REAL mouse press.
 *
 * The widget's geometry is measured, never assumed: it is 96px on
 * desktop and 78px below the mobile breakpoint, and hard-coding
 * either would make this test a description of one stylesheet
 * rather than of the control.
 *
 * The screen point is derived with the SAME inversion the widget
 * applies - screen y grows downward, englishY grows upward toward
 * follow - so this helper states the mapping independently rather
 * than trusting it.
 *
 * @param {number} ux -1..1, lateral
 * @param {number} uy -1..1, vertical; +1 is FOLLOW, -1 is DRAW
 */
async function selectEnglish(page, ux, uy, state) {

    // ---- CP67: ONE ROUND TRIP, NOT TWO ----
    //
    // This used to be `expect(locator).toBeVisible()` followed by
    // `locator.boundingBox()` - two separate browser round trips
    // asking two questions about the SAME element at two different
    // instants. At the measured cost of a live-scene round trip
    // that was ~4.7s spent to learn something one call answers.
    //
    // Both facts now come from one poll over one evaluate, so they
    // also describe the same moment - which removes a real (if
    // unlikely) race where the widget was visible on the first
    // call and re-laid-out before the second.
    //
    // The wait is still a POLL on observable state with the same
    // 15s ceiling, not a sleep: the widget is created when the HUD
    // mounts and may genuinely not be there on the first look.
    //
    // Nothing about the gesture below changed. Still a real mouse.
    let box = null;

    await expect
        .poll(async () => {

            box = await page.evaluate((sel) => {

                const el = document.querySelector(sel);

                if (!el) {
                    return null;
                }

                const r = el.getBoundingClientRect();

                // Visible means laid out AND not display:none -
                // the same two things toBeVisible() checks.
                if (r.width <= 0 || r.height <= 0) {
                    return null;
                }

                if (el.offsetParent === null &&
                    getComputedStyle(el).position !== "fixed") {
                    return null;
                }

                return {
                    x: r.left, y: r.top,
                    width: r.width, height: r.height
                };

            }, ENGLISH);

            return box !== null;

        }, {
            message:
                `${state.label}: the english widget never appeared ` +
                `laid out and visible\n${report(state)}`,
            timeout: 15_000
        })
        .toBe(true);

    expect(
        box,
        `${state.label}: the english widget has no bounding box - ` +
        `it is attached but not laid out\n${report(state)}`
    ).not.toBeNull();

    expect(
        Math.min(box.width, box.height),
        `${state.label}: the english widget has no size: ` +
        JSON.stringify(box)
    ).toBeGreaterThan(0);

    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const r = Math.min(box.width, box.height) / 2;

    // Inset from the rim. On the boundary the disc clamp is
    // active and sub-pixel rounding decides whether it fires, so
    // the assertion would be about float noise rather than about
    // the control. 0.9 is unambiguously inside.
    const INSET = 0.9;

    const point = {
        x: cx + ux * INSET * r,
        y: cy - uy * INSET * r
    };

    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.up();

    return { box, point, centre: { x: cx, y: cy }, radius: r };

}

/**
 * ============================================================
 * CP75 - BALL IN HAND, THROUGH THE REAL UI
 * ============================================================
 *
 * Ported from gameplay-sync.spec.js (placementCandidates,
 * readBallInHand, placeCueBallIfNeeded) with the behaviour
 * unchanged. That spec has been playing fouled tables with these
 * for several checkpoints; this one never adopted them, which is
 * the whole of the CP74 failure.
 *
 * Copied rather than imported: gameplay-sync.spec.js is a SPEC,
 * and importing across specs would make one suite's helpers load
 * the other's test registrations. Lifting them to a shared
 * support module is the right long-term home, and is a separate
 * change from making this test correct.
 *
 * ---- WHY CANDIDATES AND NOT ONE COMPUTED SPOT ----
 *
 * This test does not know the placement rules and must not
 * reimplement them - that would be a second, divergent copy of
 * something GameRules already owns. So it offers points and lets
 * the APPLICATION judge them, exactly as a human does: move the
 * ghost until it stops reading as invalid.
 *
 * The first candidate is where the cue ball already is. After a
 * non-scratch foul it is still on the table, so that spot is by
 * definition occupiable. The ring candidates exist for a scratch,
 * where there is no current position to reuse.
 */
function placementCandidates(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const pool = window.pool3d;

        if (!pool || !pool.renderer || !scene || !scene.rack) {
            return { ok: false, reason: "engine not exposed" };
        }

        const canvas = pool.renderer.domElement;

        if (!canvas) {
            return { ok: false, reason: "no canvas" };
        }

        const rect = canvas.getBoundingClientRect();
        const cam = pool.camera;
        const v = cam.position.clone();

        const project = (x, y, z) => {
            v.set(x, y, z).project(cam);
            return {
                x: rect.left + ((v.x + 1) / 2) * rect.width,
                y: rect.top + ((1 - v.y) / 2) * rect.height
            };
        };

        const live = scene.rack.balls.filter(
            (b) => b !== scene.rack.cueBall && b.body &&
                !(scene.pockets && scene.pockets.isPocketed(b)));

        if (live.length === 0) {
            return { ok: false, reason: "no object balls" };
        }

        const sample = live[0].getPosition();

        let sx = 0;
        let sz = 0;

        for (const b of live) {
            const q = b.getPosition();
            sx += q.x;
            sz += q.z;
        }

        const cx = sx / live.length;
        const cz = sz / live.length;

        // ---- CP82: ASK THE APPLICATION, IN ONE ROUND TRIP ----
        //
        // CP81 proved the cost. The helper used to project every
        // candidate to screen, then hover each one with a real
        // mouse.move plus a readBallInHand evaluate to learn
        // whether it was legal. On the CP79 run the first NINE
        // were BALL_OVERLAP - the break barely disturbed the rack,
        // so the centroid sits inside the pack and every short
        // radius lands on a ball - and those eighteen round trips
        // consumed B's entire legitimate 30s turn. The server
        // forfeited B between candidate 5 and candidate 6, which
        // is the whole of the CP79/CP80 "overlay" mystery.
        //
        // The candidates are built from WORLD coordinates and only
        // then projected, so legality can be decided here, before
        // anything is projected and before the pointer moves at
        // all. No screen->world conversion is needed or invented.
        //
        // ---- WHY THIS IS SAFE TO CALL IN A LOOP ----
        //
        // canPlaceCueBall() (BallInHandController:127-229) is a
        // pure predicate: it reads the position, the table
        // constants, pocketPositions() and the live object balls,
        // and returns a fresh {valid, reason}. It assigns nothing
        // to `this`, moves no mesh, touches no physics, sends no
        // message and does not write previewPosition or lastCheck
        // - updatePreview() does that (:269), and this does not
        // call it.
        //
        // The test still does not decide what is legal. It asks
        // the application, using the application's own method, and
        // then performs a REAL mouse gesture at a point the
        // application has already accepted.
        const bih = scene.ballInHand;

        if (!bih || typeof bih.canPlaceCueBall !== "function") {
            return { ok: false, reason: "no ball-in-hand controller" };
        }

        const world = [];

        const cue = scene.rack.cueBall;

        const cuePotted =
            scene.pockets && scene.pockets.isPocketed(cue);

        if (cue && cue.body && !cuePotted) {
            const p = cue.getPosition();
            if (p && Number.isFinite(p.x)) {
                world.push({ x: p.x, y: p.y, z: p.z });
            }
        }

        for (const r of [0.30, 0.50, 0.70]) {
            for (const [dx, dz] of [
                [0, -1], [0, 1], [-1, 0], [1, 0],
                [-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]
            ]) {
                world.push({
                    x: cx + dx * r,
                    y: sample.y,
                    z: cz + dz * r
                });
            }
        }

        // ---- THE REST OF THE BED ----
        //
        // After a break foul ball-in-hand is restricted to the
        // kitchen, behind the head string (BallInHandController
        // HEAD_STRING_Z = PLAY_LENGTH / 4, toward +z), and every
        // point above sits around the rack at the other end. With
        // the balls 15% larger a soft break is often ILLEGAL_BREAK,
        // so a coarse grid over the whole bed follows, nearest the
        // head spot first. canPlaceCueBall still decides each one.
        // Bed: PLAY_WIDTH 4.8 x PLAY_LENGTH 9.6 (PoolTable.js).
        const grid = [];
        for (let gx = -2.0; gx <= 2.0001; gx += 0.5) {
            for (let gz = -4.2; gz <= 4.2001; gz += 0.6) {
                grid.push({ x: gx, z: gz });
            }
        }
        grid.sort((a, b) =>
            Math.hypot(a.x, a.z - 2.7) - Math.hypot(b.x, b.z - 2.7));
        for (const g of grid) {
            world.push({ x: g.x, y: sample.y, z: g.z });
        }

        // Only x and z are passed, exactly as updatePreview does
        // (:269-272), so canPlaceCueBall applies its own cloth
        // height default rather than a height this test chose.
        const points = [];

        let examined = 0;

        for (const w of world) {

            examined += 1;

            const check = bih.canPlaceCueBall({ x: w.x, z: w.z });

            if (!check.valid) {
                continue;
            }

            const screen = project(w.x, w.y, w.z);

            points.push({
                x: screen.x,
                y: screen.y,
                world: { x: w.x, z: w.z },
                reason: check.reason
            });

        }

        return {
            ok: true,
            rect: {
                left: rect.left, top: rect.top,
                width: rect.width, height: rect.height
            },
            offered: world.length,
            examined,
            points
        };

    });

}

/** Whether THIS page is currently holding the cue ball. */
function readBallInHand(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;

        const bih = scene ? scene.ballInHand : null;

        return {
            active: Boolean(bih && bih.active),

            // The application's OWN verdict on the hovered spot.
            // The test never decides what is legal.
            hoverValid: Boolean(
                bih && bih.lastCheck && bih.lastCheck.valid),

            rulesBallInHand: Boolean(
                scene && scene.rules && scene.rules.ballInHand),

            // ---- CP77: THE TWO FIELDS THAT SEPARATE A FROM B ----
            //
            // place() re-runs canPlaceCueBall against
            // previewPosition and returns {placed:false} WITHOUT
            // calling end() when it refuses. The helper never saw
            // that verdict, so a refusal and a server re-arm
            // looked identical from outside.
            //
            // lastCheck.reason is a PLACEMENT.* code the
            // application already maintains; previewPosition is
            // the point place() would actually use. Same evaluate,
            // no extra round trip.
            reason: bih && bih.lastCheck
                ? bih.lastCheck.reason : null,

            previewPosition: bih && bih.previewPosition
                ? {
                    x: bih.previewPosition.x,
                    z: bih.previewPosition.z
                }
                : null
        };

    });

}

/**
 * Places the cue ball, if and only if this page is holding it.
 *
 * ---- WHY THIS EXISTS ----
 *
 * A foul hands the next player ball-in-hand, and GameplayScene
 * then refuses the shot gesture outright: input.onRelease returns
 * immediately while ballInHand.active (:2385), before
 * canPlayerShoot(), before the called-8 check and before
 * net.sendShot(). Without this the test could only ever play a
 * table where nothing fouls - and the break is fired at ~23%
 * power, so fouling is ordinary, not exotic.
 *
 * ---- IT IS STILL REAL INPUT ----
 *
 * A real mouse move to hover the ghost, a real press and release
 * to drop it. No evaluate() mutates anything: the two reads ask
 * the page what it already believes, and the placement is
 * performed entirely by the application's own handlers.
 *
 * The press-and-release WITHOUT a drag leaves power at 0, below
 * MIN_SHOT_POWER, so InputController3D (:329-337) reports
 * onCancel and GameplayScene (:2371) routes it to placeCueBall().
 * That is the application's own placement path, reached the way a
 * player reaches it.
 *
 * @returns {Promise<boolean>} true if a placement was performed
 */
/** CP280 diagnostic: line separator for the timeline print. */
const EOL280 = "\n";

async function placeCueBallIfNeeded(page, state, label) {

    // ---- CP280: DIAGNOSTIC TIMESTAMPS ONLY ----
    //
    // CP279 measured this whole function at 19,086ms with only
    // ONE interval timed inside it - searchEvaluateMs, 2,574ms -
    // leaving ~16,512ms unattributed. Nothing in the candidate
    // loop below was timestamped, so source inspection alone
    // cannot say whether that time is one slow await, twelve
    // rejected candidates, or the final clear poll.
    //
    // These marks are performance.now() reads in the TEST
    // process. They add no page.evaluate, no round trip, no
    // sleep, no branch and no assertion; every mark is taken
    // immediately before or after an await that was already
    // there. Control flow, coordinates, timeouts, poll intervals
    // and the selected candidate are byte-for-byte unchanged.
    //
    // DELETE THIS ONCE THE PLACEMENT BUDGET IS UNDERSTOOD.
    const t0 = performance.now();
    const marks280 = [];
    const mark280 = (label280) => {
        marks280.push([label280, performance.now() - t0]);
    };

    mark280("START");

    const before = await readBallInHand(page);

    mark280("BALL_IN_HAND_READ");

    if (!before.active) {
        return false;
    }

    console.log(
        `[CP75 PLACE] ${label}: ball-in-hand active; placing`);

    const searchStarted = performance.now();

    mark280("SEARCH_START");

    const spots = await placementCandidates(page);

    const searchMs = Math.round(performance.now() - searchStarted);

    mark280("SEARCH_DONE");

    expect(
        spots.ok,
        `${label}: cannot derive a placement point: ` +
        `${spots.reason}\n${report(state)}`
    ).toBe(true);

    console.log(
        `[CP82 PLACE SEARCH] ${label} ` +
        `candidates=${spots.offered} ` +
        `examined=${spots.examined} ` +
        `validCandidates=${spots.points.length} ` +
        `selected=${spots.points.length > 0
            ? `(${Math.round(spots.points[0].x)},` +
              `${Math.round(spots.points[0].y)})`
            : "none"} ` +
        `searchEvaluateMs=${searchMs}`
    );

    // No legal spot exists. Fail by name rather than hovering a
    // position the application has already refused.
    expect(
        spots.points.length,
        `${label}: no legal ball-in-hand placement candidate ` +
        `found - the application refused all ${spots.offered} ` +
        `offered positions\n${report(state)}`
    ).toBeGreaterThan(0);

    let tried = 0;

    for (const point of spots.points) {

        tried += 1;

        // Off-canvas candidates are skipped rather than clicked -
        // a click outside the canvas is not a placement gesture.
        const onCanvas =
            point.x >= spots.rect.left &&
            point.x <= spots.rect.left + spots.rect.width &&
            point.y >= spots.rect.top &&
            point.y <= spots.rect.top + spots.rect.height;

        if (!onCanvas) {
            continue;
        }

        console.log(
            `[CP82 PLACEMENT] ${label} ` +
            `selected=(${Math.round(point.x)},` +
            `${Math.round(point.y)}) ` +
            `world=${JSON.stringify(point.world)} ` +
            `appVerdict=${JSON.stringify(point.reason)}`
        );

        mark280(`C${tried}_HOVER_START`);

        // Hover. This is what drives the application's own
        // placement preview, and it is what place() will read as
        // previewPosition. Still a real mouse move.
        await page.mouse.move(point.x, point.y);

        mark280(`C${tried}_HOVER_DONE`);

        // ---- CP82: ONE CONFIRMATION, NOT A SEARCH ----
        //
        // The batch filter already had the application accept this
        // world position, so this is not a probe - it confirms the
        // hover landed where the filter expected, which is the one
        // thing the projection could get wrong. On the happy path
        // this is a single round trip for a single candidate,
        // against eighteen for nine rejections in CP79.
        const hovered = await readBallInHand(page);

        mark280(`C${tried}_VALIDATE_DONE`);

        console.log(
            `[CP77 CANDIDATE ${tried}] ${label} ` +
            `point=(${Math.round(point.x)},${Math.round(point.y)}) ` +
            `hoverValid=${hovered.hoverValid} ` +
            `reason=${JSON.stringify(hovered.reason)} ` +
            `preview=${JSON.stringify(hovered.previewPosition)} ` +
            `active=${hovered.active}`
        );

        if (!hovered.hoverValid) {
            mark280(`C${tried}_REJECTED`);
            continue;
        }

        await page.mouse.down();

        mark280(`C${tried}_MOUSEDOWN`);

        // ---- CP78: DID THE CANVAS RECEIVE THE PRESS? ----
        //
        // THE decisive read, and it must happen between down and
        // up because isPowering only exists in that interval.
        //
        // InputController3D binds pointerdown to the RENDERER'S
        // CANVAS (:106-108) but pointermove and pointerup to
        // WINDOW (:110-116). That asymmetry is why CP77's evidence
        // is self-consistent and still inconclusive:
        //
        //   hoverValid=true proves the MOVE was processed - but a
        //   window listener fires whatever is stacked above the
        //   canvas, so it says nothing about the PRESS.
        //
        // _onPointerUp returns at `if (!this.isPowering)` (:319)
        // having done nothing and said nothing. onCancel never
        // fires, placeCueBall() is never called, place() is never
        // reached, and lastCheck stays exactly as the hover left
        // it - VALID - which is precisely what CP77 saw.
        //
        // So:
        //   isPowering true   the canvas took the press; onCancel
        //                     WILL fire on mouse-up -> B or C
        //   isPowering false  the press went elsewhere, and
        //                     elementAtAim names what took it -> A
        //
        // inputSnapshot already reads isPowering, inputEnabled,
        // touchAiming, isOrbiting and elementFromPoint. Existing
        // helper, existing fields, no production change and no
        // method invoked.
        //
        // A page.evaluate does not move the pointer or change
        // button state, and _onPointerMove is not fired, so power
        // stays 0 however long the button is held. The gesture is
        // unchanged.
        const midPress = await inputSnapshot(page, point);

        mark280(`C${tried}_MIDPRESS_READ`);

        console.log(
            `[CP78 MID-PRESS] ${label} ` +
            `isPowering=${midPress.isPowering} ` +
            `inputEnabled=${midPress.inputEnabled} ` +
            `touchAiming=${midPress.touchAiming} ` +
            `isOrbiting=${midPress.isOrbiting} ` +
            `elementAtAim=${JSON.stringify(midPress.elementAtAim)} ` +
            `aimHitsCanvas=${midPress.aimHitsCanvas} ` +
            `ballInHandActive=${midPress.ballInHandActive} ` +
            `turnState=${JSON.stringify(midPress.turnState)}`
        );

        await page.mouse.up();

        mark280(`C${tried}_MOUSEUP`);

        // ---- CP77: THE PRESS IS NOT ASSUMED TO HAVE WORKED ----
        //
        // place() refuses silently - {placed:false}, no end(), no
        // throw - so the only way to know is to look immediately
        // afterwards. If `active` is still true here, place()
        // rejected previewPosition and `reason` says why. Nothing
        // is called into the application; this reads state it
        // already maintains.
        const afterPress = await readBallInHand(page);

        mark280(`C${tried}_AFTERPRESS_READ`);

        console.log(
            `[CP77 AFTER PRESS] ${label} ` +
            `active=${afterPress.active} ` +
            `rulesBallInHand=${afterPress.rulesBallInHand} ` +
            `hoverValid=${afterPress.hoverValid} ` +
            `reason=${JSON.stringify(afterPress.reason)} ` +
            `preview=${JSON.stringify(afterPress.previewPosition)}`
        );

        // Observable completion, from state the application
        // already maintains - no sleep, no fixed delay.
        //
        // ---- CP77: DISTINGUISHING A FROM B ----
        //
        // sawCleared records whether `active` was EVER observed
        // false during the poll. That is the whole discrimination:
        //
        //   never false      place() refused          -> A
        //   false then true  cleared, then re-armed   -> B
        //
        // GameplayScene:1515-1518 calls ballInHand.begin() again
        // whenever an authoritative state arrives with
        // ballInHand=true for this player, so B is a real path and
        // a poll that only reports its final value cannot see it.
        let sawCleared = false;
        let last = afterPress;

        try {

            await expect
                .poll(async () => {

                    const s = await readBallInHand(page);

                    last = s;

                    if (s.active === false) {
                        sawCleared = true;
                    }

                    return s.active === false &&
                        s.rulesBallInHand === false;

                }, {
                    message:
                        `${label}: the cue ball was placed but ` +
                        `ball-in-hand never cleared\n${report(state)}`,
                    timeout: 10_000
                })
                .toBe(true);

        } catch (error) {

            error.message +=
                `\n[CP78 VERDICT] ${
                    sawCleared
                        ? "D - ball-in-hand CLEARED and then came " +
                          "back. place() succeeded and an " +
                          "authoritative state re-armed it via " +
                          "GameplayScene:1515-1518."
                        : midPress.isPowering === false
                            ? "A - THE CANVAS NEVER RECEIVED THE " +
                              "PRESS. isPowering was false while " +
                              "the button was down, so " +
                              "_onPointerUp returned at :319, " +
                              "onCancel never fired and " +
                              "placeCueBall() was never called. " +
                              "elementAtAim=" +
                              JSON.stringify(midPress.elementAtAim) +
                              " is what took the pointerdown " +
                              "instead. lastCheck stayed VALID " +
                              "because nothing ever re-checked it."
                            : "B or C - the canvas DID take the " +
                              "press (isPowering=true), so onCancel " +
                              "fired and placeCueBall() ran. Either " +
                              "ballInHand.active was false at the " +
                              "guard (:3323) or place() re-checked " +
                              "previewPosition and refused it."
                }` +
                `\n[CP78 MID-PRESS] isPowering=${
                    midPress.isPowering} ` +
                `elementAtAim=${
                    JSON.stringify(midPress.elementAtAim)} ` +
                `aimHitsCanvas=${midPress.aimHitsCanvas}` +
                `\n[CP77 FINAL] active=${last.active} ` +
                `rulesBallInHand=${last.rulesBallInHand} ` +
                `hoverValid=${last.hoverValid} ` +
                `reason=${JSON.stringify(last.reason)} ` +
                `preview=${JSON.stringify(last.previewPosition)} ` +
                `candidate=(${Math.round(point.x)},` +
                `${Math.round(point.y)}) ` +
                `afterPressActive=${afterPress.active}`;

            throw error;

        }

        mark280(`C${tried}_CLEAR_POLL_DONE`);

        console.log(`[CP75 PLACE] ${label}: cue ball placed`);

        // ---- CP280: THE TIMELINE, DIAGNOSTIC ONLY ----
        //
        // Printed after the placement has already completed,
        // so nothing here can change the outcome it reports.
        // Absolute ms from function entry, and the delta from
        // the previous mark - the delta column is the one that
        // names the expensive await.
        console.log(
            `${EOL280}[CP280 PLACEMENT] ${label}` +
            `  (searchEvaluateMs=${searchMs}, ` +
            `candidatesTried=${tried})${EOL280}` +
            marks280.map(([m, at], i) => {
                const prev = i === 0 ? 0 : marks280[i - 1][1];
                return `  ${String(Math.round(at))
                    .padStart(7)}ms  +${String(
                    Math.round(at - prev)).padStart(6)}ms  ${m}`;
            }).join(EOL280) + EOL280
        );

        return true;

    }

    // Every candidate was refused. Failing loudly beats shooting
    // into a state the application has said is illegal.
    //
    // CP77: the final read says WHY - hoverValid was false on
    // every candidate, and `reason` carries the PLACEMENT.* code
    // the application rejected them with.
    const exhausted = await readBallInHand(page);

    expect(
        false,
        `${label}: no candidate placement was accepted by the ` +
        `application (${spots.points.length} offered, ` +
        `${tried} on-canvas)\n` +
        `[CP77 EXHAUSTED] active=${exhausted.active} ` +
        `rulesBallInHand=${exhausted.rulesBallInHand} ` +
        `hoverValid=${exhausted.hoverValid} ` +
        `reason=${JSON.stringify(exhausted.reason)} ` +
        `preview=${JSON.stringify(exhausted.previewPosition)}\n` +
        report(state)
    ).toBe(true);

    return false;

}

/**
 * One real shot, aimed the way the break above is aimed.
 *
 * A separate helper rather than a refactor of the inline break:
 * that block is the checkpoint-7 subject and is left byte-for-byte
 * alone, so a failure here can never be confused with a
 * regression in it.
 */
async function takeShotFrom(page, state, label) {

    const geo = await canvasGeometry(page);

    expect(
        geo.ok,
        `${label}: canvas geometry unavailable: ${geo.reason}\n` +
        report(state)
    ).toBe(true);

    expect(
        geo.objectBallCount,
        `${label}: no object balls left to aim at`
    ).toBeGreaterThan(0);

    const aim = geo.rackScreen;

    const onCanvas =
        aim.x >= geo.rect.left &&
        aim.x <= geo.rect.left + geo.rect.width &&
        aim.y >= geo.rect.top &&
        aim.y <= geo.rect.top + geo.rect.height;

    expect(
        onCanvas,
        `${label}: the aim target does not project onto the ` +
        `canvas: ${JSON.stringify(geo.rect)}`
    ).toBe(true);

    const midY = geo.rect.top + geo.rect.height / 2;

    const dragY = aim.y > midY
        ? aim.y - POWER_DRAG_PX
        : aim.y + POWER_DRAG_PX;

    await page.mouse.move(aim.x, aim.y);
    await page.mouse.down();
    await page.mouse.move(aim.x, dragY);
    await page.mouse.up();

    return geo;

}

/**
 * Waits for an authoritative result NEWER than the one this page
 * already had. Event/state polling, never a sleep.
 */
async function newServerResult(page, state, label, previousId) {

    // ---- CP64 DIAGNOSTIC ----
    //
    // The poll already fetches a FULL snapshot on every iteration
    // and then discards everything except serverShotId. This keeps
    // the last one so a failure can say WHAT the client was
    // holding, rather than only that it was not newer.
    //
    // No extra page.evaluate, no extra round trip, and the
    // predicate below is byte-for-byte unchanged.
    //
    // The field that matters is pendingShot. sendShot() sets it
    // BEFORE it emits and only a server reply clears it, so:
    //
    //   null      the press never reached the shot path - nothing
    //             was ever sent
    //   non-null  a shot WAS sent and no reply came back
    //
    // Those are different failures with different fixes, and the
    // message alone cannot tell them apart.
    let last = null;

    try {

        await expect
            .poll(
                async () => {

                    const s = await gameplaySnapshot(page);

                    last = s;

                    return s.serverShotId !== previousId &&
                        s.serverShotId !== null;

                },
                {
                    message:
                        `${label} never received an authoritative ` +
                        `result newer than ${previousId}\n` +
                        report(state),
                    intervals: [250, 500, 1000],
                    timeout: 45_000
                }
            )
            .toBe(true);

    } catch (error) {

        // Appended, never replaced: the original assertion text and
        // its call site stay exactly as they were.
        error.message +=
            `\n[${label} last snapshot] ` +
            `serverShotId=${JSON.stringify(
                last ? last.serverShotId : null)} ` +
            `currentPlayerId=${JSON.stringify(
                last ? last.currentPlayerId : null)} ` +
            `isMyTurn=${JSON.stringify(
                last ? last.isMyTurn : null)} ` +
            `pendingShot=${JSON.stringify(
                last ? last.pendingShot : null)} ` +
            `shotInProgress=${JSON.stringify(
                last ? last.shotInProgress : null)} ` +
            `gameOver=${JSON.stringify(
                last ? last.gameOver : null)} ` +
            `lastShotId=${JSON.stringify(
                last ? last.lastShotId : null)} ` +
            `adapterMatchId=${JSON.stringify(
                last ? last.adapterMatchId : null)}`;

        throw error;

    }

}

/**
 * The two halves of "this shot is over", read together.
 *
 * They are NOT the same thing, and the difference is what made
 * the first run of this section time out:
 *
 *   adapter   shotInProgress / pendingShot, cleared the instant
 *             pool:shotResult arrives - i.e. THE SERVER ANSWERED
 *   turn      the local state machine, still SHOOTING or
 *             BALLS_MOVING while THIS BROWSER replays the stroke
 *
 * A browser can be adapter-clear and still be several seconds of
 * replay behind. Both are read in one evaluate so they describe
 * the same moment.
 */
function replaySnapshot(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;

        return {
            shotInProgress: adapter
                ? adapter.shotInProgress : null,
            pendingShot: adapter ? adapter.pendingShot : null,
            turnState: scene && scene.turn
                ? scene.turn.getState() : null
        };

    });

}

/**
 * Waits for the shot lifecycle to close on this page - server
 * answer AND local replay.
 *
 * ---- WHY THE TURN STATE IS PART OF IT ----
 * The visual replay advances at most MAX_STEPS_PER_FRAME *
 * FIXED_TIMESTEP = 33.3ms of simulated time per RENDERED frame,
 * so below ~30fps it runs slower than real time. Under a software
 * WebGL renderer with a trace screencast attached that is easily
 * the case, and the previous predicate - adapter fields only -
 * declared the shot settled while the browser was still
 * animating. The next gesture then landed on a saturated main
 * thread and its input acknowledgement was starved.
 *
 * ---- THE WATCHDOG PATH COUNTS AS SETTLED ----
 * Deliberately expressed as "no longer SHOOTING or BALLS_MOVING"
 * rather than "reached SHOT_COMPLETE". A replay that finishes
 * normally passes through SHOT_COMPLETE; one the 30s watchdog
 * abandons goes turn.reset() -> WAITING -> turn.ready() ->
 * AIMING and never visits it. Both are legitimate ends of a shot
 * and this must accept either, or it would hang on exactly the
 * fallback production provides.
 */
function shotSettled(page, state, label) {

    return expect
        .poll(
            async () => {

                const s = await replaySnapshot(page);

                return s.shotInProgress === false &&
                    s.pendingShot === null &&
                    s.turnState !== "SHOOTING" &&
                    s.turnState !== "BALLS_MOVING";

            },
            {
                message:
                    `${label}'s shot lifecycle never closed - the ` +
                    "server answer and the local replay must both " +
                    `be done\n${report(state)}`,
                intervals: [250, 500, 1000],
                timeout: 30_000
            }
        )
        .toBe(true);

}

/** No client may ever put a raw angular velocity on the wire. */
const FORBIDDEN_SPIN =
    /\b(omega|angularVelocity|angVel|spinX|spinY|spinZ)\b/i;

/** Waits for the handoff into gameplay to be COMPLETE. */
function enteredGameplay(page, state) {

    return expect
        .poll(async () => {

            const s = await gameplaySnapshot(page);

            // adapterMatchId is set only by
            // GameplayScene.initializeNetwork(), reached only
            // from paidGame:started; currentPlayerId only from
            // pool:syncState. Neither can be true without the
            // server.
            return Boolean(
                s.overlayDisplay === "none" &&
                s.lobbyDisplay === "none" &&
                s.adapterMatchId &&
                s.currentPlayerId
            );

        }, {
            message:
                `${state.label} never completed the gameplay ` +
                `handoff.\n${report(state)}`,
            timeout: 30_000
        })
        .toBe(true);

}

test.describe("gameplay shot", () => {

    test("a real mouse shot reaches the server and both clients",
        async ({ browser }) => {

            // Two engine boots plus a simulated shot. Triples the
            // per-test budget; the global config is untouched.
            test.slow();

            const scratchName = process.env.E2E_SCRATCH_DB;

            expect(
                scratchName,
                "globalSetup did not publish E2E_SCRATCH_DB"
            ).toBeTruthy();

            const db = scratchPool(scratchName);

            let contextA = null;
            let contextB = null;

            try {

                // ====================================
                // BEFORE
                // ====================================
                const walletOf = async (username) => {

                    const { rows } = await db.query(
                        `SELECT w.user_id,
                                w.available_balance AS available,
                                w.locked_balance    AS locked
                         FROM wallets w
                         JOIN users u ON u.id = w.user_id
                         WHERE u.username = $1`,
                        [username]
                    );

                    return rows[0];

                };

                const beforeA = await walletOf(SHOT_USER_A.username);
                const beforeB = await walletOf(SHOT_USER_B.username);

                expect(beforeA, "player A was not seeded")
                    .toBeTruthy();

                expect(beforeB, "player B was not seeded")
                    .toBeTruthy();

                for (const [who, w] of
                    [["A", beforeA], ["B", beforeB]]) {

                    expect(
                        String(w.available),
                        `player ${who} starting balance`
                    ).toBe(String(STAKE));

                }

                const userIdA = beforeA.user_id;
                const userIdB = beforeB.user_id;

                expect(userIdA).not.toBe(userIdB);

                const pair = [userIdA, userIdB];

                // Scoped to these two players, never a global
                // COUNT(*): the scratch database is shared and
                // earlier specs legitimately leave their own rows
                // behind.
                const seats = await db.query(
                    `SELECT COUNT(*)::int AS n FROM match_players
                     WHERE user_id = ANY($1::uuid[])`,
                    [pair]
                );

                expect(
                    seats.rows[0].n,
                    "these players already have seats - another " +
                    "spec is using these accounts"
                ).toBe(0);

                // ====================================
                // TWO REAL CONTEXTS
                // ====================================
                contextA = await browser.newContext({
                    baseURL: BASE_URL });

                contextB = await browser.newContext({
                    baseURL: BASE_URL });

                const pageA = await contextA.newPage();
                const pageB = await contextB.newPage();

                const stateA = watch(pageA, "A");
                const stateB = watch(pageB, "B");

                // Concurrent, and safe to be: independent
                // contexts, independent cookie jars, different
                // accounts. Only the matchmaking clicks are
                // ordered.
                await Promise.all([
                    signIn(pageA, SHOT_USER_A, stateA),
                    signIn(pageB, SHOT_USER_B, stateB)
                ]);

                const proA = pageA.locator(ROOM);
                const proB = pageB.locator(ROOM);

                // Waits for GET /api/wallet/me: LobbyView starts
                // at _balanceUnits = 0 and arms rooms only after
                // the balance lands.
                await Promise.all([
                    expect(proA, report(stateA))
                        .toBeEnabled({ timeout: 15_000 }),
                    expect(proB, report(stateB))
                        .toBeEnabled({ timeout: 15_000 })
                ]);

                // ---- THE TOKYO QUEUE KEY MUST BE OURS ----
                //
                // Mirrors MatchmakingService.join1v1's candidate
                // query: mode, status, entry_fee, the 10-minute
                // MATCH_STALE_AFTER window and the capacity
                // filter. The per-user NOT EXISTS clause is
                // omitted, which makes this stricter rather than
                // weaker. Read-only: a conflict fails the test,
                // it is never consumed.
                const conflicting = await db.query(
                    `SELECT m.id FROM matches m
                     WHERE m.mode = '1V1'
                     AND m.status = 'WAITING'
                     AND m.entry_fee = $1
                     AND m.created_at > NOW() - INTERVAL '10 minutes'
                     AND (
                         SELECT COUNT(*) FROM match_players mp
                         WHERE mp.match_id = m.id
                     ) < 2`,
                    [STAKE]
                );

                expect(
                    conflicting.rows,
                    `another test or process owns the 1V1 queue ` +
                    `key at entry_fee ${STAKE}. This test will ` +
                    "not consume it."
                ).toEqual([]);

                // ---- CP64 LATENCY BASELINE: LOBBY ----
                //
                // Same page, same browser, same CDP connection -
                // the ONLY difference from the gameplay sample
                // below is whether the 3D scene is rendering. That
                // is what makes the pair a measurement of the
                // scene's cost rather than of Playwright's.
                //
                // Taken before A joins, so the match clock has not
                // started and this costs no authoritative budget.
                // CP92: the lobby renderer probes are gone. They
                // existed to compare lobby against gameplay frame
                // cost, and that comparison is answered.

                // ---- CP68: WHAT IS ACTUALLY RENDERING ----
                //
                // Reported from the LIVE GL context, not from the
                // flags in playwright.config.js. A supplied flag
                // that did not take effect and a flag that did
                // look identical from outside, and startEngine()
                // swallows a renderer failure in its own
                // try/catch - so the config cannot be trusted to
                // describe the environment. This asks the browser.
                //
                // One evaluate, once, in the lobby. Never during
                // gameplay.
                const glInfo = await pageA.evaluate(() => {

                    const canvas = document.createElement("canvas");

                    const gl =
                        canvas.getContext("webgl2") ||
                        canvas.getContext("webgl");

                    if (!gl) {
                        return { ok: false, reason: "no GL context" };
                    }

                    const dbg =
                        gl.getExtension("WEBGL_debug_renderer_info");

                    return {
                        ok: true,
                        vendor: dbg
                            ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)
                            : gl.getParameter(gl.VENDOR),
                        renderer: dbg
                            ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)
                            : gl.getParameter(gl.RENDERER),
                        version: gl.getParameter(gl.VERSION),
                        maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE),
                        unmasked: Boolean(dbg)
                    };

                });

                console.log(
                    "\n[CP68 ENV]\n" +
                    "  browser  = chromium\n" +
                    "  flags    = --use-gl=swiftshader, " +
                    "--disable-renderer-backgrounding, " +
                    "--disable-backgrounding-occluded-windows\n" +
                    "  (flags as CONFIGURED; the GL line below is " +
                    "what is ACTUALLY active)\n" +
                    `  WEBGL_VENDOR   = ${
                        JSON.stringify(glInfo.vendor)}\n` +
                    `  WEBGL_RENDERER = ${
                        JSON.stringify(glInfo.renderer)}\n` +
                    `  WEBGL_VERSION  = ${
                        JSON.stringify(glInfo.version)}\n` +
                    `  unmaskedInfo   = ${glInfo.unmasked}\n`
                );

                // ====================================
                // A JOINS - THE COMMIT BARRIER
                // ====================================
                await proA.click();

                // "Looking for an opponentâ€¦" is set optimistically
                // BEFORE the emit. "Waiting for an opponentâ€¦" is
                // set by AppShell._onJoined on matchmaking:joined,
                // which server.js emits only after join1v1
                // COMMITs. Only the second means the row exists.
                await expect(
                    pageA.locator(`${SEARCH} .p3d-lobby__status`),
                    `A never received a committed acknowledgement` +
                    `\n${report(stateA)}`
                ).toHaveText("Waiting for an opponent\u2026",
                    { timeout: 20_000 });

                const seatedNow = await db.query(
                    `SELECT mp.user_id, mp.seat_number, m.entry_fee
                     FROM match_players mp
                     JOIN matches m ON m.id = mp.match_id
                     WHERE mp.user_id = ANY($1::uuid[])`,
                    [pair]
                );

                expect(
                    seatedNow.rows.length,
                    "exactly one seat should exist across the pair"
                ).toBe(1);

                expect(seatedNow.rows[0].user_id).toBe(userIdA);
                expect(seatedNow.rows[0].seat_number).toBe(1);
                expect(String(seatedNow.rows[0].entry_fee))
                    .toBe(String(STAKE));

                // ====================================
                // B JOINS
                // ====================================
                //
                // ---- CP64 PHASE TIMING (DIAGNOSTIC ONLY) ----
                //
                // The first-turn deadline is measured from
                // matches.started_at, which MatchService writes
                // when the SECOND player's paidMatch:ready lands -
                // i.e. from the click below, BEFORE either browser
                // has booted the 3.4 MB gameplay chunk. So the 90s
                // window is not "time to press the widget and
                // shoot", it is everything from here to the break.
                //
                // Date.now() only. No round trip, no await, no
                // sleep, nothing asserted.
                const timeline = [];

                const mark = (label) => {
                    timeline.push([label, Date.now()]);
                };

                const timelineReport = () => {

                    if (timeline.length === 0) {
                        return "    (nothing marked)";
                    }

                    const base = timeline[0][1];

                    return timeline
                        .map(([l, t], i) => {

                            const prev = i === 0 ? base : timeline[i - 1][1];

                            return `    +${
                                String(t - base).padStart(6)
                            }ms  (${
                                String(t - prev).padStart(6)
                            }ms)  ${l}`;

                        })
                        .join("\n");

                };

                mark("B clicked PLAY - started_at is written here");

                await proB.click();

                await enteredGameplay(pageA, stateA);
                mark("A completed the gameplay handoff");

                await enteredGameplay(pageB, stateB);
                mark("B completed the gameplay handoff");

                // ---- CP68: THE RENDER MEASUREMENT, EARLY ----
                //
                // The lobby sample was taken before A joined; this
                // is the same probe on the same page with the 3D
                // scene now live and the render loop running. The
                // pair is the whole experiment: if the flags
                // worked, gameplay should move off ~1fps toward an
                // interactive rate.
                //
                // ---- WHAT THIS COSTS, STATED HONESTLY ----
                //
                // ~5s of A's first turn, which is the 90s window,
                // not B's 30s one - and CP67 freed roughly 19s of
                // it by removing three diagnostics. It is taken
                // HERE rather than at the end because a run that
                // dies later still yields the number, and the
                // number is the point of this checkpoint.
                //
                // DELETE THIS ONCE THE RENDER QUESTION IS SETTLED.
                // The end-of-test probe already covers the settled
                // case and costs nothing.
                // ---- CP73: THE EARLY DIAGNOSTICS HAVE MOVED ----
                //
                // probePerf, [CP71 SCENE DELTA] and
                // [CP72 RESOURCE WARMUP] ran HERE and cost ~17.3s
                // of the first-turn window - measured, as the gap
                // between the "B completed the gameplay handoff"
                // and "preA/preB snapshots" marks.
                //
                // All three read IMMUTABLE data:
                //
                //   CP71 inventories  captured on the first 12
                //                     frames, never written again
                //   CP72 warm-up      written once, at the
                //                     VIEW.MATCH transition
                //   probePerf         a 2000ms rAF sampler that
                //                     measures the renderer, not
                //                     the match
                //
                // Reading them after the last assertion returns
                // byte-identical values and costs no turn budget.
                // A diagnostic that changes the outcome it is
                // measuring is not a diagnostic.

                // CP73: the CP69/CP71/CP72 reads that stood here
                // now run after the last assertion. Nothing
                // between the handoff and the break but the break.

                const preA = await gameplaySnapshot(pageA);
                const preB = await gameplaySnapshot(pageB);
                mark("preA/preB snapshots");

                const describe = (who, s, st) =>
                    `player ${who}\n${JSON.stringify(s)}\n` +
                    report(st);

                // ---- 11. INPUT SAFETY, BEFORE FIRING ----
                expect(
                    preA.adapterMatchId,
                    "both browsers must be in the SAME match"
                ).toBe(preB.adapterMatchId);

                expect(preA.localPlayerId).toBe(userIdA);
                expect(preB.localPlayerId).toBe(userIdB);

                // A holds seat 1, so the server named A the
                // breaker (server.js builds currentTurn from the
                // seat-1 player).
                expect(
                    preA.currentPlayerId,
                    describe("A", preA, stateA)
                ).toBe(userIdA);

                expect(
                    preA.isMyTurn,
                    "A must be to play before we shoot"
                ).toBe(true);

                expect(
                    preB.isMyTurn,
                    "B must NOT be to play"
                ).toBe(false);

                // No shot has happened yet on either client.
                expect(
                    preA.serverShotId,
                    "a shot result existed before the shot"
                ).toBeNull();

                expect(preB.serverShotId).toBeNull();

                expect(preA.shotInProgress).toBe(false);
                expect(preA.pendingShot).toBeNull();

                // Gameplay view is live on both.
                expect(preA.overlayDisplay).toBe("none");
                expect(preA.lobbyDisplay).toBe("none");
                expect(preB.overlayDisplay).toBe("none");
                expect(preB.lobbyDisplay).toBe("none");

                mark("section 11 input-safety assertions");

                // ---- canvas + cue ball are real ----
                const geo = await canvasGeometry(pageA);

                mark("canvasGeometry(pageA)");

                expect(
                    geo.ok,
                    `canvas geometry unavailable: ${geo.reason}\n` +
                    report(stateA)
                ).toBe(true);

                expect(
                    geo.rect.width,
                    "the canvas has no width"
                ).toBeGreaterThan(0);

                expect(
                    geo.rect.height,
                    "the canvas has no height"
                ).toBeGreaterThan(0);

                expect(
                    geo.objectBallCount,
                    "a full rack should still be on the table"
                ).toBeGreaterThan(0);

                // The aim pixel must actually be on the canvas,
                // or the pointer handler would never see it.
                const onCanvas = (p) =>
                    p.x >= geo.rect.left &&
                    p.x <= geo.rect.left + geo.rect.width &&
                    p.y >= geo.rect.top &&
                    p.y <= geo.rect.top + geo.rect.height;

                expect(
                    onCanvas(geo.rackScreen),
                    "the rack does not project onto the canvas: " +
                    JSON.stringify(geo)
                ).toBe(true);

                // ====================================
                // 12b. CP30 - ENGLISH THROUGH THE REAL UI
                // ====================================
                //
                // ---- WHY THE WIDGET IS PRESSED HERE ----
                //
                // MatchAbandonmentService gives the BREAKER
                // FIRST_TURN_TIMEOUT_MS and every later turn
                // TURN_TIMEOUT_MS. turnDeadlineFor selects the
                // first-turn window while last_activity_at is still
                // the start time, MatchService writes both in one
                // statement so they begin equal, and only a
                // RESOLVED shot refreshes the activity stamp. The
                // breaker's opening turn is therefore three times
                // the window every turn after it gets.
                //
                // The widget interaction is the expensive part of
                // this section - a locator wait, a boundingBox
                // measurement and three real mouse events - and it
                // used to be paid for out of the SECOND player's
                // turn, immediately before the stroke that window
                // exists for. Here it is paid for out of the
                // breaker's, and the second player's turn will
                // contain nothing but its stroke.
                //
                // No production timeout is changed and no override
                // is used: this spends a window the server already
                // grants.
                //
                // A is the breaker, so A is the player who selects
                // draw. B never touches the widget anywhere in this
                // test, which is what makes B's later shot the
                // centre-ball regression and the leakage regression
                // at the same time.
                const drawPick = await selectEnglish(
                    pageA, 0, -1, stateA);

                mark("selectEnglish(pageA) - real mouse");

                const afterPick = await englishSnapshot(pageA);

                mark("afterPick englishSnapshot(pageA)");

                expect(
                    afterPick.present,
                    "the english widget is not in the DOM on A"
                ).toBe(true);

                // Client-side CORROBORATION ONLY. It says the
                // widget received the press; it says nothing about
                // whether the server will accept the value, which
                // is what 12d exists for.
                expect(
                    afterPick.widget,
                    "the widget reported no selection"
                ).not.toBeNull();

                expect(
                    afterPick.widget.y,
                    "the BOTTOM of the widget must select draw. " +
                    `box=${JSON.stringify(drawPick.box)} ` +
                    `point=${JSON.stringify(drawPick.point)} ` +
                    `widget=${JSON.stringify(afterPick.widget)}`
                ).toBeLessThan(-0.85);

                expect(
                    Math.abs(afterPick.widget.x),
                    "a straight-down press must add no side spin"
                ).toBeLessThan(1e-6);

                expect(
                    afterPick.controller.y,
                    "the controller did not receive the widget's " +
                    `selection: ${JSON.stringify(afterPick)}`
                ).toBeCloseTo(afterPick.widget.y, 12);

                // The indicator visibly moved off centre. Checked
                // as "not the centred transform" rather than
                // against an exact string, so restyling the dot
                // cannot fail this.
                expect(
                    afterPick.tipTransform,
                    "the tip indicator never moved: " +
                    String(afterPick.tipTransform)
                ).not.toBe("translate(0px, 0px)");

                expect(
                    afterPick.classes,
                    "the widget must be interactive to be usable: " +
                    String(afterPick.classes)
                ).toContain("p3d-english--interactive");

                // ---- CP64 DIAGNOSTIC (0 of 4) ----
                //
                // The widget gesture has just finished and nothing
                // has touched the canvas yet, so this is the one
                // sample that isolates what the english press
                // LEFT BEHIND:
                //
                //   englishDragging / englishPointerId  the widget
                //     still owning the pointer, i.e. its
                //     setPointerCapture(root) never released and
                //     the canvas press will be retargeted
                //   isPowering / touchAiming / isOrbiting  the
                //     input controller entering the stroke already
                //     in a state whose early return swallows it
                //   aimDirection  whether the pointermove over the
                //     widget re-aimed the cue through _emitAim
                // ---- CP67: DIAGNOSTIC 0 REMOVED ----
                //
                // It answered its question: the english gesture
                // leaves NOTHING behind - englishDragging=false,
                // englishPointerId=null, isPowering=false, and the
                // aim pixel resolves to the CANVAS. Pointer-capture
                // residue is ruled out and does not need re-proving
                // on every run.
                //
                // At the measured cost of a live-scene round trip
                // it was ~4.7s of A's first-turn deadline spent on
                // a settled question.
                console.log(
                    "[e2e][CP67 TIMING] end of the english block:\n" +
                    timelineReport()
                );

                // The widget press moves no ball, so `geo` above -
                // the rack centroid and the cue-ball world position
                // - is still the geometry of the board the break is
                // about to be taken on. It is deliberately captured
                // BEFORE this block so the two cannot drift.

                // ====================================
                // 6. THE REAL SHOT
                // ====================================
                //
                // Five genuine mouse events, nothing else:
                //
                //   move  -> pointermove -> onAim -> raycast ->
                //            aim.aimAtPoint(cueBall, hit)
                //   down  -> pointerdown -> isPowering = true,
                //            powerOrigin recorded
                //   move  -> pointermove -> power = dist / 220
                //   up    -> pointerup -> power >= MIN_SHOT_POWER
                //            -> onRelease -> net.sendShot()
                //
                // The aim move comes first and the pointer is NOT
                // moved between it and mouse.down(), so the aim
                // that was set is the aim that is used: once
                // isPowering is true, _onPointerMove takes the
                // power branch and never re-aims.
                const aim = geo.rackScreen;

                // Drag towards the vertical centre of the canvas
                // so the pointer cannot leave the viewport,
                // whichever way up the table is drawn.
                const midY = geo.rect.top + geo.rect.height / 2;

                const dragY = aim.y > midY
                    ? aim.y - POWER_DRAG_PX
                    : aim.y + POWER_DRAG_PX;

                // ---- CP64 DIAGNOSTIC (1 of 4) ----
                //
                // After the aim move, before the press. A
                // page.evaluate does not move the pointer, so the
                // property the comment above depends on - nothing
                // moves the pointer between the aim and the down -
                // still holds.
                // ---- CP67: THE GESTURE IS NOW UNINTERRUPTED ----
                //
                // Diagnostics 1 and 2 used to sit here - one
                // between the aim move and the press, one BETWEEN
                // THE PRESS AND THE DRAG. That second one is the
                // worst place in the file to put a round trip:
                // it held the button down across a ~4.7s pause
                // while the power gesture was mid-flight, on the
                // authoritative first-turn clock.
                //
                // Both have answered their question. Diagnostic 1
                // proved the pre-press gates (adapterMatchId set,
                // isAuthoritative, isNetworkMatch, canPlayerShoot,
                // elementAtAim=CANVAS); diagnostic 2 proved
                // isPowering=true and turnState=POWERING, i.e. the
                // canvas received the pointerdown. Neither needs
                // re-proving every run, and the assertions below
                // would catch a regression in either.
                //
                // Five mouse events, nothing between them.
                await pageA.mouse.move(aim.x, aim.y);
                await pageA.mouse.down();
                await pageA.mouse.move(aim.x, dragY);
                await pageA.mouse.up();

                mark("A's break gesture complete (mouse.up)");

                // ---- 12e. WHAT ACTUALLY LEFT THE CLIENT ----
                //
                // Best-effort, and deliberately not raced: the
                // adapter clears pendingShot when the server
                // answers, and there is no browser-observable
                // barrier between the emit and that answer. If it
                // is caught it is asserted; if it is not, 12d is
                // the required proof and is strictly stronger
                // anyway. No sleep is used to make it appear.
                //
                // NOTHING may be awaited between the stroke above
                // and this read, which is why it sits here rather
                // than after the authoritative poll.
                const inFlight = await englishSnapshot(pageA);

                // ---- CP66: DIAGNOSTICS 3-4 HAVE MOVED ----
                //
                // They used to run HERE, between the stroke and
                // the authoritative poll: two inputSnapshots and a
                // 1500ms observation window, ~14s at the measured
                // cost of a live-scene round trip, spent before
                // the test had asked the server anything.
                //
                // That window is on the FIRST-TURN deadline. CP65
                // spent it, then spent the replay on top, and the
                // forfeit landed before the echo was read - at
                // which point _endPaidMatch() had already nulled
                // lastShotPayload (GameplayScene:1907) and the
                // payload the server HAD delivered was gone.
                //
                // Nothing between the stroke and the result
                // capture below. The diagnostics run once the
                // authoritative payload is safely in Node.

                console.log(
                    "\n[e2e][CP64 TIMING] phase budget against the " +
                    "90s FIRST_TURN_TIMEOUT_MS measured from " +
                    `started_at:\n${timelineReport()}\n`
                );

                console.log(
                    "\n[CP67 SHOT1] A real-mouse break\n" +
                    `  aim=${JSON.stringify(aim)} ` +
                    `dragY=${dragY} ` +
                    `expectedPower~${EXPECTED_POWER.toFixed(3)}\n` +
                    `  pendingShot captured in flight: ` +
                    `${Boolean(inFlight.pending)}\n` +
                    `  A console errors: ${
                        JSON.stringify(stateA.consoleErrors)}\n` +
                    `  A page errors   : ${
                        JSON.stringify(stateA.pageErrors)}\n`
                );

                if (inFlight.pending) {

                    // ---- AGAINST THE SELECTION, NOT A LITERAL ----
                    //
                    // The widget is a CONTINUOUS control and the
                    // press is deliberately inset from the rim, so
                    // the selected value is about -0.9 and never
                    // exactly -1. It is not exactly -0.9 either:
                    // the value comes from live pointer geometry,
                    // and Playwright's boundingBox and the
                    // widget's own getBoundingClientRect are two
                    // measurements of the same element taken at
                    // different instants - a sub-pixel difference
                    // showed up as -0.900000254313151.
                    //
                    // Comparing against afterPick.widget.y asserts
                    // the property that actually matters -
                    // PRESERVATION - and cannot rot if the inset
                    // ever changes. A literal here would be the
                    // test asserting a number it chose itself.
                    expect(
                        inFlight.pending.englishY,
                        "the outgoing payload lost the draw: " +
                        JSON.stringify(inFlight.pending)
                    ).toBeCloseTo(afterPick.widget.y, 12);

                    // The whole point of the section, stated once
                    // with no constant anywhere in it: what left
                    // the client is what the player selected.
                    expect(
                        inFlight.pending.englishY,
                        "the outgoing payload does not carry the " +
                        `selected offset: sent ` +
                        `${inFlight.pending.englishY}, selected ` +
                        `${afterPick.widget.y}`
                    ).toBeCloseTo(afterPick.widget.y, 12);

                    expect(inFlight.pending.englishX).toBe(0);

                    expect(
                        FORBIDDEN_SPIN.test(
                            JSON.stringify(inFlight.pending)),
                        "the outgoing payload carries a raw " +
                        "angular velocity: " +
                        JSON.stringify(inFlight.pending.keys)
                    ).toBe(false);

                }

                // ====================================
                // 7. WAIT FOR AUTHORITATIVE STATE
                // ====================================
                //
                // Not for the mouse-up to return - that proves
                // only that a mouse moved. pool:shotResult is
                // emitted after the server has simulated the shot
                // in setImmediate, so this is genuinely
                // asynchronous and expect.poll is the honest way
                // to wait for it. No sleep, no fixed delay.
                await expect
                    .poll(
                        async () =>
                            (await gameplaySnapshot(pageA))
                                .serverShotId,
                        {
                            message:
                                "A never received an authoritative " +
                                `shot result\n${report(stateA)}`,
                            intervals: [250, 500, 1000],
                            timeout: 45_000
                        }
                    )
                    .not.toBeNull();

                // ---- 9. B OBSERVES IT INDEPENDENTLY ----
                //
                // Read from B's own browser, not copied from A.
                await expect
                    .poll(
                        async () =>
                            (await gameplaySnapshot(pageB))
                                .serverShotId,
                        {
                            message:
                                "B never received the same " +
                                `authoritative result\n` +
                                report(stateB),
                            intervals: [250, 500, 1000],
                            timeout: 45_000
                        }
                    )
                    .not.toBeNull();

                // ====================================
                // CP66 - CAPTURE THE AUTHORITATIVE ECHO NOW
                // ====================================
                //
                // ---- THE CP65 FAILURE, AND WHY IT WAS NOT A
                //      DELIVERY BUG ----
                //
                // CP65 read the english echo AFTER the replay had
                // settled, and got broadcast === null. The server
                // had delivered it: "[pool] shot resolved ...
                // first=1 ... 2105ms" is in the log and postA
                // below still carries serverShotId.
                //
                // What erased it was ordinary, CORRECT production
                // cleanup. The first-turn deadline expired while
                // the replay was still running, the forfeit
                // settled the match, and settlement runs
                // _endPaidMatch() - which does exactly this:
                //
                //   GameplayScene:1906-1907
                //     this._pendingServerResult = null;
                //     this.lastShotPayload = null;
                //
                // A torn-down match MUST NOT leave a stale shot
                // payload readable, so that line stays. The test
                // was simply reading a mutable live-state field
                // long after the window in which it is valid.
                //
                // ---- THE FIX IS ORDERING, NOT NEW STATE ----
                //
                // englishSnapshot returns a PLAIN VALUE to Node.
                // Once these two lines have run the payload is in
                // the test process and nothing the browser does
                // afterwards can take it away - not the forfeit,
                // not _endPaidMatch, not a disconnect. No
                // production field was added and no authority
                // model was touched: the value still originates
                // from the server's own broadcast.
                //
                // These are the FIRST two operations after both
                // clients confirm the result. Nothing expensive -
                // no replay wait, no diagnostics, no DB poll -
                // runs before them.
                mark("A: shot #1 authoritative result observed");

                const echoA = await englishSnapshot(pageA);
                const echoB = await englishSnapshot(pageB);

                mark("B TURN CLOCK STARTS (30s) - echo captured");

                const postA = await gameplaySnapshot(pageA);
                const postB = await gameplaySnapshot(pageB);

                console.log(
                    "\n[CP66 AUTH] shot #1 captured into Node\n" +
                    `  A broadcast = ${
                        JSON.stringify(echoA.broadcast)}\n` +
                    `  B broadcast = ${
                        JSON.stringify(echoB.broadcast)}\n` +
                    `  A serverShotId=${postA.serverShotId} ` +
                    `next=${postA.nextPlayerId} ` +
                    `ballInHand=${postA.resultBallInHand}\n` +
                    `  B serverShotId=${postB.serverShotId} ` +
                    `next=${postB.nextPlayerId}\n`
                );

                // ---- CP64 FOUL DIAGNOSTIC ----
                //
                // Read off postA - no extra round trip. The server
                // log prints only first/potted/foul, and
                // pocketedBalls CANNOT distinguish a scratch:
                // recordPocketed sets cueBallScratch and returns
                // BEFORE appending (GameRules :363-379), so a
                // scratch shows as potted=[]. These fields are
                // what separate SCRATCH, CUE_BALL_OFF_TABLE,
                // OBJECT_BALL_OFF_TABLE and OTHER.
                //
                // No assertion. Measurement only.
                console.log(
                    "\n[CP64 foul diagnostic]\n" +
                    `  foul          = ${
                        JSON.stringify(postA.foul)}\n` +
                    `  foulReason    = ${
                        JSON.stringify(postA.foulReason)}\n` +
                    `  scratch       = ${
                        JSON.stringify(postA.scratch)}\n` +
                    `  railContact   = ${
                        JSON.stringify(postA.railContact)}\n` +
                    `  offTableBalls = ${
                        JSON.stringify(postA.offTableBalls)}\n` +
                    `  pocketed      = ${
                        JSON.stringify(postA.pocketedBalls)}\n` +
                    `  firstContact  = ${
                        JSON.stringify(postA.firstContactBall)}\n` +
                    `  legal         = ${
                        JSON.stringify(postA.legal)}\n` +
                    `  B agrees      = foul ${
                        JSON.stringify(postB.foul)}, reason ${
                        JSON.stringify(postB.foulReason)}\n`
                );

                // ====================================
                // 8. ASSERTIONS
                // ====================================
                expect(
                    postA.serverShotId,
                    "the shot counter must have advanced past its " +
                    `pre-shot value\n${describe("A", postA, stateA)}`
                ).not.toBe(preA.serverShotId);

                expect(
                    postA.serverShotId,
                    "both clients must see the SAME authoritative " +
                    "shot"
                ).toBe(postB.serverShotId);

                expect(
                    postA.nextPlayerId,
                    "both clients must agree who plays next"
                ).toBe(postB.nextPlayerId);

                // A soft break cannot pot the 8, and groups are
                // never assigned on the break, so the game must
                // still be live.
                expect(
                    postA.gameOver,
                    describe("A", postA, stateA)
                ).toBe(false);

                expect(postB.gameOver).toBe(false);

                expect(
                    Array.isArray(postA.pocketedBalls),
                    "pocketedBalls must be an array"
                ).toBe(true);

                // ---- 7/G. THE TURN MOVED ----
                expect(
                    postA.nextPlayerId,
                    "the shot must hand the table to B"
                ).toBe(userIdB);

                // ---- A'S TURN POLL HAS MOVED (CP64) ----
                //
                // It used to sit here, ahead of B's. Both are 20s
                // polls against pageA and pageB, and everything
                // between the break resolving and B's stroke is
                // spent out of B's AUTHORITATIVE 30s turn window -
                // recordMatchActivity starts that clock when the
                // break resolves and nothing but a resolved shot
                // refreshes it.
                //
                // A is the spectator for 12a-12d. Its turn state is
                // written by pool:turnChanged and simply stays put:
                // a later forfeit does not rewrite currentPlayerId,
                // so the same assertion is equally true after B has
                // shot. It is re-asserted below, unchanged, once
                // B's stroke is safely away.
                //
                // B's poll stays HERE, because "B is the shooter"
                // is the precondition for the stroke itself.
                await expect
                    .poll(
                        async () =>
                            (await gameplaySnapshot(pageB))
                                .currentPlayerId,
                        {
                            message:
                                "B's turn state never transitioned" +
                                `\n${report(stateB)}`,
                            timeout: 20_000
                        }
                    )
                    .toBe(userIdB);

                // ---- the board physically moved ----
                //
                // Against the authoritative cueBall the SERVER
                // reported, not a live mesh position: the client
                // reconciles mid-roll, so a mesh read is a moving
                // target. An epsilon, never an exact coordinate.
                if (postA.resultCueBall) {

                    const moved = Math.hypot(
                        postA.resultCueBall.x - geo.cueWorld.x,
                        postA.resultCueBall.z - geo.cueWorld.z
                    );

                    expect(
                        moved,
                        "the cue ball did not move - the shot did " +
                        "not physically happen. moved=" + moved
                    ).toBeGreaterThan(0.001);

                }

                // ---- 11. the shot lifecycle closed cleanly ----
                expect(
                    postA.shotInProgress,
                    "A's shot never finished"
                ).toBe(false);

                expect(postA.pendingShot).toBeNull();

                expect(
                    postA.lastShotId,
                    "pool:shotAccepted never reached A"
                ).toBeTruthy();

                // ====================================
                // 10. SERVER-SIDE PROOF
                // ====================================
                //
                // last_activity_at is the only per-shot write the
                // server makes (recordMatchActivity, server.js).
                // No shot table exists and none was invented.
                const activity = await db.query(
                    `SELECT m.id, m.status, m.started_at,
                            m.last_activity_at
                     FROM matches m
                     JOIN match_players mp ON mp.match_id = m.id
                     WHERE mp.user_id = $1`,
                    [userIdA]
                );

                expect(activity.rows.length).toBe(1);

                const match = activity.rows[0];

                expect(match.id).toBe(postA.adapterMatchId);
                expect(match.status).toBe("PLAYING");

                expect(
                    match.last_activity_at,
                    "last_activity_at was never written"
                ).not.toBeNull();

                // The shot is strictly later than the start.
                await expect
                    .poll(
                        async () => {

                            const { rows } = await db.query(
                                `SELECT last_activity_at, started_at
                                 FROM matches WHERE id = $1`,
                                [match.id]
                            );

                            const r = rows[0];

                            return Boolean(
                                r.last_activity_at &&
                                r.started_at &&
                                new Date(r.last_activity_at)
                                    .getTime() >=
                                new Date(r.started_at).getTime()
                            );

                        },
                        {
                            message:
                                "last_activity_at did not advance " +
                                "to at least the match start",
                            timeout: 15_000
                        }
                    )
                    .toBe(true);

                // ====================================
                // 12. CP30 - ENGLISH, AUTHORITATIVELY
                // ====================================
                //
                // Everything above proved a shot reaches the
                // server. This proves a CUE-TIP OFFSET does, and
                // that the server is the one that says so.
                //
                // The selection happened before the break, inside
                // A's first-turn window, so the break that just
                // resolved is the DRAW shot. The turn is B's now,
                // asserted above, and B has never touched the
                // widget - which makes B's shot the centre-ball
                // regression and the leakage regression at once,
                // on the same match and the same stake tier.

                // ---- 12a0. LET THE BREAK ACTUALLY FINISH ----
                //
                // The assertions above prove the SERVER answered
                // the break. They do not prove either browser has
                // finished ANIMATING it, and those are different
                // moments: the adapter clears its lock on
                // pool:shotResult, while the local turn machine
                // stays in BALLS_MOVING for the whole replay.
                //
                // Waiting matters because the replay is the
                // expensive part. It advances at most
                // MAX_STEPS_PER_FRAME * FIXED_TIMESTEP = 33.3ms of
                // simulated time per RENDERED frame, so under a
                // software renderer it runs slower than real time
                // and can occupy the main thread for many seconds.
                // Pressing the widget and taking the next shot on
                // top of that stacks two replays and starves the
                // input pipeline - measured, as a 180s timeout on
                // the mouse-up of the next shot.
                //
                // Both pages, not just the shooter: A is still
                // replaying too, and its snapshots are read below.
                // ---- CP87: THE REPLAY BARRIER, NOW OPTIONAL ----
                //
                // Measured at 26.6s of B's 30s turn (+51,247 ->
                // +77,852). It is the single largest item in the
                // window and it is renderer-bound, so it grows on
                // a slower machine rather than shrinking.
                //
                // ---- WHAT IT ACTUALLY GUARANTEES ----
                //
                // Two different things, with different standing:
                //
                //   adapter   shotInProgress===false &&
                //             pendingShot===null - cleared the
                //             instant pool:shotResult arrives.
                //             AUTHORITATIVE, and already proven by
                //             the section 7/9 polls above.
                //
                //   turn      turnState not SHOOTING/BALLS_MOVING
                //             - the local COSMETIC replay. Its own
                //             note says it exists because a gesture
                //             landing on a replay-saturated main
                //             thread had its input acknowledgement
                //             starved. A performance guard, not a
                //             correctness one.
                //
                // Nothing in the placement path consults it:
                // ballInHand.begin() is called from the
                // authoritative state handler (GameplayScene
                // :1515-1518) when the result arrives, not when the
                // animation ends; input.onAim (:2262-2267) tests
                // ballInHand.active FIRST and returns, so
                // turn.canAim() never gates the preview; and
                // placeCueBall() (:3323) guards only on
                // ballInHand.active.
                //
                // Production agrees: _abandonStalledReplay() exists
                // precisely to drop the cosmetic replay and apply
                // the authoritative answer that already exists.
                //
                // ---- THE ONE REAL DEPENDENCY ----
                //
                // canPlaceCueBall checks overlap against LIVE ball
                // positions. While BALLS_MOVING the client's balls
                // are still in transit, so a spot legal now can be
                // illegal a frame later - and the server judges
                // against its own final positions. That is why the
                // fast path below still asserts the authoritative
                // preconditions before placing, and why the
                // candidate filter re-reads positions at the moment
                // it runs.
                //
                // ---- CP91: THE COSMETIC BARRIER IS GONE ----
                //
                // CP87 made this a flag; CP90 passed with the flag
                // set, end to end - placement accepted, shot #2
                // simulated, both clients agreeing on the server's
                // nextPlayerId, reset assertions green. So the
                // barrier is not needed here and the environment
                // variable has been removed rather than left as a
                // switch nobody should ever flip back.
                //
                // ---- WHAT IT WAS DOING, AND WHY IT WENT ----
                //
                // shotSettled() answers TWO questions at once:
                //
                //   authoritative  shotInProgress === false &&
                //                  pendingShot === null - cleared
                //                  when pool:shotResult lands, and
                //                  ALREADY proven by the section
                //                  7/9 polls above
                //
                //   cosmetic       turnState not SHOOTING /
                //                  BALLS_MOVING - the local replay
                //
                // Only the second was new here, and it measured
                // 26.6s of B's 30s production turn (CP85:
                // +51,247 -> +77,852). It is renderer-bound, so it
                // grows on a slower machine. Spending five sixths
                // of an authoritative turn window watching an
                // animation is what produced every timeout forfeit
                // from CP83 to CP86.
                //
                // Nothing in B's path consults it: ballInHand
                // begins from the authoritative handler
                // (GameplayScene:1515-1518), input.onAim
                // (:2262-2267) tests ballInHand.active first and
                // returns, and placeCueBall (:3323) guards only on
                // ballInHand.active.
                //
                // The cosmetic wait still exists where it is
                // genuinely required - shotSettled(pageB/pageA)
                // after shot #2, gating the reset assertions CP88
                // relocated there, because shot.reset() and
                // _rearmEnglishUI() only run once the held
                // authoritative result is applied.
                mark("cosmetic barrier not required before B's turn");

                // ---- CP87: AUTHORITATIVE PRECONDITIONS ----
                //
                // The fast path skips the ANIMATION, never the
                // proof. Every one of these is authoritative state
                // the server has already delivered, and if any is
                // wrong the test stops here rather than placing
                // into a board it has not verified.
                const bTurnStart = await inputSnapshot(pageB);

                console.log(
                    "\n[CP87 SECOND TURN START] B\n  " +
                    JSON.stringify(bTurnStart) + "\n"
                );

                expect(
                    bTurnStart.serverShotId,
                    "shot #1's authoritative result must be in hand"
                ).not.toBeNull();

                expect(
                    bTurnStart.adapterMatchId,
                    "B must still be in the match: " +
                    JSON.stringify(bTurnStart)
                ).not.toBeNull();

                expect(bTurnStart.isNetworkMatch).toBe(true);
                expect(bTurnStart.isMyTurn).toBe(true);

                expect(
                    bTurnStart.ballInHandActive,
                    "the foul must have handed B the cue ball " +
                    "before placement is attempted"
                ).toBe(true);

                // ---- CP68: THE PERF PROBES HAVE MOVED TO THE END --
                //
                // They ran HERE, and this is the line that cost
                // CP67 its second shot.
                //
                // recordMatchActivity() starts B's turn clock the
                // instant the server resolves the break, so
                // everything from that moment to B's mouse-up is
                // spent out of TURN_TIMEOUT_MS - 30s, not the 90s
                // the breaker gets. At the latency this harness
                // actually shows (evaluate ~2.5s, mouse ~1s) the
                // two probes alone are ~10s of it: probeLatency is
                // four round trips, and probePerf is three
                // evaluates plus a 2000ms rAF sampling window.
                //
                // Add the replay, drawA/drawB and takeShotFrom's
                // own five operations and B's 30s is gone. The
                // forfeit then settles the match, settlement runs
                // _endPaidMatch(), and that calls
                // PoolNetworkAdapter.disconnect() - which nulls
                // matchId. THAT is the adapterMatchId=null in the
                // failure snapshot, and it is why no pool:shot for
                // shot #2 ever reached the server: see the note at
                // B's stroke below.
                //
                // Diagnostics must never be the reason gameplay
                // fails. They now run after the last assertion,
                // where nothing is on a turn clock.

                // ---- 12d. THE AUTHORITATIVE ECHO ----
                //
                // MANDATORY, and the actual proof. B did not
                // select this english, did not press the widget
                // and did not send the shot - so B holding it can
                // only mean the server validated it, put it in the
                // broadcast, and sent it to both browsers.
                //
                // ---- CP66: TWO READS, NOT ONE, AND WHY ----
                //
                // This used to be a single snapshot per page,
                // taken here, serving both the echo and the
                // post-shot reset. That conflated two facts with
                // incompatible deadlines:
                //
                //   broadcast   valid ONLY while the match is
                //               live - _endPaidMatch() nulls
                //               lastShotPayload
                //   controller  valid ONLY after the replay ends -
                //               turn.onShotComplete runs
                //               shot.reset() + _rearmEnglishUI()
                //
                // One read cannot satisfy both. The echo is now
                // captured at echoA/echoB the instant the result
                // lands; THIS read exists solely for the reset
                // assertions, which need the replay to be over.
                //
                // One extra round trip, and it buys the difference
                // between a test that proves the reset and a test
                // that loses the payload.
                const drawA = await englishSnapshot(pageA);
                const drawB = await englishSnapshot(pageB);

                mark("drawA/drawB reset reads DONE");

                expect(
                    echoA.present,
                    "the english widget is not in the DOM on A"
                ).toBe(true);

                expect(
                    echoB.present,
                    "the english widget is not in the DOM on B"
                ).toBe(true);

                expect(
                    echoA.broadcast,
                    "A never stored the authoritative shot payload"
                ).not.toBeNull();

                expect(
                    echoB.broadcast,
                    "B never stored the authoritative shot payload"
                ).not.toBeNull();

                expect(
                    echoB.broadcast.shotId,
                    "the two browsers are describing different " +
                    "shots"
                ).toBe(echoA.broadcast.shotId);

                // There is no "superseded the previous shot" claim
                // here because this shot IS the first one:
                // preA.serverShotId was asserted NULL before the
                // stroke and section 8 required the counter to
                // advance past it. The distinctness claim for the
                // SECOND shot is made at 12g-3 below.

                for (const [who, s] of
                    [["shooter A", echoA], ["opponent B", echoB]]) {

                    // The SELECTED value, on both pages. The
                    // opponent never pressed the widget, so its
                    // copy matching what A chose is the proof that
                    // the server validated the offset and echoed
                    // it unaltered - stronger than any literal,
                    // and it verifies preservation rather than a
                    // number the test invented.
                    expect(
                        s.broadcast.englishY,
                        `${who}: the server did not echo the draw. ` +
                        `selected ${afterPick.widget.y}, ` +
                        `broadcast=${JSON.stringify(s.broadcast)}`
                    ).toBeCloseTo(afterPick.widget.y, 12);

                    expect(s.broadcast.englishX, who).toBe(0);

                    expect(
                        FORBIDDEN_SPIN.test(
                            JSON.stringify(s.broadcast)),
                        `${who}: raw angular velocity in the ` +
                        "authoritative broadcast"
                    ).toBe(false);

                }

                // ---- CP88: THE RESET ASSERTIONS HAVE MOVED ----
                //
                // They stood here, reading drawA/drawB, which are
                // captured before B's turn. Under the CP87 fast
                // path A's cosmetic replay is still running at
                // that moment, so _receiveAuthoritativeState is
                // still HOLDING the result (:786-791
                // _pendingServerResult) and the shot.reset() +
                // _rearmEnglishUI() downstream of it has not run.
                // The controller therefore still legitimately
                // carries the server's echoed english.
                //
                // Moving the assertions alone would not have
                // helped: drawA/drawB are frozen snapshots, so a
                // later assertion would re-check the same stale
                // numbers. The READ had to move with them.
                //
                // Relocated verbatim to after shot #2 settles,
                // where shotSettled(pageA) guarantees A is out of
                // SHOOTING/BALLS_MOVING and the held result has
                // been applied. Same objects, same properties,
                // same messages, same expected values.

                // ---- 12e. THE SERVER SIMULATED THE DRAW ----
                //
                // An echo alone would be satisfied by a server
                // that validated the number and threw it away.
                // These are the fields only a completed
                // authoritative Rapier simulation produces.
                //
                // The draw shot IS the break, so section 8 above
                // already required the counter to advance past a
                // NULL pre-shot value, both clients to agree on
                // it, the game to still be live, pocketedBalls to
                // be an array, and the cue ball to have physically
                // moved - that last one against the SERVER's own
                // cueBall rather than a live mesh. Read from
                // postA/postB, which are those same authoritative
                // snapshots: re-reading them would be two browser
                // round trips inside B's turn window to learn
                // values the test already holds.
                expect(
                    postA.resultCueBall,
                    "the authoritative result carried no cue ball " +
                    "- the server did not simulate the shot"
                ).not.toBeNull();

                expect(
                    postA.resultBallCount,
                    "the authoritative result carried no board"
                ).toBeGreaterThan(0);

                expect(
                    postB.resultBallCount,
                    "B's authoritative result carried no board"
                ).toBeGreaterThan(0);

                // ====================================
                // 12g. B SHOOTS - CENTRE-BALL AND LEAKAGE
                // ====================================
                //
                // The browser-level regression for the sticky-tip
                // defect, and the centre-ball regression, in one
                // shot:
                //
                //   select draw -> shoot -> authoritative draw
                //     -> NEXT SHOT WITHOUT TOUCHING THE WIDGET
                //     -> english is back at centre
                //     -> authoritative broadcast is (0, 0)
                //
                // ShotController3D outlives the stroke - one
                // controller serves the whole match on the client
                // and the whole match on the server - so an offset
                // left in place is one the next shot inherits. A
                // player who drew once would keep drawing, and the
                // SERVER would simulate it. reset() clears it and
                // _rearmEnglishUI() follows on the widget; unit
                // and server tests cover each half, and this is
                // the only place the widget, the controller, the
                // adapter, the server and the reconcile all
                // participate at once.
                //
                // Nothing calls selectEnglish() or setEnglish()
                // below. The centre value has to arrive on its own
                // or the assertion is worthless. That is also why
                // B's shot is the CENTRE-BALL proof: B has never
                // touched the widget, so a (0, 0) broadcast here
                // is the same claim the old untouched break made -
                // and a stricter one, because the contaminating
                // selection is only one shot away.
                //
                // The shooter is not re-derived. 7/G above
                // REQUIRED postA.nextPlayerId to be userIdB and
                // B's own turn poll confirmed it from B's browser,
                // so "whoever is to play" is already pinned to B
                // by assertions that are still in force.
                //
                // postB.serverShotId, not a fresh snapshot: it was
                // captured above and asserted EQUAL to
                // postA.serverShotId, so re-reading it would be a
                // browser round trip to learn a value the test has
                // already proved - paid for out of B's turn
                // window, immediately before the stroke that
                // window exists for.
                const beforeLeakId = postB.serverShotId;

                // ---- 12g-2. SHOOT, WITHOUT TOUCHING THE WIDGET --
                //
                // The FIRST thing B does in its own turn. Every
                // browser round trip above this line was either
                // unavoidable (the break's own result, the replay
                // barrier, the echo that B's shot would overwrite)
                // or free (a value already in hand).
                //
                // ---- CP68: WHAT adapterMatchId=null MEANT ----
                //
                // The CP67 failure snapshot showed B with
                // isMyTurn=true, pendingShot=null,
                // shotInProgress=false - and adapterMatchId=null.
                // That last field is not cosmetic and it is not a
                // reporting artefact:
                //
                //   matchId is cleared by exactly one function,
                //   PoolNetworkAdapter.disconnect(), whose only
                //   caller is GameplayScene._endPaidMatch()
                //
                // With matchId null, `get isNetworkMatch()` is
                // Boolean(this.net && this.net.matchId) === false,
                // so input.onRelease skips the network branch
                // entirely (GameplayScene:2423) and falls through
                // to the OFFLINE path - shot.setPower(power) then
                // takeShot(). net.sendShot() is never reached, and
                // so no pool:shot is emitted and the server has
                // nothing to log.
                //
                // B's input was never broken. B's MATCH was gone
                // before B swung, because the diagnostics above
                // had spent its turn. This is a one-line snapshot
                // of a timing failure, not an input failure.
                // ---- CP75: PLACE THE CUE BALL IF B IS HOLDING IT --
                //
                // The break resolved foul=true (FOUL_REASON.OTHER:
                // nothing potted, no rail contact), and
                // _applyTurnTransition:904 sets
                // `this.ballInHand = result.foul` - so B holds the
                // cue ball and CANNOT shoot until it is placed.
                //
                // This is not a workaround for an awkward outcome.
                // It is the outcome the rules produced, played the
                // way a player would have to play it: hover, press,
                // release. The old flow went straight to the
                // powered stroke, which onRelease:2385 discards,
                // and B then sat until the turn timeout - exactly
                // the forfeit the server logged.
                //
                // A no-op when the break happens not to foul, so
                // the test is now correct for EITHER outcome rather
                // than betting on one.
                // CP86: the CP84 baseline read that stood here is
                // gone. It answered its question - CP84 proved the
                // placement round trip is ACCEPTED - and it cost a
                // round trip inside the 30s turn it was measuring.
                mark("B placement START (ball-in-hand)");

                const placed = await placeCueBallIfNeeded(
                    pageB, stateB, "B");

                mark(placed
                    ? "B placement DONE"
                    : "B placement SKIPPED (no ball-in-hand)");

                const bPreShot = await inputSnapshot(pageB);

                mark("bPreShot DONE - B about to stroke");

                console.log(
                    "\n[CP68 TURN READY] B immediately before the " +
                    `stroke:\n  ${JSON.stringify(bPreShot)}\n` +
                    `\n[CP74 BUDGET] timeline to this point:\n` +
                    timelineReport() + "\n"
                );

                // ---- CP74/CP75: THE GATE, NOW GUARDED AFTER
                //      PLACEMENT ----
                //
                // Retained from CP74, moved to sit AFTER the
                // placement above so it guards the real
                // precondition rather than reporting a state the
                // test has not yet dealt with.
                //
                //   GameplayScene.js:2385
                //     this.input.onRelease = (power) => {
                //         if (this.ballInHand.active) { return; }
                //
                // If this is still true here, placement did not
                // take and the stroke below could never send a
                // shot - so fail now, by name, rather than time
                // out 45 seconds later with "B never received an
                // authoritative result".
                expect(
                    bPreShot.ballInHandActive,
                    "B still holds BALL-IN-HAND after placement, " +
                    "so input.onRelease returns at " +
                    "GameplayScene:2385 and the stroke below can " +
                    "never send a shot. Snapshot: " +
                    JSON.stringify(bPreShot)
                ).toBe(false);

                expect(
                    bPreShot.adapterMatchId,
                    "B's match was torn down before B could shoot " +
                    "- isNetworkMatch is false, so onRelease takes " +
                    "the OFFLINE branch and net.sendShot() is " +
                    "never called. The turn budget was spent " +
                    "before the stroke: " + JSON.stringify(bPreShot)
                ).not.toBeNull();

                expect(
                    bPreShot.isNetworkMatch,
                    "B is not in a network match - the shot would " +
                    "be taken locally and never sent"
                ).toBe(true);

                expect(
                    bPreShot.adapterCanShoot,
                    "B cannot shoot: " + JSON.stringify(bPreShot)
                ).toBe(true);

                mark("takeShotFrom(pageB) START");

                console.log(
                    "\n[CP83 BEFORE B SHOT]\n  " +
                    JSON.stringify(bPreShot) + "\n"
                );

                const bGeo = await takeShotFrom(
                    pageB, stateB, "B centre shot");

                mark("B mouse-up - shot #2 gesture complete");

                // ---- CP83: WHERE DOES THE CHAIN STOP? ----
                //
                // The FIRST operation after mouse-up. pendingShot
                // is set by sendShot() BEFORE it emits and is
                // cleared only by a server reply, so this read is
                // the one that separates every remaining case:
                //
                //   isPowering=true         pointerup never
                //                           processed
                //   inputPower ~0           pointermove built no
                //                           power; the drag did
                //                           not register
                //   power>MIN, pending=null,
                //   lastRejection=null      onRelease fired and a
                //                           CLIENT guard refused
                //                           before sendShot()
                //   pendingShot non-null    sent; waiting on the
                //                           server
                //   lastRejection non-null  the SERVER refused it,
                //                           and names the reason
                //
                // One round trip, using the existing helper.
                const bAfterShot = await inputSnapshot(
                    pageB, bGeo && bGeo.rackScreen
                        ? bGeo.rackScreen : null);

                console.log(
                    "\n[CP83 AFTER B SHOT GESTURE]\n  " +
                    JSON.stringify(bAfterShot) + "\n" +
                    `  aim=${JSON.stringify(
                        bGeo ? bGeo.rackScreen : null)}\n` +
                    `  expectedPower~${EXPECTED_POWER.toFixed(3)}\n`
                );

                // ---- CP90: THE TRANSIENT POLL IS GONE ----
                //
                // This was `poll(A.currentPlayerId).toBe(userIdB)`
                // with a 20s ceiling, relocated here by CP64.
                //
                // It asserted a state that is only true BETWEEN
                // shot #1 resolving and shot #2 resolving, and it
                // sat AFTER B had already fired. Its own comment
                // admitted the condition - "nothing rewrites it
                // until the SERVER resolves this shot" - and CP88
                // is that sentence coming true: the server
                // answered in 1110ms, A correctly moved B -> A,
                // and the poll then spent 20s waiting for a value
                // that had already passed.
                //
                // Racing the server is not coverage. The same
                // two-client synchronisation is asserted below
                // against the server's OWN nextPlayerId, once the
                // authoritative result for shot #2 is in hand -
                // which is stronger, because it proves both
                // clients agree with the server and with each
                // other rather than catching a transient in time.
                await newServerResult(
                    pageB, stateB, "B", beforeLeakId);

                await newServerResult(
                    pageA, stateA, "A", postA.serverShotId);

                // ====================================
                // CP66 - CAPTURE SHOT #2 BEFORE THE REPLAY
                // ====================================
                //
                // Same ordering rule as shot #1, for the same
                // reason: broadcast and lastServerResult are LIVE
                // state, and a forfeit during the replay would run
                // _endPaidMatch() and null them out from under the
                // test. These four reads put shot #2 in Node while
                // the match is still alive.
                //
                // None of the assertions below needs the replay to
                // have finished - they read .broadcast and the
                // authoritative result, both written when the
                // server's answer arrives, not when the animation
                // ends. Only the leakage check further down needs
                // a settled client, and it gets the barrier.
                const leakShooter = await englishSnapshot(pageB);
                const leakWatcher = await englishSnapshot(pageA);

                const leakResult = await gameplaySnapshot(pageB);
                const leakOther = await gameplaySnapshot(pageA);

                console.log(
                    "\n[CP66 SHOT2] shot #2 captured into Node\n" +
                    `  B broadcast = ${
                        JSON.stringify(leakShooter.broadcast)}\n` +
                    `  A broadcast = ${
                        JSON.stringify(leakWatcher.broadcast)}\n` +
                    `  B serverShotId=${leakResult.serverShotId} ` +
                    `foul=${leakResult.foul} ` +
                    `reason=${JSON.stringify(leakResult.foulReason)} ` +
                    `first=${leakResult.firstContactBall} ` +
                    `potted=${JSON.stringify(leakResult.pocketedBalls)} ` +
                    `rail=${leakResult.railContact}\n` +
                    `  A serverShotId=${leakOther.serverShotId} ` +
                    `next=${leakOther.nextPlayerId}\n` +
                    `  shot#1 serverShotId=${postA.serverShotId} -> ` +
                    `shot#2 serverShotId=${leakOther.serverShotId}\n`
                );

                // ====================================
                // CP90 - AUTHORITATIVE TURN AGREEMENT
                // ====================================
                //
                // Replaces the transient poll removed above, and
                // covers strictly more.
                //
                // ---- WHY THE SERVER'S OWN VALUE ----
                //
                // Nothing here names A or B. The expected next
                // player is whatever the SERVER said in shot #2's
                // result, so this cannot rot if the outcome
                // changes: a foul hands the table over, a legal
                // pot keeps it, and this asserts the right thing
                // in both cases without the test re-deriving the
                // rules.
                //
                // ---- WHY A POLL AND NOT A BARE READ ----
                //
                // currentPlayerId is written by pool:turnChanged,
                // a SEPARATE event from pool:shotResult. The two
                // are not ordered against each other, so a bare
                // read could land between them. The poll is on
                // observable state with a bounded ceiling, not a
                // sleep.
                const nextAfterShot2 = leakOther.nextPlayerId;

                expect(
                    nextAfterShot2,
                    "shot #2's authoritative result carried no " +
                    "next player: " + JSON.stringify(leakOther)
                ).toBeTruthy();

                expect(
                    leakResult.nextPlayerId,
                    "the two browsers disagree about who the " +
                    "server said plays next"
                ).toBe(nextAfterShot2);

                for (const [who, pg, st] of [
                    ["A", pageA, stateA],
                    ["B", pageB, stateB]
                ]) {

                    await expect
                        .poll(
                            async () =>
                                (await gameplaySnapshot(pg))
                                    .currentPlayerId,
                            {
                                message:
                                    `${who} never adopted the ` +
                                    "authoritative turn after shot " +
                                    `#2 (server said ` +
                                    `${nextAfterShot2})\n${report(st)}`,
                                timeout: 20_000
                            }
                        )
                        .toBe(nextAfterShot2);

                }

                console.log(
                    "\n[CP90 TURN AGREEMENT] " +
                    `server nextPlayerId=${nextAfterShot2} ` +
                    `- both clients adopted it\n`
                );

                // Both pages: the leakage assertions further down
                // read CONTROLLER state, which turn.onShotComplete
                // only resets when the replay ends.
                await shotSettled(pageB, stateB, "B (centre)");
                await shotSettled(pageA, stateA, "A (centre)");

                // ====================================
                // CP88 - THE RESET ASSERTIONS, RELOCATED
                // ====================================
                //
                // Moved here from before B's turn. A's replay of
                // shot #1 is now guaranteed finished:
                // shotSettled(pageA) above requires A out of
                // SHOOTING and BALLS_MOVING, which is exactly the
                // condition _isVisualShotActive() gates on, so the
                // held authoritative result has been applied and
                // shot.reset() + _rearmEnglishUI() have run.
                //
                // One fresh read, because drawA was captured
                // mid-replay and is frozen at that moment.
                const resetA = await englishSnapshot(pageA);

                console.log(
                    "\n[CP88 RESET CHECK] A after both shots\n  " +
                    `controller=${JSON.stringify(resetA.controller)} ` +
                    `widget=${JSON.stringify(resetA.widget)} ` +
                    `tip=${JSON.stringify(resetA.tipTransform)}\n`
                );

                // ---- THE DRAWER IS BACK AT CENTRE ----
                //
                // A is the player who dragged the tip, so A's
                // controller is where a leak would show regardless
                // of whose turn it is now.
                expect(
                    resetA.controller.y,
                    "A DREW, and the offset survived its own shot " +
                    "- this is the sticky-english defect: " +
                    JSON.stringify(resetA.controller)
                ).toBe(0);

                expect(resetA.controller.x, "A controller x").toBe(0);

                expect(
                    resetA.widget,
                    "the widget still shows the old selection - it " +
                    `disagrees with the controller: ` +
                    JSON.stringify(resetA)
                ).toEqual({ x: 0, y: 0 });

                expect(
                    resetA.tipTransform,
                    "the tip indicator never returned to centre: " +
                    String(resetA.tipTransform)
                ).toBe("translate(0px, 0px)");

                // ---- THE NEXT SHOOTER CARRIES NOTHING ----
                //
                // B's own controller, BEFORE B's stroke. Sourced
                // from bPreShot rather than a post-shot read,
                // because "B was clean going in" is the claim -
                // reading it after the stroke would instead prove
                // the post-shot reset, which is a different and
                // weaker statement. bPreShot already carries
                // englishX/englishY, so this costs nothing and
                // keeps the original timing.
                expect(
                    { x: bPreShot.englishX, y: bPreShot.englishY },
                    "B is about to shoot carrying english nobody " +
                    "selected: " + JSON.stringify({
                        x: bPreShot.englishX,
                        y: bPreShot.englishY
                    })
                ).toEqual({ x: 0, y: 0 });

                // ---- 12g-3. A GENUINELY NEW AUTHORITATIVE SHOT --
                expect(
                    leakShooter.broadcast.shotId,
                    "the second shot never superseded the draw - " +
                    "this is the same broadcast, not a new one"
                ).not.toBe(echoB.broadcast.shotId);

                expect(
                    leakShooter.broadcast.shotId,
                    "the two browsers describe different shots"
                ).toBe(leakWatcher.broadcast.shotId);

                // ---- 12a/12g-4. THE AUTHORITATIVE ENGLISH IS 0 --
                //
                // Read on BOTH pages. A never sent this shot, so
                // A's copy came from the server.
                for (const [who, s] of [
                    ["shooter B", leakShooter],
                    ["the opponent", leakWatcher]
                ]) {

                    expect(
                        s.broadcast.englishY,
                        `${who}: an untouched shot must be ` +
                        "centre-ball, and the draw LEAKED into it " +
                        "through the server. broadcast=" +
                        JSON.stringify(s.broadcast)
                    ).toBe(0);

                    expect(
                        s.broadcast.englishX,
                        `${who}: side english leaked`
                    ).toBe(0);

                    expect(
                        FORBIDDEN_SPIN.test(
                            JSON.stringify(s.broadcast)),
                        `${who}: the authoritative broadcast ` +
                        "carries a raw angular velocity: " +
                        JSON.stringify(s.broadcast.keys)
                    ).toBe(false);

                }

                // ---- 12g-5. AND THE SERVER REALLY SIMULATED IT --
                //
                // An echo alone would be satisfied by a server
                // that validated the number and threw it away.
                // These are the fields only a completed
                // authoritative Rapier simulation produces.
                //
                // leakResult/leakOther were captured above, before
                // the replay barrier, for the CP66 reason.
                expect(
                    leakResult.serverShotId,
                    "both clients must see the same authoritative " +
                    "second shot"
                ).toBe(leakOther.serverShotId);

                expect(
                    leakResult.serverShotId,
                    "the second shot did not advance the counter"
                ).not.toBe(postA.serverShotId);

                expect(
                    leakOther.resultCueBall,
                    "the authoritative result carried no cue ball " +
                    "- the server did not simulate the second shot"
                ).not.toBeNull();

                expect(
                    leakResult.resultBallCount,
                    "the authoritative result carried no board"
                ).toBeGreaterThan(0);

                expect(
                    Array.isArray(leakResult.pocketedBalls),
                    "pocketedBalls must be an array"
                ).toBe(true);

                expect(
                    leakOther.gameOver,
                    "the second shot must not end the game"
                ).toBe(false);

                // The board physically moved, against the SERVER's
                // cue ball rather than a live mesh. Both terms are
                // read from A, so this is one browser's account of
                // two consecutive authoritative results.
                const leakMoved = Math.hypot(
                    leakOther.resultCueBall.x -
                        postA.resultCueBall.x,
                    leakOther.resultCueBall.z -
                        postA.resultCueBall.z
                );

                expect(
                    leakMoved,
                    "the cue ball did not move on the second shot: " +
                    `moved=${leakMoved}`
                ).toBeGreaterThan(0.001);

                // ---- 12f. THE AUTHORITATIVE ENGLISH SEQUENCE ----
                //
                // Two shots, two different tip offsets, and the
                // SERVER reported both. English is neither being
                // ignored nor pinned to a constant.
                //
                // ---- WHY THERE IS NO FOLLOW SHOT HERE ----
                // A third shot with englishY = +1 was tried and
                // removed. It proved only that the opposite sign
                // survives the same round trip, which is already
                // covered without a browser; it could not prove
                // anything PHYSICAL, because the aim comes from a
                // raycast at the live rack centroid and the board
                // has moved between shots - a travel difference
                // would be the rack moving, not the english. The
                // controlled draw-vs-follow comparison belongs
                // where the board can be held still, and lives in
                // CueStrikeTest and ServerEnglishAuthorityTest.
                //
                // It also cost a full extra replay. Each replay is
                // bounded by the 30s watchdog on a slow renderer,
                // and three of them do not fit the budget.
                // Stated as two separate claims rather than one
                // array, because the two shots have different
                // KINDS of expected value: the untouched shot is
                // exactly centre-ball, while the draw is whatever
                // the continuous control was dragged to. An array
                // comparison forces a literal for both and was
                // what asserted -1 against a 0.9 inset.
                //
                // Both terms are read from A's browser: drawA is
                // A's own shot and leakWatcher is A watching B's,
                // so this is ONE client's account of two
                // authoritative results with two different
                // offsets.
                expect(
                    leakWatcher.broadcast.englishY,
                    "an untouched shot must be exactly centre-ball"
                ).toBe(0);

                expect(
                    echoA.broadcast.englishY,
                    "the authoritative english must track what the " +
                    `player selected: selected ${afterPick.widget.y}`
                ).toBeCloseTo(afterPick.widget.y, 12);

                expect(
                    echoA.broadcast.englishY,
                    "and the draw must still be a draw"
                ).toBeLessThan(0);

                expect(
                    [
                        leakWatcher.broadcast.englishX,
                        echoA.broadcast.englishX
                    ],
                    "neither shot asked for side spin"
                ).toEqual([0, 0]);

                console.log(
                    "[e2e] english: widget " +
                    `${Math.round(drawPick.box.width)}x` +
                    `${Math.round(drawPick.box.height)}px at ` +
                    `(${Math.round(drawPick.centre.x)}, ` +
                    `${Math.round(drawPick.centre.y)})  ` +
                    `authoritative englishY: draw(break)=` +
                    `${echoA.broadcast.englishY} ` +
                    `untouched=${leakWatcher.broadcast.englishY}  ` +
                    `pendingShot captured in flight: ` +
                    `${Boolean(inFlight.pending)}`
                );

                console.log(
                    "[e2e] english leakage: drawer A controller " +
                    `back to (${resetA.controller.x}, ` +
                    `${resetA.controller.y})  ` +
                    "next shooter B pre-shot " +
                    `(${bPreShot.englishX}, ` +
                    `${bPreShot.englishY})  ` +
                    "authoritative broadcast " +
                    `(${leakShooter.broadcast.englishX}, ` +
                    `${leakShooter.broadcast.englishY})`
                );

                // ---- CP68: PERFORMANCE PROBES, LAST ----
                //
                // Both shots are resolved, both authoritative
                // payloads are in Node, and every gameplay
                // assertion above has already run. Nothing below
                // is on a turn clock, so a probe that samples
                // requestAnimationFrame for two seconds can no
                // longer cost the test a match.
                //
                // ---- WHAT THESE NUMBERS ALREADY TOLD US ----
                //
                // CP67 measured lobby ~121 frames/2s against
                // gameplay-settled 2 frames/2.5s, with evaluate
                // #1=2554ms, #2=4ms, #3=1316ms. The 4ms sample is
                // the important one: the page is NOT permanently
                // blocked and the transport is fine. The stalls
                // are intermittent long tasks.
                //
                // main3d.js:598-620 already identified what they
                // are, with measurements: GameplayScene.step() is
                // 0.095ms per frame at rest, so the physics is NOT
                // the cost - "the remaining per-frame work is
                // renderer.render()", an MSAA colour pass plus a
                // 2048x2048 shadow pass over the table and sixteen
                // shadow-casting balls, software-rasterised
                // because the harness has no GPU. That note records
                // the same symptom this investigation kept hitting:
                // "4.8s to fill a password field, 16.2s for a
                // single click".
                //
                // Which is why the render loop is already gated to
                // when a match is on the table - and why the lobby
                // is fast and gameplay is not. There is no
                // production bug here to fix; 480Hz physics is
                // exonerated by measurement, not by assumption.
                // CP92: the CP69/CP70/CP71/CP72 renderer readers
                // that stood here are gone with the instrumentation
                // they read. Their questions are answered and
                // recorded in the checkpoint history; the warm-up
                // they measured is production code and stays.

                // ---- CP281: THE TWO EXISTING PROBES, RE-WIRED --
                //
                // probePerf() and probeLatency() were written for
                // exactly this question and have been DEAD CODE
                // since CP92 removed their call sites - defined,
                // documented, never invoked. CP281 adds no new
                // instrumentation; it calls what is already here.
                //
                // Between them they separate every candidate:
                //
                //   probePerf    three TRIVIAL evaluates
                //                (() => performance.now(), no DOM
                //                read, no application query) plus a
                //                2s rAF sampler reporting frames,
                //                averageFrameInterval and
                //                maxFrameGap
                //
                //   probeLatency mouse.move, mouse.down, mouse.up
                //                and one trivial evaluate, timed
                //                INDIVIDUALLY
                //
                // The discrimination, stated before the numbers
                // arrive so it cannot be fitted to them:
                //
                //   trivial evaluate ~2.4s  -> the cost is NOT
                //     placement logic and NOT gameplay state; it is
                //     per-operation and belongs to the main thread
                //     or the transport
                //   trivial fast, gameplay evaluate slow -> client
                //     work inside the query
                //   evaluates fast, mouse slow -> event dispatch
                //   frames few + maxFrameGap ~= elapsed -> rAF is
                //     THROTTLED (rare frames), not saturated
                //   frames many + high average -> saturated
                //     (slow frames)
                //
                // ---- WHY HERE AND NOWHERE ELSE ----
                //
                // Every gameplay assertion above has run and both
                // shots are resolved, so nothing below sits on a
                // turn clock - the CP68/CP73 rule. probeLatency's
                // mouse.move re-aims the cue, which its own header
                // permits only where the turn is already over.
                // That is here.
                //
                // DELETE THESE FOUR CALLS ONCE THE ~2.4s IS
                // ATTRIBUTED.
                // ---- CP284: BOUNDED PROBES RUN FIRST ----
                //
                // Ordering is load-bearing. probePerf() and the
                // CP283 scheduling probe both resolve from
                // inside an rAF callback, so on a page whose
                // rAF has stopped they never settle and the
                // test dies at its ceiling with nothing
                // printed. CP283 died exactly that way.
                //
                // The CP284 probes cannot hang - they return
                // from a direct page.evaluate - so they go
                // first and their output survives a later hang.
                // ---- CP285 RUNS FIRST OF ALL (TASK 7) ----
                //
                // Before probeCrossPageOrder, before
                // probePerf, and before anything with an rAF
                // dependency, so its result survives a hang
                // further down. It has no rAF, setTimeout,
                // listener or poll of its own - every
                // measurement returns directly from one
                // page.evaluate.
                await runProcessIsolationExperiment(
                    browser, pageA, pageB, 4);

                await probeCrossPageOrder(pageA, pageB, 4);

                // ---- CP283 PROBE CALLS REMOVED, HELPER KEPT --
                //
                // probePageScheduling() is still defined above,
                // unmodified, as CP284 was asked to keep it.
                // Its CALL SITES are gone because they hang:
                // the helper resolves only from inside its rAF
                // callback and CP283 measured 2 frames in 3.6s
                // on both pages. Calling it again would
                // guarantee the same 180s death and suppress
                // every diagnostic after it.

                await probePerf(pageA, "A (gameplay, settled)");
                await probePerf(pageB, "B (gameplay, settled)");
                await probeLatency(pageA, "A (gameplay, settled)");
                await probeLatency(pageB, "B (gameplay, settled)");



                // ====================================
                for (const state of [stateA, stateB]) {

                    expect(
                        state.crashed,
                        `${state.label}: the renderer crashed`
                    ).toBe(false);

                    expect(
                        state.pageErrors,
                        `${state.label}: uncaught exception(s):` +
                        "\n  " + state.pageErrors.join("\n  ")
                    ).toEqual([]);

                    expect(
                        state.consoleErrors,
                        `${state.label}: console error(s):\n  ` +
                        state.consoleErrors.join("\n  ")
                    ).toEqual([]);

                }

                console.log(
                    `[e2e] shot resolved: serverShotId=` +
                    `${postA.serverShotId} foul=${postA.foul} ` +
                    `legal=${postA.legal} ` +
                    `potted=[${postA.pocketedBalls}] ` +
                    `power~${EXPECTED_POWER.toFixed(3)}`
                );

            } finally {

                // The scratch database is dropped by
                // globalTeardown, which removes the match, both
                // escrows and both ledger rows however this test
                // exits. No cancel, refund or cleanup SQL here.
                await db.end().catch(() => {});

                if (contextA) {
                    await contextA.close().catch(() => {});
                }

                if (contextB) {
                    await contextB.close().catch(() => {});
                }

            }

        });

});
