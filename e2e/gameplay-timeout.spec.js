import { test, expect } from "@playwright/test";

import bcrypt from "bcryptjs";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// AUTHORITATIVE TURN DEADLINE + IDLE FORFEIT - CP54
// ============================================================
//
// CP53 made the turn clock server-authoritative. Nothing in the
// browser had ever seen it. The Node suite proves the arithmetic
// (TurnClockTest), the payload (TurnTimeoutTest) and the HUD model
// (TurnClockHudTest) - and all three run without a browser, a
// socket or a database. A suite that is entirely green is
// consistent with a countdown that never renders.
//
// So this file proves the whole chain in real Chromium:
//
//   server turnDeadlinePayload / pool:turnChanged
//     -> Socket.IO
//       -> PoolNetworkAdapter.turnClock
//         -> TurnClock
//           -> GameplayScene._turnClockModel
//             -> GameplayHUD .p3d-turnclock
//
// ---- TWO TESTS, BECAUSE THE COSTS ARE NOT COMPARABLE ----
//
// Test 1 needs no waiting at all: the deadline is already on the
// pool:syncState that answers requestSync() at join, so the clock
// is observable within seconds of entering gameplay.
//
// Test 2 has to sit through a real 30-second idle window and then
// wait for a sweep tick. It is slow by nature and is budgeted
// separately with test.setTimeout().
//
// ---- WHAT IS DELIBERATELY NOT ASSERTED ----
//
// "The correct player's countdown." GameplayHUD._renderTurnClock
// has no per-player branch: the turn clock is a SHARED
// authoritative value shown to both clients. Asserting a
// per-player countdown would be asserting a feature that does not
// exist, so this file asserts what the product actually does -
// both browsers show the same authoritative clock - and says so
// rather than implying coverage it does not have.
//
// Exactly-once settlement is asserted in the DATABASE, never by
// counting pool:gameOver events: GameplayScene._onGameOver
// documents that the event arrives TWICE by design on the live
// path, so an event count proves nothing about the money.
//
// ---- NOTHING IS SIMULATED ----
// Real login form, real matchmaking click, real mouse on a real
// canvas, real server sweep. No mocks, no route interception, no
// synthetic socket events, no injected state, no artificial
// disconnects. page.evaluate only READS globals the application
// already publishes.

/** Mirrors src/shared/money.js. */
const UNITS_PER_USDT = 1_000_000;

/**
 * JAKARTA RING OF FIRE (32 USDT) - this spec's own queue key.
 * (It was HIGH ROLLER, 50 USDT, until the sixteen city venues of
 * 2026-12-07 replaced the five tiers.)
 *
 * The matchmaking queue is keyed on (mode, entry_fee), not on
 * identity, so two specs sharing a stake match INTO each other.
 * Every other tier is owned:
 *
 *     SYDNEY        2 USDT   matchmaking.spec.js
 *     LISBON        4 USDT   two-player-match.spec.js
 *     TOKYO         8 USDT   gameplay-shot.spec.js
 *     LAS VEGAS    16 USDT   gameplay-sync.spec.js
 *     JAKARTA      32 USDT   this file
 *
 * JAKARTA is a real production stake - in ALLOWED_ENTRY_FEES
 * (server/config/stakes.js) and in STAKE_TIERS with its own
 * .p3d-room--jakarta card. Nothing was invented to get isolation.
 *
 * With sixteen venues there are spare keys again: 64 USDT and up
 * are unclaimed by any money spec.
 */
const STAKE = 32 * UNITS_PER_USDT;

const ROOM = ".p3d-room--jakarta .p3d-room__play";

const BASE_URL = "http://127.0.0.1:5173";

/** main3d.js uses this class exactly once (:652). */
const SEARCH = ".p3d-overlay";

/** Drag length. power = distance / FULL_POWER_PIXELS (220). */
const POWER_DRAG_PX = 50;

/** CP53 constants, as the server exports them. */
const FIRST_TURN_TIMEOUT_MS = 90_000;
const TURN_TIMEOUT_MS = 30_000;

/** CP53 TURN_PHASE, as src/game3d/network/TurnClock.js exports. */
const PHASE_FIRST = "FIRST_TURN";
const PHASE_NORMAL = "NORMAL_TURN";

/**
 * The clock skew used to prove the countdown is server-relative.
 *
 * ---- WHY NEGATIVE, AND NOT +24h ----
 *
 * A positive offset breaks something unrelated and would have
 * made this test a liar about what it proves.
 *
 * AuthClient._scheduleRefresh (src/network/AuthClient.js:308)
 * computes
 *
 *     delay = max(0, expiresAt - Date.now() - REFRESH_SKEW_MS)
 *
 * With Date.now() pushed 24 hours into the FUTURE that expression
 * is hugely negative, so delay clamps to 0: the access token is
 * refreshed immediately, and the next schedule fires immediately
 * too. The page would sit in a hot /api/auth/refresh loop for the
 * whole test.
 *
 * Pushing the clock into the PAST makes the same delay enormous,
 * so the refresh timer simply never fires during the test. The
 * session is untouched.
 *
 * ---- AND IT IS THE STRONGER DISCRIMINATOR ----
 *
 * The naive implementation this test exists to rule out is
 * `turnDeadline - Date.now()`. With the clock 24 hours BEHIND,
 * that expression yields roughly +24 hours instead of ~90
 * seconds - an enormous, unmistakable wrong answer.
 *
 * With the clock 24 hours AHEAD it would yield roughly -24 hours,
 * which TurnClock.remainingMs() would clamp to 0 - a difference
 * of 90 versus 0. Still detectable, but "0" is also what a
 * cleared clock looks like, so the negative offset produces the
 * less ambiguous failure.
 *
 * Only Date.now is shimmed. Timers, performance.now, WebSocket,
 * fetch and Socket.IO are untouched - a constant offset on
 * Date.now cannot affect anything that measures DURATIONS, which
 * is what all of those do.
 */
const CLOCK_SKEW_MS = -24 * 60 * 60 * 1000;

/**
 * Shifts Date.now() by a constant, before any application code.
 *
 * addInitScript runs on every navigation in the context, ahead of
 * the page's own scripts, so TurnClock's `() => Date.now()` -
 * captured at construction but CALLED lazily - sees the shimmed
 * clock for both receivedAtLocal and every later reading. That is
 * the point: a consistent skew must cancel out of the
 * subtraction. A shim applied afterwards would only move one side
 * and would prove nothing.
 *
 * `new Date()` is left alone deliberately. TurnClock reads
 * Date.now() and nothing else, and the narrower the shim, the
 * fewer unrelated behaviours it can disturb.
 */
function installClockSkew(context, offsetMs) {

    return context.addInitScript((offset) => {

        const realNow = Date.now.bind(Date);

        Date.now = () => realNow() + offset;

    }, offsetMs);

}

/**
 * Collects failures from a page.
 *
 * console.warn is NOT treated as failure: three.js emits
 * deprecation warnings on every boot.
 */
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

/**
 * A unique account pair for one run.
 *
 * ---- WHY THIS SPEC SEEDS ITSELF ----
 *
 * Every other spec's users are created in globalSetup, which
 * lives in e2e/support/testEnvironment.js. That file carries
 * unstaged work and is protected for this checkpoint, so CP54
 * seeds into the SAME scratch database from the test body instead
 * of editing it.
 *
 * ---- WHY THE NAMES CARRY A RUN ID ----
 *
 * users.username and users.email are unique. The scratch database
 * is normally dropped in teardown, but a run that is interrupted
 * hard enough can leave it behind, and a fixed name would then
 * fail the NEXT run on a duplicate key - a confusing failure that
 * says nothing about the application. The run id makes a repeat
 * run collide with nothing.
 *
 * The `e2e_` prefix and `@test.invalid` domain match the
 * convention every suite here uses and that
 * scripts/inspect-test-residue.mjs recognises. .invalid is
 * reserved by RFC 2606 and can never be a real domain, so these
 * accounts are provably synthetic - belt and braces on top of the
 * scratch database that already contains them.
 *
 * ---- AND WHY THE NAMES ARE SHORT ----
 *
 * users.username is VARCHAR(30) (000_baseline_users.sql:33). A
 * descriptive name plus a process id plus a timestamp overflows
 * that, and the failure would be a Postgres "value too long"
 * during seeding - which looks like a broken test rather than a
 * name that grew. USERNAME_MAX below asserts the fit instead of
 * trusting it.
 */
const USERNAME_MAX = 30;

function makePair(tag) {

    // Timestamp plus two random characters. The scratch database
    // is normally dropped in teardown, so this only has to
    // survive a run that was interrupted before teardown - and it
    // has to stay short. base36 of the epoch is 8 characters and
    // will be until the year 2059.
    const run =
        Date.now().toString(36) +
        Math.random().toString(36).slice(2, 4);

    const one = (side) => ({
        username: `e2e_${tag}${side}_${run}`,
        email: `e2e_${tag}${side}_${run}@test.invalid`,
        password: "e2e-not-a-real-password",
        balanceUnits: STAKE
    });

    const pair = [one("a"), one("b")];

    for (const user of pair) {

        expect(
            user.username.length,
            `generated username "${user.username}" exceeds ` +
            `users.username VARCHAR(${USERNAME_MAX})`
        ).toBeLessThanOrEqual(USERNAME_MAX);

    }

    return pair;

}

/**
 * Inserts a user and their wallet, exactly as testEnvironment.js
 * seedUsers() does.
 *
 * The balance is written WITH the row rather than moved through
 * the dev money endpoints: routing money through HTTP would add a
 * live money-moving request to a test whose whole purpose is
 * asserting where the money went.
 */
async function seed(db, user) {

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

    // Every registered user has a wallet (AuthService.js:257),
    // and the lobby reads a balance.
    await db.query(
        `INSERT INTO wallets (user_id, available_balance)
         VALUES ($1, $2)`,
        [userId, user.balanceUnits]
    );

    return userId;

}

/** Signs in through the REAL login form. */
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
        `[${state.label}] login returned ${response.status()}`
    ).toBe(200);

    await expect(page.locator(".p3d-lobby"), report(state))
        .toBeVisible();

    // The lobby opens on its modes (2X/4X/8X/16X); choosing 2X
    // shows the venue carousel and its PLAY buttons.
    await page.locator(".p3d-lobby__mode--2x").click();

}

/** The gameplay handoff only. */
function pollHandoffState(page) {

    return page.evaluate((scope) => {

        const overlay = document.querySelector(scope);
        const lobby = document.querySelector(".p3d-lobby");
        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;

        return {
            overlayDisplay: overlay
                ? getComputedStyle(overlay).display : null,
            lobbyDisplay: lobby
                ? getComputedStyle(lobby).display : null,
            adapterMatchId: adapter ? adapter.matchId : null,
            currentPlayerId: adapter
                ? adapter.currentPlayerId : null
        };

    }, SEARCH);

}

/** Waits for the gameplay handoff to complete. */
function enteredGameplay(page, state) {

    return expect
        .poll(async () => {

            const s = await pollHandoffState(page);

            return Boolean(
                s.overlayDisplay === "none" &&
                s.lobbyDisplay === "none" &&
                s.adapterMatchId &&
                s.currentPlayerId
            );

        }, {
            message: `${state.label} never entered gameplay\n` +
                report(state),
            timeout: 30_000
        })
        .toBe(true);

}

/**
 * The CP53 turn clock, read from the live page.
 *
 * Everything here is state the application already publishes:
 * window.poolGame (main3d.js:445) -> scene.net (the adapter) ->
 * .turnClock. No hook was added for this test, and none is
 * needed.
 *
 * pageNow is Date.now() AS THE PAGE SEES IT - shimmed when a skew
 * is installed. It is captured in the same round trip so the
 * remaining-time arithmetic can be checked against the same clock
 * the page used.
 */
function readTurnClock(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;
        const clock = adapter ? adapter.turnClock : null;

        const valueEl =
            document.querySelector(".p3d-turnclock__value");

        const labelEl =
            document.querySelector(".p3d-turnclock__label");

        const rootEl = document.querySelector(".p3d-turnclock");

        return {
            hasScene: Boolean(scene),
            hasAdapter: Boolean(adapter),
            hasClock: Boolean(clock),

            matchId: adapter ? adapter.matchId : null,
            currentPlayerId: adapter
                ? adapter.currentPlayerId : null,
            localPlayerId: adapter ? adapter.localPlayerId : null,

            // ---- CP64 PHASE 6K: DID THE MATCH END UNDER US? ----
            //
            // TurnClock.phase goes null on exactly one of two
            // routes: a payload that states no deadline, or
            // clear(). clear() is called from pool:gameOver
            // (PoolNetworkAdapter.js:216 - UNCONDITIONAL, and its
            // own comment lists "a timeout forfeit" among the
            // paths), pool:matchVoided (:252), and disconnect()
            // (:313).
            //
            // The existing guard below reads
            // adapter.lastServerResult.gameOver, but that field is
            // written ONLY by the SHOT_RESULT handler (:176-182).
            // A forfeit or void arrives on its own event, clears
            // the clock, and never touches it - so a legal shot
            // can report gameOver:false while the match is over
            // and the countdown is gone.
            //
            // These two say so directly. Same round trip, three
            // property reads; VIEW.RESULT is reachable only from
            // main3d.js:380-386, behind settled === true.
            rulesGameOver: scene
                ? Boolean(scene.rules?.gameOver) : null,
            currentView: window.poolViews?.getCurrentView() ?? null,

            // Carried so the assertion context can name WHICH
            // authoritative result the clock was read against.
            serverShotId: adapter && adapter.lastServerResult
                ? adapter.lastServerResult.serverShotId : null,

            // ---- CP64 PHASE 6M: DID A TERMINAL EVENT ARRIVE? ----
            //
            // The one field that answers it directly. rulesGameOver
            // and currentView above are both INDIRECT: a
            // pool:gameOver carrying settled !== true clears the
            // clock (PoolNetworkAdapter.js:216 is unconditional)
            // while main3d.js:306 returns early, so the view stays
            // MATCH and neither of the other two moves. That case
            // would otherwise read as "unexplained null".
            //
            // GameplayScene assigns this on BOTH terminal routes -
            // _onGameOver (:1683) and _onMatchVoided (:1796) - so
            // non-null means a terminal event reached this client,
            // whatever the view says about it.
            //
            // A plain property production already maintains. No
            // listener, no extra evaluate, no round trip.
            lastGameOver: scene ? scene.lastGameOver : null,

            // ---- TurnClock internals, as CP53 defines them ----
            windowMs: clock ? clock.windowMs : null,
            receivedAtLocal: clock ? clock.receivedAtLocal : null,
            phase: clock ? clock.phase : null,
            isRunning: clock ? clock.isRunning() : null,
            remainingMs: clock ? clock.remainingMs() : null,
            remainingSeconds: clock
                ? clock.remainingSeconds() : null,

            // ---- what the player actually SEES ----
            hudDisplay: rootEl
                ? getComputedStyle(rootEl).display : null,
            hudValueText: valueEl ? valueEl.textContent : null,
            hudLabelText: labelEl ? labelEl.textContent : null,

            // The page's own clock, shimmed or not.
            pageNow: Date.now()
        };

    });

}

/** Waits until the authoritative clock is running on this page. */
function turnClockRunning(page, state) {

    return expect
        .poll(async () => {

            const c = await readTurnClock(page);

            return Boolean(
                c.hasClock &&
                c.isRunning === true &&
                c.phase !== null &&
                typeof c.remainingSeconds === "number"
            );

        }, {
            message:
                `${state.label}: the authoritative turn clock ` +
                `never started\n${report(state)}`,
            timeout: 30_000
        })
        .toBe(true);

}

/** LEAN polling payload - the shot lifecycle only. */
function pollShotState(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;
        const r = adapter ? adapter.lastServerResult : null;

        return {
            serverShotId: r ? r.serverShotId : null,
            pendingServerResult: scene
                ? Boolean(scene._pendingServerResult) : null,
            shotInProgress: adapter
                ? adapter.shotInProgress : null,
            pendingShot: adapter ? adapter.pendingShot : null
        };

    });

}

/**
 * The Nth authoritative result has been received AND applied, and
 * no shot is still in flight.
 *
 * Same four conditions gameplay-sync.spec.js waits on, for the
 * same reasons: received is not applied, and applied is not
 * settled.
 */
function readyAfterShot(page, state, n) {

    return expect
        .poll(async () => {

            const s = await pollShotState(page);

            return Boolean(
                s.serverShotId === n &&
                s.pendingServerResult === false &&
                s.shotInProgress === false &&
                s.pendingShot === null
            );

        }, {
            message:
                `${state.label} never reached a settled state for ` +
                `authoritative result #${n}\n${report(state)}`,
            intervals: [250, 500, 1000],
            timeout: 45_000
        })
        .toBe(true);

}

/**
 * Canvas geometry and the aim target, read live.
 *
 * pool3d.camera is the camera the renderer actually draws with,
 * so this is the pixel a human would aim at. The THREE.Vector3 is
 * a CLONE of one the page already owns. Read-only arithmetic.
 */
function readGeometry(page) {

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
        const cue = scene.cueBall.getPosition();

        if (!cue || !Number.isFinite(cue.x)) {
            return { ok: false, reason: "no cue ball position" };
        }

        const v = cam.position.clone();

        const project = (x, y, z) => {
            v.set(x, y, z).project(cam);
            return {
                x: rect.left + ((v.x + 1) / 2) * rect.width,
                y: rect.top + ((1 - v.y) / 2) * rect.height
            };
        };

        const objectBalls = scene.rack.balls.filter(
            (b) => b !== scene.rack.cueBall && b.body &&
                !(scene.pockets && scene.pockets.isPocketed(b)));

        let sx = 0;
        let sz = 0;

        for (const b of objectBalls) {
            const q = b.getPosition();
            sx += q.x;
            sz += q.z;
        }

        const n = objectBalls.length || 1;

        return {
            ok: true,
            rect: {
                left: rect.left, top: rect.top,
                width: rect.width, height: rect.height
            },
            objectBallCount: objectBalls.length,
            targetScreen: project(sx / n, cue.y, sz / n)
        };

    });

}

/**
 * One real shot, through the real input controller.
 *
 *   move -> pointermove -> onAim -> raycast -> aimAtPoint
 *   down -> pointerdown -> isPowering, powerOrigin
 *   move -> pointermove -> power = distance / 220
 *   up   -> pointerup -> onRelease -> net.sendShot()
 *
 * The pointer is not moved between the aim move and mouse.down(),
 * so the aim that was set is the aim that is used.
 */
async function takeShot(page, state, label, geo) {

    expect(
        geo.ok,
        `${label}: canvas geometry unavailable: ${geo.reason}\n` +
        report(state)
    ).toBe(true);

    expect(geo.rect.width, `${label}: canvas has no width`)
        .toBeGreaterThan(0);

    expect(
        geo.objectBallCount,
        `${label}: no object balls left to aim at`
    ).toBeGreaterThan(0);

    const aim = geo.targetScreen;

    const onCanvas =
        aim.x >= geo.rect.left &&
        aim.x <= geo.rect.left + geo.rect.width &&
        aim.y >= geo.rect.top &&
        aim.y <= geo.rect.top + geo.rect.height;

    expect(
        onCanvas,
        `${label}: the aim target does not project onto the ` +
        `canvas: ${JSON.stringify(geo)}`
    ).toBe(true);

    const midY = geo.rect.top + geo.rect.height / 2;

    const dragY = aim.y > midY
        ? aim.y - POWER_DRAG_PX
        : aim.y + POWER_DRAG_PX;

    await page.mouse.move(aim.x, aim.y);
    await page.mouse.down();
    await page.mouse.move(aim.x, dragY);
    await page.mouse.up();

}

/**
 * The authoritative terminal result, as THIS browser holds it.
 *
 * matchResult is GameplayScene's own derived view of
 * pool:gameOver (GameplayScene.js:1692) - it carries `won` for
 * the LOCAL player, which is exactly the per-browser verdict this
 * test needs. lastGameOver is the raw payload beside it.
 *
 * observedAt is captured in the page so the "did not fire early"
 * check compares two readings of the SAME clock.
 */
function readTerminal(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;
        const clock = adapter ? adapter.turnClock : null;
        const result = scene ? scene.matchResult : null;
        const over = scene ? scene.lastGameOver : null;

        return {
            hasResult: Boolean(result),
            won: result ? result.won : null,
            settled: result ? result.settled : null,
            winnerId: result ? result.winnerId : null,

            rawWinnerId: over ? over.winnerId : null,
            rawSettled: over ? over.settled : null,
            rawStatus: over ? over.status : null,
            rawMatchId: over ? over.matchId : null,

            // After settlement the adapter's disconnect() runs,
            // which clears both of these.
            adapterMatchId: adapter ? adapter.matchId : null,
            clockRunning: clock ? clock.isRunning() : null,

            observedAt: Date.now()
        };

    });

}

/** Waits for a CONFIRMED settlement to reach this browser. */
function settledInBrowser(page, state, timeout) {

    return expect
        .poll(async () => {

            const t = await readTerminal(page);

            return Boolean(t.hasResult && t.settled === true);

        }, {
            message:
                `${state.label} never received a settled ` +
                `authoritative game-over\n${report(state)}`,
            intervals: [500, 1000, 2000],
            timeout
        })
        .toBe(true);

}

/** Both players joined, and the queue key was ours. */
async function joinMatch(pageA, pageB, stateA, stateB, db, pair) {

    // ---- the HIGH ROLLER queue key must be ours ----
    //
    // Mirrors MatchmakingService.join1v1's candidate query.
    // Read-only: a conflict fails, it is never consumed.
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
        `another test owns the 1V1 queue key at entry_fee ${STAKE}`
    ).toEqual([]);

    const roomA = pageA.locator(ROOM);
    const roomB = pageB.locator(ROOM);

    await Promise.all([
        expect(roomA, report(stateA))
            .toBeEnabled({ timeout: 15_000 }),
        expect(roomB, report(stateB))
            .toBeEnabled({ timeout: 15_000 })
    ]);

    await roomA.click();

    // "Waiting for an opponent…" is set by AppShell._onJoined on
    // matchmaking:joined, which the server emits only after
    // join1v1 COMMITs. The optimistic string is "Looking for an
    // opponent…" - only the second means the row is real, and B
    // must not click before it.
    await expect(
        pageA.locator(`${SEARCH} .p3d-lobby__status`),
        `A never received a committed acknowledgement\n` +
        report(stateA)
    ).toHaveText("Waiting for an opponent…", { timeout: 20_000 });

    const seated = await db.query(
        `SELECT mp.user_id FROM match_players mp
         WHERE mp.user_id = ANY($1::uuid[])`,
        [pair]
    );

    expect(
        seated.rows.length,
        "exactly one seat should exist across the pair"
    ).toBe(1);

    await roomB.click();

    await Promise.all([
        enteredGameplay(pageA, stateA),
        enteredGameplay(pageB, stateB)
    ]);

}

test.describe("authoritative turn deadline", () => {

    // ---- OWNERSHIP, HOISTED FOR afterEach ----
    //
    // A finally inside the test body runs INSIDE the test timeout;
    // Playwright opens a FRESH slot for After Hooks. Closing a
    // database pool and two contexts costs the test nothing here.
    let db = null;
    let contextA = null;
    let contextB = null;

    test.afterEach(async () => {

        if (db) {
            await db.end().catch(() => {});
            db = null;
        }

        // Closed promptly rather than left to worker teardown: the
        // browser fixture is worker-scoped, so a context left open
        // keeps running its WebGL and Rapier loop through every
        // later spec in this worker.
        if (contextA) {
            await contextA.close().catch(() => {});
            contextA = null;
        }

        if (contextB) {
            await contextB.close().catch(() => {});
            contextB = null;
        }

    });

    // ========================================================
    test("the authoritative turn deadline reaches both browsers",
        async ({ browser }) => {
    // ========================================================

            // Two engine boots.
            test.slow();

            const scratchName = process.env.E2E_SCRATCH_DB;

            expect(
                scratchName,
                "globalSetup did not publish E2E_SCRATCH_DB"
            ).toBeTruthy();

            db = scratchPool(scratchName);

            const [userA, userB] = makePair("deadline");

            const userIdA = await seed(db, userA);
            const userIdB = await seed(db, userB);

            expect(userIdA).not.toBe(userIdB);

            const pair = [userIdA, userIdB];

            // ====================================
            // TWO CONTEXTS - ONE WITH A SKEWED CLOCK
            // ====================================
            //
            // A's Date.now() runs 24 hours behind B's. Everything
            // else about the two browsers is identical, so any
            // difference in what they report about the turn clock
            // is attributable to the skew and to nothing else.
            contextA = await browser.newContext({
                baseURL: BASE_URL });

            contextB = await browser.newContext({
                baseURL: BASE_URL });

            // BEFORE any navigation, so the shim is in place
            // before the application - and therefore before
            // TurnClock - ever reads the clock.
            await installClockSkew(contextA, CLOCK_SKEW_MS);

            const pageA = await contextA.newPage();
            const pageB = await contextB.newPage();

            const stateA = watch(pageA, "A(skewed)");
            const stateB = watch(pageB, "B");

            await Promise.all([
                signIn(pageA, userA, stateA),
                signIn(pageB, userB, stateB)
            ]);

            // ---- THE SHIM ACTUALLY TOOK ----
            //
            // Checked AFTER sign-in, not before. addInitScript
            // runs on navigation, and a page that has only ever
            // been on about:blank may not have run it yet - the
            // check would then fail for a reason that has nothing
            // to do with the application. signIn() performs a real
            // navigation, so by here the shim is definitely live.
            //
            // Without this, an addInitScript that silently did
            // nothing would leave the skew proof below asserting
            // that an UNSKEWED browser agrees with an unskewed
            // browser - which is no proof at all.
            const skewSeen = await pageA.evaluate(() => Date.now());
            const skewExpected = Date.now() + CLOCK_SKEW_MS;

            expect(
                Math.abs(skewSeen - skewExpected),
                `the Date.now shim did not take effect in context ` +
                `A: page reported ${skewSeen}, expected about ` +
                `${skewExpected}`
            ).toBeLessThan(10_000);

            // And B must NOT be skewed - otherwise the comparison
            // between the two browsers proves nothing either.
            const plainSeen = await pageB.evaluate(() => Date.now());

            expect(
                Math.abs(plainSeen - Date.now()),
                "context B was unexpectedly skewed"
            ).toBeLessThan(10_000);

            await joinMatch(
                pageA, pageB, stateA, stateB, db, pair);

            // ====================================
            // 1. THE CLOCK REACHES BOTH BROWSERS
            // ====================================
            //
            // No shot, no waiting. The deadline is already on the
            // pool:syncState that answers requestSync() at join.
            await Promise.all([
                turnClockRunning(pageA, stateA),
                turnClockRunning(pageB, stateB)
            ]);

            const [clockA, clockB] = await Promise.all([
                readTurnClock(pageA),
                readTurnClock(pageB)
            ]);

            const ctx = `\nA(skewed): ${JSON.stringify(clockA)}` +
                `\nB: ${JSON.stringify(clockB)}` +
                `\n${report(stateA)}\n${report(stateB)}`;

            expect(
                clockA.matchId,
                `both browsers must be in the SAME match${ctx}`
            ).toBe(clockB.matchId);

            expect(clockA.localPlayerId).toBe(userIdA);
            expect(clockB.localPlayerId).toBe(userIdB);

            expect(
                clockA.currentPlayerId,
                `the two browsers disagree on whose turn it is${ctx}`
            ).toBe(clockB.currentPlayerId);

            // ====================================
            // 2. THE AUTHORITATIVE PHASE
            // ====================================
            //
            // ---- SHOT CLOCK (2026-12-06) ----
            //
            // The break is an ordinary 30-second turn now, and its
            // clock starts only once BOTH browsers have the table
            // open (server/net/ShotClock.js). So the opening turn
            // reports the normal phase - there is no longer a
            // longer first-turn window to detect.
            for (const [who, c] of [["A", clockA], ["B", clockB]]) {

                expect(
                    c.phase,
                    `${who}: the break runs on the ordinary shot ` +
                    `clock${ctx}`
                ).toBe(PHASE_NORMAL);

            }

            // ====================================
            // 3. THE WINDOW IS THE SERVER'S
            // ====================================
            //
            // windowMs is (turnDeadline - serverNow): a difference
            // between two SERVER readings, so it carries no client
            // clock at all.
            //
            // ---- WHY THIS IS A RANGE AND NOT AN EQUALITY ----
            //
            // On pool:turnChanged the two values are built from
            // ONE variable (turnChangedAt), so windowMs is exactly
            // the window - and test 2 asserts that equality.
            //
            // This clock came from the pool:syncState answering
            // requestSync() at join, where the deadline is
            // (startedAt + FIRST_TURN_TIMEOUT_MS) and serverNow is
            // "now". The difference is therefore the window MINUS
            // however long the client took to get here - and the
            // gameplay engine is a deferred ~3.4 MB chunk, so that
            // is seconds, not milliseconds. Demanding equality
            // would be demanding an instantaneous boot.
            //
            // The lower bound is the assertion that matters: a
            // window longer than the ORDINARY turn timeout can
            // only have come from the first-turn branch. If CP53's
            // first-turn detection broke - if started_at and
            // last_activity_at stopped comparing equal - this
            // would collapse to <= 30s and fail here.
            //
            // (SHOT CLOCK, 2026-12-06) The two notes above describe
            // the old 90s first-turn window. The break's clock now
            // starts when the second table reports in, and both
            // browsers are told in the same instant - so each holds
            // (almost exactly) the full shot clock, never more.
            for (const [who, c] of [["A", clockA], ["B", clockB]]) {

                expect(
                    c.windowMs,
                    `${who}: the opening window must not exceed ` +
                    `the shot clock${ctx}`
                ).toBeLessThanOrEqual(TURN_TIMEOUT_MS);

                expect(
                    c.windowMs,
                    `${who}: the opening window is ${c.windowMs}ms - ` +
                    `the break's clock should start only once both ` +
                    `tables are up, with the whole window left${ctx}`
                ).toBeGreaterThan(TURN_TIMEOUT_MS - 5_000);

                expect(
                    Number.isFinite(c.receivedAtLocal),
                    `${who}: receivedAtLocal was never stamped${ctx}`
                ).toBe(true);

            }

            // ====================================
            // 4. THE SKEW PROOF
            // ====================================
            //
            // A's wall clock is 24 hours behind B's. If the
            // countdown were `turnDeadline - Date.now()`, A would
            // report roughly 86,490 seconds remaining. It must
            // report the same ~90 seconds B does.
            for (const [who, c] of [["A", clockA], ["B", clockB]]) {

                expect(
                    c.remainingSeconds,
                    `${who}: remaining seconds must be positive${ctx}`
                ).toBeGreaterThan(0);

                expect(
                    c.remainingSeconds,
                    `${who}: remaining seconds must not exceed the ` +
                    `window the server granted${ctx}`
                ).toBeLessThanOrEqual(TURN_TIMEOUT_MS / 1000);

            }

            expect(
                clockA.remainingSeconds,
                `THE SKEW PROOF FAILED: browser A's clock is 24h ` +
                `behind and it reported ` +
                `${clockA.remainingSeconds}s remaining. A client ` +
                `computing "turnDeadline - Date.now()" would ` +
                `report about ${Math.round(
                    (TURN_TIMEOUT_MS - CLOCK_SKEW_MS) / 1000
                )}s. The countdown is NOT server-relative.${ctx}`
            ).toBeLessThanOrEqual(TURN_TIMEOUT_MS / 1000);

            // And the two browsers must broadly agree, despite a
            // 24-hour clock difference between them. The tolerance
            // covers real elapsed time between the two reads, not
            // clock error - they are read in parallel but not
            // atomically.
            expect(
                Math.abs(
                    clockA.remainingSeconds - clockB.remainingSeconds
                ),
                `the two browsers disagree on the countdown by ` +
                `more than read latency can explain${ctx}`
            ).toBeLessThanOrEqual(10);

            // ====================================
            // 5. WHAT THE PLAYER ACTUALLY SEES
            // ====================================
            for (const [who, page, c] of [
                ["A", pageA, clockA], ["B", pageB, clockB]
            ]) {

                await expect(
                    page.locator(".p3d-turnclock"),
                    `${who}: the turn clock is not visible${ctx}`
                ).toBeVisible();

                expect(
                    c.hudDisplay,
                    `${who}: the turn clock element is hidden${ctx}`
                ).not.toBe("none");

                const shown = Number(c.hudValueText);

                expect(
                    Number.isFinite(shown),
                    `${who}: the countdown does not read as a ` +
                    `number: ${JSON.stringify(c.hudValueText)}${ctx}`
                ).toBe(true);

                expect(
                    shown,
                    `${who}: the displayed countdown must be ` +
                    `positive${ctx}`
                ).toBeGreaterThan(0);

                expect(
                    shown,
                    `${who}: the displayed countdown must not ` +
                    `exceed the server's window${ctx}`
                ).toBeLessThanOrEqual(TURN_TIMEOUT_MS / 1000);

                // The break is a shot like any other now: nobody
                // is still loading by the time its clock runs.
                expect(
                    c.hudLabelText,
                    `${who}: the break's clock is a shot clock${ctx}`
                ).toBe("TO SHOOT");

            }

            // ====================================
            // 6. THE SHARED-CLOCK CONTRACT
            // ====================================
            //
            // Stated as an assertion because it is the product
            // decision, not an accident: the turn clock is ONE
            // authoritative value shown to both clients. There is
            // no per-player countdown, and this test does not
            // pretend there is.
            expect(
                clockA.phase,
                `both browsers must show the same authoritative ` +
                `phase${ctx}`
            ).toBe(clockB.phase);

            // ---- WHY THIS IS A TOLERANCE AND NOT AN EQUALITY ----
            //
            // These two numbers are NOT copies of one value. Each
            // browser asked for its own pool:syncState when its own
            // engine finished booting, and the server answered each
            // with windowMs = (startedAt + FIRST_TURN_TIMEOUT_MS)
            // - serverNow, evaluated at the instant THAT request
            // arrived (server.js:169-204: turnDeadline comes from
            // the match's started_at and is identical for both,
            // while serverNow is a fresh Date.now() per request).
            // Two requests, two instants, so the two answers differ
            // by exactly the gap between them.
            //
            // ---- WHY 5s, AND WHY 100ms WAS WRONG ----
            //
            // This bound was originally 100ms, chosen against a
            // first run that differed by 1ms. That reasoned about
            // the right thing and then bounded the wrong one: the
            // quantity here is the skew between two independent
            // ENGINE BOOTS, and nothing holds that to 100ms. A
            // later run differed by 160ms - A=89996, B=89836,
            // i.e. the two syncStates were served 4ms and 164ms
            // after the match started - and failed an assertion
            // that was measuring browser scheduling, not the
            // protocol.
            //
            // The boot is a deferred ~3.4 MB chunk carrying three
            // and Rapier's WASM, on two browsers sharing one
            // worker. Skew there is load-dependent and routinely
            // reaches hundreds of milliseconds; this suite has been
            // measured with round trips costing seconds. 5s covers
            // that with room, and buys it nothing it should not
            // have.
            //
            // ---- IT STILL CANNOT ABSORB A REAL FAILURE ----
            //
            // Every genuine defect this guards against is one to
            // two orders of magnitude larger:
            //
            //   wrong phase's window   60_000ms
            //                          (FIRST_TURN_TIMEOUT_MS
            //                           90_000 - TURN_TIMEOUT_MS
            //                           30_000)
            //   stale deadline         a whole turn out
            //   per-client clock leak  86_400_000ms - this spec
            //                          installs a -24h skew, so a
            //                          leak is a DAY wide
            //
            // 5s is more than ten times the largest plausible boot
            // skew and more than ten times BELOW the smallest real
            // disagreement. Nothing lives in that gap.
            //
            // The exact-equality proof still exists where it is
            // actually true: test 2 asserts
            // windowMs === TURN_TIMEOUT_MS on the pool:turnChanged
            // path, where the server builds both halves from one
            // variable (server.js:2335-2350, turnChangedAt) and
            // broadcasts ONE payload to the room - so there the
            // value is exact for both clients and is asserted as
            // such.
            const RECEIPT_TOLERANCE_MS = 5_000;

            expect(
                Math.abs(clockA.windowMs - clockB.windowMs),
                `both browsers must hold the same authoritative ` +
                `window, within the tolerance of two independently ` +
                `served syncState requests ` +
                `(<= ${RECEIPT_TOLERANCE_MS}ms). ` +
                `A=${clockA.windowMs} B=${clockB.windowMs}${ctx}`
            ).toBeLessThanOrEqual(RECEIPT_TOLERANCE_MS);

            for (const state of [stateA, stateB]) {

                expect(state.crashed,
                    `${state.label}: renderer crashed`).toBe(false);

                expect(
                    state.pageErrors,
                    `${state.label}: uncaught exception(s):\n  ` +
                    state.pageErrors.join("\n  ")
                ).toEqual([]);

                expect(
                    state.consoleErrors,
                    `${state.label}: console error(s):\n  ` +
                    state.consoleErrors.join("\n  ")
                ).toEqual([]);

            }

            console.log(
                `[e2e] turn clock: phase=${clockA.phase} ` +
                `windowMs=${clockA.windowMs} ` +
                `A(skew ${CLOCK_SKEW_MS}ms)=` +
                `${clockA.remainingSeconds}s ` +
                `B=${clockB.remainingSeconds}s ` +
                `hud="${clockA.hudValueText} ${clockA.hudLabelText}"`
            );

        });

    // ========================================================
    // ---- PARKED: THE RULE CHANGED (shot clock, 2026-12-06) ----
    //
    // This test pins the OLD rule: one idle turn of 30s (90s on
    // the break) forfeits the match. Javed changed it: running
    // out of time is now a foul (ball in hand to the opponent, or
    // the break passes), and only three timeouts IN A ROW by one
    // player lose the match. The new rule is covered end to end -
    // real server.js, real sockets, real settlement - by
    // server/tests/ShotClockSocketIntegrationTest.js, and its
    // pieces by server/tests/ShotClockTest.js. A browser version
    // of that run belongs here; until it exists this one is
    // parked rather than left to fail against a rule that is gone.
    test.fixme("an idle connected player forfeits and the opponent is told",
        async ({ browser }) => {
    // ========================================================

            // ---- WHY 300s, AND WHY NOT test.slow() ----
            //
            // test.slow() triples the 60s config timeout to 180s,
            // which is not enough when this spec runs ALONE:
            //
            //   server.js:3500 arms the abandonment sweep inside
            //   setTimeout(..., PLAYING_RECONCILIATION_BOOT_GRACE_MS)
            //   - so no tick exists until 120s after the backend
            //   boots - and ticks then run every 30s.
            //
            // Worst case from a cold backend: 120s boot grace +
            // 30s idle window + up to 30s to the next tick = 180s
            // of waiting BEFORE the setup this test also has to do.
            //
            // This is a per-test override. The global Playwright
            // timeout is untouched, and no production timeout,
            // sweep interval or boot grace is changed to make the
            // test cheaper - doing that would mean the test no
            // longer exercises the mechanism that runs in front of
            // real money.
            test.setTimeout(300_000);

            const startedAt = Date.now();

            const scratchName = process.env.E2E_SCRATCH_DB;

            expect(
                scratchName,
                "globalSetup did not publish E2E_SCRATCH_DB"
            ).toBeTruthy();

            db = scratchPool(scratchName);

            const [userA, userB] = makePair("idle");

            const userIdA = await seed(db, userA);
            const userIdB = await seed(db, userB);

            const pair = [userIdA, userIdB];

            const nameOf = (id) =>
                (id === userIdA ? "A" : "B");

            contextA = await browser.newContext({
                baseURL: BASE_URL });

            contextB = await browser.newContext({
                baseURL: BASE_URL });

            const pageA = await contextA.newPage();
            const pageB = await contextB.newPage();

            const stateA = watch(pageA, "A");
            const stateB = watch(pageB, "B");

            const byId = new Map([
                [userIdA, { page: pageA, state: stateA }],
                [userIdB, { page: pageB, state: stateB }]
            ]);

            await Promise.all([
                signIn(pageA, userA, stateA),
                signIn(pageB, userB, stateB)
            ]);

            await joinMatch(
                pageA, pageB, stateA, stateB, db, pair);

            // ====================================
            // THE MATCH IS REALLY PLAYING
            // ====================================
            const live = await db.query(
                `SELECT DISTINCT m.id, m.status, m.started_at,
                        m.last_activity_at, m.pot_amount
                 FROM matches m
                 JOIN match_players mp ON mp.match_id = m.id
                 WHERE mp.user_id = ANY($1::uuid[])`,
                [pair]
            );

            expect(
                live.rows.length,
                "A and B must share exactly ONE match"
            ).toBe(1);

            const matchId = live.rows[0].id;

            expect(live.rows[0].status).toBe("PLAYING");

            expect(
                String(live.rows[0].pot_amount),
                "the pot must hold both HIGH ROLLER stakes"
            ).toBe(String(2 * STAKE));

            // ====================================
            // ONE REAL SHOT - LEAVES THE FIRST TURN
            // ====================================
            //
            // Until a shot resolves, last_activity_at EQUALS
            // started_at and CP53 applies the 90-second first-turn
            // window. One real shot moves the column, so the
            // ordinary 30-second window applies to the turn that
            // follows - which is the window this test is about.
            const before = await readTurnClock(pageA);

            expect(
                before.phase,
                "the opening turn should still be the first turn"
            ).toBe(PHASE_FIRST);

            const breaker = byId.get(before.currentPlayerId);

            expect(
                breaker,
                `currentPlayerId ${before.currentPlayerId} is ` +
                `neither seeded player`
            ).toBeTruthy();

            const geo = await readGeometry(breaker.page);

            await takeShot(
                breaker.page, breaker.state, "shot#1", geo);

            await Promise.all([
                readyAfterShot(pageA, stateA, 1),
                readyAfterShot(pageB, stateB, 1)
            ]);

            // ---- THE BREAK MUST NOT HAVE ENDED THE GAME ----
            //
            // Potting the 8 on the break is a terminal result. The
            // server would send turnDeadline: null, the clock would
            // clear, and every assertion below would fail on a null
            // phase - which says nothing about turn timeouts and
            // would send the next reader hunting a CP53 bug that is
            // not there.
            //
            // Rare, but physics is physics. Named explicitly so the
            // failure explains itself and can simply be re-run.
            const breakResult = await pageA.evaluate(() => {

                const scene = window.poolGame || null;
                const adapter = scene ? scene.net : null;
                const r = adapter ? adapter.lastServerResult : null;

                return {
                    gameOver: r ? r.gameOver : null,
                    pocketed: r && Array.isArray(r.pocketedBalls)
                        ? [...r.pocketedBalls] : null
                };

            });

            expect(
                breakResult.gameOver,
                `the break ENDED the match (potted ` +
                `[${breakResult.pocketed}]), so there is no turn ` +
                `left to time out. This is a rare physics outcome, ` +
                `not a CP53 defect - re-run.`
            ).toBe(false);

            // ====================================
            // THE TURN THAT WILL TIME OUT
            // ====================================
            //
            // Read from the authoritative state, never assumed: a
            // legal pot on the break lets the same player continue,
            // so "the turn moved" is not guaranteed.
            const [afterA, afterB] = await Promise.all([
                readTurnClock(pageA),
                readTurnClock(pageB)
            ]);

            expect(
                afterA.currentPlayerId,
                "the browsers disagree on whose turn it is after " +
                "the break"
            ).toBe(afterB.currentPlayerId);

            const idleUserId = afterA.currentPlayerId;

            const idle = byId.get(idleUserId);
            const opponentUserId =
                idleUserId === userIdA ? userIdB : userIdA;
            const opponent = byId.get(opponentUserId);

            expect(idle, "no idle player could be identified")
                .toBeTruthy();

            // A shot has resolved, so this must now be the
            // ORDINARY window. If it still said FIRST_TURN, the
            // CP53 first-turn detection would be wrong and the
            // wait below would be calibrated against the wrong
            // number.
            // CP64 PHASE 6K. A null phase here has been observed
            // and is ambiguous on its own: it means the clock was
            // CLEARED, not that the first-turn window persisted -
            // a stale window would still read FIRST_TURN. The
            // context below separates the two explanations without
            // changing what is asserted:
            //
            //   rulesGameOver true, or currentView "RESULT"
            //     -> the match ended (forfeit or void). The clock
            //        was cleared correctly and the guard above
            //        could not see it, because it reads
            //        lastServerResult.gameOver, which a forfeit
            //        never writes.
            //
            //   both clear, phase null
            //     -> a syncState arrived stating no deadline, or
            //        turnChanged has not been processed yet.
            //        THAT is the case worth escalating.
            //
            // CP64 PHASE 6M adds lastGameOver, which decides it
            // outright and takes precedence over the two indirect
            // readings above:
            //
            //   lastGameOver != null
            //     -> a terminal event reached this client and
            //        cleared the clock. Not a clock defect.
            //
            //   null + currentView "RESULT"
            //     -> terminal view without a terminal event on
            //        this scene. Investigate the view path.
            //
            //   null + currentView "LOBBY"
            //     -> the void / back-to-lobby route
            //        (main3d.js:392). Investigate.
            //
            //   null + currentView "MATCH" + phase null
            //     -> nothing terminal was seen and the clock is
            //        still cleared. THAT is the one that escalates.
            expect(
                afterA.phase,
                `after a resolved shot the turn must leave the ` +
                `first-turn window. phase=${JSON.stringify(afterA.phase)} ` +
                `rulesGameOver=${JSON.stringify(afterA.rulesGameOver)} ` +
                `currentView=${JSON.stringify(afterA.currentView)} ` +
                `lastGameOver=${JSON.stringify(afterA.lastGameOver)} ` +
                `matchId=${JSON.stringify(afterA.matchId)} ` +
                `currentPlayerId=` +
                `${JSON.stringify(afterA.currentPlayerId)} ` +
                `serverShotId=${JSON.stringify(afterA.serverShotId)} ` +
                `| B: phase=${JSON.stringify(afterB.phase)} ` +
                `rulesGameOver=${JSON.stringify(afterB.rulesGameOver)} ` +
                `currentView=${JSON.stringify(afterB.currentView)} ` +
                `lastGameOver=${JSON.stringify(afterB.lastGameOver)}`
            ).toBe(PHASE_NORMAL);

            expect(
                afterA.windowMs,
                "the ordinary turn window must be the server's"
            ).toBe(TURN_TIMEOUT_MS);

            // The instant the deadline expires, ON THE PAGE'S OWN
            // CLOCK. Used below to prove the forfeit did not land
            // early.
            const deadlineLocal =
                afterA.receivedAtLocal + afterA.windowMs;

            // ====================================
            // BOTH PLAYERS ARE STILL CONNECTED
            // ====================================
            //
            // This is the assertion that makes the whole test mean
            // what it says. findIdleTurnCandidates requires
            // NOT EXISTS (mp.left_at IS NOT NULL): a match with a
            // departed seat belongs to the DISCONNECT grace
            // mechanism instead. If either browser had dropped its
            // socket, the forfeit below would be the wrong
            // mechanism firing and the test would be proving
            // nothing about turn timeouts.
            const connected = await db.query(
                `SELECT mp.user_id, mp.left_at, mp.status
                 FROM match_players mp
                 WHERE mp.match_id = $1
                 ORDER BY mp.seat_number ASC`,
                [matchId]
            );

            expect(connected.rows.length).toBe(2);

            for (const row of connected.rows) {

                expect(
                    row.left_at,
                    `player ${nameOf(row.user_id)} has left_at set ` +
                    `- this would be a DISCONNECT forfeit, not a ` +
                    `turn timeout`
                ).toBeNull();

            }

            console.log(
                `[e2e] idle player = ${nameOf(idleUserId)}; ` +
                `phase=${afterA.phase} windowMs=${afterA.windowMs}; ` +
                `both seats connected; waiting for the sweep`
            );

            // ====================================
            // DO NOTHING, AND WAIT FOR THE SERVER
            // ====================================
            //
            // No sleep, no artificial disconnect, no injected
            // event. The idle player's page simply receives no
            // input, and the server's own sweep decides.
            //
            // The budget has to cover the worst case from a cold
            // backend - boot grace, then the idle window, then up
            // to a full tick interval - plus slack for CI
            // scheduling. It is deliberately loose: a tight bound
            // here would fail for reasons that have nothing to do
            // with the mechanism under test.
            const waitBudget =
                120_000 +          // boot grace, if this spec ran first
                TURN_TIMEOUT_MS +  // the idle window itself
                30_000 +           // up to one sweep tick
                30_000;            // CI scheduling slack

            await Promise.all([
                settledInBrowser(idle.page, idle.state, waitBudget),
                settledInBrowser(
                    opponent.page, opponent.state, waitBudget)
            ]);

            const [idleTerm, oppTerm] = await Promise.all([
                readTerminal(idle.page),
                readTerminal(opponent.page)
            ]);

            const tctx =
                `\nidle(${nameOf(idleUserId)}): ` +
                `${JSON.stringify(idleTerm)}` +
                `\nopponent(${nameOf(opponentUserId)}): ` +
                `${JSON.stringify(oppTerm)}` +
                `\n${report(stateA)}\n${report(stateB)}`;

            // ====================================
            // IT DID NOT FIRE EARLY
            // ====================================
            //
            // observedAt and receivedAtLocal are both readings of
            // the SAME page clock, so this comparison is immune to
            // any offset between the browser and the server. The
            // margin allows for poll granularity only - it does
            // NOT allow the forfeit to precede the deadline.
            expect(
                idleTerm.observedAt,
                `the forfeit was observed BEFORE the authoritative ` +
                `deadline expired: deadline=${deadlineLocal} ` +
                `observed=${idleTerm.observedAt}${tctx}`
            ).toBeGreaterThanOrEqual(deadlineLocal);

            // ====================================
            // THE IDLE PLAYER LOST, THE OPPONENT WON
            // ====================================
            //
            // Read independently from each browser. `won` is
            // GameplayScene's own derived verdict for the LOCAL
            // player, keyed off the server's winnerId - not off
            // local GameRules, which never saw a game end.
            expect(
                idleTerm.won,
                `the idle player must LOSE${tctx}`
            ).toBe(false);

            expect(
                oppTerm.won,
                `the opponent must WIN${tctx}`
            ).toBe(true);

            expect(
                idleTerm.winnerId,
                `the idle browser names the wrong winner${tctx}`
            ).toBe(opponentUserId);

            expect(
                oppTerm.winnerId,
                `the opponent browser names the wrong winner${tctx}`
            ).toBe(opponentUserId);

            // Both browsers reached the SAME authoritative result.
            expect(
                idleTerm.winnerId,
                `the two browsers disagree on the winner${tctx}`
            ).toBe(oppTerm.winnerId);

            expect(idleTerm.rawMatchId).toBe(matchId);
            expect(oppTerm.rawMatchId).toBe(matchId);

            expect(idleTerm.rawSettled).toBe(true);
            expect(oppTerm.rawSettled).toBe(true);

            // ---- and the countdown is gone ----
            //
            // CP53 clears the clock on pool:gameOver
            // unconditionally, precisely so a countdown cannot
            // tick on under a settled match.
            for (const [who, t] of [
                ["idle", idleTerm], ["opponent", oppTerm]
            ]) {

                expect(
                    t.clockRunning,
                    `${who}: the turn clock is still running after ` +
                    `settlement${tctx}`
                ).toBe(false);

            }

            // ====================================
            // THE DATABASE - THE MONEY RECORD
            // ====================================
            const finalMatch = await db.query(
                `SELECT status, winner_id FROM matches WHERE id = $1`,
                [matchId]
            );

            expect(
                finalMatch.rows[0].status,
                `the match must be FINISHED${tctx}`
            ).toBe("FINISHED");

            expect(
                finalMatch.rows[0].winner_id,
                `the durable winner must match the browsers${tctx}`
            ).toBe(opponentUserId);

            // Still no left_at: the forfeit really was the TURN
            // TIMEOUT path and not the disconnect path. Re-checked
            // AFTER settlement because a browser that dropped
            // during the wait would have set it.
            const afterSeats = await db.query(
                `SELECT user_id, left_at FROM match_players
                 WHERE match_id = $1`,
                [matchId]
            );

            for (const row of afterSeats.rows) {

                expect(
                    row.left_at,
                    `player ${nameOf(row.user_id)} disconnected ` +
                    `during the wait - this run proved the ` +
                    `DISCONNECT path, not the turn timeout${tctx}`
                ).toBeNull();

            }

            // ---- exactly once ----
            //
            // The authoritative evidence. Client pool:gameOver
            // events are NOT counted here: GameplayScene._onGameOver
            // documents that the event arrives twice by design on
            // the live path, so a count would prove nothing.
            const ledger = await db.query(
                `SELECT user_id, type, COUNT(*)::int AS n
                 FROM wallet_transactions
                 WHERE reference_id = $1
                 AND type IN ('MATCH_WIN', 'MATCH_LOSS')
                 GROUP BY user_id, type
                 ORDER BY type`,
                [matchId]
            );

            const wins = ledger.rows.filter(
                (r) => r.type === "MATCH_WIN");

            const losses = ledger.rows.filter(
                (r) => r.type === "MATCH_LOSS");

            expect(
                wins.length,
                `expected exactly one MATCH_WIN row group${tctx}`
            ).toBe(1);

            expect(
                wins[0].user_id,
                `MATCH_WIN was credited to the wrong player${tctx}`
            ).toBe(opponentUserId);

            expect(
                wins[0].n,
                `DOUBLE SETTLEMENT: ${wins[0].n} MATCH_WIN rows ` +
                `for one match${tctx}`
            ).toBe(1);

            expect(
                losses.length,
                `expected exactly one MATCH_LOSS row group${tctx}`
            ).toBe(1);

            expect(
                losses[0].user_id,
                `MATCH_LOSS was recorded against the wrong ` +
                `player${tctx}`
            ).toBe(idleUserId);

            expect(
                losses[0].n,
                `DOUBLE SETTLEMENT: ${losses[0].n} MATCH_LOSS rows ` +
                `for one match${tctx}`
            ).toBe(1);

            // ---- escrows ----
            //
            // Both stakes were LOCKED at join; settlement moves
            // both to SETTLED in the same transaction.
            const escrows = await db.query(
                `SELECT user_id, status FROM escrows
                 WHERE match_id = $1`,
                [matchId]
            );

            expect(
                escrows.rows.length,
                `both stakes must have exactly one escrow each${tctx}`
            ).toBe(2);

            for (const row of escrows.rows) {

                expect(
                    row.status,
                    `player ${nameOf(row.user_id)}'s escrow was not ` +
                    `settled${tctx}`
                ).toBe("SETTLED");

            }

            // ---- the winner actually holds the pot ----
            const wallets = await db.query(
                `SELECT user_id, available_balance, locked_balance
                 FROM wallets WHERE user_id = ANY($1::uuid[])`,
                [pair]
            );

            const walletOf = (id) =>
                wallets.rows.find((r) => r.user_id === id);

            expect(
                String(walletOf(opponentUserId).available_balance),
                `the winner must hold the whole pot${tctx}`
            ).toBe(String(2 * STAKE));

            expect(
                String(walletOf(idleUserId).available_balance),
                `the idle player forfeited their stake${tctx}`
            ).toBe("0");

            for (const row of wallets.rows) {

                expect(
                    String(row.locked_balance),
                    `player ${nameOf(row.user_id)} still has money ` +
                    `locked after settlement${tctx}`
                ).toBe("0");

            }

            // ====================================
            // NOTHING BROKE
            // ====================================
            for (const state of [stateA, stateB]) {

                expect(state.crashed,
                    `${state.label}: renderer crashed`).toBe(false);

                expect(
                    state.pageErrors,
                    `${state.label}: uncaught exception(s):\n  ` +
                    state.pageErrors.join("\n  ")
                ).toEqual([]);

            }

            console.log(
                `[e2e] idle forfeit: winner=` +
                `${nameOf(opponentUserId)} loser=` +
                `${nameOf(idleUserId)} ` +
                `match=FINISHED escrows=SETTLED ` +
                `MATCH_WIN=1 MATCH_LOSS=1 ` +
                `elapsed=${Math.round((Date.now() - startedAt) / 1000)}s`
            );

        });

});
