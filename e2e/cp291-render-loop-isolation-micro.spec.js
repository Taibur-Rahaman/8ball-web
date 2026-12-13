import { test, expect } from "@playwright/test";

import bcrypt from "bcryptjs";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// CP291 - MINIMAL RENDER-LOOP ISOLATION MEASUREMENT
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
// That is safe for the invocation CP291 mandates - this spec
// alone, workers: 1, fullyParallel: false - and the queue is
// drained by construction, because the test cannot proceed until
// both of its players have been PAIRED out of it. It should not
// be run in the same invocation as gameplay-shot.spec.js without
// giving one of them a distinct queue key first.
//
// ---- WHAT CP291 CHANGES, AND WHY ----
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
//     e2e/cp291-render-loop-isolation-micro.spec.js \
//     --workers=1 --trace off
//
// Without that variable the sweeps run and this test will
// correctly declare itself INVALID rather than report
// contaminated numbers.
//
// What this file is, in one line: the CP288 gameplay setup, the
// CP286 micro-measurement, and Pool3D's own stop()/start() - and
// nothing else.
//
// Two additions over CP287:
//
//   * a HARD GATE on the required condition before sampling -
//     adapterMatchId set, isNetworkMatch true, pool3dRunning
//     true, gameOver false - so a dead match fails the test
//     instead of producing timings
//   * NO requestAnimationFrame anywhere - CP291 measures with the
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

// CP291 takes a fixed four measurements per condition, so there
// is no round count to configure.

const CP291_USER_A = Object.freeze({
    username: "cp291_sched_a",
    email: "cp291_sched_a@test.invalid",
    password: "cp291-not-a-real-password",
    balanceUnits: STAKE
});

const CP291_USER_B = Object.freeze({
    username: "cp291_sched_b",
    email: "cp291_sched_b@test.invalid",
    password: "cp291-not-a-real-password",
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



test.describe("CP291 minimal render-loop isolation", () => {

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

                await seedUser(db, CP291_USER_A);
                await seedUser(db, CP291_USER_B);

                contextA = await browser.newContext({
                    baseURL: BASE_URL });

                contextB = await browser.newContext({
                    baseURL: BASE_URL });

                const pageA = await contextA.newPage();
                const pageB = await contextB.newPage();

                await Promise.all([
                    signIn(pageA, CP291_USER_A),
                    signIn(pageB, CP291_USER_B)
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
                    "\n[CP291 IDLE BASELINE] " +
                    `hidden=${idleState.hidden} ` +
                    `visibility=${idleState.visibilityState} ` +
                    `readyState=${idleState.readyState}`);

                // ---- TASK 8/9: state BEFORE the samples ----
                const beforeA = await snapshot(pageA, SEARCH);
                const beforeB = await snapshot(pageB, SEARCH);

                console.log(
                    "\n[CP291 GAMEPLAY BEFORE]\n" +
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
                    "\n[CP291 RENDER LOOP]\n" +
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
                // TASK 3: NORMAL BASELINE
                // ====================================
                //
                // Four measurements, alternating, each printed on
                // its own. No RAF anywhere in this file - CP290's
                // diagnostic consumed the whole Playwright timeout
                // because it probed RAF on a page whose render
                // loop had been deliberately stopped, and a page
                // with nothing invalidating it need not be given
                // frames at all.
                //
                // Worth recording rather than glossing: that probe
                // carried a setTimeout deadline which should have
                // fired regardless of RAF. It did not rescue the
                // run. Whether the whole task queue was starved or
                // something else held the evaluate open is NOT
                // established, and CP291 does not need to know -
                // it removes RAF from the experiment entirely.
                const normal = { a: [], b: [] };

                for (let i = 1; i <= 2; i += 1) {

                    const a = await measurePage(pageA);

                    console.log(
                        `\n[CP291 NORMAL A ${i}]\n` +
                        `nodeWallMs=${a.wallMs}\n` +
                        `pageWorkMs=${a.pageWorkMs}`);

                    const b = await measurePage(pageB);

                    console.log(
                        `\n[CP291 NORMAL B ${i}]\n` +
                        `nodeWallMs=${b.wallMs}\n` +
                        `pageWorkMs=${b.pageWorkMs}`);

                    normal.a.push(a);
                    normal.b.push(b);

                }

                // ====================================
                // TASK 4: APPLY THE EXISTING stop()
                // ====================================
                //
                // window.pool3d.stop() and nothing else.
                // `running` is never assigned by this test; it is
                // only ever READ back through the snapshot, which
                // is how the flag is verified rather than assumed.
                const isolated = { a: [], b: [] };

                let isolationTook = null;
                let restored = null;
                let restoreError = null;

                try {

                    await pageA.evaluate(() => {
                        window.pool3d.stop();
                    });

                    await pageB.evaluate(() => {
                        window.pool3d.stop();
                    });

                    const isoA = await snapshot(pageA, SEARCH);
                    const isoB = await snapshot(pageB, SEARCH);

                    isolationTook =
                        isoA.pool3dRunning === false &&
                        isoB.pool3dRunning === false;

                    const isoBad = invalidIgnoringLoop(isoA, isoB);

                    console.log(
                        "\n[CP291 ISOLATION APPLIED]\n" +
                        "mechanism = window.pool3d.stop() " +
                        "(Pool3D.js:704-716; the same call " +
                        "main3d.js:738 makes)\n" +
                        `took = ${isolationTook}\n` +
                        `A pool3dRunning=${isoA.pool3dRunning} ` +
                        `adapterMatchId=${Boolean(isoA.adapterMatchId)} ` +
                        `isNetworkMatch=${isoA.isNetworkMatch} ` +
                        `gameOver=${isoA.gameOver} ` +
                        `turnState=${isoA.turnState}\n` +
                        `B pool3dRunning=${isoB.pool3dRunning} ` +
                        `adapterMatchId=${Boolean(isoB.adapterMatchId)} ` +
                        `isNetworkMatch=${isoB.isNetworkMatch} ` +
                        `gameOver=${isoB.gameOver} ` +
                        `turnState=${isoB.turnState}\n` +
                        `gameplay survived isolation = ${isoBad === null}` +
                        (isoBad === null ? "" : ` (${isoBad})`));

                    expect(
                        isoBad,
                        "stop() changed match, network or game-over " +
                        "state - the isolation is invalid and the " +
                        "timings must not be interpreted"
                    ).toBeNull();

                    expect(
                        isolationTook,
                        "pool3dRunning is not false on both pages, so " +
                        "the ISOLATED samples would not describe an " +
                        "isolated loop"
                    ).toBe(true);

                    // ====================================
                    // TASK 5: ISOLATED MICRO MEASUREMENT
                    // ====================================
                    for (let i = 1; i <= 2; i += 1) {

                        const a = await measurePage(pageA);

                        console.log(
                            `\n[CP291 ISOLATED A ${i}]\n` +
                            `nodeWallMs=${a.wallMs}\n` +
                            `pageWorkMs=${a.pageWorkMs}`);

                        const b = await measurePage(pageB);

                        console.log(
                            `\n[CP291 ISOLATED B ${i}]\n` +
                            `nodeWallMs=${b.wallMs}\n` +
                            `pageWorkMs=${b.pageWorkMs}`);

                        isolated.a.push(a);
                        isolated.b.push(b);

                    }

                } finally {

                    // ====================================
                    // TASK 7: RESTORE
                    // ====================================
                    //
                    // Always, whatever happened above. If a read
                    // itself stalls or throws, the error is
                    // reported rather than restoration being
                    // claimed.
                    try {

                        await pageA.evaluate(() => {
                            window.pool3d.start();
                        });

                        await pageB.evaluate(() => {
                            window.pool3d.start();
                        });

                        const resA = await snapshot(pageA, SEARCH);
                        const resB = await snapshot(pageB, SEARCH);

                        restored =
                            resA.pool3dRunning === true &&
                            resB.pool3dRunning === true;

                        const resBad = invalidIgnoringLoop(resA, resB);

                        console.log(
                            "\n[CP291 RESTORE]\n" +
                            "mechanism = window.pool3d.start() " +
                            "(idempotent; Pool3D.js:690-702)\n" +
                            `A pool3dRunning=${resA.pool3dRunning}\n` +
                            `B pool3dRunning=${resB.pool3dRunning}\n` +
                            "matchState=" +
                            `A{adapterMatchId=${
                                Boolean(resA.adapterMatchId)} ` +
                            `isNetworkMatch=${resA.isNetworkMatch} ` +
                            `gameOver=${resA.gameOver} ` +
                            `turnState=${resA.turnState}} ` +
                            `B{adapterMatchId=${
                                Boolean(resB.adapterMatchId)} ` +
                            `isNetworkMatch=${resB.isNetworkMatch} ` +
                            `gameOver=${resB.gameOver} ` +
                            `turnState=${resB.turnState}}\n` +
                            `matchStateValid=${resBad === null}` +
                            (resBad === null ? "" : ` (${resBad})`));

                    } catch (error) {

                        restoreError = error && error.message
                            ? error.message : String(error);

                        console.log(
                            "\n[CP291 RESTORE]\n" +
                            "FAILED - restoration could not be " +
                            "confirmed. Reporting the exact failure " +
                            "rather than claiming the loop is back:\n" +
                            `  ${restoreError}`);

                    }

                }

                expect(
                    restoreError,
                    "the restore step itself failed; the render loop " +
                    "may still be suppressed"
                ).toBeNull();

                expect(
                    restored,
                    "the render loop was not restored on both pages"
                ).toBe(true);

                // ====================================
                // TASK 6: IDLE CONTROL
                // ====================================
                const idleRows = [];

                for (let i = 1; i <= 2; i += 1) {

                    const m = await measurePage(pageIdle);

                    console.log(
                        `\n[CP291 IDLE ${i}]\n` +
                        `nodeWallMs=${m.wallMs}\n` +
                        `pageWorkMs=${m.pageWorkMs}`);

                    idleRows.push(m);

                }

                // ====================================
                // SUMMARY
                // ====================================
                const walls = (rows) =>
                    JSON.stringify(rows.map((r) => r.wallMs));

                const works = (rows) =>
                    JSON.stringify(rows.map((r) => r.pageWorkMs));

                console.log(
                    "\n[CP291 SUMMARY]\n" +
                    `NORMAL   A nodeWallMs=${walls(normal.a)} ` +
                    `pageWorkMs=${works(normal.a)}\n` +
                    `NORMAL   B nodeWallMs=${walls(normal.b)} ` +
                    `pageWorkMs=${works(normal.b)}\n` +
                    `ISOLATED A nodeWallMs=${walls(isolated.a)} ` +
                    `pageWorkMs=${works(isolated.a)}\n` +
                    `ISOLATED B nodeWallMs=${walls(isolated.b)} ` +
                    `pageWorkMs=${works(isolated.b)}\n` +
                    `IDLE       nodeWallMs=${walls(idleRows)} ` +
                    `pageWorkMs=${works(idleRows)}\n` +
                    `isolationTook=${isolationTook} ` +
                    `restored=${restored}`);

                console.log(
                    "\n  Reading it, and the limit that cannot be " +
                    "argued away:\n" +
                    "  NORMAL ~2.5s and ISOLATED ~ms -> correlation " +
                    "strengthened for the COMPLETE\n" +
                    "    Pool3D frame loop. stop() suppresses " +
                    "physics.step() AND renderer.render()\n" +
                    "    together (Pool3D.js:718-741), so this result " +
                    "cannot distinguish them and\n" +
                    "    names neither Three.js, nor WebGL, nor " +
                    "Rapier as the cause.\n" +
                    "  both ~2.5s -> stopping the loop did not remove " +
                    "the delay.\n" +
                    "  no clear separation -> inconclusive; do not " +
                    "average them into a verdict.\n" +
                    "  No timing threshold is asserted.");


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
