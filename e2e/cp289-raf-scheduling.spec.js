import { test, expect } from "@playwright/test";

import bcrypt from "bcryptjs";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// CP289 - BOUNDED RAF SCHEDULING PROBE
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
// That is safe for the invocation CP289 mandates - this spec
// alone, workers: 1, fullyParallel: false - and the queue is
// drained by construction, because the test cannot proceed until
// both of its players have been PAIRED out of it. It should not
// be run in the same invocation as gameplay-shot.spec.js without
// giving one of them a distinct queue key first.
//
// ---- WHAT CP289 CHANGES, AND WHY ----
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
//     e2e/cp289-raf-scheduling.spec.js \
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

const BASE_URL = "http://127.0.0.1:5173";

const UNITS_PER_USDT = 1_000_000;

/** PRO. See the queue-key note above. */
const STAKE = 8 * UNITS_PER_USDT;

const ROOM = ".p3d-room--tokyo .p3d-room__play";

const SEARCH = ".p3d-overlay";

// TASK 6: four rounds. Twelve is only justified if these four
// produce useful, unambiguous data, and each round now carries a
// 3s RAF probe per page - so twelve would be 108s of sampling for
// a question four rounds can answer.
const ROUNDS = 4;

const RAF_DURATION_MS = 3_000;

const RAF_MAX_SAMPLES = 180;

const CP289_USER_A = Object.freeze({
    username: "cp289_sched_a",
    email: "cp289_sched_a@test.invalid",
    password: "cp289-not-a-real-password",
    balanceUnits: STAKE
});

const CP289_USER_B = Object.freeze({
    username: "cp289_sched_b",
    email: "cp289_sched_b@test.invalid",
    password: "cp289-not-a-real-password",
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
 * The required condition, as one predicate, so the gate before
 * sampling and the per-round check cannot drift apart.
 *
 * Returns null when both pages are genuinely in active gameplay,
 * or the FIRST field that failed - which is what the
 * [CP289 INVALIDATED] block reports.
 */
function invalidReason(a, b) {

    for (const [who, s] of [["A", a], ["B", b]]) {

        if (!s.adapterMatchId) {
            return `${who}.adapterMatchId is null`;
        }

        if (s.isNetworkMatch !== true) {
            return `${who}.isNetworkMatch is ${s.isNetworkMatch}`;
        }

        if (s.pool3dRunning !== true) {
            return `${who}.pool3dRunning is ${s.pool3dRunning}`;
        }

        if (s.gameOver !== false) {
            return `${who}.gameOver is ${s.gameOver}`;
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
 * ============================================================
 * CP289 BOUNDED RAF PROBE - DIAGNOSTIC ONLY
 * ============================================================
 *
 * ---- HOW THIS DIFFERS FROM THE CP283 PROBE THAT HUNG ----
 *
 * CP283's sampler could resolve ONLY from inside its rAF
 * callback, so a page whose rAF stopped never settled the promise
 * and the test died at its ceiling. This one has TWO independent
 * terminators:
 *
 *   1. a sample cap   - maxSamples rAF callbacks
 *   2. a deadline     - a setTimeout that resolves whatever has
 *                       been collected, including nothing
 *
 * Zero rAF callbacks is a legitimate, reportable result:
 * rafCount=0, terminatedBy="DEADLINE". No sample is ever
 * fabricated.
 *
 * setTimeout is used HERE and nowhere else in this file, which is
 * the one exception TASK 4 allows.
 *
 * ---- THE LIMIT OF ANY IN-PAGE DEADLINE, STATED HONESTLY ----
 *
 * The deadline timer is itself a main-thread task. A thread
 * blocked for four seconds delivers neither the rAF callback nor
 * the timeout, so the probe can OVERRUN its own deadline. It
 * cannot hang waiting for rAF specifically - which was CP283's
 * defect - and an overrun is visible because Node measures the
 * wall clock around the whole evaluate. nodeWallMs far above
 * durationMs IS the finding in that case, not a broken probe.
 */
async function probeRaf(page, durationMs = 3_000, maxSamples = 180) {

    const nodeStart = performance.now();

    const r = await page.evaluate(({ ms, cap }) => new Promise(
        (resolve) => {

            const t0 = performance.now();
            const times = [];

            let settled = false;
            let handle = null;
            let timer = null;

            const finish = (terminatedBy) => {

                if (settled) {
                    return;
                }

                settled = true;

                if (timer !== null) {
                    clearTimeout(timer);
                }

                if (handle !== null) {
                    cancelAnimationFrame(handle);
                }

                const gaps = [];

                for (let i = 1; i < times.length; i += 1) {
                    gaps.push(times[i] - times[i - 1]);
                }

                const sorted = gaps.slice().sort((x, y) => x - y);

                resolve({
                    rafCount: times.length,
                    elapsedPageMs: performance.now() - t0,
                    rafIntervalMinMs: sorted.length
                        ? sorted[0] : null,
                    rafIntervalMedianMs: sorted.length
                        ? sorted[Math.floor(sorted.length / 2)] : null,
                    rafIntervalMaxMs: sorted.length
                        ? sorted[sorted.length - 1] : null,
                    maxGapMs: sorted.length
                        ? sorted[sorted.length - 1] : null,
                    firstCallbackMs: times.length
                        ? times[0] - t0 : null,
                    hidden: document.hidden,
                    visibilityState: document.visibilityState,
                    hasFocus: document.hasFocus(),
                    readyState: document.readyState,
                    terminatedBy
                });

            };

            const tick = () => {

                times.push(performance.now());

                if (times.length >= cap) {
                    finish("RAF_LIMIT");
                    return;
                }

                handle = requestAnimationFrame(tick);

            };

            timer = setTimeout(() => finish("DEADLINE"), ms);

            handle = requestAnimationFrame(tick);

        }), { ms: durationMs, cap: maxSamples });

    const round1 = (v) =>
        v === null ? null : Math.round(v * 10) / 10;

    return {
        nodeWallMs: Math.round(performance.now() - nodeStart),
        rafCount: r.rafCount,
        elapsedPageMs: Math.round(r.elapsedPageMs),
        rafIntervalMinMs: round1(r.rafIntervalMinMs),
        rafIntervalMedianMs: round1(r.rafIntervalMedianMs),
        rafIntervalMaxMs: round1(r.rafIntervalMaxMs),
        maxGapMs: round1(r.maxGapMs),
        firstCallbackMs: round1(r.firstCallbackMs),
        hidden: r.hidden,
        visibilityState: r.visibilityState,
        hasFocus: r.hasFocus,
        readyState: r.readyState,
        terminatedBy: r.terminatedBy
    };

}

/** One page's RAF + micro line for a round. */
function rafLine(label, raf, micro) {
    return `${label}\n` +
        `    rafCount=${raf.rafCount} ` +
        `terminatedBy=${raf.terminatedBy}\n` +
        `    elapsedPageMs=${raf.elapsedPageMs} ` +
        `nodeWallMs=${raf.nodeWallMs}\n` +
        `    interval min=${raf.rafIntervalMinMs} ` +
        `median=${raf.rafIntervalMedianMs} ` +
        `max=${raf.rafIntervalMaxMs} ` +
        `maxGap=${raf.maxGapMs} ` +
        `firstCallbackMs=${raf.firstCallbackMs}\n` +
        `    micro wall=${micro.wallMs}ms ` +
        `pageWork=${micro.pageWorkMs}ms\n` +
        `    hidden=${raf.hidden} ` +
        `visibility=${raf.visibilityState} ` +
        `focus=${raf.hasFocus} ` +
        `readyState=${raf.readyState}`;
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

function line(label, m) {
    return `${label} wall=${m.wallMs}ms ` +
        `pageWork=${m.pageWorkMs}ms ` +
        `hidden=${m.hidden} ` +
        `visibility=${m.visibilityState} ` +
        `focus=${m.hasFocus} ` +
        `readyState=${m.readyState}`;
}

function summarise(label, samples) {
    const walls = samples.map((s) => s.wallMs).sort((a, b) => a - b);
    const work = samples.map((s) => s.pageWorkMs).sort((a, b) => a - b);
    return `${label}:\n` +
        `  n=${walls.length}\n` +
        `  min=${walls[0]}ms\n` +
        `  median=${walls[Math.floor(walls.length / 2)]}ms\n` +
        `  max=${walls[walls.length - 1]}ms\n` +
        `  >1000ms=${walls.filter((w) => w > 1000).length}\n` +
        `  >2000ms=${walls.filter((w) => w > 2000).length}\n` +
        `  pageWork min=${work[0]}ms max=${work[work.length - 1]}ms`;
}

test.describe("CP289 bounded RAF scheduling", () => {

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

                await seedUser(db, CP289_USER_A);
                await seedUser(db, CP289_USER_B);

                contextA = await browser.newContext({
                    baseURL: BASE_URL });

                contextB = await browser.newContext({
                    baseURL: BASE_URL });

                const pageA = await contextA.newPage();
                const pageB = await contextB.newPage();

                await Promise.all([
                    signIn(pageA, CP289_USER_A),
                    signIn(pageB, CP289_USER_B)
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
                    "\n[CP289 IDLE BASELINE] " +
                    `hidden=${idleState.hidden} ` +
                    `visibility=${idleState.visibilityState} ` +
                    `readyState=${idleState.readyState}`);

                // ---- TASK 8/9: state BEFORE the samples ----
                const beforeA = await snapshot(pageA, SEARCH);
                const beforeB = await snapshot(pageB, SEARCH);

                console.log(
                    "\n[CP289 GAMEPLAY BEFORE]\n" +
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
                    "\n[CP289 RENDER LOOP]\n" +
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

                for (let round = 1; round <= ROUNDS; round += 1) {

                    // ---- TASK 8: LIVENESS BEFORE THE ROUND ----
                    //
                    // Checked before AND after. The moment the
                    // condition breaks the experiment stops - it
                    // does not keep collecting samples that
                    // describe a dead match, which is what made
                    // CP287 uninterpretable.
                    const preA = await snapshot(pageA, SEARCH);
                    const preB = await snapshot(pageB, SEARCH);

                    const bad = invalidReason(preA, preB);

                    if (bad !== null) {

                        firstDeadRound = round;

                        console.log(
                            "\n[CP289 INVALIDATED]\n" +
                            `  round=${round}\n` +
                            `  reason=${bad} (before the round)\n` +
                            `  state A=${JSON.stringify(preA)}\n` +
                            `  state B=${JSON.stringify(preB)}`);

                        break;

                    }

                    // ---- TASK 4/7: RAF PROBE THEN MICRO ----
                    //
                    // One page at a time, and the micro-evaluate
                    // immediately after that page's own probe, so
                    // the two numbers for a page describe adjacent
                    // moments rather than moments separated by
                    // two other pages' probes.
                    const rafA = await probeRaf(
                        pageA, RAF_DURATION_MS, RAF_MAX_SAMPLES);
                    const microA = await measurePage(pageA);

                    const rafB = await probeRaf(
                        pageB, RAF_DURATION_MS, RAF_MAX_SAMPLES);
                    const microB = await measurePage(pageB);

                    const rafI = await probeRaf(
                        pageIdle, RAF_DURATION_MS, RAF_MAX_SAMPLES);
                    const microI = await measurePage(pageIdle);

                    activeA.push({ raf: rafA, micro: microA });
                    activeB.push({ raf: rafB, micro: microB });
                    idle.push({ raf: rafI, micro: microI });

                    console.log(
                        `\n[CP289 ROUND ${round}]\n` +
                        "  " + rafLine("ACTIVE A", rafA, microA) + "\n" +
                        "  " + rafLine("ACTIVE B", rafB, microB) + "\n" +
                        "  " + rafLine("IDLE    ", rafI, microI));

                    // ---- TASK 8: LIVENESS AFTER THE ROUND ----
                    const postA = await snapshot(pageA, SEARCH);
                    const postB = await snapshot(pageB, SEARCH);

                    const badAfter = invalidReason(postA, postB);

                    liveness.push({
                        round,
                        alive: badAfter === null,
                        reason: badAfter,
                        aMatch: Boolean(postA.adapterMatchId),
                        bMatch: Boolean(postB.adapterMatchId),
                        aGameOver: postA.gameOver,
                        bGameOver: postB.gameOver,
                        aRunning: postA.pool3dRunning,
                        bRunning: postB.pool3dRunning,
                        aTurnState: postA.turnState,
                        bTurnState: postB.turnState
                    });

                    if (badAfter !== null) {

                        firstDeadRound = round;

                        console.log(
                            "\n[CP289 INVALIDATED]\n" +
                            `  round=${round}\n` +
                            `  reason=${badAfter} (after the round)\n` +
                            `  state A=${JSON.stringify(postA)}\n` +
                            `  state B=${JSON.stringify(postB)}`);

                        break;

                    }

                }

                // ---- TASK 8: state AFTER the samples ----
                const afterA = await snapshot(pageA, SEARCH);
                const afterB = await snapshot(pageB, SEARCH);

                console.log(
                    "\n[CP289 GAMEPLAY AFTER]\n" +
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

                console.log("\n[CP289 GAMEPLAY STABILITY]");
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
                    "\n[CP289 PER-ROUND LIVENESS]\n" +
                    liveness.map((l) =>
                        `  round=${l.round} alive=${l.alive} ` +
                        `aMatch=${l.aMatch} bMatch=${l.bMatch} ` +
                        `aGameOver=${l.aGameOver} ` +
                        `bGameOver=${l.bGameOver} ` +
                        `aRunning=${l.aRunning} ` +
                        `bRunning=${l.bRunning}`).join("\n"));

                console.log(
                    firstDeadRound === null
                        ? "\n[CP289 VALIDITY] the match stayed ACTIVE " +
                          "for every round - the samples are valid"
                        : "\n[CP289 VALIDITY] the match STOPPED being " +
                          `active at round ${firstDeadRound} - every ` +
                          "sample from that round onward is " +
                          "contaminated\n  and must not be " +
                          "interpreted (EXPERIMENT INVALID)");

                expect(
                    firstDeadRound,
                    "the match stopped being active during the " +
                    "measurement window, so the timings describe a " +
                    "dead game. Re-run with E2E_NO_SWEEPS=1."
                ).toBeNull();

                console.log("\n[CP289 SUMMARY]");

                const rafSummary = (label, rows) => {

                    if (rows.length === 0) {
                        return `${label}: no rounds completed`;
                    }

                    const counts = rows.map((r) => r.raf.rafCount);
                    const gaps = rows.map((r) => r.raf.maxGapMs)
                        .filter((g) => g !== null);
                    const pageEl = rows.map((r) => r.raf.elapsedPageMs);
                    const nodeEl = rows.map((r) => r.raf.nodeWallMs);
                    const micro = rows.map((r) => r.micro.wallMs);
                    const work = rows.map((r) => r.micro.pageWorkMs);

                    return `${label}:\n` +
                        `  rounds=${rows.length}\n` +
                        `  rafCount=${JSON.stringify(counts)}\n` +
                        `  maxGapMs=${JSON.stringify(gaps)}\n` +
                        `  elapsedPageMs=${JSON.stringify(pageEl)}\n` +
                        `  nodeWallMs=${JSON.stringify(nodeEl)}\n` +
                        `  microWallMs=${JSON.stringify(micro)}\n` +
                        `  microPageWorkMs=${JSON.stringify(work)}\n` +
                        `  terminatedBy=${JSON.stringify(
                            rows.map((r) => r.raf.terminatedBy))}`;

                };

                console.log(rafSummary("ACTIVE A", activeA));
                console.log(rafSummary("ACTIVE B", activeB));
                console.log(rafSummary("IDLE", idle));

                console.log(
                    "\n  How to read it, and the limits:\n" +
                    "  nodeWallMs ~= elapsedPageMs ~= maxGapMs on an " +
                    "active page while IDLE stays normal\n" +
                    "    -> that page experienced a real scheduling " +
                    "gap (CASE A). It does NOT say which\n" +
                    "       subsystem: renderer, compositor, main " +
                    "thread, throttling and system\n" +
                    "       scheduling all produce this shape.\n" +
                    "  nodeWallMs high but elapsedPageMs normal and " +
                    "RAF cadence unbroken\n" +
                    "    -> the delay sits around page.evaluate, not " +
                    "in the page (CASE B).\n" +
                    "  both active and idle showing long gaps\n" +
                    "    -> global/browser/system scheduling (CASE C).\n" +
                    "  RAF cadence normal but micro wall still stalling\n" +
                    "    -> automation boundary rather than rendering " +
                    "(CASE D).\n" +
                    "  No timing threshold is asserted, and no " +
                    "subsystem is named by this test.");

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
