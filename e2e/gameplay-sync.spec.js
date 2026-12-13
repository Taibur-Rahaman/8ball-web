import { test, expect } from "@playwright/test";

import { SYNC_USER_A, SYNC_USER_B }
    from "./support/testEnvironment.js";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// AUTHORITATIVE SYNCHRONISATION - CHECKPOINT 8
// ============================================================
//
// Checkpoint 7 proved a real shot reaches the server and that
// both clients receive the same RESULT OBJECT. It never compared
// what the two browsers actually hold. Receiving the same event
// is not the same as being in the same state.
//
// This compares three things after every shot:
//
//   client A board  <->  client B board
//   client A board  <->  A's own authoritative server result
//   client A rules  <->  client B rules
//
// and then does it again for a second real shot, so the shot
// sequence, the turn handover and the pending-shot lock are
// exercised rather than assumed.
//
// ---- WHY THE RULES COMPARISON IS THE INTERESTING ONE ----
// GameplayScene.applyAuthoritativeState() reconciles ball
// POSITIONS, rotations and pocket membership from the server.
// It does not touch GameRules. turn.onShotComplete calls
// this.rules.evaluate() with no isNetworkMatch guard
// (GameplayScene.js:1073-1112), so group assignment, the potted
// list and openTable are DERIVED independently on each client
// and have no correction path.
//
// The claim is that client physics parity makes them agree.
// Nothing has ever tested that in two real browsers. If they
// disagree, this test fails - and that failure is a real finding
// about production, not a flaw in the test. It must not be
// relaxed, and the fix is not to copy state between browsers.
//
// ---- NOTHING IS SIMULATED ----
// No mocks, no route interception, no synthetic events, no
// injected state, no direct sendShot(), no pool:shot emit. Two
// real mice on two real canvases. page.evaluate only READS
// globals the application already publishes (main3d.js:445, 501,
// 522) and does arithmetic on a cloned vector.

/** Mirrors src/shared/money.js. */
const UNITS_PER_USDT = 1_000_000;

/** The LAS VEGAS entry fee - one queue key per spec. */
const STAKE = 16 * UNITS_PER_USDT;

const ROOM = ".p3d-room--las-vegas .p3d-room__play";

const BASE_URL = "http://127.0.0.1:5173";

/** main3d.js uses this class exactly once (:652). */
const SEARCH = ".p3d-overlay";

/** Drag length. power = distance / FULL_POWER_PIXELS (220). */
const POWER_DRAG_PX = 50;

/**
 * The reconciliation threshold GameplayScene itself uses
 * (applyAuthoritativeState default). Comparing at the same
 * tolerance the production code corrects at is the honest bar:
 * anything it left alone must already agree this closely.
 */
const EPSILON = 0.001;

/** The warning applyAuthoritativeState emits on divergence. */
const RECONCILE_WARNING = "[reconcile] corrected to server state:";

/**
 * Collects failures, and separately notices the reconciliation
 * warning.
 *
 * console.warn is NOT treated as failure in general - three.js
 * emits deprecation warnings on every boot. But the reconcile
 * warning is recorded and reported, because it is the one signal
 * that a client had drifted far enough to need correcting.
 */
function watch(page, label) {

    const state = {
        label,
        consoleErrors: [],
        reconcileWarnings: [],
        pageErrors: [],
        crashed: false
    };

    page.on("console", (m) => {

        const text = m.text();

        if (m.type() === "error") {
            state.consoleErrors.push(text);
        }

        if (text.includes(RECONCILE_WARNING)) {
            state.reconcileWarnings.push(text.slice(0, 300));
        }

    });

    page.on("pageerror", (e) => state.pageErrors.push(e.message));
    page.on("crash", () => { state.crashed = true; });

    return state;

}

function report(state) {
    return `[${state.label}] crashed=${state.crashed} ` +
        `pageerrors=${state.pageErrors.length} ` +
        `consoleErrors=${state.consoleErrors.length} ` +
        `reconcileWarnings=${state.reconcileWarnings.length}` +
        (state.pageErrors.length
            ? "\n  " + state.pageErrors.join("\n  ") : "") +
        (state.consoleErrors.length
            ? "\n  " + state.consoleErrors.join("\n  ") : "");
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

    await expect(page.locator(".p3d-room"), report(state))
        .toHaveCount(16);

    // The lobby opens on its modes (2X/4X/8X/16X); choosing 2X
    // shows the venue carousel and its PLAY buttons.
    await page.locator(".p3d-lobby__mode--2x").click();

}

/**
 * EVERYTHING this test compares, read in one round trip.
 *
 * Board, authoritative result, local rules and network state are
 * taken together so the four are observed in the SAME instant -
 * four separate reads could straddle a reconciliation and
 * disagree for reasons that have nothing to do with the
 * application.
 *
 * Strictly read-only. Nothing is called that mutates, nothing is
 * assigned.
 */
function fullSnapshot(page) {

    return page.evaluate((scope) => {

        const overlay = document.querySelector(scope);
        const lobby = document.querySelector(".p3d-lobby");

        const scene = window.poolGame || null;
        const net = window.poolNetwork || null;
        const adapter = scene ? scene.net : null;
        const rules = scene ? scene.rules : null;
        const r = adapter ? adapter.lastServerResult : null;

        // ---- LIVE BOARD, as this browser currently holds it ----
        const board = [];
        let cueBall = null;
        const potted = [];

        if (scene && scene.rack) {

            for (const ball of scene.rack.balls) {

                const isCue = ball === scene.rack.cueBall;

                const gone =
                    !ball.body ||
                    (scene.pockets &&
                        scene.pockets.isPocketed(ball));

                if (gone) {
                    potted.push(ball.number);
                    continue;
                }

                const p = ball.getPosition();

                if (isCue) {
                    cueBall = { id: ball.number, x: p.x, z: p.z };
                } else {
                    board.push({ id: ball.number, x: p.x, z: p.z });
                }

            }

        }

        board.sort((a, b) => a.id - b.id);
        potted.sort((a, b) => a - b);

        return {
            overlayDisplay: overlay
                ? getComputedStyle(overlay).display : null,
            lobbyDisplay: lobby
                ? getComputedStyle(lobby).display : null,

            // ---- live board ----
            board,
            cueBall,
            potted,

            // ---- authoritative result, as THIS browser got it --
            //
            // serverShotId IS the shot sequence: PoolMatchState
            // sets `serverShotId: this.shotSequence` on the
            // pool:shotResult payload. There is no separate
            // shotSequence field on this event - that name only
            // appears on pool:syncState - so it is captured here
            // as observed rather than invented.
            serverShotId: r ? r.serverShotId : null,
            serverShotSequence: r ? r.shotSequence : undefined,
            resultBalls: r && Array.isArray(r.balls)
                ? r.balls.map((b) => ({ id: b.id, x: b.x, z: b.z }))
                    .sort((a, b) => a.id - b.id)
                : null,
            resultCueBall: r && r.cueBall
                ? { x: r.cueBall.x, z: r.cueBall.z }
                : null,
            resultPocketed: r && Array.isArray(r.pocketedBalls)
                ? [...r.pocketedBalls].sort((a, b) => a - b)
                : null,
            nextPlayerId: r ? r.nextPlayerId : null,
            gameOver: r ? r.gameOver : null,
            foul: r ? r.foul : null,
            legal: r ? r.legal : null,

            // ---- LOCAL rules, derived by this client alone ----
            rulesGroups: rules && Array.isArray(rules.players)
                ? rules.players.map((p) => ({
                    id: p.id, group: p.group
                }))
                : null,
            rulesPotted: rules && Array.isArray(rules.pottedBalls)
                ? [...rules.pottedBalls].sort((a, b) => a - b)
                : null,
            rulesOpenTable: rules ? rules.openTable : null,
            rulesBallInHand: rules ? rules.ballInHand : null,
            rulesGameOver: rules ? rules.gameOver : null,

            // ---- network / adapter ----
            netMatchId: net ? net.matchId : null,
            adapterMatchId: adapter ? adapter.matchId : null,
            localPlayerId: adapter ? adapter.localPlayerId : null,
            currentPlayerId: adapter
                ? adapter.currentPlayerId : null,
            isMyTurn: adapter ? adapter.isMyTurn : null,
            shotInProgress: adapter
                ? adapter.shotInProgress : null,
            pendingShot: adapter ? adapter.pendingShot : null,
            maxReconciliationError: adapter
                ? (adapter.maxReconciliationError || 0) : null,

            // Held authoritative state that has not been applied
            // because the visual shot is still running.
            pendingServerResult: scene
                ? Boolean(scene._pendingServerResult) : null,

            // ====================================================
            // CP64 PHASE 4A - READ-ONLY DIAGNOSTICS
            // ====================================================
            //
            // These exist to tell apart two failures that are
            // currently indistinguishable from outside the browser:
            //
            //   (A) the shot was NEVER SENT
            //       lastRejection null, lastShotId unchanged,
            //       pendingShot null, and the input flags show the
            //       pointer never reached the shot path.
            //
            //   (B) the shot was SENT AND REFUSED
            //       lastRejection non-null and names the reason.
            //
            // (B) is invisible today. PoolNetworkAdapter logs a
            // refusal with console.warn (:189-192) and watch()
            // above records only console.error, so a refused shot
            // produces no console error, no page error, no
            // serverShotId advance, and the turn clock forfeits the
            // player - which is exactly what a shot that was never
            // sent looks like.
            //
            // Every field below is a property read or an
            // application getter. Nothing is assigned, nothing that
            // mutates is called, and no socket traffic is produced.

            // Written by GameplayScene._onShotRejected (:604-608)
            // and initialised to null in the constructor (:326), so
            // this is safe to read at any time. Copied field by
            // field rather than passed by reference, because the
            // object must survive serialisation out of the page.
            lastRejection: scene && scene.lastRejection
                ? {
                    reason: scene.lastRejection.reason,
                    shotId: scene.lastRejection.shotId,
                    at: scene.lastRejection.at
                }
                : null,

            // The adapter's record of the last shot the SERVER
            // acknowledged - set from pool:shotAccepted
            // (PoolNetworkAdapter.js:169-174). If the gesture
            // produced no message at all, this does not move.
            lastShotId: adapter ? adapter.lastShotId : null,

            // ---- input controller ----
            //
            // isPowering is the decisive one. It is set in
            // _onPointerDown, which is bound to the CANVAS, while
            // pointermove and pointerup are bound to window. So a
            // pointerdown that landed on anything other than the
            // canvas leaves isPowering false, and _onPointerUp
            // returns at `if (!this.isPowering)` before onRelease -
            // and therefore before net.sendShot() - is ever
            // reached. Silently.
            inputEnabled: scene && scene.input
                ? scene.input.enabled : null,
            inputIsPowering: scene && scene.input
                ? scene.input.isPowering : null,
            inputIsOrbiting: scene && scene.input
                ? scene.input.isOrbiting : null,
            inputTouchMode: scene && scene.input
                ? scene.input.touchMode : null,

            // ---- turn machine ----
            //
            // Read through the public getter, guarded because this
            // snapshot also runs before gameplay exists.
            turnState: scene && scene.turn &&
                typeof scene.turn.getState === "function"
                ? scene.turn.getState()
                : null,

            // ---- aim ----
            //
            // A zero-length or non-finite direction is accepted by
            // the client and refused by the server as
            // INVALID_DIRECTION - which would be case (B), not case
            // (A), and would otherwise look identical.
            aimDirection: scene && scene.aim && scene.aim.direction
                ? {
                    x: scene.aim.direction.x,
                    z: scene.aim.direction.z
                }
                : null,

            // ---- NO GEOMETRY HERE ANY MORE (CP64 PHASE 6C) ----
            //
            // This block used to project the object-ball centroid
            // to screen and, latterly, map every live ball's
            // position, so that takeShot could aim from a snapshot
            // the test was already taking.
            //
            // Phase 6A moved the shot's geometry to shotGeometry(),
            // read fresh from the shooting page immediately before
            // the gesture, and Phase 6C removed the diagnostics
            // that were the only other reader. Nothing consumed
            // this any more - it was a camera clone, a projection
            // and two passes over the rack, repeated on all SIX
            // fullSnapshot calls, feeding nobody.
            //
            // Deleted rather than left "in case": an unread field
            // that costs work on the critical path is exactly what
            // this phase exists to remove.
        };

    }, SEARCH);

}

/**
 * LEAN polling payload - the shot lifecycle only.
 *
 * fullSnapshot walks sixteen balls, every rules field, two
 * getComputedStyle calls and the whole authoritative result. A
 * poll needs four scalars. Keeping the two separate means the
 * predicates stay cheap while the ASSERTIONS keep the complete
 * evidence - fullSnapshot is unchanged in what it captures.
 *
 * Read live every call. Nothing is cached: a stale read here
 * would let the test proceed on state that no longer holds.
 */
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

/** LEAN polling payload - the gameplay handoff only. */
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

/**
 * CP64 PHASE 6A. Live shot geometry, and nothing else.
 *
 * ---- WHY THIS EXISTS ----
 *
 * Phase 4C established the right principle - the geometry a
 * gesture aims with must be read from the shooting page
 * immediately before the gesture - but implemented it with
 * fullSnapshot(), which walks sixteen balls, every rules field,
 * the whole authoritative result, the network state and two
 * getComputedStyle calls. The gesture needs none of that.
 *
 * That cost is not academic. The window between shot #1's
 * authoritative result and shot #2 being SENT is bounded by the
 * production turn timeout (30s), and CP64 Phase 5 confirmed the
 * suite was overrunning it and losing B to a legitimate idle-turn
 * forfeit. Every round trip in that window is spending a budget
 * that belongs to the player.
 *
 * So this reads exactly what takeShot uses - the canvas rect, the
 * cue-ball world position, the live object-ball count and the
 * centroid projected to screen - and stops. Same projection maths
 * as fullSnapshot's geometry block, same camera
 * (pool3d.camera is the one the renderer draws with), same
 * read-only discipline.
 *
 * ---- AND THE LIVENESS CHECK RIDES ALONG ----
 *
 * The guard in takeShot needs to know the match is still live at
 * the instant of the gesture. Asking separately would cost
 * another round trip in the very window this helper exists to
 * protect, so the three cheap terminal reads travel in the SAME
 * payload - which also means they are observed at exactly the
 * moment the geometry was, rather than a round trip earlier.
 *
 * Strictly read-only. Nothing is assigned, nothing that mutates is
 * called, and the THREE.Vector3 is a clone of one the page owns.
 */
function shotGeometry(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const pool = window.pool3d;
        const views = window.poolViews || null;

        // ---- liveness, three cheap reads ----
        //
        // currentView is the observable for "a SETTLED game-over
        // was accepted": main3d.js:380-386 is the only path to
        // VIEW.RESULT and it is gated on payload.settled === true.
        const resultEl = document.querySelector(".p3d-result");

        const live = {
            rulesGameOver: scene && scene.rules
                ? scene.rules.gameOver : null,
            currentView: views &&
                typeof views.getCurrentView === "function"
                ? views.getCurrentView() : null,
            resultShown: Boolean(
                resultEl &&
                getComputedStyle(resultEl).display !== "none")
        };

        if (!pool || !pool.renderer || !scene || !scene.rack) {
            return { ok: false, reason: "engine not exposed", live };
        }

        const canvas = pool.renderer.domElement;

        if (!canvas) {
            return { ok: false, reason: "no canvas", live };
        }

        const rect = canvas.getBoundingClientRect();
        const cam = pool.camera;
        const cue = scene.cueBall.getPosition();

        if (!cue || !Number.isFinite(cue.x)) {
            return {
                ok: false,
                reason: "no cue ball position",
                live
            };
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
            cueWorld: { x: cue.x, y: cue.y, z: cue.z },
            objectBallCount: objectBalls.length,
            targetScreen: project(sx / n, cue.y, sz / n),
            live
        };

    });

}

/**
 * CP64 PHASE 6C. Scalars for a FAILURE message, and only then.
 *
 * ---- WHAT THIS REPLACES, AND WHY ----
 *
 * Phase 4A read this through fullSnapshot plus an
 * elementFromPoint hit test, and called it unconditionally after
 * the shot #2 gesture - on the SUCCESS path. That was two round
 * trips spent printing a diagnostic nobody reads when the test
 * passes, out of a 180s test budget the suite has been shown to
 * exhaust. It also ran twice more inside the failure handler,
 * which is how a test that had already timed out went on to
 * report "Target page, context or browser has been closed" and
 * bury the real error.
 *
 * So: scalars only, no board walk, no rules block, no geometry,
 * no computed styles, no hit test. One evaluate, and only from
 * the failure path.
 *
 * lastRejection is retained deliberately - it is the field that
 * distinguishes "the shot was never sent" from "the server
 * refused it", and PoolNetworkAdapter logs a refusal at warn
 * level, which watch() does not record.
 */
function failureState(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;
        const r = adapter ? adapter.lastServerResult : null;
        const views = window.poolViews || null;

        return {
            serverShotId: r ? r.serverShotId : null,
            lastRejection: scene && scene.lastRejection
                ? { reason: scene.lastRejection.reason }
                : null,
            lastShotId: adapter ? adapter.lastShotId : null,
            pendingShot: adapter ? adapter.pendingShot : null,
            shotInProgress: adapter ? adapter.shotInProgress : null,
            pendingServerResult: scene
                ? Boolean(scene._pendingServerResult) : null,
            localPlayerId: adapter ? adapter.localPlayerId : null,
            currentPlayerId: adapter ? adapter.currentPlayerId : null,
            isMyTurn: adapter ? adapter.isMyTurn : null,
            rulesGameOver: scene && scene.rules
                ? scene.rules.gameOver : null,
            currentView: views &&
                typeof views.getCurrentView === "function"
                ? views.getCurrentView() : null,
            turnState: scene && scene.turn &&
                typeof scene.turn.getState === "function"
                ? scene.turn.getState() : null,
            inputIsPowering: scene && scene.input
                ? scene.input.isPowering : null,

            // ---- CP64 PHASE 6D: WHY IS THE RESULT STILL HELD ----
            //
            // pendingServerResult is the only readyAfterShot
            // condition not already proven true by the last run, so
            // these say WHICH of the two release paths is stuck.
            //
            // _pendingServerResult is set by
            // _receiveAuthoritativeState (GameplayScene.js:786-792)
            // when the local replay is still running, and cleared
            // by exactly two things:
            //
            //   _drainServerResult()      from turn.onShotComplete
            //   _abandonStalledReplay()   from step(), but ONLY
            //                             while the replay is still
            //                             visually active, after
            //                             MAX_SHOT_TIME of REAL
            //                             time
            //
            // So the readings separate three cases:
            //
            //   visualShotActive true, heldWallClock RISING
            //     -> the replay is running but not settling; look
            //        at pocketsAnimating and restTimer
            //
            //   visualShotActive FALSE, pending still set
            //     -> stranded: the machine left the replay without
            //        onShotComplete firing, so the drain never ran
            //        and the watchdog now refuses to act because it
            //        requires an active replay
            //
            //   heldWallClock stuck at 0 with pending set
            //     -> step() is not running at all
            //
            // All cheap reads; two trivial method calls.
            pendingResultShotId: scene && scene._pendingServerResult
                ? (scene._pendingServerResult.serverShotId ??
                    scene._pendingServerResult.shotSequence ?? null)
                : null,
            visualShotActive: scene &&
                typeof scene._isVisualShotActive === "function"
                ? scene._isVisualShotActive() : null,
            heldResultWallClock: scene
                ? scene._heldResultWallClock : null,
            pocketsAnimating: scene && scene.pockets &&
                typeof scene.pockets.hasPendingAnimation === "function"
                ? scene.pockets.hasPendingAnimation() : null,
            turnShotTimer: scene && scene.turn
                ? scene.turn.shotTimer : null,
            turnRestTimer: scene && scene.turn
                ? scene.turn.restTimer : null,
            turnShotCount: scene && scene.turn
                ? scene.turn.shotCount : null
        };

    });

}

/**
 * CP64 PHASE 6C. Reads both pages for a failure message, and
 * NEVER makes the failure worse.
 *
 * By the time this runs the test may already be out of budget and
 * the context may be closing - which is exactly when a page
 * evaluate throws. That throw would replace the real assertion
 * error with a meaningless one, so every read is contained and
 * degrades to a note.
 */
async function describeFailure(pages) {

    const parts = [];

    for (const { page, label } of pages) {

        try {

            const s = await failureState(page);

            parts.push(`  [${label}] ${JSON.stringify(s)}`);

        } catch (error) {

            parts.push(
                `  [${label}] unavailable (${error.message})`);

        }

    }

    return "\n" + parts.join("\n");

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
 * Candidate cue-ball placements, in SCREEN space, from the live
 * table.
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
 * definition occupiable, and it is the least disruptive place to
 * put it back. The ring candidates exist for a scratch, where
 * there is no current position to reuse.
 *
 * Every point is derived from THIS page's own camera, canvas rect
 * and live ball positions. Nothing is hard-coded and nothing is
 * copied from the other browser.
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

        // Table height comes from a ball that is ON the table, so
        // the placement plane is the real one rather than a guess.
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

        const points = [];

        // 1. Where the cue ball already sits, when it still has a
        //    body - a spot the table is currently accepting.
        const cue = scene.rack.cueBall;

        const cuePotted =
            scene.pockets && scene.pockets.isPocketed(cue);

        if (cue && cue.body && !cuePotted) {
            const p = cue.getPosition();
            if (p && Number.isFinite(p.x)) {
                points.push(project(p.x, p.y, p.z));
            }
        }

        // 2. Open table around the pack, nearest first. Both axes
        //    are sampled because this test does not assume which
        //    way the table is oriented.
        for (const r of [0.30, 0.50, 0.70]) {
            for (const [dx, dz] of [
                [0, -1], [0, 1], [-1, 0], [1, 0],
                [-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]
            ]) {
                points.push(
                    project(cx + dx * r, sample.y, cz + dz * r));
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
        // Each point here is hovered for real, so only a few that
        // the application's own pure predicate already accepts are
        // added - not the whole grid.
        const bih = scene.ballInHand;
        if (bih && typeof bih.canPlaceCueBall === "function") {
            let added = 0;
            for (const g of grid) {
                if (added >= 5) break;
                if (bih.canPlaceCueBall({ x: g.x, z: g.z }).valid) {
                    points.push(project(g.x, sample.y, g.z));
                    added += 1;
                }
            }
        }

        return {
            ok: true,
            rect: {
                left: rect.left, top: rect.top,
                width: rect.width, height: rect.height
            },
            points
        };

    });

}

/** Whether THIS page is currently holding the cue ball. */
function readBallInHand(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;

        return {
            active: Boolean(
                scene && scene.ballInHand && scene.ballInHand.active),

            // The application's OWN verdict on the hovered spot.
            // The test never decides what is legal.
            hoverValid: Boolean(
                scene && scene.ballInHand &&
                scene.ballInHand.lastCheck &&
                scene.ballInHand.lastCheck.valid),

            rulesBallInHand: Boolean(
                scene && scene.rules && scene.rules.ballInHand)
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
 * immediately while ballInHand.active, before canPlayerShoot(),
 * before the called-8 check and before net.sendShot(). Placement
 * is a DIFFERENT gesture - a press and release below
 * MIN_SHOT_POWER, which InputController3D reports as onCancel and
 * GameplayScene routes to placeCueBall().
 *
 * Without this the test could only ever play a table where
 * nothing fouls. The break is fired at ~23% power, so fouling is
 * ordinary, not exotic - and when it happened the shooter simply
 * sat there until the 30-second turn timeout forfeited them.
 *
 * ---- IT IS STILL REAL INPUT ----
 *
 * A real mouse move to hover the ghost, a real press and release
 * to drop it. No evaluate() mutates anything: the two reads ask
 * the page what it already believes, and the placement itself is
 * performed entirely by the application's own handlers.
 *
 * @returns {Promise<boolean>} true if a placement was performed
 */
async function placeCueBallIfNeeded(page, state, label) {

    const before = await readBallInHand(page);

    if (!before.active) {
        return false;
    }

    console.log(
        `[e2e] ${label}: ball-in-hand active; placing cue ball`);

    const spots = await placementCandidates(page);

    expect(
        spots.ok,
        `${label}: cannot derive a placement point: ` +
        `${spots.reason}\n${report(state)}`
    ).toBe(true);

    for (const point of spots.points) {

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

        // Hover. This is what drives the application's own
        // placement validation.
        await page.mouse.move(point.x, point.y);

        const hovered = await readBallInHand(page);

        if (!hovered.hoverValid) {
            continue;
        }

        // Press and release WITHOUT moving. power stays 0, which
        // is below MIN_SHOT_POWER, so InputController3D calls
        // onCancel and GameplayScene places the ball.
        await page.mouse.down();
        await page.mouse.up();

        // Observable completion, from state the application
        // already maintains - no sleep, no fixed delay.
        await expect
            .poll(async () => {
                const s = await readBallInHand(page);
                return s.active === false &&
                    s.rulesBallInHand === false;
            }, {
                message:
                    `${label}: the cue ball was placed but ` +
                    `ball-in-hand never cleared\n${report(state)}`,
                timeout: 10_000
            })
            .toBe(true);

        console.log(`[e2e] ${label}: cue ball placed`);

        return true;

    }

    // Every candidate was refused. Failing loudly beats shooting
    // into a state the application has said is illegal.
    expect(
        false,
        `${label}: no candidate placement was accepted by the ` +
        `application (${spots.points.length} tried)\n` +
        report(state)
    ).toBe(true);

    return false;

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
 * so the aim that was set is the aim that is used: once
 * isPowering is true, _onPointerMove takes the power branch and
 * never re-aims.
 *
 * ---- BALL-IN-HAND COMES FIRST ----
 *
 * If the previous shot fouled, this player is holding the cue
 * ball and the gesture below would be silently discarded. The
 * placement runs first, and only then does the shot proceed.
 *
 * ---- CP64 PHASE 4C: THE GEOMETRY IS READ HERE, NOT PASSED IN ----
 *
 * This used to take the caller's snapshot as a parameter. For
 * shot #2 that meant b1.geometry - projected through the camera
 * as it stood when b1 was captured, which is BEFORE
 * assertSynchronised, before the console.log, and before
 * placeCueBallIfNeeded's own round trip. Under the starvation
 * this suite runs in, that is seconds of drift.
 *
 * It is not a static camera. GameplayCamera.update()
 * (src/game3d/camera/GameplayCamera.js:310-338) smooths its
 * follow target every frame - lerp(_target, 1 - exp(-4*delta))
 * at followStrength 0.25 - and readyAfterShot has no camera term,
 * so a snapshot can be taken mid-convergence after the previous
 * shot moved the balls. The onCanvas assertion below then checks
 * a stale point against a stale rect and cannot notice.
 *
 * gameplay-shot.spec.js has never had this problem because
 * takeShotFrom (:465-467) reads its geometry inside the helper,
 * immediately before the gesture. This is that same principle,
 * through the mechanism this file already uses - the geometry
 * block inside fullSnapshot - rather than a second
 * implementation.
 *
 * Deliberately AFTER placeCueBallIfNeeded: a placement moves the
 * cue ball, so geometry read before it describes a table that no
 * longer exists. The old conditional re-read did exactly this for
 * the placement case only; reading unconditionally subsumes it.
 */
async function takeShot(page, state, label) {

    const prepStartedAt = Date.now();

    await placeCueBallIfNeeded(page, state, label);

    // Fresh, from the SHOOTING page, after any placement and
    // immediately before the gesture. Nothing is cached across a
    // shot and nothing is inherited from the caller.
    //
    // CP64 PHASE 6A: shotGeometry, not fullSnapshot. Same
    // freshness, a fraction of the payload - see the helper for
    // why that matters to the turn clock.
    const geo = await shotGeometry(page);

    // ---- THE MATCH MUST STILL BE LIVE ----
    //
    // Read in the SAME round trip as the geometry, so it describes
    // the instant the gesture is about to happen rather than one
    // round trip earlier.
    //
    // This does not recover from a game-over and must never be
    // used to. It exists so that overrunning the authoritative
    // turn window fails HERE, immediately and by name, instead of
    // surfacing 45 seconds later as an unexplained "never reached
    // a settled state" while a result overlay silently swallows
    // the pointer. CP64 Phase 5 spent four phases on that
    // misdirection; this is the sign that would have prevented it.
    //
    // It does not poll and it does not wait. One read, one verdict.
    const settledEarly =
        geo.live.rulesGameOver === true ||
        geo.live.currentView === "RESULT" ||
        geo.live.resultShown === true;

    expect(
        settledEarly,
        `${label}: Match settled before the shot gesture; E2E ` +
        `preparation exceeded the authoritative turn timeout. ` +
        `liveness=${JSON.stringify(geo.live)} ` +
        `prep=${Date.now() - prepStartedAt}ms\n${report(state)}`
    ).toBe(false);

    expect(
        geo.ok,
        `${label}: canvas geometry unavailable: ${geo.reason}\n` +
        report(state)
    ).toBe(true);

    expect(geo.rect.width, `${label}: canvas has no width`)
        .toBeGreaterThan(0);

    expect(geo.rect.height, `${label}: canvas has no height`)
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

    // Drag toward the canvas mid-line so the pointer cannot
    // leave the viewport whichever way up the table is drawn.
    const midY = geo.rect.top + geo.rect.height / 2;

    const dragY = aim.y > midY
        ? aim.y - POWER_DRAG_PX
        : aim.y + POWER_DRAG_PX;

    // One line, not a probe block: how long this player's
    // preparation cost, against a 30s authoritative budget.
    console.log(
        `[e2e] ${label}: pre-gesture prep ` +
        `${Date.now() - prepStartedAt}ms`);

    await page.mouse.move(aim.x, aim.y);
    await page.mouse.down();
    await page.mouse.move(aim.x, dragY);
    await page.mouse.up();

    return geo;

}

/**
 * ONE wait: the Nth authoritative result has been received AND
 * applied, and no shot is still in flight.
 *
 * ---- WHY THE TWO PHASES WERE MERGED ----
 * This used to be waitForShot() followed by settled(), two
 * independent expect.poll phases over the same underlying event.
 * The second phase began only once the first had returned, so it
 * started its own polling from scratch - and in the run that
 * motivated this, the final settled() phase began with 5.6s of
 * the budget left and got exactly one iteration.
 *
 * ---- NOTHING IS WEAKENED ----
 * All four conditions from the two old predicates are required
 * here, unchanged:
 *
 *   serverShotId === n      the authoritative result arrived
 *   pendingServerResult     false: it was APPLIED, not merely
 *                           received - GameplayScene holds it
 *                           while the local visual replay runs
 *   shotInProgress          false: the adapter closed the shot
 *   pendingShot             null: the duplicate-shot lock cleared
 *
 * Live-read every iteration through pollShotState(). Nothing is
 * cached, so the predicate cannot pass on stale state.
 */
function readyAfterShot(page, state, n) {

    // CP64 PHASE 6E. The predicate below is unchanged. This only
    // records WHAT EACH POLL ACTUALLY SAW, because the last run
    // produced a contradiction: at failure both clients reported
    // all four conditions satisfied, yet the poll had reported
    // false throughout. Either the poll never ran with that state
    // (it was starved by the 180s test budget, or the state
    // arrived after the last iteration) or it saw something
    // different from what failureState later read.
    //
    // No extra round trip: pollShotState is already being called
    // and this prints the object it already returned. Temporary.
    const startedAt = Date.now();

    return expect
        .poll(async () => {

            const s = await pollShotState(page);

            const ok = Boolean(
                s.serverShotId === n &&
                s.pendingServerResult === false &&
                s.shotInProgress === false &&
                s.pendingShot === null
            );

            console.log(
                `[e2e] poll ${state.label} #${n} ` +
                `+${Date.now() - startedAt}ms ok=${ok} ` +
                `expected=${n} serverShotId=` +
                `${JSON.stringify(s.serverShotId)} ` +
                `pendingServerResult=` +
                `${JSON.stringify(s.pendingServerResult)} ` +
                `shotInProgress=` +
                `${JSON.stringify(s.shotInProgress)} ` +
                `pendingShot=${JSON.stringify(s.pendingShot)}`);

            return ok;

        }, {
            message:
                `${state.label} never reached a settled state for ` +
                `authoritative result #${n}\n${report(state)}`,
            intervals: [250, 500, 1000],
            timeout: 45_000
        })
        .toBe(true);

}

/** Largest |Δx|,|Δz| between two id-keyed position lists. */
function maxDelta(listA, listB) {

    const byId = new Map(listB.map((b) => [b.id, b]));

    let worst = 0;
    let worstId = null;

    for (const a of listA) {

        const b = byId.get(a.id);

        if (!b) {
            continue;
        }

        const d = Math.max(
            Math.abs(a.x - b.x),
            Math.abs(a.z - b.z)
        );

        if (d > worst) {
            worst = d;
            worstId = a.id;
        }

    }

    return { worst, worstId };

}

/**
 * The whole point of the checkpoint, applied after each shot.
 *
 * Every comparison is between values read INDEPENDENTLY from the
 * two browsers. Nothing is copied from one page to the other.
 */
function assertSynchronised(a, b, n, userIdA, userIdB, stA, stB) {

    const ctx = `\n--- after shot #${n} ---\nA: ` +
        `${JSON.stringify({
            serverShotId: a.serverShotId,
            currentPlayerId: a.currentPlayerId,
            nextPlayerId: a.nextPlayerId,
            potted: a.potted,
            rulesPotted: a.rulesPotted,
            rulesOpenTable: a.rulesOpenTable,
            rulesGroups: a.rulesGroups,
            maxReconciliationError: a.maxReconciliationError
        })}\nB: ${JSON.stringify({
            serverShotId: b.serverShotId,
            currentPlayerId: b.currentPlayerId,
            nextPlayerId: b.nextPlayerId,
            potted: b.potted,
            rulesPotted: b.rulesPotted,
            rulesOpenTable: b.rulesOpenTable,
            rulesGroups: b.rulesGroups,
            maxReconciliationError: b.maxReconciliationError
        })}\n${report(stA)}\n${report(stB)}`;

    // ---- 1-3. the same authoritative shot ----
    expect(a.serverShotId, `shot #${n}: A's shot id${ctx}`).toBe(n);
    expect(b.serverShotId, `shot #${n}: B's shot id${ctx}`).toBe(n);

    expect(
        a.serverShotSequence,
        `shot #${n}: the two clients disagree on shot sequence${ctx}`
    ).toBe(b.serverShotSequence);

    // ---- 4-6. turn agreement ----
    expect(
        a.nextPlayerId,
        `shot #${n}: clients disagree on nextPlayerId${ctx}`
    ).toBe(b.nextPlayerId);

    expect(
        a.currentPlayerId,
        `shot #${n}: clients disagree on currentPlayerId${ctx}`
    ).toBe(b.currentPlayerId);

    expect(
        a.currentPlayerId,
        `shot #${n}: A's turn state does not match the ` +
        `authoritative nextPlayerId${ctx}`
    ).toBe(a.nextPlayerId);

    expect(
        b.currentPlayerId,
        `shot #${n}: B's turn state does not match the ` +
        `authoritative nextPlayerId${ctx}`
    ).toBe(b.nextPlayerId);

    expect(
        [userIdA, userIdB],
        `shot #${n}: nextPlayerId is neither player${ctx}`
    ).toContain(a.nextPlayerId);

    // ---- 7. identical in-play ball id sets ----
    expect(
        a.board.map((x) => x.id),
        `shot #${n}: the two clients hold different balls${ctx}`
    ).toEqual(b.board.map((x) => x.id));

    // ---- 8. client-to-client board parity ----
    const ab = maxDelta(a.board, b.board);

    expect(
        ab.worst,
        `shot #${n}: clients disagree on ball ${ab.worstId} by ` +
        `${ab.worst}${ctx}`
    ).toBeLessThanOrEqual(EPSILON);

    // A scratch takes the cue ball off the table, so its
    // PRESENCE is itself synchronised state and is compared
    // first. Coordinates are only compared when both clients
    // have it - otherwise a null would throw a TypeError and
    // hide the disagreement instead of reporting it. This is a
    // stricter comparison than a bare coordinate check, not a
    // looser one: it also catches one client pocketing the cue
    // ball when the other did not.
    expect(
        Boolean(a.cueBall),
        `shot #${n}: clients disagree on whether the cue ball ` +
        `is on the table${ctx}`
    ).toBe(Boolean(b.cueBall));

    if (a.cueBall && b.cueBall) {

        expect(
            Math.max(
                Math.abs(a.cueBall.x - b.cueBall.x),
                Math.abs(a.cueBall.z - b.cueBall.z)
            ),
            `shot #${n}: clients disagree on the cue ball${ctx}`
        ).toBeLessThanOrEqual(EPSILON);

    }

    // ---- 9-10. each client against ITS OWN server result ----
    for (const [who, s] of [["A", a], ["B", b]]) {

        const vs = maxDelta(s.board, s.resultBalls);

        expect(
            vs.worst,
            `shot #${n}: ${who} diverges from its own ` +
            `authoritative result on ball ${vs.worstId} by ` +
            `${vs.worst}${ctx}`
        ).toBeLessThanOrEqual(EPSILON);

        // Same reasoning: the server also reports the cue ball
        // as absent after a scratch, and client and server must
        // agree about that before their coordinates matter.
        expect(
            Boolean(s.cueBall),
            `shot #${n}: ${who} and the server disagree on ` +
            `whether the cue ball is on the table${ctx}`
        ).toBe(Boolean(s.resultCueBall));

        if (s.cueBall && s.resultCueBall) {

            expect(
                Math.max(
                    Math.abs(s.cueBall.x - s.resultCueBall.x),
                    Math.abs(s.cueBall.z - s.resultCueBall.z)
                ),
                `shot #${n}: ${who}'s cue ball diverges from the ` +
                `authoritative cue ball${ctx}`
            ).toBeLessThanOrEqual(EPSILON);

        }

    }

    // ---- 11. potted sets agree ----
    expect(
        a.potted,
        `shot #${n}: clients disagree on which balls are off ` +
        `the table${ctx}`
    ).toEqual(b.potted);

    // ================================================
    // 12-14. RULES PARITY - THE UNPROVEN GROUND
    // ================================================
    //
    // These are DERIVED independently on each client and have no
    // correction path: applyAuthoritativeState reconciles
    // positions, not GameRules. If they disagree, that is a real
    // production finding and this test is doing its job. Do not
    // relax it, and do not make it pass by copying state.
    expect(
        a.rulesPotted,
        `shot #${n}: RULES PARITY BROKEN - the clients derived ` +
        `different potted lists${ctx}`
    ).toEqual(b.rulesPotted);

    expect(
        a.rulesOpenTable,
        `shot #${n}: RULES PARITY BROKEN - the clients disagree ` +
        `on whether the table is open${ctx}`
    ).toBe(b.rulesOpenTable);

    expect(
        a.rulesGroups,
        `shot #${n}: RULES PARITY BROKEN - the clients assigned ` +
        `different groups${ctx}`
    ).toEqual(b.rulesGroups);

    // ---- 15. local rules consistent with the server verdict ----
    //
    // rulesPotted is CUMULATIVE across the game; resultPocketed
    // is this shot only. So the relation is containment, not
    // equality - anything the server says went down must be in
    // the client's list.
    for (const [who, s] of [["A", a], ["B", b]]) {

        for (const id of s.resultPocketed || []) {

            expect(
                s.rulesPotted,
                `shot #${n}: ${who}'s local rules do not know ` +
                `ball ${id} was potted, but the server does${ctx}`
            ).toContain(id);

        }

    }

    // ---- 16-18. lifecycle and liveness ----
    for (const [who, s] of [["A", a], ["B", b]]) {

        expect(
            s.pendingServerResult,
            `shot #${n}: ${who} still holds an unapplied ` +
            `authoritative result${ctx}`
        ).toBe(false);

        expect(
            s.pendingShot,
            `shot #${n}: ${who}'s pending shot was never cleared${ctx}`
        ).toBeNull();

        expect(
            s.shotInProgress,
            `shot #${n}: ${who} still thinks a shot is running${ctx}`
        ).toBe(false);

        expect(
            s.gameOver,
            `shot #${n}: the game ended unexpectedly${ctx}`
        ).toBe(false);

        expect(s.rulesGameOver).toBe(false);

    }

}

test.describe("gameplay synchronisation", () => {

    // ---- OWNERSHIP, HOISTED FOR afterEach ----
    //
    // The pool and both contexts are created by the test, so
    // something has to release them. They live here rather than
    // inside the test function so the teardown below can reach
    // them.
    //
    // ---- WHY NOT A finally BLOCK ----
    // Because a finally inside the test function runs INSIDE the
    // test timeout. Playwright wraps the test body in one slot
    // and then opens a FRESH one for teardown:
    //
    //   _runWithTimeout({type:"test"}, () => fn(...))      <- body
    //   afterHooksSlot = { timeout: ..., elapsed: 0 }      <- new
    //   _runAsStep({title:"After Hooks"}, ...)             <- afterEach
    //
    // (playwright/lib/worker/workerProcessEntry.js). The run
    // that motivated this passed every single assertion at
    // 178.6s and then lost the remaining 1.4s closing a database
    // pool - work that has nothing to do with what the test is
    // proving. In the After Hooks slot it costs the test nothing.
    let db = null;
    let contextA = null;
    let contextB = null;

    // Runs after EVERY test, including one that failed or timed
    // out - Playwright still executes After Hooks when the body
    // is aborted, which is exactly how the 1.4s overrun was
    // observed. Same calls, same order, same guards as the
    // finally block it replaces; nulled afterwards so a second
    // test could never double-close.
    test.afterEach(async () => {

        if (db) {
            await db.end().catch(() => {});
            db = null;
        }

        // Closed promptly rather than left to worker teardown:
        // the browser fixture is worker-scoped, so a context
        // left open keeps running its WebGL and Rapier loop
        // through every later spec in this worker.
        if (contextA) {
            await contextA.close().catch(() => {});
            contextA = null;
        }

        if (contextB) {
            await contextB.close().catch(() => {});
            contextB = null;
        }

    });

    test("two clients stay in authoritative sync across two shots",
        async ({ browser }) => {

            // ---- WHY 240s, AND WHY NOT test.slow() ----
            //
            // test.slow() triples the 60s config timeout to 180s.
            // CP64 Phase 6F measured a real run against that
            // budget and it does not fit - by about one poll
            // interval:
            //
            //   readyAfterShot(#2) began at ~145s
            //   A settled at +35.4s  (~180.4s)
            //   B's last poll ran at +34.1s and was cut off by
            //   the 180s TEST timeout, roughly one second before
            //   it would have agreed
            //
            // Nothing was wrong with the clients. Both reached
            // serverShotId=2 with pendingServerResult false,
            // shotInProgress false and pendingShot null; the
            // predicate was simply never given the second it
            // needed.
            //
            // ---- WHERE THE TIME ACTUALLY GOES ----
            //
            // This spec drives TWO real browsers, each with its
            // own WebGL context and Rapier world, through two
            // authoritative shots: server simulation, a visual
            // replay per client, reconciliation, and a full
            // board/rules parity comparison after each shot. One
            // worker runs both.
            //
            // A large part of the tail is production behaving
            // correctly under that load rather than any defect:
            // when a replay cannot keep up, GameplayScene holds
            // the authoritative result and
            // _abandonStalledReplay waits MAX_SHOT_TIME - 30
            // REAL seconds - before applying it. That watchdog,
            // not the replay, is what settles shot #2 here.
            //
            // ---- WHY THE BUDGET AND NOT THE TEST ----
            //
            // The alternative was to make the test cheaper by
            // moving the a1/b1 snapshots after the gesture, which
            // changes WHAT the parity assertions observe. The
            // assertions are the point of this spec; the budget
            // is not. Same reasoning as gameplay-timeout.spec.js
            // (:1219-1238), which sets its own 300s for its own
            // stated reason rather than trimming what it proves.
            //
            // 240s is ~185s measured plus headroom for a slower
            // machine. It is a TEST budget only: no production
            // timeout is involved, and TURN_TIMEOUT_MS remains
            // 30_000.
            test.setTimeout(240_000);

            const scratchName = process.env.E2E_SCRATCH_DB;

            expect(
                scratchName,
                "globalSetup did not publish E2E_SCRATCH_DB"
            ).toBeTruthy();

            db = scratchPool(scratchName);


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

            const beforeA = await walletOf(SYNC_USER_A.username);
            const beforeB = await walletOf(SYNC_USER_B.username);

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

            // Scoped to these two players. Never a global
            // COUNT(*): the scratch database is shared and
            // earlier specs legitimately leave rows behind.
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

            await Promise.all([
                signIn(pageA, SYNC_USER_A, stateA),
                signIn(pageB, SYNC_USER_B, stateB)
            ]);

            const eliteA = pageA.locator(ROOM);
            const eliteB = pageB.locator(ROOM);

            await Promise.all([
                expect(eliteA, report(stateA))
                    .toBeEnabled({ timeout: 15_000 }),
                expect(eliteB, report(stateB))
                    .toBeEnabled({ timeout: 15_000 })
            ]);

            // ---- the LAS VEGAS queue key must be ours ----
            //
            // Mirrors MatchmakingService.join1v1's candidate
            // query. Read-only: a conflict fails, it is never
            // consumed.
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
                `another test owns the 1V1 queue key at ` +
                `entry_fee ${STAKE}`
            ).toEqual([]);

            // ====================================
            // A JOINS - THE COMMIT BARRIER
            // ====================================
            await eliteA.click();

            // "Waiting for an opponent…" is set by
            // AppShell._onJoined on matchmaking:joined, which
            // the server emits only after join1v1 COMMITs.
            // The optimistic string is "Looking for an
            // opponent…" - only the second means the row is
            // real, and B must not click before it.
            await expect(
                pageA.locator(`${SEARCH} .p3d-lobby__status`),
                `A never received a committed acknowledgement` +
                `\n${report(stateA)}`
            ).toHaveText("Waiting for an opponent…",
                { timeout: 20_000 });

            const seated = await db.query(
                `SELECT mp.user_id, mp.seat_number,
                        m.entry_fee, m.status
                 FROM match_players mp
                 JOIN matches m ON m.id = mp.match_id
                 WHERE mp.user_id = ANY($1::uuid[])`,
                [pair]
            );

            expect(
                seated.rows.length,
                "exactly one seat should exist across the pair"
            ).toBe(1);

            expect(seated.rows[0].user_id).toBe(userIdA);
            expect(seated.rows[0].seat_number).toBe(1);
            expect(seated.rows[0].status).toBe("WAITING");
            expect(String(seated.rows[0].entry_fee))
                .toBe(String(STAKE));

            // ====================================
            // B JOINS
            // ====================================
            await eliteB.click();

            // Independent pages, independent state. The
            // ORDERED barriers earlier - A queued and
            // committed before B clicked - are untouched;
            // this only stops paying twice for two waits
            // that never depended on each other.
            await Promise.all([
                enteredGameplay(pageA, stateA),
                enteredGameplay(pageB, stateB)
            ]);

            const [preA, preB] = await Promise.all([
                fullSnapshot(pageA),
                fullSnapshot(pageB)
            ]);

            expect(
                preA.adapterMatchId,
                "both browsers must be in the SAME match"
            ).toBe(preB.adapterMatchId);

            expect(preA.localPlayerId).toBe(userIdA);
            expect(preB.localPlayerId).toBe(userIdB);

            expect(
                preA.currentPlayerId,
                "A holds seat 1 and must break"
            ).toBe(userIdA);

            expect(preA.isMyTurn).toBe(true);
            expect(preB.isMyTurn).toBe(false);
            expect(preA.serverShotId).toBeNull();
            expect(preB.serverShotId).toBeNull();

            // ====================================
            // SHOT #1 - PLAYER A
            // ====================================
            // CP64 PHASE 4C: takeShot now reads its own geometry
            // from the shooting page immediately before the
            // gesture, so preA.geometry is no longer threaded in.
            // preA is still asserted against above - only its
            // geometry field has stopped being used as a shot
            // coordinate.
            await takeShot(pageA, stateA, "shot#1 (A)");

            // One wait per page instead of two, and the two
            // pages waited on together.
            await Promise.all([
                readyAfterShot(pageA, stateA, 1),
                readyAfterShot(pageB, stateB, 1)
            ]);

            // CP64 PHASE 6A. The authoritative turn clock for B
            // starts here: recordMatchActivity ran when shot #1
            // resolved, and MatchAbandonmentService gives an
            // ordinary turn TURN_TIMEOUT_MS (30s) from that write.
            // Everything between this line and B's shot leaving the
            // client is spent out of that budget.
            const shot1SettledAt = Date.now();

            const [a1, b1] = await Promise.all([
                fullSnapshot(pageA),
                fullSnapshot(pageB)
            ]);

            assertSynchronised(
                a1, b1, 1, userIdA, userIdB, stateA, stateB);

            console.log(
                `[e2e] shot #1: serverShotId=${a1.serverShotId} ` +
                `foul=${a1.foul} legal=${a1.legal} ` +
                `potted=[${a1.resultPocketed}] ` +
                `next=${a1.nextPlayerId === userIdA ? "A" : "B"} ` +
                `reconcileWarnings A=${stateA.reconcileWarnings.length}` +
                ` B=${stateB.reconcileWarnings.length} ` +
                `maxReconErr A=${a1.maxReconciliationError} ` +
                `B=${b1.maxReconciliationError}`
            );

            // ====================================
            // SHOT #2 - WHOEVER THE SERVER SAYS
            // ====================================
            //
            // Read from the authoritative result rather than
            // assumed: a legal pot on the break lets the same
            // player continue, so "the turn moved to B" is not
            // guaranteed and must not be hard-coded.
            const shooter = a1.nextPlayerId === userIdA
                ? { page: pageA, state: stateA, label: "A" }
                : { page: pageB, state: stateB, label: "B" };

            // ORDERING BARRIER PRESERVED: the shooter is
            // chosen from a1.nextPlayerId, which only exists
            // because shot #1's authoritative result has
            // already been received AND applied above. The
            // geometry is that same shooter's post-settle
            // snapshot.
            //
            // CP64 PHASE 4C. b1.geometry is NOT passed in any
            // more - that stale snapshot was the whole defect.
            // takeShot reads the board from the shooter's own page
            // after ball-in-hand handling and immediately before
            // the gesture.
            //
            // The ordering barrier is unchanged and still comes
            // from the authoritative result: readyAfterShot(#1)
            // above proved shot #1 was received AND applied on
            // both pages, and assertSynchronised then proved
            // currentPlayerId === nextPlayerId on both - so the
            // shooter chosen here is already the authoritative
            // current player before any geometry is read. No new
            // wait was added and none was removed.
            await takeShot(
                shooter.page, shooter.state,
                `shot#2 (${shooter.label})`);

            // CP64 PHASE 6A. The number this phase exists to move:
            // shot #1's authoritative result to shot #2 leaving the
            // client. The production turn window is 30_000ms and is
            // NOT negotiable - if this approaches it, the suite is
            // spending the player's clock and Alt 2 is the answer,
            // not a bigger budget.
            console.log(
                `[e2e] shot#1 result -> shot#2 sent: ` +
                `${Date.now() - shot1SettledAt}ms ` +
                `(authoritative turn window 30000ms)`);

            // ---- CP64 PHASE 6C ----
            //
            // Nothing is read here on the success path. The
            // unconditional post-gesture diagnostic that used to
            // sit at this point cost a full board snapshot plus a
            // hit test to print a report nobody reads when the
            // test passes - out of a 180s budget this suite has
            // been shown to exhaust.
            //
            // The wait is UNCHANGED: same predicate, same
            // intervals, same timeout. The catch only borrows the
            // failure to attach cheap scalars, and rethrows the
            // original error so the assertion still decides the
            // outcome.
            try {

                await Promise.all([
                    readyAfterShot(pageA, stateA, 2),
                    readyAfterShot(pageB, stateB, 2)
                ]);

            } catch (waitError) {

                // Scalars only, both pages, every read contained.
                // By this point the test may already be out of
                // budget with its context closing - which is
                // exactly when an evaluate throws - and a throw
                // here would replace the real error with
                // "Target page, context or browser has been
                // closed". describeFailure degrades to a note
                // instead.
                const detail = await describeFailure([
                    { page: pageA, label: "A" },
                    { page: pageB, label: "B" }
                ]);

                console.log(
                    `\n[e2e] state at readyAfterShot(#2) failure:` +
                    `${detail}\n`);

                throw waitError;

            }

            const [a2, b2] = await Promise.all([
                fullSnapshot(pageA),
                fullSnapshot(pageB)
            ]);

            assertSynchronised(
                a2, b2, 2, userIdA, userIdB, stateA, stateB);

            // The sequence really advanced - not the same
            // result observed twice.
            expect(
                a2.serverShotId,
                "the shot sequence did not advance"
            ).toBeGreaterThan(a1.serverShotId);

            console.log(
                `[e2e] shot #2 (by ${shooter.label}): ` +
                `serverShotId=${a2.serverShotId} ` +
                `foul=${a2.foul} legal=${a2.legal} ` +
                `potted=[${a2.resultPocketed}] ` +
                `next=${a2.nextPlayerId === userIdA ? "A" : "B"} ` +
                `reconcileWarnings A=${stateA.reconcileWarnings.length}` +
                ` B=${stateB.reconcileWarnings.length}`
            );

            // ====================================
            // DATABASE - READ-ONLY, SCOPED
            // ====================================
            const matchRows = await db.query(
                `SELECT DISTINCT
                        m.id, m.mode, m.entry_fee, m.pot_amount,
                        m.status, m.started_at,
                        m.last_activity_at
                 FROM matches m
                 JOIN match_players mp ON mp.match_id = m.id
                 WHERE mp.user_id = ANY($1::uuid[])`,
                [pair]
            );

            expect(
                matchRows.rows.length,
                "A and B must share exactly ONE match"
            ).toBe(1);

            const match = matchRows.rows[0];

            expect(match.id).toBe(a2.adapterMatchId);
            expect(match.mode).toBe("1V1");

            expect(String(match.entry_fee))
                .toBe(String(STAKE));

            expect(
                String(match.pot_amount),
                "the pot must hold both LAS VEGAS stakes"
            ).toBe(String(2 * STAKE));

            expect(match.status).toBe("PLAYING");
            expect(match.started_at).not.toBeNull();

            const players = await db.query(
                `SELECT mp.user_id, mp.seat_number, mp.status,
                        u.username
                 FROM match_players mp
                 JOIN users u ON u.id = mp.user_id
                 WHERE mp.match_id = $1
                 ORDER BY mp.seat_number ASC`,
                [match.id]
            );

            expect(players.rows.length).toBe(2);

            expect(
                players.rows.map((r) => r.username),
                "the match must contain exactly the two " +
                "dedicated sync users"
            ).toEqual([
                SYNC_USER_A.username, SYNC_USER_B.username
            ]);

            expect(players.rows.map((r) => r.seat_number))
                .toEqual([1, 2]);

            expect(players.rows.map((r) => r.user_id))
                .toEqual([userIdA, userIdB]);

            expect(
                players.rows.map((r) => r.status),
                "both seats must be live in an active match"
            ).toEqual(["PLAYING", "PLAYING"]);

            // last_activity_at is the only per-shot write the
            // server makes (recordMatchActivity). It must be
            // at least the match start.
            expect(
                match.last_activity_at,
                "last_activity_at was never written"
            ).not.toBeNull();

            expect(
                new Date(match.last_activity_at).getTime(),
                "last_activity_at did not advance to at least " +
                "the match start"
            ).toBeGreaterThanOrEqual(
                new Date(match.started_at).getTime());

            // ====================================
            // NOTHING BROKE
            // ====================================
            for (const state of [stateA, stateB]) {

                expect(
                    state.crashed,
                    `${state.label}: renderer crashed`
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

            // ---- reconciliation, reported not asserted ----
            //
            // A warning here does NOT fail the run: it means
            // the client had drifted and the server corrected
            // it, which is the system working. The parity
            // assertions above are what decide the outcome.
            // It is surfaced because a rising count is the
            // early warning that client physics parity is
            // degrading.
            const warnings =
                stateA.reconcileWarnings.length +
                stateB.reconcileWarnings.length;

            console.log(
                `[e2e] reconciliation warnings: ` +
                `A=${stateA.reconcileWarnings.length} ` +
                `B=${stateB.reconcileWarnings.length} ` +
                `(total ${warnings})`
            );

            for (const w of [
                ...stateA.reconcileWarnings,
                ...stateB.reconcileWarnings
            ]) {
                console.log(`[e2e]   ${w}`);
            }


        });

});
